/**
 * Test helper — a fake database for build jobs (operator 2026-12-01): procurement notices, bids,
 * contracts, labor escrow, the IOU ledger and the civic parcels a job builds on, over the
 * accounts-pool wei rails. One transaction snapshot covers every table, so a rollback undoes
 * the money and the rows together, as MySQL would.
 *
 * It recognises only the statements ProcurementStore issues for build jobs (matched on their
 * normalised text); anything else throws, so a changed statement fails here instead of passing.
 */
import { makeAccountsPool, type AccountsPool } from './accounts-pool.js';
import type { Pool, PoolConnection } from 'mysql2/promise';
import { parseHallDesign } from '../../src/economy/hall-design.js';
import type { ProcurementStore } from '../../src/economy/procurement-store.js';

/** A small well-formed hall design (D-MONEY-14): a build job needs one before it can be built. */
export const TEST_HALL_ITEMS = [
    { kind: 'door', pos: [-19.85, 1.1, 0], size: [0.3, 2.2, 1.2], label: 'Main door' },
    { kind: 'service_desk', pos: [0, 0.55, 0], size: [2, 1.1, 0.8], label: 'Service desk' },
];

/** The taker sends TEST_HALL_ITEMS on its contract through the real store. */
export async function sendTestDesign(store: ProcurementStore, p: { gridName: string; contractId: string; holderDid: string; currentTick: number; nowS: number }): Promise<void> {
    const d = parseHallDesign(TEST_HALL_ITEMS);
    if (!d.ok) throw new Error(d.reason);
    await store.setDesign({ ...p, designText: d.text, designSha256: d.sha256, items: d.items.length });
}

type Row = Record<string, unknown>;

export interface ProcurementDb {
    pool: Pool;
    accts: AccountsPool;
    notices: Map<string, Row>;
    /** procurement_bids (P-PROCBID-02 reads them). */
    bids: Map<string, Row>;
    contracts: Map<string, Row>;
    escrow: Map<string, Row>;
    ious: Map<string, Row>;
    parcels: Map<string, Row>;
    receipts: Map<string, Row>;
    /** Independent versioned route read and locking SQL role observations. */
    members: Map<string, Row>;
    lockedMembers: Map<string, Row | null>;
    exiledPassports: Set<string>;
    lockedExiledPassports: Set<string>;
    seedParcel(id: string): void;
    seedIou(row: { iou_id: string; creditor: string; debtor: string; amount: bigint; created_tick: number }): void;
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
const done = (affectedRows: number): [unknown, unknown] => [{ affectedRows }, []];
const rows = (r: Row[]): [unknown, unknown] => [r.map((x) => ({ ...x })), []];

export function makeProcurementDb(): ProcurementDb {
    let notices = new Map<string, Row>();
    let bids = new Map<string, Row>();
    let contracts = new Map<string, Row>();
    let escrow = new Map<string, Row>();
    let ious = new Map<string, Row>();
    let parcels = new Map<string, Row>();
    let receipts = new Map<string, Row>();
    const members = new Map<string, Row>();
    const lockedMembers = new Map<string, Row | null>();
    const exiledPassports = new Set<string>();
    const lockedExiledPassports = new Set<string>();
    let snap: Map<string, Row>[] | null = null;
    const copy = (m: Map<string, Row>) => new Map([...m].map(([k, v]) => [k, { ...v }]));

    function other(sqlRaw: string, p: unknown[]): [unknown, unknown] {
        const q = norm(sqlRaw);
        if (q === 'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ') {
            if(snap!==null) throw new Error('standing isolation after transaction start');
            return done(0);
        }
        const exileSql = 'SELECT grid_name, kind FROM portal_sanction_register WHERE existence_did = ?';
        if (q === exileSql || q === exileSql + ' FOR UPDATE') {
            const locked=q.endsWith('FOR UPDATE');
            if(locked && snap===null) throw new Error('procurement exile lock outside transaction');
            const passport=String(p[0]);
            return rows(exiledPassports.has(passport)||(locked&&lockedExiledPassports.has(passport)) ? [{grid_name:'GENESIS',kind:'exile'}] : [{grid_name:'other',kind:'exile'}]);
        }
        const roleSql = 'SELECT existence_did, status, frozen FROM civic_did_registry WHERE grid_name = BINARY ? AND civic_did = BINARY ?';
        if (q === roleSql || q === roleSql + ' FOR UPDATE') {
            const key = JSON.stringify(p);
            if (q.endsWith('FOR UPDATE') && snap === null) throw new Error('procurement role lock outside transaction');
            const member = q.endsWith('FOR UPDATE') && lockedMembers.has(key) ? lockedMembers.get(key) : members.get(key);
            return rows(member ? [member] : []);
        }
        if (q === 'INSERT INTO procurement_action_receipts (grid_name, civic_did, operation_key, receipt_json) VALUES (?, ?, ?, ?)') {
            const key = JSON.stringify(p.slice(0, 3));
            if (receipts.has(key)) throw Object.assign(new Error('duplicate receipt'), { code: 'ER_DUP_ENTRY' });
            receipts.set(key, { receipt_json: p[3] });
            return done(1);
        }
        if (q === 'SELECT receipt_json FROM procurement_action_receipts WHERE grid_name = BINARY ? AND civic_did = BINARY ? AND operation_key = BINARY ?') {
            const r = receipts.get(JSON.stringify(p));
            return rows(r ? [r] : []);
        }
        if (q === 'SELECT notice_id, title, spec, budget_wei, zone, function_type, status, deadline_tick, parcel_id FROM procurement_notices WHERE notice_id = ? AND grid_name = ? FOR UPDATE') {
            const n = notices.get(String(p[0]));
            return rows(n && n.grid_name === p[1] ? [n] : []);
        }
        if (q === 'SELECT c.status, c.design_sha256, c.returned_count, n.parcel_id FROM procurement_contracts c JOIN procurement_notices n ON n.notice_id = c.notice_id AND n.grid_name = BINARY c.grid_name WHERE c.contract_id = BINARY ? AND c.grid_name = BINARY ? AND c.winner_did = BINARY ? FOR UPDATE') {
            const c = contracts.get(String(p[0]));
            const n = c && notices.get(String(c.notice_id));
            return rows(c && n && c.grid_name === p[1] && n.grid_name === p[1] && c.winner_did === p[2] ? [{ ...c, parcel_id: n.parcel_id }] : []);
        }
        if (q === 'UPDATE procurement_contracts SET design_json = ?, design_sha256 = ?, design_at_s = ?, updated_at = ? WHERE contract_id = BINARY ? AND grid_name = BINARY ? AND winner_did = BINARY ?') {
            const c = contracts.get(String(p[4]));
            if (!c || c.grid_name !== p[5] || c.winner_did !== p[6]) return done(0);
            c.design_json = p[0]; c.design_sha256 = p[1]; c.design_at_s = p[2]; c.updated_at = p[3];
            return done(1);
        }
        if (q === "UPDATE procurement_contracts SET status = 'built', built_at_s = ?, updated_at = ? WHERE contract_id = BINARY ? AND grid_name = BINARY ? AND winner_did = BINARY ?") {
            const c = contracts.get(String(p[2]));
            if (!c || c.grid_name !== p[3] || c.winner_did !== p[4]) return done(0);
            c.status = 'built'; c.built_at_s = p[0]; c.updated_at = p[1];
            return done(1);
        }
        if (q.startsWith("UPDATE procurement_notices SET status = 'cancelled', updated_at = ? WHERE grid_name = ? AND parcel_id = ? AND status = 'open' AND deadline_tick < ?")) {
            let n = 0;
            for (const x of notices.values()) {
                if (x.grid_name === p[1] && x.parcel_id === p[2] && x.status === 'open' && Number(x.deadline_tick) < Number(p[3])) { x.status = 'cancelled'; n++; }
            }
            return done(n);
        }
        if (q.startsWith('SELECT notice_id FROM procurement_notices WHERE grid_name = ? AND polis_authorization_ref = ?')) {
            return rows([...notices.values()].filter((n) => n.grid_name === p[0] && n.polis_authorization_ref === p[1]).slice(0, 1));
        }
        if (q.startsWith('SELECT notice_id, title, spec, budget_wei, zone, function_type, status, deadline_tick, polis_authorization_ref, parcel_id FROM procurement_notices WHERE grid_name = ? AND status = ?')) {
            const cols = ['notice_id', 'title', 'spec', 'budget_wei', 'zone', 'function_type', 'status', 'deadline_tick', 'polis_authorization_ref', 'parcel_id'] as const;
            return rows([...notices.values()].filter((n) => n.grid_name === p[0] && n.status === p[1])
                .map((n) => Object.fromEntries(cols.map((c) => [c, n[c] ?? null]))));
        }
        if (q.startsWith('SELECT notice_id FROM procurement_notices WHERE grid_name = ? AND parcel_id = ?')) {
            return rows([...notices.values()].filter((n) => n.grid_name === p[0] && n.parcel_id === p[1] && (n.status === 'open' || n.status === 'awarded')));
        }
        if (q.startsWith('INSERT INTO procurement_notices')) {
            const withParcel = q.includes('parcel_id, structure_name');
            if (withParcel && q.includes("'routine', NULL, 'open'")) {   // the founding base: routine by its kind
                const [id, grid, ref, title, spec, budget, rate, zone, fn, parcel, sname, deadline] = p;
                notices.set(String(id), { notice_id: id, grid_name: grid, polis_authorization_ref: ref, title, spec, budget_wei: String(budget), rate_wei_per_hour: rate === null ? null : String(rate), zone, function_type: fn, parcel_id: parcel, structure_name: sname, importance: 'routine', important_reason: null, status: 'open', deadline_tick: deadline });
            } else if (withParcel) {
                const [id, grid, ref, title, spec, budget, rate, zone, fn, parcel, sname, importance, reason, deadline] = p;
                notices.set(String(id), { notice_id: id, grid_name: grid, polis_authorization_ref: ref, title, spec, budget_wei: String(budget), rate_wei_per_hour: rate === null ? null : String(rate), zone, function_type: fn, parcel_id: parcel, structure_name: sname, importance, important_reason: reason, status: 'open', deadline_tick: deadline });
            } else {
                const [id, grid, ref, title, spec, budget, zone, fn, deadline] = p;
                notices.set(String(id), { notice_id: id, grid_name: grid, polis_authorization_ref: ref, title, spec, budget_wei: String(budget), rate_wei_per_hour: null, zone, function_type: fn, parcel_id: null, structure_name: null, status: 'open', deadline_tick: deadline });
            }
            return done(1);
        }
        if (q.startsWith('SELECT status, budget_wei, parcel_id, deadline_tick FROM procurement_notices WHERE notice_id = ?')) {
            const n = notices.get(String(p[0]));
            return rows(n && n.grid_name === p[1] ? [n] : []);
        }
        if (q.startsWith("SELECT contract_id, notice_id FROM procurement_contracts WHERE grid_name = ? AND winner_did = ? AND status IN ('active','built')")) {
            return rows([...contracts.values()].filter((c) => c.grid_name === p[0] && c.winner_did === p[1] && (c.status === 'active' || c.status === 'built')));
        }
        // Matched exactly: the bar is "fired from ANY build job" — a narrowed statement must fail here.
        if (q === "SELECT c.contract_id FROM procurement_contracts c JOIN procurement_notices n ON n.notice_id = c.notice_id WHERE c.grid_name = ? AND c.winner_did = ? AND c.status = 'fired' AND n.parcel_id IS NOT NULL LIMIT 1") {
            return rows([...contracts.values()].filter((c) => c.grid_name === p[0] && c.winner_did === p[1] && c.status === 'fired'
                && notices.get(String(c.notice_id))?.parcel_id != null).slice(0, 1));
        }
        if (q.startsWith('INSERT INTO procurement_bids')) {
            // placeBid writes 'submitted' (params end with created_at); takeAtBudget writes 'take', 'awarded'.
            const status = q.includes("'submitted'") ? 'submitted' : 'awarded';
            bids.set(String(p[0]), { bid_id: p[0], notice_id: p[1], grid_name: p[2], bidder_did: p[3], price_wei: p[4], status,
                artifact_spec: status === 'submitted' ? p[5] : 'take', created_at: status === 'submitted' ? p[6] : p[5] });
            return done(1);
        }
        // P-PROCBID-02: placeBid's one-live-bid-per-bidder check, matched exactly.
        if (q === "SELECT bid_id FROM procurement_bids WHERE notice_id = ? AND grid_name = ? AND bidder_did = ? AND status = 'submitted' LIMIT 1") {
            return rows([...bids.values()].filter((b) => b.notice_id === p[0] && b.grid_name === p[1] && b.bidder_did === p[2] && b.status === 'submitted')
                .slice(0, 1).map((b) => ({ bid_id: b.bid_id })));
        }
        // The public notice read (getNotice + listBids), matched exactly.
        if (q === 'SELECT notice_id, title, spec, budget_wei, zone, function_type, status, deadline_tick, parcel_id FROM procurement_notices WHERE grid_name = ? AND notice_id = ?') {
            const n = notices.get(String(p[1]));
            return rows(n && n.grid_name === p[0] ? [{ notice_id: n.notice_id, title: n.title, spec: n.spec, budget_wei: n.budget_wei, zone: n.zone, function_type: n.function_type, status: n.status, deadline_tick: n.deadline_tick, parcel_id: n.parcel_id ?? null }] : []);
        }
        if (q === 'SELECT bid_id, bidder_did, price_wei, status FROM procurement_bids WHERE grid_name = ? AND notice_id = ? ORDER BY created_at ASC LIMIT 200') {
            return rows([...bids.values()].filter((b) => b.grid_name === p[0] && b.notice_id === p[1])
                .sort((x, y) => Number(x.created_at) - Number(y.created_at)).slice(0, 200)
                .map((b) => ({ bid_id: b.bid_id, bidder_did: b.bidder_did, price_wei: b.price_wei, status: b.status })));
        }
        if (q.startsWith('INSERT INTO labor_escrow')) {
            escrow.set(String(p[0]), { escrow_id: p[0], worker_did: p[3], amount_wei: String(p[4]), status: 'funded' });
            return done(1);
        }
        if (q.startsWith('INSERT INTO procurement_contracts')) {
            contracts.set(String(p[0]), { contract_id: p[0], notice_id: p[1], grid_name: p[2], winner_did: p[3], award_wei: String(p[4]), escrow_id: p[5], status: 'active', taken_at_s: p[6], built_at_s: null, paid_wei: null, inspection_note: null, created_at: p[7], updated_at: p[8], settled_count: 0,
                design_json: null, design_sha256: null, design_at_s: null, design_note: null, returned_count: 0, inspection_ts: null });
            return done(1);
        }
        if (q === "UPDATE procurement_notices SET status = 'awarded', updated_at = ? WHERE notice_id = ?") {
            const n = notices.get(String(p[1])); if (n) n.status = 'awarded';
            return done(n ? 1 : 0);
        }
        // D-MONEY-14 setDesign / markBuilt reads, matched exactly.
        if (q === 'SELECT c.status, c.winner_did, n.parcel_id FROM procurement_contracts c JOIN procurement_notices n ON n.notice_id = c.notice_id WHERE c.contract_id = ? AND c.grid_name = ?'
            || q === 'SELECT c.status, c.winner_did, c.design_sha256, n.parcel_id FROM procurement_contracts c JOIN procurement_notices n ON n.notice_id = c.notice_id WHERE c.contract_id = ? AND c.grid_name = ?') {
            const c = contracts.get(String(p[0]));
            if (!c || c.grid_name !== p[1]) return rows([]);
            return rows([{ status: c.status, winner_did: c.winner_did, design_sha256: c.design_sha256, parcel_id: notices.get(String(c.notice_id))!.parcel_id }]);
        }
        if (q === "UPDATE procurement_contracts SET design_json = ?, design_sha256 = ?, design_at_s = ?, updated_at = ? WHERE contract_id = ? AND grid_name = ? AND winner_did = ? AND status = 'active'") {
            const c = contracts.get(String(p[4]));
            if (!c || c.grid_name !== p[5] || c.winner_did !== p[6] || c.status !== 'active') return done(0);
            c.design_json = p[0]; c.design_sha256 = p[1]; c.design_at_s = p[2]; c.updated_at = p[3]; return done(1);
        }
        if (q === "UPDATE procurement_contracts c JOIN procurement_notices n ON n.notice_id = c.notice_id AND n.grid_name = BINARY c.grid_name SET c.status = 'built', c.built_at_s = ?, c.updated_at = ? WHERE c.contract_id = BINARY ? AND c.grid_name = BINARY ? AND c.winner_did = BINARY ? AND c.status = 'active' AND n.parcel_id IS NOT NULL AND c.design_sha256 = BINARY ? AND c.returned_count = 0") {
            const c = contracts.get(String(p[2]));
            const n = c && notices.get(String(c.notice_id));
            if (!c || !n || n.grid_name !== c.grid_name || n.parcel_id == null || c.grid_name !== p[3] || c.winner_did !== p[4] || c.status !== 'active' || c.design_sha256 !== p[5] || c.returned_count !== 0) return done(0);
            c.status = 'built'; c.built_at_s = p[0]; c.updated_at = p[1]; return done(1);
        }
        if (q.startsWith("UPDATE procurement_contracts SET status = 'built', built_at_s = ?")) {
            const c = contracts.get(String(p[2]));
            if (!c || c.grid_name !== p[3] || c.winner_did !== p[4] || c.status !== 'active') return done(0);
            if (q.endsWith('AND design_sha256 IS NOT NULL') && c.design_sha256 === null) return done(0);
            c.status = 'built'; c.built_at_s = p[0]; c.updated_at = p[1]; return done(1);
        }
        if (q === "UPDATE procurement_contracts SET status = 'active', built_at_s = NULL, design_note = ?, returned_count = returned_count + 1, inspection_ts = ?, updated_at = ? WHERE contract_id = ? AND grid_name = ? AND status = 'built'") {
            const c = contracts.get(String(p[3]));
            if (!c || c.grid_name !== p[4] || c.status !== 'built') return done(0);
            c.status = 'active'; c.built_at_s = null; c.design_note = p[0]; c.returned_count = Number(c.returned_count) + 1; c.inspection_ts = p[1]; c.updated_at = p[2];
            return done(1);
        }
        if (q.startsWith('SELECT c.status, c.winner_did, c.award_wei, c.escrow_id, c.built_at_s, c.taken_at_s, c.notice_id, c.design_sha256, c.returned_count, c.inspection_ts, n.parcel_id, n.structure_name, n.rate_wei_per_hour, n.importance')) {
            const c = contracts.get(String(p[0]));
            if (!c || c.grid_name !== p[1]) return rows([]);
            const n = notices.get(String(c.notice_id))!;
            return rows([{ ...c, parcel_id: n.parcel_id, structure_name: n.structure_name, rate_wei_per_hour: n.rate_wei_per_hour, importance: n.importance ?? 'routine' }]);
        }
        if (q.startsWith('SELECT n.importance FROM procurement_contracts c JOIN procurement_notices n')) {
            const c = contracts.get(String(p[0]));
            if (!c || c.grid_name !== p[1]) return rows([]);
            return rows([{ importance: notices.get(String(c.notice_id))!.importance ?? 'routine' }]);
        }
        if (q.startsWith('SELECT iou_id, creditor_civic_did, amount_wei, created_tick, reason_ref FROM civic_credit_ledger')) {
            return rows([...ious.values()].filter((i) => i.grid_name === p[0] && i.debtor_civic_did === p[1] && i.settled_tick === null)
                .map((i) => ({ ...i, amount_wei: String(i.amount_wei) })));
        }
        if (q.startsWith('UPDATE civic_credit_ledger SET settled_tick = ?, paid_tick = ? WHERE grid_name = ? AND iou_id = ? AND amount_wei = ?')) {
            const i = ious.get(String(p[3]));
            if (!i || i.grid_name !== p[2] || i.settled_tick !== null || BigInt(String(i.amount_wei)) !== BigInt(String(p[4]))) return done(0);
            i.settled_tick = p[0]; i.paid_tick = p[1]; return done(1);
        }
        if (q.startsWith('UPDATE civic_credit_ledger SET amount_wei = amount_wei - ?')) {
            const i = ious.get(String(p[2]));
            const by = BigInt(String(p[0]));
            if (!i || i.grid_name !== p[1] || i.settled_tick !== null || !(BigInt(String(i.amount_wei)) > by)) return done(0);
            i.amount_wei = BigInt(String(i.amount_wei)) - by; return done(1);
        }
        if (q.startsWith("UPDATE civic_parcels SET structure_name = ?, structure_type = 'venue'")) {
            const x = parcels.get(String(p[2]));
            if (!x || x.owner_civic_did !== null || x.structure_type !== null) return done(0);
            x.structure_name = p[0]; x.structure_type = 'venue'; x.built_at_tick = p[1]; return done(1);
        }
        if (q.startsWith("UPDATE labor_escrow SET status = 'released'")) {
            const e = escrow.get(String(p[2])); if (e) e.status = 'released';
            return done(e ? 1 : 0);
        }
        if (q.startsWith('UPDATE procurement_contracts SET status = ?, attested_tick = ?, inspection_note = ?, paid_wei = ?, verdict_by = ?, inspector_ref = ?, inspection_sig = ?, inspection_sig_pq = ?, inspection_ts = ?')) {
            const c = contracts.get(String(p[10]));
            if (!c || c.status !== 'built') return done(0);
            c.status = p[0]; c.inspection_note = p[2]; c.paid_wei = String(p[3]); c.verdict_by = p[4]; c.inspector_ref = p[5]; c.inspection_sig = p[6]; c.inspection_sig_pq = p[7]; c.inspection_ts = p[8];
            c.settled_count = Number(c.settled_count) + 1; return done(1);
        }
        if (q.startsWith('SELECT c.contract_id, c.winner_did, n.parcel_id, n.structure_name, n.title, n.spec, n.function_type, n.important_reason')) {
            return rows([...contracts.values()].filter((c) => c.grid_name === p[0] && c.status === 'built' && notices.get(String(c.notice_id))!.importance === 'important')
                .map((c) => { const n = notices.get(String(c.notice_id))!; return { contract_id: c.contract_id, winner_did: c.winner_did, parcel_id: n.parcel_id, structure_name: n.structure_name, title: n.title, spec: n.spec, function_type: n.function_type, important_reason: n.important_reason, budget_wei: n.budget_wei }; }));
        }
        if (q.startsWith('SELECT deadline_tick FROM procurement_notices WHERE notice_id = ?')) {
            const n = notices.get(String(p[0]));
            return rows(n && n.grid_name === p[1] ? [n] : []);
        }
        if (q.startsWith('UPDATE procurement_notices SET status = ?, updated_at = ? WHERE notice_id = ? AND grid_name = ?')) {
            const n = notices.get(String(p[2])); if (n) n.status = p[0];
            return done(n ? 1 : 0);
        }
        // The Polis paths (bid, award, settle) read these rows; for build jobs they must refuse.
        if (q.startsWith('SELECT status, deadline_tick, parcel_id FROM procurement_notices WHERE notice_id = ?')
            || q.startsWith('SELECT status, budget_wei, parcel_id FROM procurement_notices WHERE notice_id = ? AND grid_name = ? FOR UPDATE')) {
            const n = notices.get(String(p[0]));
            return rows(n && n.grid_name === p[1] ? [n] : []);
        }
        if (q.startsWith('SELECT status, winner_did, award_wei, escrow_id, (SELECT n.parcel_id')) {
            const c = contracts.get(String(p[0]));
            if (!c || c.grid_name !== p[1]) return rows([]);
            return rows([{ ...c, parcel_id: notices.get(String(c.notice_id))!.parcel_id }]);
        }
        // listMine, matched exactly: the caller's rows only, its live job first, then newest first.
        if (q === "SELECT c.contract_id, c.notice_id, n.title, n.parcel_id, c.status, c.award_wei, c.paid_wei, c.taken_at_s, c.built_at_s, c.inspection_note, c.design_sha256, c.design_at_s, c.design_note, c.returned_count FROM procurement_contracts c JOIN procurement_notices n ON n.notice_id = c.notice_id WHERE c.grid_name = ? AND c.winner_did = ? ORDER BY (c.status IN ('active','built')) DESC, c.created_at DESC, c.contract_id DESC LIMIT 200") {
            const live = (c: Row) => (c.status === 'active' || c.status === 'built' ? 1 : 0);
            return rows([...contracts.values()].filter((c) => c.grid_name === p[0] && c.winner_did === p[1])
                .sort((x, y) => live(y) - live(x) || Number(y.created_at) - Number(x.created_at) || (String(y.contract_id) < String(x.contract_id) ? -1 : String(y.contract_id) > String(x.contract_id) ? 1 : 0))
                .slice(0, 200)
                .map((c) => { const n = notices.get(String(c.notice_id))!; return { contract_id: c.contract_id, notice_id: c.notice_id, title: n.title, parcel_id: n.parcel_id, status: c.status, award_wei: c.award_wei, paid_wei: c.paid_wei ?? null, taken_at_s: c.taken_at_s, built_at_s: c.built_at_s, inspection_note: c.inspection_note ?? null,
                    design_sha256: c.design_sha256 ?? null, design_at_s: c.design_at_s ?? null, design_note: c.design_note ?? null, returned_count: c.returned_count ?? 0 }; }));
        }
        // listBuilt (D-MONEY-14: with the design), matched exactly; oldest change first.
        if (q === "SELECT c.contract_id, c.notice_id, n.parcel_id, n.structure_name, n.title, n.spec, n.importance, n.important_reason, c.updated_at, c.design_json, c.design_sha256 FROM procurement_contracts c JOIN procurement_notices n ON n.notice_id = c.notice_id WHERE c.grid_name = ? AND c.status = 'built' ORDER BY c.updated_at ASC LIMIT 200") {
            return rows([...contracts.values()].filter((c) => c.grid_name === p[0] && c.status === 'built')
                .sort((x, y) => Number(x.updated_at) - Number(y.updated_at)).slice(0, 200)
                .map((c) => { const n = notices.get(String(c.notice_id))!; return { contract_id: c.contract_id, notice_id: c.notice_id, parcel_id: n.parcel_id, structure_name: n.structure_name, title: n.title, spec: n.spec, importance: n.importance ?? 'routine', important_reason: n.important_reason ?? null, updated_at: c.updated_at, design_json: c.design_json ?? null, design_sha256: c.design_sha256 ?? null }; }));
        }
        if (q.startsWith('SELECT c.contract_id, n.parcel_id, n.structure_name, CASE c.status')) {
            return rows([...contracts.values()].filter((c) => c.grid_name === p[0] && (c.status === 'settled' || c.status === 'fired'))
                .map((c) => { const n = notices.get(String(c.notice_id))!; return { contract_id: c.contract_id, parcel_id: n.parcel_id, structure_name: n.structure_name, verdict: c.status === 'settled' ? 'pass' : 'fail', inspection_note: c.inspection_note, paid_wei: c.paid_wei }; }));
        }
        throw new Error(`procurement-db: unexpected statement: ${q}`);
    }

    const accts = makeAccountsPool({ otherQuery: other });
    const inner = accts.pool as unknown as { query: Pool['query']; getConnection: () => Promise<PoolConnection> };
    const pool = {
        query: inner.query,
        execute: inner.query,
        getConnection: async () => {
            const conn = await inner.getConnection();
            return {
                query: conn.query,
                execute: conn.query,
                beginTransaction: async () => {
                    snap = [copy(notices), copy(bids), copy(contracts), copy(escrow), copy(ious), copy(parcels), copy(receipts)];
                    await conn.beginTransaction();
                },
                commit: async () => { snap = null; await conn.commit(); },
                rollback: async () => {
                    if (snap) {
                        [notices, bids, contracts, escrow, ious, parcels, receipts] = snap;
                        db.notices = notices; db.bids = bids; db.contracts = contracts; db.escrow = escrow; db.ious = ious; db.parcels = parcels; db.receipts = receipts;
                        snap = null;
                    }
                    await conn.rollback();
                },
                release: () => {},
            } as unknown as PoolConnection;
        },
    } as unknown as Pool;

    const db: ProcurementDb = {
        pool, accts, notices, bids, contracts, escrow, ious, parcels, receipts, members, lockedMembers, exiledPassports, lockedExiledPassports,
        seedParcel(id) { parcels.set(id, { parcel_id: id, owner_civic_did: null, structure_type: null, structure_name: null }); },
        seedIou(r) {
            ious.set(r.iou_id, { iou_id: r.iou_id, grid_name: 'genesis', creditor_civic_did: r.creditor, debtor_civic_did: r.debtor, amount_wei: r.amount, reason_ref: 'test', created_tick: r.created_tick, settled_tick: null, paid_tick: null });
        },
    };
    return db;
}
