/**
 * Test helper — a mysql2-shaped Pool over an in-memory SQLite database, so a route's real SQL runs
 * against real rows. Only `query(sql, params)` is provided; it answers `[rows, []]` like mysql2.
 * `OVERSIGHT_DDL` holds SQLite versions of the tables the Grid Manager oversight API reads; the
 * columns MySQL compares under its default case-insensitive collation are declared COLLATE NOCASE.
 */
import Database from 'better-sqlite3';
import type { Pool } from 'mysql2/promise';

export const OVERSIGHT_DDL = `
CREATE TABLE audit_trail (grid_name TEXT NOT NULL, id INTEGER NOT NULL, event_type TEXT NOT NULL COLLATE NOCASE,
  actor_did TEXT NOT NULL COLLATE NOCASE, target_did TEXT, payload TEXT NOT NULL, prev_hash TEXT NOT NULL, event_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL, PRIMARY KEY (grid_name, id));
CREATE INDEX idx_event_type ON audit_trail (grid_name, event_type);
CREATE INDEX idx_actor ON audit_trail (grid_name, actor_did);
CREATE INDEX idx_time ON audit_trail (grid_name, created_at);
CREATE TABLE civic_did_registry (grid_name TEXT, civic_did TEXT, existence_did TEXT, credential_json TEXT, status TEXT,
  issued_at_tick INTEGER, revoked_at_tick INTEGER);
CREATE TABLE business_did_registry (grid_name TEXT, business_did TEXT, civic_did TEXT, business_name TEXT, category TEXT,
  credential_json TEXT, status TEXT, issued_at_tick INTEGER, dissolved_at_tick INTEGER);
CREATE TABLE nous_registrations (request_id TEXT, nous_type TEXT, registrant_did TEXT, nous_did TEXT, target_grid TEXT, status TEXT, filed_tick INTEGER, reason_code TEXT);
CREATE TABLE nous_sponsors (grid_name TEXT, human_did TEXT, nous_did TEXT, created_at INTEGER, UNIQUE (grid_name, nous_did));
CREATE TABLE support_tickets (id TEXT, human_did TEXT, subject TEXT, message TEXT, status TEXT);
CREATE TABLE civic_dues (due_id TEXT, grid_name TEXT, civic_did TEXT, period TEXT, amount_wei INTEGER, status TEXT);
CREATE TABLE immigration_passes (pass_id TEXT, existence_did TEXT, grid_name TEXT, issued_at INTEGER, expires_at INTEGER,
  revoked_at INTEGER, basis TEXT, token_hash TEXT);
CREATE TABLE brain_tokens (grid_name TEXT, brain_did TEXT, public_key_jwk TEXT, pq_public_key_jwk TEXT, pq_rebind_kid TEXT,
  kem_public_key_jwk TEXT, issued_at INTEGER, expires_at INTEGER, revoked INTEGER, revoked_at_tick INTEGER, operator_did TEXT);
CREATE TABLE brain_first_key_allowances (grid_name TEXT, brain_did TEXT, key_x TEXT, pq_kid TEXT);
CREATE TABLE portal_sanction_register (existence_did TEXT, grid_name TEXT, kind TEXT, recorded_at INTEGER);
CREATE TABLE procurement_notices (notice_id TEXT, grid_name TEXT, polis_authorization_ref TEXT, title TEXT, spec TEXT,
  budget_wei INTEGER, zone TEXT, function_type TEXT, parcel_id TEXT, structure_name TEXT, importance TEXT DEFAULT 'routine',
  important_reason TEXT, status TEXT, deadline_tick INTEGER);
CREATE TABLE procurement_contracts (contract_id TEXT, notice_id TEXT, grid_name TEXT, winner_did TEXT, award_wei INTEGER,
  status TEXT, attested_tick INTEGER, created_at INTEGER, updated_at INTEGER, design_json TEXT, design_sha256 TEXT);
CREATE TABLE civic_treasury (grid_name TEXT, balance_wei INTEGER, last_updated_tick INTEGER);
CREATE TABLE grid_config (grid_name TEXT, config_key TEXT, config_value TEXT);
CREATE TABLE police_officers (grid_name TEXT, officer_civic_did TEXT, law_id TEXT, appointed_at_tick INTEGER, status TEXT);
`;

export interface SqlitePool {
    readonly db: Database.Database;
    readonly pool: Pool;
    /** Every SQL string the pool ran, in order. */
    readonly ran: string[];
}

export function sqlitePool(ddl: string = OVERSIGHT_DDL): SqlitePool {
    const db = new Database(':memory:');
    db.exec(ddl);
    const ran: string[] = [];
    const pool = {
        async query(sql: string, params: unknown[] = []) {
            ran.push(sql);
            const stmt = db.prepare(sql);
            const values = params.map((v) => (typeof v === 'boolean' ? (v ? 1 : 0) : v === undefined ? null : v));
            return stmt.reader ? [stmt.all(...values), []] : [stmt.run(...values), []];
        },
    } as unknown as Pool;
    return { db, pool, ran };
}
