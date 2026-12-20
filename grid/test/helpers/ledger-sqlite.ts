/**
 * Test helper — a mysql2-shaped Pool over one in-memory SQLite database that holds every table a
 * money flow writes, so the real stores run their real SQL against real rows, in real transactions
 * (BEGIN / COMMIT / ROLLBACK). Used by the whole-Grid total-supply test (P-SUPPLY-01..03).
 *
 * The stores speak MySQL. Four rewrites make that SQL run on SQLite: `FOR UPDATE` is dropped (one
 * connection, steps run one at a time), `INSERT IGNORE` → `INSERT OR IGNORE`, `ON DUPLICATE KEY
 * UPDATE` → `ON CONFLICT DO UPDATE SET`, `VALUES(col)` → `excluded.col`. Integers come back as
 * bigint. SQLite integers are 64-bit, so a test keeps every total below 2^63 (MySQL holds
 * DECIMAL(65,0)).
 *
 * Faults: `failNext({ at: k })` makes the k-th statement run inside the next transaction throw;
 * `failNext('commit')` makes its commit throw. The store's own catch then rolls back. Beginning a
 * transaction while one is still open throws: a store that leaves one open is a bug.
 */
import Database from 'better-sqlite3';
import type { Pool, PoolConnection } from 'mysql2/promise';

export const LEDGER_DDL = `
CREATE TABLE nous_accounts (grid_name TEXT NOT NULL, civic_did TEXT NOT NULL, balance_wei INTEGER NOT NULL DEFAULT 0,
  session_cap_wei INTEGER NOT NULL DEFAULT 0, session_expiry INTEGER NOT NULL DEFAULT 0, created_at INTEGER, updated_at INTEGER,
  PRIMARY KEY (grid_name, civic_did));
CREATE TABLE civic_treasury (grid_name TEXT PRIMARY KEY, balance_wei INTEGER NOT NULL DEFAULT 0, last_updated_tick INTEGER NOT NULL DEFAULT 0);
CREATE TABLE type_b_treasury (grid_name TEXT NOT NULL, type_b_did TEXT NOT NULL, bios_balance INTEGER NOT NULL DEFAULT 0,
  runway_months INTEGER NOT NULL DEFAULT 12, status TEXT NOT NULL DEFAULT 'active', endowed_tick INTEGER NOT NULL,
  PRIMARY KEY (grid_name, type_b_did));
CREATE TABLE account_endowments (endowment_id TEXT PRIMARY KEY, grid_name TEXT NOT NULL, civic_did TEXT NOT NULL,
  amount_wei INTEGER NOT NULL, source TEXT NOT NULL DEFAULT 'model_first', reason TEXT, operator_did TEXT,
  endowed_tick INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE labor_escrow (escrow_id TEXT PRIMARY KEY, grid_name TEXT NOT NULL, payer_did TEXT NOT NULL, worker_did TEXT NOT NULL,
  amount_wei INTEGER NOT NULL, fee_wei INTEGER NOT NULL DEFAULT 0, ref TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'funded',
  attestation_ref TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE marketplace_listings (listing_id TEXT PRIMARY KEY, grid_name TEXT NOT NULL, seller_civic_did TEXT NOT NULL,
  seller_business_did TEXT NOT NULL, title TEXT, description TEXT, price_wei INTEGER NOT NULL, category TEXT,
  status TEXT NOT NULL DEFAULT 'active', created_at_tick INTEGER, expires_at_tick INTEGER);
CREATE TABLE marketplace_bids (bid_id TEXT PRIMARY KEY, listing_id TEXT NOT NULL, grid_name TEXT NOT NULL, bidder_civic_did TEXT NOT NULL,
  offer_price_wei INTEGER NOT NULL, bid_message TEXT, status TEXT NOT NULL DEFAULT 'pending', placed_at_tick INTEGER);
CREATE TABLE marketplace_escrow (escrow_id TEXT PRIMARY KEY, listing_id TEXT NOT NULL, bid_id TEXT NOT NULL, grid_name TEXT NOT NULL,
  buyer_civic_did TEXT NOT NULL, seller_civic_did TEXT NOT NULL, amount_wei INTEGER NOT NULL, escrow_status TEXT NOT NULL DEFAULT 'held',
  buyer_confirmed INTEGER NOT NULL DEFAULT 0, seller_confirmed INTEGER NOT NULL DEFAULT 0, accepted_at_tick INTEGER NOT NULL,
  settled_at_tick INTEGER);
CREATE TABLE marketplace_disputes (dispute_id TEXT PRIMARY KEY, listing_id TEXT NOT NULL, grid_name TEXT NOT NULL,
  complainant_civic_did_hash TEXT NOT NULL, dispute_status TEXT NOT NULL, created_at_tick INTEGER NOT NULL);
CREATE TABLE police_investigations (investigation_id TEXT PRIMARY KEY, grid_name TEXT NOT NULL, source_type TEXT NOT NULL,
  source_ref TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', opened_at_tick INTEGER NOT NULL, closed_at_tick INTEGER);
CREATE TABLE procurement_notices (notice_id TEXT PRIMARY KEY, grid_name TEXT NOT NULL, polis_authorization_ref TEXT NOT NULL,
  title TEXT, spec TEXT, budget_wei INTEGER NOT NULL, rate_wei_per_hour INTEGER, zone TEXT, function_type TEXT, parcel_id TEXT,
  structure_name TEXT, importance TEXT NOT NULL DEFAULT 'routine', important_reason TEXT, status TEXT NOT NULL DEFAULT 'open',
  deadline_tick INTEGER NOT NULL, created_at INTEGER, updated_at INTEGER);
CREATE TABLE procurement_bids (bid_id TEXT PRIMARY KEY, notice_id TEXT NOT NULL, grid_name TEXT NOT NULL, bidder_did TEXT NOT NULL,
  price_wei INTEGER NOT NULL, artifact_spec TEXT, status TEXT NOT NULL DEFAULT 'submitted', created_at INTEGER);
CREATE TABLE procurement_contracts (contract_id TEXT PRIMARY KEY, notice_id TEXT NOT NULL, grid_name TEXT NOT NULL, winner_did TEXT NOT NULL,
  award_wei INTEGER NOT NULL, escrow_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', attested_tick INTEGER,
  taken_at_s INTEGER, built_at_s INTEGER, design_json TEXT, design_sha256 TEXT, design_at_s INTEGER, design_note TEXT,
  returned_count INTEGER NOT NULL DEFAULT 0, inspection_ts INTEGER, inspection_note TEXT, paid_wei INTEGER, verdict_by TEXT,
  inspector_ref TEXT, inspection_sig TEXT, inspection_sig_pq TEXT, created_at INTEGER, updated_at INTEGER);
CREATE TABLE civic_credit_ledger (iou_id TEXT NOT NULL, grid_name TEXT NOT NULL, creditor_civic_did TEXT NOT NULL,
  debtor_civic_did TEXT NOT NULL, amount_wei INTEGER NOT NULL, reason_ref TEXT, created_tick INTEGER NOT NULL,
  settled_tick INTEGER, paid_tick INTEGER, paid_amount_wei INTEGER, PRIMARY KEY (grid_name, iou_id));
CREATE TABLE civic_cowork_agreements (agreement_id TEXT NOT NULL, grid_name TEXT NOT NULL, parcel_id TEXT NOT NULL,
  host_civic_did TEXT NOT NULL, worker_civic_did TEXT, scope_ref TEXT NOT NULL, settlement_amount_wei INTEGER NOT NULL,
  term_ticks INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'posted', created_tick INTEGER NOT NULL, completed_tick INTEGER,
  PRIMARY KEY (grid_name, agreement_id));
CREATE TABLE civic_parcels (parcel_id TEXT PRIMARY KEY, owner_civic_did TEXT, structure_type TEXT, structure_name TEXT,
  visibility TEXT, built_at_tick INTEGER);
CREATE TABLE civic_labor_credit (grid_name TEXT NOT NULL, civic_did TEXT NOT NULL, credit_balance INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER, updated_at INTEGER, PRIMARY KEY (grid_name, civic_did));
CREATE TABLE civic_dues (due_id TEXT PRIMARY KEY, grid_name TEXT NOT NULL, civic_did TEXT NOT NULL, period TEXT NOT NULL,
  amount_wei INTEGER NOT NULL, amount_credit INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'assessed', paid_in TEXT,
  due_tick INTEGER NOT NULL, created_at INTEGER, updated_at INTEGER, UNIQUE (grid_name, civic_did, period));
CREATE TABLE grid_config (grid_name TEXT NOT NULL, config_key TEXT NOT NULL, config_value TEXT, PRIMARY KEY (grid_name, config_key));
`;

const TABLES = [...LEDGER_DDL.matchAll(/CREATE TABLE (\w+)/g)].map((m) => m[1]!);

export type Fault = { at: number } | 'commit' | null;

export interface LedgerDb {
    readonly db: Database.Database;
    readonly pool: Pool;
    /** Make the next transaction fail at its k-th statement, or at its commit. */
    failNext(f: Fault): void;
    /** True when the armed fault went off (it is cleared then). */
    faultFired(): boolean;
    /** Empty every table (a fresh Grid) without building a new database. */
    reset(): void;
}

/** MySQL → SQLite for the statements the money stores issue. */
export function toSqlite(sql: string): string {
    return sql
        .replace(/\bFOR UPDATE\b/gi, '')
        .replace(/\bINSERT IGNORE INTO\b/gi, 'INSERT OR IGNORE INTO')
        .replace(/\bON DUPLICATE KEY UPDATE\b/gi, 'ON CONFLICT DO UPDATE SET')
        .replace(/\bVALUES\((\w+)\)/g, 'excluded.$1');
}

export function makeLedgerDb(): LedgerDb {
    const db = new Database(':memory:');
    db.defaultSafeIntegers(true);
    db.exec(LEDGER_DDL);
    const stmts = new Map<string, Database.Statement>();
    let fault: Fault = null;
    let fired = false;
    let txStatements = 0;

    function run(sql: string, params: unknown[] = []): [unknown, unknown] {
        if (db.inTransaction && fault !== null && fault !== 'commit') {
            txStatements += 1;
            if (txStatements === fault.at) { fault = null; fired = true; throw new Error('injected_fault'); }
        }
        let stmt = stmts.get(sql);
        if (!stmt) { stmt = db.prepare(toSqlite(sql)); stmts.set(sql, stmt); }
        const values = params.map((v) => (typeof v === 'boolean' ? (v ? 1 : 0) : v === undefined ? null : v));
        if (stmt.reader) return [stmt.all(...values), []];
        const r = stmt.run(...values);
        return [{ affectedRows: Number(r.changes), insertId: Number(r.lastInsertRowid) }, []];
    }

    const conn = {
        async beginTransaction() {
            if (db.inTransaction) throw new Error('nested_transaction: a transaction was left open');
            db.exec('BEGIN');
            txStatements = 0;
        },
        async commit() {
            if (fault === 'commit') { fault = null; fired = true; throw new Error('injected_fault'); }
            db.exec('COMMIT');
        },
        async rollback() { if (db.inTransaction) db.exec('ROLLBACK'); },
        async query(sql: string, params?: unknown[]) { return run(sql, params); },
        release() { /* one shared connection */ },
    } as unknown as PoolConnection;
    const pool = {
        async query(sql: string, params?: unknown[]) { return run(sql, params); },
        async getConnection() { return conn; },
    } as unknown as Pool;

    return {
        db,
        pool,
        failNext(f) { fault = f; fired = false; txStatements = 0; },
        faultFired() { const f = fired; fired = false; return f; },
        reset() {
            if (db.inTransaction) db.exec('ROLLBACK');
            fault = null; fired = false;
            for (const t of TABLES) db.exec(`DELETE FROM ${t}`);
        },
    };
}
