/**
 * Stateful in-memory fake mysql2 Pool for `type_b_registry` + `nous_accounts` + `civic_treasury`.
 *
 * Models InnoDB row-level `SELECT ... FOR UPDATE` serialization and transaction rollback
 * snapshots so concurrent `Promise.all` bursts against `TypeBRegistryStore` and
 * `registry-type-b` routes exercise real locking, guarded `UPDATE ... WHERE` predicates,
 * `affectedRows`, and atomic treasury settlement.
 */
import type { Pool, PoolConnection, ResultSetHeader } from 'mysql2/promise';

export interface TypeBRow {
    grid_name: string;
    request_id: string;
    ceremony: 'alpha' | 'beta' | 'gamma';
    status: 'pending_review' | 'comment_window' | 'issued';
    type_b_did: string;
    sponsor_did: string;
    purpose: string;
    bond_amount: number;
    filed_tick: number;
    eligible_tick: number;
    issued_lifetime_tick?: number;
    refund_amount_wei?: string;
    refund_lifetime_tick?: number;
}

type SponsorRole = { existence_did:string; status:string; frozen:number };
export interface TypeBRegistryPool {
    pool: Pool;
    seedRow(row: TypeBRow): void;
    sponsorRoles: Map<string,SponsorRole>;
    lockedSponsorRoles: Map<string,SponsorRole | null>;
    sponsorExiles: Set<string>;
    lockedSponsorExiles: Set<string>;
    getRow(gridName: string, requestId: string): TypeBRow | undefined;
    seedAccount(civicDid: string, wei: bigint | number, gridName?: string): void;
    seedTreasury(wei: bigint | number, gridName?: string): void;
    balanceOf(civicDid: string, gridName?: string): bigint;
    treasuryOf(gridName?: string): bigint;
    snapshot(): string;
    txStats(): { begins: number; commits: number; rollbacks: number; forUpdateLocks: number };
}

interface UndoEntry {
    restore: () => void;
}

const norm = (sql: string): string => sql.replace(/\s+/g, ' ').trim();
const rowKey = (g: string, id: string): string => `${g}::${id}`;
const acctKey = (g: string, did: string): string => `${g}::${did}`;

export function makeTypeBRegistryPool(opts: { yieldBetweenOps?: boolean } = {}): TypeBRegistryPool {
    const rows = new Map<string, TypeBRow>();
    const sponsorRoles=new Map<string,SponsorRole>();
    const lockedSponsorRoles=new Map<string,SponsorRole|null>();
    const sponsorExiles=new Set<string>();
    const lockedSponsorExiles=new Set<string>();
    const accounts = new Map<string, bigint>();
    const treasury = new Map<string, bigint>();
    const yieldOps = opts.yieldBetweenOps ?? true;

    // Async mutex queue per lock key (emulates InnoDB FOR UPDATE row lock).
    const lockChains = new Map<string, Promise<void>>();
    const lockResolvers = new Map<string, () => void>();

    let begins = 0;
    let commits = 0;
    let rollbacks = 0;
    let forUpdateLocks = 0;

    async function acquireLock(key: string, held: Set<string>): Promise<void> {
        if (held.has(key)) return;
        while (lockChains.has(key)) {
            await lockChains.get(key);
        }
        let release!: () => void;
        const p = new Promise<void>((resolve) => { release = resolve; });
        lockChains.set(key, p);
        lockResolvers.set(key, release);
        held.add(key);
        forUpdateLocks += 1;
    }

    function releaseLocks(held: Set<string>): void {
        for (const key of held) {
            const rel = lockResolvers.get(key);
            lockChains.delete(key);
            lockResolvers.delete(key);
            rel?.();
        }
        held.clear();
    }

    async function execQuery(
        sqlRaw: string,
        params: unknown[],
        heldLocks: Set<string> | null,
        undoLog: UndoEntry[] | null,
    ): Promise<[unknown, unknown]> {
        const s = norm(sqlRaw);
        if (yieldOps) await Promise.resolve();

        if(s==='SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')return [{affectedRows:0},{}];
        const roleSql='SELECT existence_did, status, frozen FROM civic_did_registry WHERE grid_name = BINARY ? AND civic_did = BINARY ?';
        const exileSql="SELECT grid_name, kind FROM portal_sanction_register WHERE existence_did = ?";
        if(s===roleSql||s===roleSql+' FOR UPDATE'){
            const key=rowKey(String(params[0]),String(params[1]));
            const locked=s.endsWith('FOR UPDATE');
            if(locked){if(!heldLocks)throw new Error('role lock outside transaction');await acquireLock('sponsor-role:'+key,heldLocks);}
            const role=locked&&lockedSponsorRoles.has(key)?lockedSponsorRoles.get(key):sponsorRoles.get(key);
            return [role?[{...role}]:[],{}];
        }
        if(s===exileSql||s===exileSql+' FOR UPDATE'){
            const passport=String(params[0]);
            const locked=s.endsWith('FOR UPDATE');
            if(locked){if(!heldLocks)throw new Error('exile lock outside transaction');await acquireLock('sponsor-exile:'+passport,heldLocks);}
            const keys=new Set([...sponsorExiles,...(locked?lockedSponsorExiles:[])]);
            return [[...keys].filter(key=>key.endsWith('::'+passport)).map(key=>({grid_name:key.slice(0,-passport.length-2),kind:'exile'})),{}];
        }

        const recordRowUndo = (k: string): void => {
            if (!undoLog) return;
            const prev = rows.get(k);
            const prevCopy = prev ? { ...prev } : undefined;
            undoLog.push({
                restore: () => {
                    if (prevCopy) rows.set(k, { ...prevCopy });
                    else rows.delete(k);
                },
            });
        };
        const recordAcctUndo = (k: string): void => {
            if (!undoLog) return;
            const prev = accounts.get(k);
            undoLog.push({
                restore: () => {
                    if (prev !== undefined) accounts.set(k, prev);
                    else accounts.delete(k);
                },
            });
        };
        const recordTreasuryUndo = (g: string): void => {
            if (!undoLog) return;
            const prev = treasury.get(g);
            undoLog.push({
                restore: () => {
                    if (prev !== undefined) treasury.set(g, prev);
                    else treasury.delete(g);
                },
            });
        };

        // ── type_b_registry ─────────────────────────────────────────────
        if (/^SELECT COUNT\(\*\) AS n FROM type_b_registry WHERE grid_name = \? AND ceremony = 'alpha' AND filed_tick >= \?/i.test(s)) {
            const [g, minTick] = params as [string, number];
            let n = 0;
            for (const r of rows.values()) {
                if (r.grid_name === g && r.ceremony === 'alpha' && r.filed_tick >= minTick) n += 1;
            }
            return [[{ n }], {}];
        }
        if (/^SELECT COUNT\(\*\) AS n FROM type_b_registry WHERE grid_name = \? AND status = 'issued'/i.test(s)) {
            const [g] = params as [string];
            let n = 0;
            for (const r of rows.values()) {
                if (r.grid_name === g && r.status === 'issued') n += 1;
            }
            return [[{ n }], {}];
        }
        if (/^SELECT .* FROM type_b_registry WHERE grid_name = \? AND request_id = \?/i.test(s)) {
            const [g, id] = params as [string, string];
            const isForUpdate = /\bFOR UPDATE\b/i.test(s);
            if (isForUpdate && heldLocks) {
                await acquireLock(`row:${rowKey(g, id)}`, heldLocks);
            }
            const r = rows.get(rowKey(g, id));
            return [r ? [{ ...r }] : [], {}];
        }
        if (/^INSERT INTO type_b_registry/i.test(s)) {
            if (/VALUES \(\?, \?, 'alpha', 'pending_review'/i.test(s)) {
                const [g, id, typeBDid, sponsorDid, purpose, filedTick, eligibleTick] = params as [
                    string, string, string, string, string, number, number,
                ];
                rows.set(rowKey(g, id), {
                    grid_name: g,
                    request_id: id,
                    ceremony: 'alpha',
                    status: 'pending_review',
                    type_b_did: typeBDid,
                    sponsor_did: sponsorDid,
                    purpose,
                    bond_amount: 0,
                    filed_tick: filedTick,
                    eligible_tick: eligibleTick,
                });
                return [{ affectedRows: 1 } as ResultSetHeader, {}];
            }
            if (/VALUES \(\?, \?, 'beta', 'comment_window'/i.test(s)) {
                const [g, id, typeBDid, sponsorDid, purpose, bondAmount, filedTick, eligibleTick] = params as [
                    string, string, string, string, string, number, number, number,
                ];
                rows.set(rowKey(g, id), {
                    grid_name: g,
                    request_id: id,
                    ceremony: 'beta',
                    status: 'comment_window',
                    type_b_did: typeBDid,
                    sponsor_did: sponsorDid,
                    purpose,
                    bond_amount: bondAmount,
                    filed_tick: filedTick,
                    eligible_tick: eligibleTick,
                });
                return [{ affectedRows: 1 } as ResultSetHeader, {}];
            }
            if (/VALUES \(\?, \?, 'gamma', 'issued'/i.test(s)) {
                const [g, id, typeBDid, parentDid, purpose, filedTick, eligibleTick] = params as [
                    string, string, string, string, string, number, number,
                ];
                rows.set(rowKey(g, id), {
                    grid_name: g,
                    request_id: id,
                    ceremony: 'gamma',
                    status: 'issued',
                    type_b_did: typeBDid,
                    sponsor_did: parentDid,
                    purpose,
                    bond_amount: 0,
                    filed_tick: filedTick,
                    eligible_tick: eligibleTick,
                });
                return [{ affectedRows: 1 } as ResultSetHeader, {}];
            }
        }
        if (s.startsWith('SELECT r.request_id,r.type_b_did,r.bond_amount,c.issued_lifetime_tick FROM type_b_registry r')) {
            const [g,did,cutoff] = params as [string,string,number];
            return [[...rows.values()].filter(r=>r.grid_name===g&&r.sponsor_did===did&&r.ceremony==='beta'&&r.status==='issued'&&r.bond_amount>0&&r.issued_lifetime_tick!==undefined&&r.issued_lifetime_tick<=cutoff)
                .map(r=>({...r})),{}];
        }
        if(s.startsWith('SELECT request_id,type_b_did,sponsor_did,refund_amount_wei,refund_lifetime_tick FROM type_b_registry')){
            const [g,id,did]=params as [string,string,string];const r=rows.get(rowKey(g,id));
            return [r&&r.sponsor_did===did&&r.ceremony==='beta'&&r.bond_amount===0&&r.refund_amount_wei!=null&&r.refund_lifetime_tick!=null?[{...r}]:[],{}];
        }
        if (/^UPDATE type_b_registry SET status = 'issued'/i.test(s)) {
            const [g, id] = params as [string, string];
            const k = rowKey(g, id);
            const r = rows.get(k);
            if (!r) return [{ affectedRows: 0 } as ResultSetHeader, {}];
            if (/ceremony = 'alpha'/i.test(s) && r.ceremony !== 'alpha') return [{ affectedRows: 0 } as ResultSetHeader, {}];
            if (/ceremony = 'beta'/i.test(s) && r.ceremony !== 'beta') return [{ affectedRows: 0 } as ResultSetHeader, {}];
            if (/status = 'pending_review'/i.test(s) && r.status !== 'pending_review') return [{ affectedRows: 0 } as ResultSetHeader, {}];
            if (/status = 'comment_window'/i.test(s) && r.status !== 'comment_window') return [{ affectedRows: 0 } as ResultSetHeader, {}];
            recordRowUndo(k);
            r.status = 'issued';
            return [{ affectedRows: 1 } as ResultSetHeader, {}];
        }
        if (/^UPDATE type_b_registry SET bond_amount = 0/i.test(s)) {
            const refunded = s.includes('refund_amount_wei = ?');
            const [g, id] = (refunded ? params.slice(2) : params) as [string, string];
            const k = rowKey(g, id);
            const r = rows.get(k);
            if (!r) return [{ affectedRows: 0 } as ResultSetHeader, {}];
            if (/ceremony = 'beta'/i.test(s) && r.ceremony !== 'beta') return [{ affectedRows: 0 } as ResultSetHeader, {}];
            if (/status = 'issued'/i.test(s) && r.status !== 'issued') return [{ affectedRows: 0 } as ResultSetHeader, {}];
            if (/bond_amount > 0/i.test(s) && r.bond_amount <= 0) return [{ affectedRows: 0 } as ResultSetHeader, {}];
            if (refunded && (r.refund_amount_wei != null || r.refund_lifetime_tick != null)) return [{ affectedRows: 0 } as ResultSetHeader, {}];
            recordRowUndo(k);
            r.bond_amount = 0;
            if (refunded) { r.refund_amount_wei = String(params[0]); r.refund_lifetime_tick = Number(params[1]); }
            return [{ affectedRows: 1 } as ResultSetHeader, {}];
        }

        // ── nous_accounts ───────────────────────────────────────────────
        if (/SELECT balance_wei FROM nous_accounts/i.test(s)) {
            const [g, c] = params as [string, string];
            if (/\bFOR UPDATE\b/i.test(s) && heldLocks) {
                await acquireLock(`acct:${acctKey(g, c)}`, heldLocks);
            }
            const bal = accounts.get(acctKey(g, c));
            return [bal === undefined ? [] : [{ balance_wei: bal.toString() }], {}];
        }
        if (/INSERT INTO nous_accounts/i.test(s)) {
            const [g, c, amount] = params as [string, string, string];
            const k = acctKey(g, c);
            recordAcctUndo(k);
            accounts.set(k, (accounts.get(k) ?? 0n) + BigInt(amount));
            return [{ affectedRows: 1 } as ResultSetHeader, {}];
        }
        if (/UPDATE nous_accounts SET balance_wei = balance_wei - \?/i.test(s)) {
            const [amount, , g, c] = params as [string, number, string, string];
            const k = acctKey(g, c);
            recordAcctUndo(k);
            accounts.set(k, (accounts.get(k) ?? 0n) - BigInt(amount));
            return [{ affectedRows: 1 } as ResultSetHeader, {}];
        }

        // ── civic_treasury ──────────────────────────────────────────────
        if (/SELECT balance_wei.*FROM civic_treasury/i.test(s)) {
            const [g] = params as [string];
            if (/\bFOR UPDATE\b/i.test(s) && heldLocks) {
                await acquireLock(`treasury:${g}`, heldLocks);
            }
            const bal = treasury.get(g);
            return [bal === undefined ? [] : [{ balance_wei: bal.toString(), last_updated_tick: 0 }], {}];
        }
        if (/INSERT INTO civic_treasury/i.test(s)) {
            const [g, amount] = params as [string, string];
            recordTreasuryUndo(g);
            treasury.set(g, (treasury.get(g) ?? 0n) + BigInt(amount));
            return [{ affectedRows: 1 } as ResultSetHeader, {}];
        }
        if (/UPDATE civic_treasury SET balance_wei = balance_wei - \?/i.test(s)) {
            const [amount, , g] = params as [string, number, string];
            recordTreasuryUndo(g);
            treasury.set(g, (treasury.get(g) ?? 0n) - BigInt(amount));
            return [{ affectedRows: 1 } as ResultSetHeader, {}];
        }

        throw new Error(`Unexpected SQL in TypeBRegistryPool: ${s}`);
    }

    function createConnection(): PoolConnection {
        const heldLocks = new Set<string>();
        let undoLog: UndoEntry[] | null = null;
        const conn = {
            beginTransaction: async (): Promise<void> => {
                begins += 1;
                undoLog = [];
            },
            commit: async (): Promise<void> => {
                commits += 1;
                undoLog = null;
                releaseLocks(heldLocks);
            },
            rollback: async (): Promise<void> => {
                rollbacks += 1;
                if (undoLog) {
                    for (let i = undoLog.length - 1; i >= 0; i -= 1) {
                        undoLog[i].restore();
                    }
                }
                undoLog = null;
                releaseLocks(heldLocks);
            },
            release: (): void => {
                releaseLocks(heldLocks);
            },
            query: (sql: string, params: unknown[] = []): Promise<[unknown, unknown]> => execQuery(sql, params, heldLocks, undoLog),
        };
        return conn as unknown as PoolConnection;
    }

    const pool = {
        query: (sql: string, params: unknown[] = []): Promise<[unknown, unknown]> => execQuery(sql, params, null, null),
        getConnection: async (): Promise<PoolConnection> => createConnection(),
    } as unknown as Pool;

    return {
        pool,sponsorRoles,lockedSponsorRoles,sponsorExiles,lockedSponsorExiles,
        seedRow(row: TypeBRow): void { rows.set(rowKey(row.grid_name, row.request_id), { ...row }); },
        getRow(gridName: string, requestId: string): TypeBRow | undefined {
            const r = rows.get(rowKey(gridName, requestId));
            return r ? { ...r } : undefined;
        },
        seedAccount(civicDid: string, wei: bigint | number, gridName = 'genesis'): void {
            accounts.set(acctKey(gridName, civicDid), BigInt(wei));
        },
        seedTreasury(wei: bigint | number, gridName = 'genesis'): void {
            treasury.set(gridName, BigInt(wei));
        },
        balanceOf(civicDid: string, gridName = 'genesis'): bigint {
            return accounts.get(acctKey(gridName, civicDid)) ?? 0n;
        },
        treasuryOf(gridName = 'genesis'): bigint {
            return treasury.get(gridName) ?? 0n;
        },
        snapshot() {
            return JSON.stringify([...rows.entries()].sort(([a], [b]) => a.localeCompare(b)));
        },
        txStats() {
            return { begins, commits, rollbacks, forUpdateLocks };
        },
    };
}
