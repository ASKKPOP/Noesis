/**
 * Test helper — a fake database for the Police pipeline (D-POL-01, 2026-12-04): officers,
 * complaints, investigations, marketplace disputes (with their escrow parties), charges,
 * sanctions, laws and the Portal sanction register.
 *
 * It recognises only the statements PoliceStore and recordSanctionOnRegister issue (matched on
 * their normalised text); anything else throws, so a changed statement fails here instead of
 * passing. Each statement runs to completion at the moment it is awaited, like a row-locked
 * statement in MySQL. A transaction keeps an undo log of its own writes, so a rollback undoes
 * only that transaction's writes and never another transaction's committed ones.
 */
import type { Pool } from 'mysql2/promise';

type Row = Record<string, unknown>;
const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
const done = (affectedRows: number): [unknown, unknown] => [{ affectedRows }, []];
const rows = (r: Row[]): [unknown, unknown] => [r.map((x) => ({ ...x })), []];

export interface PoliceDb {
    pool: Pool;
    officers: Map<string, Row>;        // key grid|did
    complaints: Map<string, Row>;
    investigations: Map<string, Row>;
    disputes: Map<string, Row>;        // dispute row + buyer/seller from its escrow
    charges: Map<string, Row>;
    sanctions: Map<string, Row>;
    laws: Map<string, Row>;
    register: Map<string, Row>;        // key existence|grid
    existence: Map<string, string>;    // civicDid → existenceDid
    seedLaw(lawId: string, status?: 'active' | 'repealed', grid?: string): void;
    seedOfficer(did: string, grid?: string): void;
    seedComplaint(row: { complaint_id: string; accused: string; status?: string; grid?: string }): void;
    seedInvestigation(row: { investigation_id: string; source_type: string; source_ref: string; status?: string; grid?: string }): void;
    seedDispute(row: { dispute_id: string; buyer: string; seller: string; complainant_hash: string; status?: string; grid?: string }): void;
    seedCharge(row: { charge_id: string; accused: string; sanction: string; status: string; investigation_id?: string; grid?: string }): void;
}

export function makePoliceDb(): PoliceDb {
    const officers = new Map<string, Row>();
    const complaints = new Map<string, Row>();
    const investigations = new Map<string, Row>();
    const disputes = new Map<string, Row>();
    const charges = new Map<string, Row>();
    const sanctions = new Map<string, Row>();
    const laws = new Map<string, Row>();
    const register = new Map<string, Row>();
    const existence = new Map<string, string>();

    /** Run one statement. `undo` collects the inverse of every write when inside a transaction. */
    function run(sqlRaw: string, p: unknown[], undo: (() => void)[] | null): [unknown, unknown] {
        const q = norm(sqlRaw);
        const setRow = (m: Map<string, Row>, k: string, v: Row) => {
            const before = m.get(k);
            m.set(k, v);
            undo?.push(() => { if (before) m.set(k, before); else m.delete(k); });
        };
        const patch = (m: Map<string, Row>, k: string, ch: Row) => {
            const before = m.get(k)!;
            m.set(k, { ...before, ...ch });
            undo?.push(() => m.set(k, before));
        };

        // ── officers ───────────────────────────────────────────────────────────────────────
        if (q === "SELECT officer_civic_did FROM police_officers WHERE grid_name = ? AND officer_civic_did = ? AND status = 'active' LIMIT 1") {
            const o = officers.get(`${p[0]}|${p[1]}`);
            return rows(o && o.status === 'active' ? [{ officer_civic_did: o.officer_civic_did }] : []);
        }
        if (q === "UPDATE police_officers SET status = 'active', law_id = ?, appointed_at_tick = ?, removed_at_tick = NULL, removed_by_law_id = NULL WHERE grid_name = ? AND officer_civic_did = ? AND status = 'removed'") {
            const k = `${p[2]}|${p[3]}`; const o = officers.get(k);
            if (!o || o.status !== 'removed') return done(0);
            patch(officers, k, { status: 'active', law_id: p[0], appointed_at_tick: p[1], removed_at_tick: null, removed_by_law_id: null });
            return done(1);
        }
        if (q === "INSERT IGNORE INTO police_officers (grid_name, officer_civic_did, status, law_id, appointed_at_tick) VALUES (?, ?, 'active', ?, ?)") {
            const k = `${p[0]}|${p[1]}`;
            if (officers.has(k)) return done(0);
            setRow(officers, k, { grid_name: p[0], officer_civic_did: p[1], status: 'active', law_id: p[2], appointed_at_tick: p[3], removed_at_tick: null, removed_by_law_id: null });
            return done(1);
        }
        if (q === "UPDATE police_officers SET status = 'removed', removed_at_tick = ?, removed_by_law_id = ? WHERE grid_name = ? AND officer_civic_did = ? AND status = 'active'") {
            const k = `${p[2]}|${p[3]}`; const o = officers.get(k);
            if (!o || o.status !== 'active') return done(0);
            patch(officers, k, { status: 'removed', removed_at_tick: p[0], removed_by_law_id: p[1] });
            return done(1);
        }
        if (q === "SELECT officer_civic_did, law_id, appointed_at_tick FROM police_officers WHERE grid_name = ? AND status = 'active' ORDER BY appointed_at_tick, officer_civic_did") {
            return rows([...officers.values()].filter((o) => o.grid_name === p[0] && o.status === 'active')
                .sort((a, b) => Number(a.appointed_at_tick) - Number(b.appointed_at_tick) || String(a.officer_civic_did).localeCompare(String(b.officer_civic_did)))
                .map((o) => ({ officer_civic_did: o.officer_civic_did, law_id: o.law_id, appointed_at_tick: o.appointed_at_tick })));
        }
        if (q === "SELECT law_id FROM gov_laws WHERE grid_name = ? AND law_id = ? AND status = 'active' LIMIT 1") {
            const l = laws.get(String(p[1]));
            return rows(l && l.grid_name === p[0] && l.status === 'active' ? [{ law_id: l.law_id }] : []);
        }

        // ── complaints / investigations / disputes ─────────────────────────────────────────
        if (q.startsWith('INSERT INTO police_complaints')) {
            setRow(complaints, String(p[0]), { complaint_id: p[0], grid_name: p[1], complainant_civic_did: p[2], accused_civic_did: p[3], cited_law_id: p[4], status: 'filed', filed_at_tick: p[6] });
            return done(1);
        }
        if (q === 'SELECT complaint_id, accused_civic_did, cited_law_id, status, filed_at_tick FROM police_complaints WHERE grid_name = ? AND complaint_id = ? LIMIT 1') {
            const c = complaints.get(String(p[1]));
            return rows(c && c.grid_name === p[0] ? [c] : []);
        }
        if (q === "INSERT INTO police_investigations (investigation_id, grid_name, source_type, source_ref, status, opened_at_tick) VALUES (?, ?, ?, ?, 'open', ?)") {
            setRow(investigations, String(p[0]), { investigation_id: p[0], grid_name: p[1], source_type: p[2], source_ref: p[3], status: 'open', opened_at_tick: p[4] });
            return done(1);
        }
        if (q === "UPDATE police_complaints SET status = 'investigating' WHERE grid_name = ? AND complaint_id = ? AND status = 'filed'") {
            const c = complaints.get(String(p[1]));
            if (!c || c.grid_name !== p[0] || c.status !== 'filed') return done(0);
            patch(complaints, String(p[1]), { status: 'investigating' });
            return done(1);
        }
        if (q === 'SELECT investigation_id, source_type, source_ref, status FROM police_investigations WHERE grid_name = ? AND investigation_id = ? LIMIT 1') {
            const i = investigations.get(String(p[1]));
            return rows(i && i.grid_name === p[0] ? [i] : []);
        }
        if (q === 'SELECT d.dispute_status, d.complainant_civic_did_hash, e.buyer_civic_did, e.seller_civic_did FROM marketplace_disputes d JOIN marketplace_escrow e ON e.listing_id = d.listing_id AND e.grid_name = d.grid_name WHERE d.grid_name = ? AND d.dispute_id = ? LIMIT 1') {
            const d = disputes.get(String(p[1]));
            return rows(d && d.grid_name === p[0] ? [{ dispute_status: d.dispute_status, complainant_civic_did_hash: d.complainant_civic_did_hash, buyer_civic_did: d.buyer_civic_did, seller_civic_did: d.seller_civic_did }] : []);
        }

        // ── charges / sanctions / register ─────────────────────────────────────────────────
        if (q.startsWith('INSERT INTO police_charges')) {
            setRow(charges, String(p[0]), { charge_id: p[0], grid_name: p[1], investigation_id: p[2], accused_civic_did: p[3], alleged_law_id: p[4], recommended_sanction: p[6], status: 'filed', gov_session_id: null });
            return done(1);
        }
        if (q === 'SELECT charge_id, investigation_id, accused_civic_did, alleged_law_id, recommended_sanction, status, gov_session_id FROM police_charges WHERE grid_name = ? AND charge_id = ? LIMIT 1') {
            const c = charges.get(String(p[1]));
            return rows(c && c.grid_name === p[0] ? [c] : []);
        }
        if (q === "UPDATE police_charges SET status = ?, gov_session_id = ?, resolved_at_tick = ? WHERE grid_name = ? AND charge_id = ? AND status = 'filed'") {
            const c = charges.get(String(p[4]));
            if (!c || c.grid_name !== p[3] || c.status !== 'filed') return done(0);
            patch(charges, String(p[4]), { status: p[0], gov_session_id: p[1] });
            return done(1);
        }
        if (q === "UPDATE police_charges SET status = 'executed', resolved_at_tick = ? WHERE grid_name = ? AND charge_id = ? AND status = 'convicted'") {
            const c = charges.get(String(p[2]));
            if (!c || c.grid_name !== p[1] || c.status !== 'convicted') return done(0);
            patch(charges, String(p[2]), { status: 'executed' });
            return done(1);
        }
        if (q.startsWith('INSERT INTO police_sanctions')) {
            setRow(sanctions, String(p[0]), { sanction_id: p[0], grid_name: p[1], charge_id: p[2], accused_civic_did: p[3], sanction_type: p[4] });
            return done(1);
        }
        if (q === 'SELECT existence_did FROM civic_did_registry WHERE grid_name = ? AND civic_did = ? LIMIT 1') {
            const e = existence.get(String(p[1]));
            return rows(e ? [{ existence_did: e }] : []);
        }
        if (q.startsWith('INSERT INTO portal_sanction_register')) {
            const k = `${p[0]}|${p[1]}`;
            if (!register.has(k)) setRow(register, k, { existence_did: p[0], grid_name: p[1], kind: 'exile' });
            return done(1);
        }
        throw new Error(`police-db: unrecognised statement: ${q}`);
    }

    // Each statement waits one macrotask first (a real database has latency), so concurrent
    // requests interleave between statements, as two requests racing on one charge do in MySQL.
    const later = () => new Promise<void>((r) => setImmediate(r));
    const pool = {
        query: async (sql: string, params: unknown[] = []) => { await later(); return run(sql, params, null); },
        getConnection: async () => {
            let undo: (() => void)[] | null = null;
            return {
                beginTransaction: async () => { undo = []; },
                query: async (sql: string, params: unknown[] = []) => { await later(); return run(sql, params, undo); },
                commit: async () => { undo = null; },
                rollback: async () => { if (undo) for (const f of undo.reverse()) f(); undo = null; },
                release: () => {},
            };
        },
    } as unknown as Pool;

    return {
        pool, officers, complaints, investigations, disputes, charges, sanctions, laws, register, existence,
        seedLaw: (lawId, status = 'active', grid = 'genesis') => { laws.set(lawId, { law_id: lawId, grid_name: grid, status }); },
        seedOfficer: (did, grid = 'genesis') => { officers.set(`${grid}|${did}`, { grid_name: grid, officer_civic_did: did, status: 'active', law_id: 'seed', appointed_at_tick: 0 }); },
        seedComplaint: ({ complaint_id, accused, status = 'filed', grid = 'genesis' }) => {
            complaints.set(complaint_id, { complaint_id, grid_name: grid, accused_civic_did: accused, cited_law_id: 'x', status, filed_at_tick: 0 });
        },
        seedInvestigation: ({ investigation_id, source_type, source_ref, status = 'open', grid = 'genesis' }) => {
            investigations.set(investigation_id, { investigation_id, grid_name: grid, source_type, source_ref, status });
        },
        seedDispute: ({ dispute_id, buyer, seller, complainant_hash, status = 'pending_police', grid = 'genesis' }) => {
            disputes.set(dispute_id, { dispute_id, grid_name: grid, dispute_status: status, complainant_civic_did_hash: complainant_hash, buyer_civic_did: buyer, seller_civic_did: seller });
        },
        seedCharge: ({ charge_id, accused, sanction, status, investigation_id = '00000000-0000-4000-8000-000000000000', grid = 'genesis' }) => {
            charges.set(charge_id, { charge_id, grid_name: grid, investigation_id, accused_civic_did: accused, alleged_law_id: 'x', recommended_sanction: sanction, status, gov_session_id: null });
        },
    };
}
