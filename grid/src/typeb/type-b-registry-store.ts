/**
 * Phase 37b Type B Registry (Plan 1) — Polis-α charter + Polis-β sponsor ceremonies.
 *
 * Every ceremony has DELIBERATE LATENCY: a request is FILED (status pending_review /
 * comment_window) and can only be ISSUED once its window elapses (eligible_tick). This store
 * emits its OWN registry.type_b_* events (the Foundation/Polis pipeline) and never imports the
 * Phase-37 issuance producer, so D-V3-33 / check-civic-did-issuance-path.mjs stays green.
 */
import { beginConfiguredStandingTransaction, hasCurrentGridExile } from '../portal-identity/configured-standing.js';
import { createHash } from 'node:crypto';
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { CIVIC_DID_RE, GOVERNANCE_DID_RE } from '../util/id-patterns.js';
import type { AuditChain } from '../audit/chain.js';
import { creditAccountOnConn, debitTreasuryWeiOnConn, debitAccountOnConn, creditTreasuryWeiOnConn } from '../economy/wei-ops.js';
import { appendRegistryTypeBChartered } from '../audit/append-registry-type-b-chartered.js';
import { appendRegistrySponsorshipBondPosted } from '../audit/append-registry-sponsorship-bond-posted.js';
import { appendRegistryTypeBSponsored } from '../audit/append-registry-type-b-sponsored.js';
import { appendRegistrySponsorshipBondRefunded } from '../audit/append-registry-sponsorship-bond-refunded.js';
import { appendRegistrySponsorshipBondSlashed } from '../audit/append-registry-sponsorship-bond-slashed.js';
import { appendRegistryTypeBSpawnedByParent } from '../audit/append-registry-type-b-spawned-by-parent.js';
import {
    CHARTER_REVIEW_TICKS, CHARTER_QUARTER_TICKS, CHARTER_QUARTER_LIMIT,
    SPONSOR_COMMENT_TICKS, REFUND_ELIGIBLE_TICKS, requiredBond, prospectiveTypeBDid,
} from './registry-types.js';

const sha256Hex = (s: string): string => createHash('sha256').update(s).digest('hex');
const requestId = (sponsorDid: string, purpose: string, tick: number): string =>
    sha256Hex(`${sponsorDid}|${purpose}|${tick}`).slice(0, 32);

export interface RegistryRequestRow { request_id: string; ceremony: string; status: string; type_b_did: string; sponsor_did: string; eligible_tick: number; bond_amount: number; filed_tick: number; }

export interface BondRefundReceipt {
    bond_receipt_version: 1;
    request_id: string;
    sponsor_civic_did: string;
    type_b_did: string;
    amount_wei: string;
    refund_lifetime_tick: number;
    status: 'bond_refunded';
}
export interface RefundCas { amountWei: string; typeBDid: string }

/** Server-side evidence reader. Production uses durable civic records and prospective history markers. */
export type CivicMinimumsVerifier = ((subject: {
    gridName: string; requestId: string; typeBDid: string; sponsorDid: string; filedTick: number; tick: number;
}, conn: PoolConnection) => Promise<'met' | 'unmet' | 'unverified' | 'too_early'>) & { readonly lifetimeTick?: () => number };

/** P-BONDRECEIPT-03: the configured refund is an inside civic act. Recheck
 * the exact active Nous and same-Grid exile standing on the refund connection.
 * Legacy and Government settlement callers keep their existing authority. */
export async function bondSponsorNous(db: Pool | PoolConnection, grid: string, did: string, locked = false): Promise<boolean> {
    if (!CIVIC_DID_RE.test(did)) return false;
    const lock = locked ? ' FOR UPDATE' : '';
    const [members] = await db.query<RowDataPacket[]>(
        `SELECT existence_did, status, frozen FROM civic_did_registry WHERE grid_name = BINARY ? AND civic_did = BINARY ?${lock}`, [grid,did]);
    const member = members[0];
    if (!member || member.status !== 'active' || ![false,0,'0'].some(value => value===member.frozen) ||
        typeof member.existence_did !== 'string' || !GOVERNANCE_DID_RE.test(member.existence_did)) return false;
    return !await hasCurrentGridExile(db,grid,member.existence_did,locked);
}

export class TypeBRegistryStore {
    constructor(private readonly pool: Pool, private readonly audit: AuditChain,
        private readonly verifyMinimums?: CivicMinimumsVerifier) {}

    private async withTx<T>(fn: (conn: PoolConnection) => Promise<{ commit: boolean; result: T }>, beforeCommit?: () => T | undefined, configuredStanding = false): Promise<T> {
        const conn = await this.pool.getConnection();
        try {
            if(configuredStanding) await beginConfiguredStandingTransaction(conn);
            else await conn.beginTransaction();
            const { commit, result } = await fn(conn);
            if (commit) {
                const refusal = beforeCommit?.();
                if (refusal !== undefined) {
                    await conn.rollback();
                    return refusal;
                }
                await conn.commit();
            } else await conn.rollback();
            return result;
        } catch (err) {
            try { await conn.rollback(); } catch { /* ignore rollback error */ }
            throw err;
        } finally {
            conn.release();
        }
    }

    private async selectForUpdate(conn: PoolConnection, gridName: string, reqId: string): Promise<RegistryRequestRow | null> {
        const [rows] = await conn.query<(RegistryRequestRow & RowDataPacket)[]>(
            `SELECT request_id, ceremony, status, type_b_did, sponsor_did, eligible_tick, bond_amount, filed_tick
               FROM type_b_registry
              WHERE grid_name = ? AND request_id = ?
              LIMIT 1
              FOR UPDATE`,
            [gridName, reqId],
        );
        return rows[0] ?? null;
    }

    /** Polis-α charters filed this quarter (rate-limit basis). */
    async alphaThisQuarter(gridName: string, tick: number): Promise<number> {
        const [rows] = await this.pool.query<({ n: number } & RowDataPacket)[]>(
            `SELECT COUNT(*) AS n FROM type_b_registry WHERE grid_name = ? AND ceremony = 'alpha' AND filed_tick >= ?`,
            [gridName, tick - CHARTER_QUARTER_TICKS],
        );
        return Number(rows[0]?.n ?? 0);
    }

    /** File a Polis-α charter (no event yet — review pending). Returns null if quarter rate-limited. */
    async fileCharter(p: { gridName: string; sponsorDid: string; purpose: string; tick: number }): Promise<{ requestId: string; typeBDid: string; eligibleTick: number } | null> {
        if (await this.alphaThisQuarter(p.gridName, p.tick) >= CHARTER_QUARTER_LIMIT) return null;
        const reqId = requestId(p.sponsorDid, p.purpose, p.tick);
        const typeBDid = prospectiveTypeBDid(p.sponsorDid, p.purpose, p.tick);
        const eligibleTick = p.tick + CHARTER_REVIEW_TICKS;
        await this.pool.query(
            `INSERT INTO type_b_registry (grid_name, request_id, ceremony, status, type_b_did, sponsor_did, purpose, filed_tick, eligible_tick)
             VALUES (?, ?, 'alpha', 'pending_review', ?, ?, ?, ?, ?)`,
            [p.gridName, reqId, typeBDid, p.sponsorDid, p.purpose, p.tick, eligibleTick],
        );
        return { requestId: reqId, typeBDid, eligibleTick };
    }

    /** Approve a charter after the ≥7-day review → issue + registry.type_b_chartered. */
    async approveCharter(p: { gridName: string; requestId: string; tick: number }): Promise<{ ok: true; typeBDid: string } | { ok: false; reason: 'not_found' | 'too_early' | 'bad_state' }> {
        type ApproveRes =
            | { ok: true; typeBDid: string; sponsorDid: string }
            | { ok: false; reason: 'not_found' | 'too_early' | 'bad_state' };
        const res = await this.withTx<ApproveRes>(async (conn) => {
            const r = await this.selectForUpdate(conn, p.gridName, p.requestId);
            if (!r || r.ceremony !== 'alpha') return { commit: false, result: { ok: false, reason: 'not_found' } };
            if (r.status !== 'pending_review') return { commit: false, result: { ok: false, reason: 'bad_state' } };
            if (p.tick < Number(r.eligible_tick)) return { commit: false, result: { ok: false, reason: 'too_early' } };
            const [upd] = await conn.query<ResultSetHeader>(
                `UPDATE type_b_registry
                    SET status = 'issued'
                  WHERE grid_name = ? AND request_id = ? AND ceremony = 'alpha' AND status = 'pending_review'`,
                [p.gridName, p.requestId],
            );
            if (upd.affectedRows !== 1) return { commit: false, result: { ok: false, reason: 'bad_state' } };
            return { commit: true, result: { ok: true, typeBDid: r.type_b_did, sponsorDid: r.sponsor_did } };
        });
        if (!res.ok) return res;
        appendRegistryTypeBChartered(this.audit, { sponsor_did_hash: sha256Hex(res.sponsorDid), tick: p.tick, type_b_did_hash: sha256Hex(res.typeBDid) });
        return { ok: true, typeBDid: res.typeBDid };
    }

    /** Active (issued) Type B count — drives the nonlinear bond. */
    async activeTypeBCount(gridName: string): Promise<number> {
        const [rows] = await this.pool.query<({ n: number } & RowDataPacket)[]>(
            `SELECT COUNT(*) AS n FROM type_b_registry WHERE grid_name = ? AND status = 'issued'`,
            [gridName],
        );
        return Number(rows[0]?.n ?? 0);
    }

    /** Post a Polis-β bond → opens the 7-day comment window + registry.sponsorship_bond_posted.
     *  Returns null if the bond is below the required nonlinear amount. */
    async postSponsorBond(p: { gridName: string; sponsorDid: string; purpose: string; bondAmount: number; activeTypeBCount: number; tick: number; lifetimeTick?: number }): Promise<{ requestId: string; typeBDid: string; eligibleTick: number } | null> {
        if (p.bondAmount < requiredBond(p.activeTypeBCount)) return null;
        const identityTick=p.lifetimeTick??p.tick;
        const reqId = requestId(p.sponsorDid, p.purpose, identityTick);
        const typeBDid = prospectiveTypeBDid(p.sponsorDid,p.purpose,identityTick);
        const eligibleTick = identityTick + SPONSOR_COMMENT_TICKS;
        if(p.lifetimeTick!==undefined){
            if(!Number.isSafeInteger(p.lifetimeTick)||p.lifetimeTick<0||!Number.isSafeInteger(p.lifetimeTick+SPONSOR_COMMENT_TICKS))return null;
            await this.withTx(async conn=>{
                await debitAccountOnConn(conn,{gridName:p.gridName,civicDid:p.sponsorDid,amountWei:BigInt(p.bondAmount),currentTick:identityTick});
                await creditTreasuryWeiOnConn(conn,{gridName:p.gridName,amountWei:BigInt(p.bondAmount),currentTick:identityTick});
                await conn.query(`INSERT INTO type_b_registry (grid_name,request_id,ceremony,status,type_b_did,sponsor_did,purpose,bond_amount,filed_tick,eligible_tick,filed_lifetime_tick,eligible_lifetime_tick) VALUES (?,?,'beta','comment_window',?,?,?,?,?,?,?,?)`,[p.gridName,reqId,typeBDid,p.sponsorDid,p.purpose,p.bondAmount,identityTick,eligibleTick,identityTick,eligibleTick]);
                return {commit:true,result:undefined};
            });
        }else await this.pool.query(
            `INSERT INTO type_b_registry (grid_name, request_id, ceremony, status, type_b_did, sponsor_did, purpose, bond_amount, filed_tick, eligible_tick)
             VALUES (?, ?, 'beta', 'comment_window', ?, ?, ?, ?, ?, ?)`,
            [p.gridName, reqId, typeBDid, p.sponsorDid, p.purpose, p.bondAmount, p.tick, eligibleTick],
        );
        appendRegistrySponsorshipBondPosted(this.audit, { bond_amount: p.bondAmount, sponsor_did_hash: sha256Hex(p.sponsorDid), tick: identityTick, type_b_did_hash: sha256Hex(typeBDid) });
        return { requestId: reqId, typeBDid, eligibleTick };
    }

    /** Finalize a sponsorship after the comment window → issue + registry.type_b_sponsored. */
    async finalizeSponsorship(p: { gridName: string; requestId: string; tick: number }): Promise<{ ok: true; typeBDid: string } | { ok: false; reason: 'not_found' | 'too_early' | 'bad_state' }> {
        type FinalizeRes =
            | { ok: true; typeBDid: string; sponsorDid: string }
            | { ok: false; reason: 'not_found' | 'too_early' | 'bad_state' };
        const res = await this.withTx<FinalizeRes>(async (conn) => {
            const r = await this.selectForUpdate(conn, p.gridName, p.requestId);
            if (!r || r.ceremony !== 'beta') return { commit: false, result: { ok: false, reason: 'not_found' } };
            if (r.status !== 'comment_window') return { commit: false, result: { ok: false, reason: 'bad_state' } };
            if (p.tick < Number(r.eligible_tick)) return { commit: false, result: { ok: false, reason: 'too_early' } };
            const [upd] = await conn.query<ResultSetHeader>(
                `UPDATE type_b_registry
                    SET status = 'issued'
                  WHERE grid_name = ? AND request_id = ? AND ceremony = 'beta' AND status = 'comment_window'`,
                [p.gridName, p.requestId],
            );
            if (upd.affectedRows !== 1) return { commit: false, result: { ok: false, reason: 'bad_state' } };
            return { commit: true, result: { ok: true, typeBDid: r.type_b_did, sponsorDid: r.sponsor_did } };
        });
        if (!res.ok) return res;
        appendRegistryTypeBSponsored(this.audit, { sponsor_did_hash: sha256Hex(res.sponsorDid), tick: p.tick, type_b_did_hash: sha256Hex(res.typeBDid) });
        return { ok: true, typeBDid: res.typeBDid };
    }

    /** Refund a Polis-β bond after 12mo, if civic minimums are met. Runs inside a single
     *  FOR UPDATE transaction; settles civic_treasury → sponsor
     *  atomically in the same transaction so double-refund and partial-state drain are impossible. */
    /** Sponsor-only prospective mature bond candidates; actual civic minimums are always rechecked during refund. */
    async ownRefundCandidates(gridName: string, sponsorDid: string, now: number) {
        const [rows] = await this.pool.query<RowDataPacket[]>(
            `SELECT r.request_id,r.type_b_did,r.bond_amount,c.issued_lifetime_tick
               FROM type_b_registry r
               JOIN nous_registrations n ON n.target_grid = BINARY r.grid_name AND n.registrant_did = BINARY r.request_id AND n.nous_did = BINARY r.type_b_did AND n.nous_type='B' AND n.status='approved'
               JOIN civic_did_registry c ON c.grid_name = BINARY r.grid_name AND c.existence_did = BINARY r.type_b_did AND c.status='active' AND c.frozen=0
               WHERE r.grid_name = BINARY ? AND r.sponsor_did = BINARY ? AND r.ceremony='beta' AND r.status='issued' AND r.bond_amount>0
                 AND c.issued_lifetime_tick IS NOT NULL AND c.issued_lifetime_tick <= ?
               ORDER BY c.issued_lifetime_tick,r.request_id LIMIT 200`, [gridName,sponsorDid,now-REFUND_ELIGIBLE_TICKS]);
        const ids = new Set<string>();
        const candidates = [];
        for (const row of rows) {
            const id = String(row.request_id);
            const issued = Number(row.issued_lifetime_tick);
            const amount = String(row.bond_amount);
            if (!/^[0-9a-f]{32}$/.test(id) || ids.has(id) || !Number.isSafeInteger(issued) || issued < 0 ||
                now-issued < REFUND_ELIGIBLE_TICKS || !/^[1-9][0-9]{0,15}$/.test(amount) || !Number.isSafeInteger(Number(amount))) throw new Error('bond_candidate_unverified');
            ids.add(id);
            candidates.push({request_id:id,type_b_did:String(row.type_b_did),amount_wei:amount,issued_lifetime_tick:issued});
        }
        return candidates;
    }

    /** Immutable own refund evidence; a slash or a historic zero bond provides no evidence. */
    async ownRefundReceipt(gridName: string, sponsorDid: string, requestId: string): Promise<BondRefundReceipt | null> {
        const [rows] = await this.pool.query<RowDataPacket[]>(`SELECT request_id,type_b_did,sponsor_did,refund_amount_wei,refund_lifetime_tick
            FROM type_b_registry WHERE grid_name = BINARY ? AND request_id = BINARY ? AND sponsor_did = BINARY ? AND ceremony='beta' AND bond_amount=0 AND refund_amount_wei IS NOT NULL AND refund_lifetime_tick IS NOT NULL`, [gridName,requestId,sponsorDid]);
        if (!rows[0]) return null;
        const row=rows[0]; const amount=String(row.refund_amount_wei); const tick=Number(row.refund_lifetime_tick);
        if (row.request_id !== requestId || row.sponsor_did !== sponsorDid || !/^[1-9][0-9]{0,15}$/.test(amount) || !Number.isSafeInteger(Number(amount)) || !Number.isSafeInteger(tick) || tick < 0) throw new Error('bond_receipt_unverified');
        return {bond_receipt_version:1,request_id:requestId,sponsor_civic_did:sponsorDid,type_b_did:String(row.type_b_did),amount_wei:amount,refund_lifetime_tick:tick,status:'bond_refunded'};
    }

    async refundBond(p: {
        gridName: string;
        requestId: string;
        tick: number;
        callerDid: string;
        callerTier: string;
        cas?: RefundCas;
    }): Promise<
        | { ok: true; amount: number; sponsorDid: string; receipt?: BondRefundReceipt }
        | { ok: false; reason: 'not_found' | 'too_early' | 'minimums_unmet' | 'eligibility_unverified' | 'bad_state' | 'not_sponsor' | 'insufficient_treasury_wei' | 'bond_binding_changed' }
    > {
        type RefundRes =
            | { ok: true; amount: number; sponsorDid: string; typeBDid: string }
            | { ok: false; reason: 'not_found' | 'too_early' | 'minimums_unmet' | 'eligibility_unverified' | 'bad_state' | 'not_sponsor' | 'insufficient_treasury_wei' | 'bond_binding_changed' };
        const fresh = (): boolean => this.verifyMinimums?.lifetimeTick === undefined || this.verifyMinimums.lifetimeTick() === p.tick;
        const stale: RefundRes = { ok: false, reason: 'eligibility_unverified' };
        const res = await this.withTx<RefundRes>(async (conn) => {
            if (p.cas && (p.callerTier !== 'civic_member' || !await bondSponsorNous(conn,p.gridName,p.callerDid,true))) {
                return { commit:false,result:{ok:false,reason:'not_sponsor'} };
            }
            const r = await this.selectForUpdate(conn, p.gridName, p.requestId);
            if (!r || r.ceremony !== 'beta') return { commit: false, result: { ok: false, reason: 'not_found' } };
            if (!p.callerDid || (p.callerTier !== 'government'
                && (p.callerTier !== 'civic_member' || r.sponsor_did !== p.callerDid))) {
                return { commit: false, result: { ok: false, reason: 'not_sponsor' } };
            }
            const bondAmount = Number(r.bond_amount);
            if (p.cas && (p.callerTier !== 'civic_member' || r.sponsor_did !== p.callerDid || r.request_id !== p.requestId || r.type_b_did !== p.cas.typeBDid || String(bondAmount) !== p.cas.amountWei)) {
                return { commit:false,result:{ok:false,reason:'bond_binding_changed'} };
            }
            if (r.status !== 'issued' || !Number.isSafeInteger(bondAmount) || bondAmount <= 0) {
                return { commit: false, result: { ok: false, reason: 'bad_state' } };
            }
            if (p.tick < Number(r.filed_tick) + REFUND_ELIGIBLE_TICKS) {
                return { commit: false, result: { ok: false, reason: 'too_early' } };
            }
            if (!fresh()) return { commit: false, result: stale };
            const evidence = await this.verifyMinimums?.({
                gridName: p.gridName, requestId: p.requestId, typeBDid: r.type_b_did,
                sponsorDid: r.sponsor_did, filedTick: Number(r.filed_tick), tick: p.tick,
            }, conn);
            if (!fresh()) return { commit: false, result: stale };
            if (evidence !== 'met') {
                return { commit: false, result: { ok: false, reason: evidence === 'too_early' ? 'too_early' : evidence === 'unmet' ? 'minimums_unmet' : 'eligibility_unverified' } };
            }
            const [upd] = await conn.query<ResultSetHeader>(
                `UPDATE type_b_registry
                    SET bond_amount = 0, refund_amount_wei = ?, refund_lifetime_tick = ?
                  WHERE grid_name = ? AND request_id = ? AND ceremony = 'beta' AND status = 'issued' AND bond_amount > 0 AND refund_amount_wei IS NULL AND refund_lifetime_tick IS NULL`,
                [String(bondAmount), p.tick, p.gridName, p.requestId],
            );
            if (upd.affectedRows !== 1) return { commit: false, result: { ok: false, reason: 'bad_state' } };
            try {
                await debitTreasuryWeiOnConn(conn, { gridName: p.gridName, amountWei: BigInt(bondAmount), currentTick: p.tick });
                await creditAccountOnConn(conn, { gridName: p.gridName, civicDid: r.sponsor_did, amountWei: BigInt(bondAmount), currentTick: p.tick });
            } catch (err) {
                if (err instanceof Error && err.message === 'insufficient_treasury_wei') {
                    return { commit: false, result: { ok: false, reason: 'insufficient_treasury_wei' } };
                }
                throw err;
            }
            return { commit: true, result: { ok: true, amount: bondAmount, sponsorDid: r.sponsor_did, typeBDid: r.type_b_did } };
        }, () => fresh() ? undefined : stale, !!p.cas);
        if (!res.ok) return res;
        appendRegistrySponsorshipBondRefunded(this.audit, { bond_amount: res.amount, sponsor_did_hash: sha256Hex(res.sponsorDid), tick: p.tick, type_b_did_hash: sha256Hex(res.typeBDid) });
        return { ok: true, amount: res.amount, sponsorDid: res.sponsorDid, ...(p.cas ? { receipt: {bond_receipt_version:1,request_id:p.requestId,sponsor_civic_did:res.sponsorDid,type_b_did:res.typeBDid,amount_wei:String(res.amount),refund_lifetime_tick:p.tick,status:'bond_refunded'} } : {}) };
    }

    /** Slash a Polis-β bond on a sybil/spam Police sanction → forfeited to civic treasury. */
    async slashBond(p: { gridName: string; requestId: string; tick: number }): Promise<{ ok: true; amount: number } | { ok: false; reason: 'not_found' | 'bad_state' }> {
        type SlashRes =
            | { ok: true; amount: number; sponsorDid: string; typeBDid: string }
            | { ok: false; reason: 'not_found' | 'bad_state' };
        const res = await this.withTx<SlashRes>(async (conn) => {
            const r = await this.selectForUpdate(conn, p.gridName, p.requestId);
            if (!r || r.ceremony !== 'beta') return { commit: false, result: { ok: false, reason: 'not_found' } };
            const bondAmount = Number(r.bond_amount);
            if (r.status !== 'issued' || !Number.isSafeInteger(bondAmount) || bondAmount <= 0) {
                return { commit: false, result: { ok: false, reason: 'bad_state' } };
            }
            const [upd] = await conn.query<ResultSetHeader>(
                `UPDATE type_b_registry
                    SET bond_amount = 0
                  WHERE grid_name = ? AND request_id = ? AND ceremony = 'beta' AND status = 'issued' AND bond_amount > 0`,
                [p.gridName, p.requestId],
            );
            if (upd.affectedRows !== 1) return { commit: false, result: { ok: false, reason: 'bad_state' } };
            return { commit: true, result: { ok: true, amount: bondAmount, sponsorDid: r.sponsor_did, typeBDid: r.type_b_did } };
        });
        if (!res.ok) return res;
        appendRegistrySponsorshipBondSlashed(this.audit, { bond_amount: res.amount, sponsor_did_hash: sha256Hex(res.sponsorDid), tick: p.tick, type_b_did_hash: sha256Hex(res.typeBDid) });
        return { ok: true, amount: res.amount };
    }

    /** Polis-γ (gated to v3.1+): a parent Nous spawns a child after the 14-day wait. Emits
     *  registry.type_b_spawned_by_parent + persists the issued child. */
    async spawnByParent(p: { gridName: string; parentDid: string; purpose: string; tick: number }): Promise<{ typeBDid: string }> {
        const reqId = requestId(p.parentDid, p.purpose, p.tick);
        const typeBDid = prospectiveTypeBDid(p.parentDid, p.purpose, p.tick);
        await this.pool.query(
            `INSERT INTO type_b_registry (grid_name, request_id, ceremony, status, type_b_did, sponsor_did, purpose, filed_tick, eligible_tick)
             VALUES (?, ?, 'gamma', 'issued', ?, ?, ?, ?, ?)`,
            [p.gridName, reqId, typeBDid, p.parentDid, p.purpose, p.tick, p.tick],
        );
        appendRegistryTypeBSpawnedByParent(this.audit, { parent_did_hash: sha256Hex(p.parentDid), tick: p.tick, type_b_did_hash: sha256Hex(typeBDid) });
        return { typeBDid };
    }
}
