/**
 * Test helper — an in-memory database for the Portal identity service (D-V3-48 Area A).
 *
 * Tables: human_users, brain_tokens, nous_registry, civic_did_registry, police_sanctions,
 * police_charges, configured_charge_evidence and portal_sanction_register. It runs ONLY the exact
 * statements the code under test issues (compared as whitespace-normalised text, written out here on purpose), so a changed
 * statement fails here instead of passing silently. Any other statement throws.
 * `failNext(re)` makes the next matching statement throw once. `getConnection()` gives a
 * connection whose transaction really rolls back: every table is restored on rollback().
 */
import type { Pool, PoolConnection } from 'mysql2/promise';

export interface CivicRow {
    grid_name: string; civic_did: string; existence_did: string; status: unknown; frozen: unknown;
    configured_police_freeze_owned?: number; presence_status?: string; last_seen_tick?: number;
}
export interface RegisterRow { existence_did: string; grid_name: string; kind: string; recorded_at: number }

export const IDENTITY_SQL = {
    human: 'SELECT 1 AS found FROM human_users WHERE grid_name = ? AND did = ? LIMIT 1',
    brain: 'SELECT 1 AS found FROM brain_tokens WHERE grid_name = ? AND brain_did = ? AND revoked = 0 LIMIT 1',
    nous: 'SELECT 1 AS found FROM nous_registry WHERE grid_name = ? AND did = ? LIMIT 1',
    civic: 'SELECT grid_name, status, frozen FROM civic_did_registry WHERE existence_did = ?',
    register: 'SELECT grid_name, kind FROM portal_sanction_register WHERE existence_did = ?',
    resolve: 'SELECT existence_did FROM civic_did_registry WHERE grid_name = ? AND civic_did = ? LIMIT 1',
    registerInsert: "INSERT INTO portal_sanction_register (existence_did, grid_name, kind, recorded_at) VALUES (?, ?, 'exile', ?) "
        + 'ON DUPLICATE KEY UPDATE existence_did = existence_did',
    // CivicDidStore (used by the stateful test)
    civicInsert: 'INSERT INTO civic_did_registry (grid_name, civic_did, existence_did, credential_json, status, issued_at_tick, existence_public_key_jwk, existence_pq_public_key_jwk) '
        + "VALUES (?, ?, ?, ?, 'active', ?, ?, ?)",
    civicFreeze: "UPDATE civic_did_registry SET frozen = 1, configured_police_freeze_owned = 0, presence_status = 'presumed_departed', last_seen_tick = ? WHERE grid_name = ? AND civic_did = ?",
    civicUnfreeze: "UPDATE civic_did_registry SET frozen = 0, presence_status = 'awake' WHERE grid_name = ? AND civic_did = ?",
    civicRevoke: "UPDATE civic_did_registry SET status='revoked', revoked_at_tick = ?, court_conviction_ref = ? WHERE grid_name = ? AND civic_did = ? AND status = 'active'",
    // PoliceStore.recordSanction — since D-POL-01 (2026-12-04) the charge is claimed first,
    // 'convicted' → 'executed' only on a legacy charge. A configured sentence must use
    // its own exact evidence receipt path, so a prospective charge also affects no row.
    sanctionInsert: 'INSERT INTO police_sanctions (sanction_id, grid_name, charge_id, accused_civic_did, sanction_type, duration_ticks, community_id, amount_wei, executed_at_tick) '
        + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    chargeExecuted: "UPDATE police_charges SET status = 'executed', resolved_at_tick = ? WHERE grid_name = ? AND charge_id = ? AND status = 'convicted' "
        + 'AND NOT EXISTS (SELECT 1 FROM configured_charge_evidence x WHERE x.grid_name=police_charges.grid_name AND x.charge_id=police_charges.charge_id)',
    legacyPoliceFreeze: "UPDATE civic_did_registry SET frozen=1,presence_status='presumed_departed',last_seen_tick=? WHERE grid_name=? AND civic_did=?",
} as const;

export interface IdentityDb {
    pool: Pool;
    humanUsers: { grid_name: string; did: string }[];
    brainTokens: { grid_name: string; brain_did: string; revoked: number }[];
    nousRegistry: { grid_name: string; did: string }[];
    civic: CivicRow[];
    register: RegisterRow[];
    sanctions: { grid_name: string; accused_civic_did: string; sanction_type: string }[];
    /** police_charges: charge_id → status. A charge not listed is created 'convicted' on first use. */
    charges: Map<string, string>;
    /** Configured charge evidence, keyed by Grid and charge id. */
    configuredCharges: Set<string>;
    /** Transactions committed / rolled back. */
    tx: { begun: number; committed: number; rolledBack: number };
    /** Every statement run, normalised. */
    statements: string[];
    failNext(re: RegExp): void;
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

export function makeIdentityDb(): IdentityDb {
    const failing: RegExp[] = [];
    const db: IdentityDb = {
        pool: undefined as never,
        humanUsers: [], brainTokens: [], nousRegistry: [], civic: [], register: [], sanctions: [],
        charges: new Map(), configuredCharges: new Set(), tx: { begun: 0, committed: 0, rolledBack: 0 },
        statements: [],
        failNext: (re) => { failing.push(re); },
    };
    const rows = (r: unknown[]): [unknown, unknown] => [r, []];
    const done = (affectedRows: number): [unknown, unknown] => [{ affectedRows }, []];

    async function query(sqlRaw: string, params: unknown[] = []): Promise<[unknown, unknown]> {
        const q = norm(sqlRaw);
        db.statements.push(q);
        const hit = failing.findIndex((re) => re.test(q));
        if (hit >= 0) { failing.splice(hit, 1); throw new Error('db down'); }
        const p = params;
        switch (q) {
            case IDENTITY_SQL.human:
                return rows(db.humanUsers.filter((r) => r.grid_name === p[0] && r.did === p[1]).slice(0, 1).map(() => ({ found: 1 })));
            case IDENTITY_SQL.brain:
                return rows(db.brainTokens.filter((r) => r.grid_name === p[0] && r.brain_did === p[1] && r.revoked === 0).slice(0, 1).map(() => ({ found: 1 })));
            case IDENTITY_SQL.nous:
                return rows(db.nousRegistry.filter((r) => r.grid_name === p[0] && r.did === p[1]).slice(0, 1).map(() => ({ found: 1 })));
            case IDENTITY_SQL.civic:
                return rows(db.civic.filter((r) => r.existence_did === p[0]).map((r) => ({ grid_name: r.grid_name, status: r.status, frozen: r.frozen })));
            case IDENTITY_SQL.register:
                return rows(db.register.filter((r) => r.existence_did === p[0]).map((r) => ({ grid_name: r.grid_name, kind: r.kind })));
            case IDENTITY_SQL.resolve:
                return rows(db.civic.filter((r) => r.grid_name === p[0] && r.civic_did === p[1]).slice(0, 1).map((r) => ({ existence_did: r.existence_did })));
            case IDENTITY_SQL.registerInsert: {
                const [did, grid, at] = p as [string, string, number];
                if (db.register.some((r) => r.existence_did === did && r.grid_name === grid)) return done(0);
                db.register.push({ existence_did: did, grid_name: grid, kind: 'exile', recorded_at: at });
                return done(1);
            }
            case IDENTITY_SQL.civicInsert: {
                const [grid, civicDid, existenceDid] = p as [string, string, string];
                if (db.civic.some((r) => r.grid_name === grid && (r.civic_did === civicDid || r.existence_did === existenceDid))) {
                    throw new Error('ER_DUP_ENTRY');
                }
                db.civic.push({ grid_name: grid, civic_did: civicDid, existence_did: existenceDid, status: 'active', frozen: 0, configured_police_freeze_owned: 0 });
                return done(1);
            }
            case IDENTITY_SQL.civicFreeze: {
                const hits = db.civic.filter((r) => r.grid_name === p[1] && r.civic_did === p[2]);
                hits.forEach((r) => {
                    r.frozen = 1;
                    r.configured_police_freeze_owned = 0;
                    r.presence_status = 'presumed_departed';
                    r.last_seen_tick = p[0] as number;
                });
                return done(hits.length);
            }
            case IDENTITY_SQL.legacyPoliceFreeze: {
                const hits = db.civic.filter((r) => r.grid_name === p[1] && r.civic_did === p[2]);
                hits.forEach((r) => {
                    r.frozen = 1;
                    r.presence_status = 'presumed_departed';
                    r.last_seen_tick = p[0] as number;
                });
                return done(hits.length);
            }
            case IDENTITY_SQL.civicUnfreeze: {
                const hits = db.civic.filter((r) => r.grid_name === p[0] && r.civic_did === p[1]);
                hits.forEach((r) => { r.frozen = 0; r.presence_status = 'awake'; });
                return done(hits.length);
            }
            case IDENTITY_SQL.civicRevoke: {
                const hits = db.civic.filter((r) => r.grid_name === p[2] && r.civic_did === p[3] && r.status === 'active');
                hits.forEach((r) => { r.status = 'revoked'; });
                return done(hits.length);
            }
            case IDENTITY_SQL.sanctionInsert:
                db.sanctions.push({ grid_name: p[1] as string, accused_civic_did: p[3] as string, sanction_type: p[4] as string });
                return done(1);
            case IDENTITY_SQL.chargeExecuted: {
                const key = `${String(p[1])} ${String(p[2])}`;
                if (db.configuredCharges.has(key) || (db.charges.get(key) ?? 'convicted') !== 'convicted') return done(0);
                db.charges.set(key, 'executed');
                return done(1);
            }
            default:
                throw new Error(`identity-db: unexpected statement: ${q}`);
        }
    }
    type Snap = Pick<IdentityDb, 'civic' | 'register' | 'sanctions' | 'charges' | 'configuredCharges'>;
    const snapshot = (): Snap => ({
        civic: db.civic.map((r) => ({ ...r })), register: db.register.map((r) => ({ ...r })),
        sanctions: db.sanctions.map((r) => ({ ...r })), charges: new Map(db.charges), configuredCharges: new Set(db.configuredCharges),
    });
    async function getConnection(): Promise<PoolConnection> {
        let snap: Snap | null = null;
        const conn = {
            query,
            beginTransaction: async () => { snap = snapshot(); db.tx.begun += 1; },
            commit: async () => { snap = null; db.tx.committed += 1; },
            rollback: async () => {
                if (snap) {
                    db.civic = snap.civic; db.register = snap.register; db.sanctions = snap.sanctions; db.charges = snap.charges; db.configuredCharges = snap.configuredCharges;
                    snap = null;
                }
                db.tx.rolledBack += 1;
            },
            release: () => undefined,
        };
        return conn as unknown as PoolConnection;
    }
    db.pool = { query, getConnection } as unknown as Pool;
    return db;
}
