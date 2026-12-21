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
    // D-POL-03 court
    cases: Map<string, Row>;
    jurors: Map<string, Row>;          // key case|did
    appeals: Map<string, Row>;
    citizens: Map<string, Row>;        // civic_did → {grid_name, status, frozen}
    seedCitizen(did: string, opts?: { frozen?: boolean; status?: string; grid?: string; existenceDid?: string }): void;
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
    const cases = new Map<string, Row>();
    const jurors = new Map<string, Row>();
    const appeals = new Map<string, Row>();
    const citizens = new Map<string, Row>();
    const policeReceipts = new Map<string, Row>();
    const CASE_KEYS = ['case_id', 'grid_name', 'kind', 'subject_id', 'charge_id', 'status', 'jury_target', 'nonce_commit', 'draw_nonce',
        'chain_head', 'pool_json', 'vote_deadline', 'outcome', 'votes_cast', 'votes_for', 'opened_tick', 'decided_tick'];
    const caseOut = (c: Row) => Object.fromEntries(CASE_KEYS.map((k) => [k, c[k] ?? null]));
    const CASE_SELECT = 'SELECT case_id, grid_name, kind, subject_id, charge_id, status, jury_target, nonce_commit, draw_nonce, chain_head, pool_json, vote_deadline, outcome, votes_cast, votes_for, opened_tick, decided_tick FROM court_cases';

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

        if(q==='SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')return done(0);
        if(q.startsWith('SELECT grid_name, kind FROM portal_sanction_register WHERE existence_did = ?'))return rows([...register.values()].filter(r=>r.existence_did===p[0]));
        // Versioned Police projections use the same persistent fixture rows and transactional undo.
        if (q.startsWith('SELECT o.law_id,o.appointed_at_tick,c.existence_did FROM police_officers o JOIN civic_did_registry c')) {
            const o=officers.get(`${p[0]}|${p[1]}`); const c=citizens.get(String(p[1]));
            return rows(o?.status==='active'&&c?.grid_name===p[0]&&c.status==='active'&&!c.frozen?[{law_id:o.law_id,appointed_at_tick:o.appointed_at_tick,existence_did:c.existence_did}]:[]);
        }
        if (q.startsWith('SELECT charge_id id FROM police_charges')) return rows([...charges.values()].filter(c=>c.grid_name===p[0]&&c.status==='convicted'&&c.recommended_sanction!=='fine').map(c=>({id:c.charge_id})));
        if (q.startsWith('SELECT complaint_id id FROM police_complaints')) return rows([...complaints.values()].filter(c=>c.grid_name===p[0]&&c.status==='filed').map(c=>({id:c.complaint_id})));
        if (q.startsWith('SELECT d.dispute_id id FROM marketplace_disputes')) return rows([...disputes.values()].filter(d=>d.grid_name===p[0]&&d.dispute_status==='pending_police'&&[...investigations.values()].some(i=>i.grid_name===p[0]&&i.source_ref===d.dispute_id&&i.status==='pending')).map(d=>({id:d.dispute_id})));
        if(q.startsWith("SELECT investigation_id FROM police_investigations WHERE grid_name=? AND source_type='complaint' AND source_ref=?")) return rows([...investigations.values()].filter(i=>i.grid_name===p[0]&&i.source_type==='complaint'&&i.source_ref===p[1]));
        if(q.startsWith('SELECT sanction_id FROM police_sanctions WHERE grid_name=? AND charge_id=?')) return rows([...sanctions.values()].filter(s=>s.grid_name===p[0]&&s.charge_id===p[1]));
        if (q.startsWith('SELECT accused_civic_did,cited_law_id,evidence_chain_hash,complainant_civic_did,status FROM police_complaints')) {
            const c=complaints.get(String(p[1])); return rows(c&&c.grid_name===p[0]?[c]:[]);
        }
        if (q.startsWith('SELECT d.dispute_status,d.complainant_civic_did_hash,e.buyer_civic_did,e.seller_civic_did,e.escrow_status')) {
            const d=disputes.get(String(p[1])); return rows(d&&d.grid_name===p[0]?[{...d,escrow_status:d.escrow_status??'frozen'}]:[]);
        }
        if (q.startsWith("SELECT investigation_id,status FROM police_investigations WHERE grid_name=? AND source_type='marketplace_dispute' AND source_ref=?")) {
            return rows([...investigations.values()].filter(i=>i.grid_name===p[0]&&i.source_type==='marketplace_dispute'&&i.source_ref===p[1]));
        }
        if (q.startsWith('SELECT q.accused_civic_did,q.recommended_sanction,q.investigation_id,q.alleged_law_id,q.evidence_summary_hash')) {
            const c=charges.get(String(p[1])); const jury=cases.get(String(c?.gov_session_id));
            return rows(c?.grid_name===p[0]&&c.status==='convicted'&&jury?.grid_name===p[0]&&jury.subject_id===p[1]&&jury.charge_id===p[1]&&jury.kind==='trial'&&jury.status==='decided'&&jury.outcome==='convicted'?[{...c,case_id:jury.case_id,votes_cast:jury.votes_cast,votes_for:jury.votes_for,decided_tick:jury.decided_tick}]:[]);
        }
        if (q === "UPDATE police_charges SET status='executed',resolved_at_tick=? WHERE grid_name=? AND charge_id=?") {
            const c=charges.get(String(p[2])); if(!c||c.grid_name!==p[1])return done(0);patch(charges,String(p[2]),{status:'executed',resolved_at_tick:p[0]});return done(1);
        }
        if (q === "UPDATE police_complaints SET status='investigating' WHERE grid_name=? AND complaint_id=?") {
            const c=complaints.get(String(p[1]));if(!c||c.grid_name!==p[0])return done(0);patch(complaints,String(p[1]),{status:'investigating'});return done(1);
        }
        if (q === "INSERT INTO police_investigations (investigation_id,grid_name,source_type,source_ref,status,opened_at_tick) VALUES (?,?,'complaint',?,'open',?)") {
            setRow(investigations,String(p[0]),{investigation_id:p[0],grid_name:p[1],source_type:'complaint',source_ref:p[2],status:'open',opened_at_tick:p[3]});return done(1);
        }
        if (q.startsWith('INSERT INTO police_action_receipts')) {
            const key=`${p[0]}|${p[1]}|${p[2]}`;
            if (policeReceipts.has(key)) throw Object.assign(new Error('duplicate'),{code:'ER_DUP_ENTRY'});
            setRow(policeReceipts,key,{receipt_json:p[3]});return done(1);
        }
        if(q.startsWith('SELECT receipt_json FROM police_action_receipts')){const r=policeReceipts.get(`${p[0]}|${p[1]}|${p[2]}`);return rows(r?[r]:[]);}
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

        if (q === "SELECT dispute_status FROM marketplace_disputes WHERE grid_name=? AND dispute_id=? FOR UPDATE") {
            const d = disputes.get(String(p[1]));
            return rows(d && d.grid_name === p[0] ? [d] : []);
        }
        if (q === "SELECT investigation_id,status FROM police_investigations WHERE grid_name=? AND source_type='marketplace_dispute' AND source_ref=? FOR UPDATE") {
            return rows([...investigations.values()].filter(i=>i.grid_name===p[0]&&i.source_type==='marketplace_dispute'&&i.source_ref===p[1]));
        }
        if (q === "UPDATE police_investigations SET status='open',opened_at_tick=? WHERE investigation_id=? AND grid_name=?") {
            const i=investigations.get(String(p[1]));
            if (!i||i.grid_name!==p[2]) return done(0);
            patch(investigations,String(p[1]),{status:'open',opened_at_tick:p[0]});
            return done(1);
        }
        if (q === "UPDATE civic_did_registry SET frozen=1,presence_status='presumed_departed',last_seen_tick=? WHERE grid_name=? AND civic_did=?") {
            const c=citizens.get(String(p[2]));
            if (!c||c.grid_name!==p[1]) return done(0);
            patch(citizens,String(p[2]),{frozen:true,presence_status:'presumed_departed',last_seen_tick:p[0]});
            return done(1);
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
        if (q === "UPDATE police_complaints SET status = 'charged' WHERE grid_name = ? AND complaint_id = ?") {
            const c = complaints.get(String(p[1]));
            if (!c || c.grid_name !== p[0]) return done(0);
            patch(complaints, String(p[1]), { status: 'charged' });
            return done(1);
        }
        if (q === "UPDATE police_investigations SET status = 'closed', closed_at_tick = ? WHERE grid_name = ? AND investigation_id = ? AND status = 'open'") {
            const i = investigations.get(String(p[2]));
            if (!i || i.grid_name !== p[1] || i.status !== 'open') return done(0);
            patch(investigations, String(p[2]), { status: 'closed', closed_at_tick: p[0] });
            return done(1);
        }
        if (q === 'SELECT source_type, source_ref FROM police_investigations WHERE grid_name = ? AND investigation_id = ? LIMIT 1') {
            const i = investigations.get(String(p[1]));
            return rows(i && i.grid_name === p[0] ? [{ source_type: i.source_type, source_ref: i.source_ref }] : []);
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
        if (q === "UPDATE police_charges SET status = 'executed', resolved_at_tick = ? WHERE grid_name = ? AND charge_id = ? AND status = 'convicted' AND NOT EXISTS (SELECT 1 FROM configured_charge_evidence x WHERE x.grid_name=police_charges.grid_name AND x.charge_id=police_charges.charge_id)") {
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
        // ── D-POL-03 court ─────────────────────────────────────────────────────────────────
        if (q === "INSERT IGNORE INTO court_cases (case_id, grid_name, kind, subject_id, charge_id, status, jury_target, opened_tick) VALUES (?, ?, ?, ?, ?, 'jury_pending', ?, ?)") {
            if ([...cases.values()].some((c) => c.grid_name === p[1] && c.kind === p[2] && c.subject_id === p[3])) return done(0);
            setRow(cases, String(p[0]), { case_id: p[0], grid_name: p[1], kind: p[2], subject_id: p[3], charge_id: p[4], status: 'jury_pending', jury_target: p[5], opened_tick: p[6] });
            return done(1);
        }
        if (q === `${CASE_SELECT} WHERE grid_name = ? AND case_id = ? LIMIT 1`
            || q === `${CASE_SELECT} WHERE grid_name = ? AND case_id = ? LIMIT 1 FOR UPDATE`) {
            const c = cases.get(String(p[1]));
            return rows(c && c.grid_name === p[0] ? [caseOut(c)] : []);
        }
        if (q.includes('FOR UPDATE')) {
            if(q.startsWith('SELECT o.law_id,o.appointed_at_tick,c.existence_did FROM police_officers')) return `officer|${params[0]}|${params[1]}`;
            if(q.startsWith('SELECT accused_civic_did,cited_law_id')) return `complaint|${params[0]}|${params[1]}`;
            if(q.startsWith('SELECT d.dispute_status,d.complainant_civic_did_hash')||q.startsWith('SELECT dispute_status FROM marketplace_disputes')) return `dispute|${params[0]}|${params[1]}`;
            if(q.startsWith('SELECT q.accused_civic_did,q.recommended_sanction')) return `charge|${params[0]}|${params[1]}`;
        }
        if(q.startsWith("UPDATE police_charges SET status = 'executed'")) return `charge|${params[1]}|${params[2]}`;
        if(q.startsWith("UPDATE police_complaints SET status = 'investigating'")) return `complaint|${params[0]}|${params[1]}`;
        if (q === 'SELECT status, vote_deadline FROM court_cases WHERE grid_name = ? AND case_id = ? AND NOT EXISTS (SELECT 1 FROM configured_charge_evidence x WHERE x.grid_name=court_cases.grid_name AND x.charge_id=court_cases.charge_id) LIMIT 1 FOR UPDATE') {
            const c = cases.get(String(p[1]));
            return rows(c && c.grid_name === p[0] ? [{ status: c.status, vote_deadline: c.vote_deadline ?? null }] : []);
        }
        if (q === `${CASE_SELECT} WHERE grid_name = ? AND kind = ? AND subject_id = ? LIMIT 1`) {
            return rows([...cases.values()].filter((c) => c.grid_name === p[0] && c.kind === p[1] && c.subject_id === p[2]).slice(0, 1).map(caseOut));
        }
        if (q === `${CASE_SELECT} WHERE grid_name = ? AND status = ? ORDER BY opened_tick, case_id LIMIT 200`) {
            return rows([...cases.values()].filter((c) => c.grid_name === p[0] && c.status === p[1])
                .sort((a, b) => Number(a.opened_tick) - Number(b.opened_tick) || String(a.case_id).localeCompare(String(b.case_id))).map(caseOut));
        }
        if (q.startsWith('SELECT c.case_id, c.kind, c.status, c.outcome, c.vote_deadline') && q.endsWith("WHERE c.grid_name = ? AND (c.status <> 'decided' OR c.decided_tick > ?) ORDER BY (c.status = 'decided'), c.decided_tick DESC, c.opened_tick, c.case_id LIMIT 200")) {
            return rows([...cases.values()].filter((c) => c.grid_name === p[0] && (c.status !== 'decided' || Number(c.decided_tick) > Number(p[1])))
                .sort((a, b) => Number(a.status === 'decided') - Number(b.status === 'decided') || Number(b.decided_tick ?? 0) - Number(a.decided_tick ?? 0)
                    || Number(a.opened_tick) - Number(b.opened_tick) || String(a.case_id).localeCompare(String(b.case_id)))
                .slice(0, 200)
                .map((c) => {
                    const js = [...jurors.values()].filter((j) => j.case_id === c.case_id);
                    return { case_id: c.case_id, kind: c.kind, status: c.status, outcome: c.outcome ?? null, vote_deadline: c.vote_deadline ?? null,
                        opened_tick: c.opened_tick, decided_tick: c.decided_tick ?? null, jury_size: js.length, votes_cast: js.filter((j) => (j.vote ?? null) !== null).length };
                }));
        }
        if (q === 'SELECT case_id, juror_civic_did, vote, voted_tick FROM court_jurors WHERE case_id = ? ORDER BY juror_civic_did'
            || q === 'SELECT case_id, juror_civic_did, vote, voted_tick FROM court_jurors WHERE case_id = ? ORDER BY juror_civic_did FOR UPDATE') {
            return rows([...jurors.values()].filter((j) => j.case_id === p[0])
                .sort((a, b) => String(a.juror_civic_did).localeCompare(String(b.juror_civic_did)))
                .map((j) => ({ case_id: j.case_id, juror_civic_did: j.juror_civic_did, vote: j.vote ?? null, voted_tick: j.voted_tick ?? null })));
        }
        if (q === 'SELECT vote FROM court_jurors WHERE case_id = ? AND juror_civic_did = ? LIMIT 1') {
            const j = jurors.get(`${p[0]}|${p[1]}`);
            return rows(j ? [{ vote: j.vote ?? null }] : []);
        }
        if (q === "SELECT civic_did FROM civic_did_registry WHERE grid_name = ? AND status = 'active' AND frozen = 0 AND civic_did NOT LIKE 'did:civic:noesis:human:%' ORDER BY civic_did") {
            return rows([...citizens.entries()].filter(([d, c]) => c.grid_name === p[0] && c.status === 'active' && !c.frozen && !d.startsWith('did:civic:noesis:human:'))
                .map(([d]) => d).sort().map((d) => ({ civic_did: d })));
        }
        if (q === "SELECT officer_civic_did FROM police_officers WHERE grid_name = ? AND status = 'active'") {
            return rows([...officers.values()].filter((o) => o.grid_name === p[0] && o.status === 'active').map((o) => ({ officer_civic_did: o.officer_civic_did })));
        }
        if (q === 'SELECT c.accused_civic_did, i.source_type, i.source_ref FROM police_charges c LEFT JOIN police_investigations i ON i.investigation_id = c.investigation_id AND i.grid_name = c.grid_name WHERE c.grid_name = ? AND c.charge_id = ? LIMIT 1') {
            const c = charges.get(String(p[1]));
            if (!c || c.grid_name !== p[0]) return rows([]);
            const i = investigations.get(String(c.investigation_id));
            const ok = i && i.grid_name === c.grid_name;
            return rows([{ accused_civic_did: c.accused_civic_did, source_type: ok ? i.source_type : null, source_ref: ok ? i.source_ref : null }]);
        }
        if (q === 'SELECT complainant_civic_did FROM police_complaints WHERE grid_name = ? AND complaint_id = ? LIMIT 1') {
            const c = complaints.get(String(p[1]));
            return rows(c && c.grid_name === p[0] ? [{ complainant_civic_did: c.complainant_civic_did ?? null }] : []);
        }
        if (q === 'SELECT e.buyer_civic_did, e.seller_civic_did FROM marketplace_disputes d JOIN marketplace_escrow e ON e.listing_id = d.listing_id AND e.grid_name = d.grid_name WHERE d.grid_name = ? AND d.dispute_id = ? LIMIT 1') {
            const d = disputes.get(String(p[1]));
            return rows(d && d.grid_name === p[0] ? [{ buyer_civic_did: d.buyer_civic_did, seller_civic_did: d.seller_civic_did }] : []);
        }
        if (q === "UPDATE court_cases SET status = 'voting', nonce_commit = ?, draw_nonce = ?, chain_head = ?, pool_json = ?, vote_deadline = ? WHERE case_id = ? AND status = 'jury_pending'") {
            const c = cases.get(String(p[5]));
            if (!c || c.status !== 'jury_pending') return done(0);
            patch(cases, String(p[5]), { status: 'voting', nonce_commit: p[0], draw_nonce: p[1], chain_head: p[2], pool_json: p[3], vote_deadline: p[4] });
            return done(1);
        }
        if (q === 'INSERT INTO court_jurors (case_id, juror_civic_did) VALUES (?, ?)') {
            const k = `${p[0]}|${p[1]}`;
            if (jurors.has(k)) throw new Error('police-db: duplicate juror');
            setRow(jurors, k, { case_id: p[0], juror_civic_did: p[1], vote: null, voted_tick: null });
            return done(1);
        }
        if (q === "UPDATE court_jurors j JOIN court_cases c ON c.case_id = j.case_id SET j.vote = ?, j.voted_tick = ? WHERE c.grid_name = ? AND j.case_id = ? AND j.juror_civic_did = ? AND j.vote IS NULL AND c.status = 'voting' AND (c.vote_deadline IS NULL OR ? < c.vote_deadline)") {
            const k = `${p[3]}|${p[4]}`; const j = jurors.get(k); const c = cases.get(String(p[3]));
            const deadline = c?.vote_deadline;
            const beforeDeadline = deadline === null || deadline === undefined || Number(p[5]) < Number(deadline);
            if (!j || j.vote !== null || !c || c.grid_name !== p[2] || c.status !== 'voting' || !beforeDeadline) return done(0);
            patch(jurors, k, { vote: p[0], voted_tick: p[1] });
            return done(1);
        }
        if (q === "UPDATE court_cases SET status = 'decided', outcome = ?, votes_cast = ?, votes_for = ?, decided_tick = ? WHERE case_id = ? AND grid_name = ? AND status = 'voting'") {
            const c = cases.get(String(p[4]));
            if (!c || c.grid_name !== p[5] || c.status !== 'voting') return done(0);
            patch(cases, String(p[4]), { status: 'decided', outcome: p[0], votes_cast: p[1], votes_for: p[2], decided_tick: p[3] });
            return done(1);
        }
        if (q === "UPDATE police_appeals SET status = ?, resolved_at_tick = ? WHERE grid_name = ? AND appeal_id = ? AND status = 'pending'") {
            const a = appeals.get(String(p[3]));
            if (!a || a.grid_name !== p[2] || a.status !== 'pending') return done(0);
            patch(appeals, String(p[3]), { status: p[0] });
            return done(1);
        }
        if (q.startsWith('SELECT c.case_id, c.grid_name, c.kind') && q.includes('FROM court_cases c JOIN court_jurors j ON j.case_id = c.case_id WHERE c.grid_name = ? AND j.juror_civic_did = ?')) {
            return rows([...cases.values()].filter((c) => c.grid_name === p[0] && c.status === 'voting'
                && jurors.get(`${c.case_id}|${p[1]}`)?.vote === null)
                .sort((a, b) => Number(a.vote_deadline) - Number(b.vote_deadline) || String(a.case_id).localeCompare(String(b.case_id))).map(caseOut));
        }
        if (q === 'SELECT accused_civic_did, alleged_law_id, recommended_sanction, evidence_summary_hash FROM police_charges WHERE grid_name = ? AND charge_id = ? LIMIT 1') {
            const c = charges.get(String(p[1]));
            return rows(c && c.grid_name === p[0] ? [{ accused_civic_did: c.accused_civic_did, alleged_law_id: c.alleged_law_id, recommended_sanction: c.recommended_sanction, evidence_summary_hash: 'e'.repeat(64) }] : []);
        }
        if (q === 'SELECT s.sanction_type, s.accused_civic_did FROM police_appeals a JOIN police_sanctions s ON s.sanction_id = a.sanction_id AND s.grid_name = a.grid_name WHERE a.grid_name = ? AND a.appeal_id = ? LIMIT 1') {
            const a = appeals.get(String(p[1]));
            const sn = a ? sanctions.get(String(a.sanction_id)) : undefined;
            return rows(a && sn && a.grid_name === p[0] ? [{ sanction_type: sn.sanction_type, accused_civic_did: sn.accused_civic_did }] : []);
        }
        if (q === "SELECT j.juror_civic_did FROM court_jurors j JOIN court_cases c ON c.case_id = j.case_id WHERE c.grid_name = ? AND c.kind = 'trial' AND c.charge_id = ?") {
            const trial = [...cases.values()].filter((c) => c.grid_name === p[0] && c.kind === 'trial' && c.charge_id === p[1]).map((c) => c.case_id);
            return rows([...jurors.values()].filter((j) => trial.includes(j.case_id)).map((j) => ({ juror_civic_did: j.juror_civic_did })));
        }
        // P-COURT-07: an overturned exile comes off the register (CourtStore.decide → liftExileFromRegister)
        if (q === 'SELECT s.sanction_id, s.sanction_type, s.accused_civic_did, s.amount_wei, f.sanction_id AS configured_freeze FROM police_appeals a JOIN police_sanctions s ON s.sanction_id = a.sanction_id AND s.grid_name = a.grid_name LEFT JOIN configured_freeze_sentences f ON f.grid_name=s.grid_name AND f.sanction_id=s.sanction_id WHERE a.grid_name = ? AND a.appeal_id = ? LIMIT 1') {
            const a = appeals.get(String(p[1]));
            const sn = a ? sanctions.get(String(a.sanction_id)) : undefined;
            return rows(a && sn && a.grid_name === p[0] ? [{ sanction_id: sn.sanction_id, sanction_type: sn.sanction_type, accused_civic_did: sn.accused_civic_did }] : []);
        }
        if (q === "SELECT s.sanction_id FROM police_sanctions s LEFT JOIN police_appeals a ON a.sanction_id = s.sanction_id AND a.grid_name = s.grid_name WHERE s.grid_name = ? AND s.sanction_type = 'exile' AND s.accused_civic_did IN (?, ?) AND s.sanction_id <> ? AND (a.status IS NULL OR a.status <> 'overturned') FOR UPDATE") {
            return rows([...sanctions.values()].filter((sn) => {
                if (sn.grid_name !== p[0] || sn.sanction_type !== 'exile' || (sn.accused_civic_did !== p[1] && sn.accused_civic_did !== p[2]) || sn.sanction_id === p[3]) return false;
                const a = [...appeals.values()].find((x) => x.sanction_id === sn.sanction_id && x.grid_name === sn.grid_name);
                return !a || a.status !== 'overturned';
            }).map((sn) => ({ sanction_id: sn.sanction_id })));
        }
        // P-COURT-12: an overturned freeze is lifted in decide()'s transaction (CourtStore → liftFreezeFromRegistry)
        if (q === "SELECT s.sanction_id FROM police_sanctions s LEFT JOIN police_appeals a ON a.sanction_id = s.sanction_id AND a.grid_name = s.grid_name WHERE s.grid_name = ? AND s.sanction_type = 'freeze' AND s.accused_civic_did = ? AND s.sanction_id <> ? AND (a.status IS NULL OR a.status <> 'overturned') FOR UPDATE") {
            return rows([...sanctions.values()].filter((sn) => {
                if (sn.grid_name !== p[0] || sn.sanction_type !== 'freeze' || sn.accused_civic_did !== p[1] || sn.sanction_id === p[2]) return false;
                const a = [...appeals.values()].find((x) => x.sanction_id === sn.sanction_id && x.grid_name === sn.grid_name);
                return !a || a.status !== 'overturned';
            }).map((sn) => ({ sanction_id: sn.sanction_id })));
        }
        if (q === "UPDATE civic_did_registry SET frozen = 0, presence_status = 'awake' WHERE grid_name = ? AND civic_did = ?") {
            const c = citizens.get(String(p[1]));
            if (!c || c.grid_name !== p[0]) return done(0);
            patch(citizens, String(p[1]), { frozen: false, presence_status: 'awake' });
            return done(1);
        }
        if (q === 'DELETE FROM portal_sanction_register WHERE existence_did = ? AND grid_name = ?') {
            const k = `${p[0]}|${p[1]}`;
            if (!register.has(k)) return done(0);
            const before = register.get(k)!;
            register.delete(k);
            undo?.push(() => register.set(k, before));
            return done(1);
        }
        // appeals (PoliceStore)
        if (q === "INSERT INTO police_appeals (appeal_id, grid_name, sanction_id, appellant_civic_did, grounds, status, filed_at_tick) VALUES (?, ?, ?, ?, ?, 'pending', ?)") {
            if ([...appeals.values()].some((a) => a.sanction_id === p[2])) throw new Error('police-db: duplicate appeal for sanction');
            setRow(appeals, String(p[0]), { appeal_id: p[0], grid_name: p[1], sanction_id: p[2], appellant_civic_did: p[3], status: 'pending' });
            return done(1);
        }
        if (q === 'SELECT sanction_id, charge_id, accused_civic_did, sanction_type FROM police_sanctions WHERE grid_name = ? AND sanction_id = ? LIMIT 1') {
            const sn = sanctions.get(String(p[1]));
            return rows(sn && sn.grid_name === p[0] ? [{ sanction_id: sn.sanction_id, charge_id: sn.charge_id, accused_civic_did: sn.accused_civic_did, sanction_type: sn.sanction_type }] : []);
        }
        // Legacy fixtures contain neither prospective configured charge evidence nor timed freezes.
        if (q.startsWith('SELECT source_json FROM configured_charge_evidence') || q.startsWith('SELECT sanction_id,accused_civic_did FROM configured_freeze_sentences')) return rows([]);
        throw new Error(`police-db: unrecognised statement: ${q}`);
    }

    // Each statement waits one macrotask first (a real database has latency), so concurrent
    // requests interleave between statements, as two requests racing on one charge do in MySQL.
    // `FOR UPDATE` on `court_cases` acquires a per-case exclusive row lock held until commit/rollback.
    const later = () => new Promise<void>((r) => setImmediate(r));
    const caseLockTails = new Map<string, Promise<void>>();
    async function acquireCaseLock(caseId: string): Promise<() => void> {
        const prev = caseLockTails.get(caseId) ?? Promise.resolve();
        let release!: () => void;
        const next = new Promise<void>((r) => { release = r; });
        const tail = prev.then(() => next);
        caseLockTails.set(caseId, tail);
        await prev;
        return () => {
            release();
            if (caseLockTails.get(caseId) === tail) caseLockTails.delete(caseId);
        };
    }
    function caseLockKey(sqlRaw: string, params: unknown[]): string | null {
        const q = norm(sqlRaw);
        if (q.includes('FOR UPDATE')) {
            if(q.startsWith('SELECT o.law_id,o.appointed_at_tick,c.existence_did FROM police_officers')) return `officer|${params[0]}|${params[1]}`;
            if(q.startsWith('SELECT accused_civic_did,cited_law_id')) return `complaint|${params[0]}|${params[1]}`;
            if(q.startsWith('SELECT d.dispute_status,d.complainant_civic_did_hash')||q.startsWith('SELECT dispute_status FROM marketplace_disputes')) return `dispute|${params[0]}|${params[1]}`;
            if(q.startsWith('SELECT q.accused_civic_did,q.recommended_sanction')) return `charge|${params[0]}|${params[1]}`;
        }
        if(q.startsWith("UPDATE police_charges SET status = 'executed'")) return `charge|${params[1]}|${params[2]}`;
        if(q.startsWith("UPDATE police_complaints SET status = 'investigating'")) return `complaint|${params[0]}|${params[1]}`;
        if (q === 'SELECT status, vote_deadline FROM court_cases WHERE grid_name = ? AND case_id = ? AND NOT EXISTS (SELECT 1 FROM configured_charge_evidence x WHERE x.grid_name=court_cases.grid_name AND x.charge_id=court_cases.charge_id) LIMIT 1 FOR UPDATE'
            || q === `${CASE_SELECT} WHERE grid_name = ? AND case_id = ? LIMIT 1 FOR UPDATE`) {
            return String(params[1]);
        }
        return null;
    }
    const pool = {
        query: async (sql: string, params: unknown[] = []) => { await later(); return run(sql, params, null); },
        getConnection: async () => {
            let undo: (() => void)[] | null = null;
            const heldLocks = new Map<string, () => void>();
            const releaseLocks = () => {
                for (const rel of heldLocks.values()) rel();
                heldLocks.clear();
            };
            return {
                beginTransaction: async () => { undo = []; },
                query: async (sql: string, params: unknown[] = []) => {
                    await later();
                    if (undo !== null) {
                        const lk = caseLockKey(sql, params);
                        if (lk !== null && !heldLocks.has(lk)) {
                            heldLocks.set(lk, await acquireCaseLock(lk));
                        }
                    }
                    return run(sql, params, undo);
                },
                commit: async () => { undo = null; releaseLocks(); },
                rollback: async () => { if (undo) for (const f of undo.reverse()) f(); undo = null; releaseLocks(); },
                release: () => { releaseLocks(); },
            };
        },
    } as unknown as Pool;

    return {
        pool, officers, complaints, investigations, disputes, charges, sanctions, laws, register, existence,
        cases, jurors, appeals, citizens,
        seedCitizen: (did, { frozen = false, status = 'active', grid = 'genesis', existenceDid = 'did:noesis:nous:'+did.split(':').at(-1) } = {}) => { citizens.set(did, { grid_name: grid, status, frozen, existence_did:existenceDid }); },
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
