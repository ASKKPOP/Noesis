/**
 * The Grid Manager oversight API (D-SITE-03): one reader per Grid domain. Each reads the store the
 * Grid's own routes read and returns only what an operator may see: no email, no password, no key
 * material, no plaintext proposal or bill body, a person's existence DID only as its SHA-256.
 *
 * A domain whose store is not wired answers `available: false` with no items; nothing is invented.
 * Lists from MySQL read at most ROW_CAP rows, newest first, then filter (q) and page in one place
 * (`listPart`); a list cut at the cap says `truncated: true`. The audit trail is the exception: it is
 * filtered and paged in SQL on its indexes (see auditSql).
 */
import { createHash } from 'node:crypto';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import type { GridServices } from '../server.js';
import { PoliceStore } from '../../police/police-store.js';
import { ProcurementStore } from '../../economy/procurement-store.js';
import { IrsStore } from '../../irs/irs-store.js';
import { MySqlGovBillStore, type GovBillStore } from '../../gov/gov-bill-store.js';
import { MysqlWorkStore } from '../../work/mysql-work-store.js';
import type { AuditEntry } from '../../audit/types.js';
import type { NousRecord } from '../../registry/types.js';
import { auditMatches, auditSql, matchesText, pageOf, type OversightQuery } from './oversight-query.js';
import { NousSponsorStore } from '../../economy/nous-sponsor-store.js';
import { ETH_ADDRESS_RE, HUMAN_DID_RE } from '../../util/id-patterns.js';

export const ROW_CAP = 5000;

export interface ListPart<T> {
    readonly items: T[];
    readonly total: number;
    readonly available?: false;
    readonly truncated?: true;
}

export const unavailable = <T>(): ListPart<T> => ({ items: [], total: 0, available: false });

export interface ReadCtx {
    readonly services: GridServices;
    readonly query: OversightQuery;
    /** Resolved server-side operator tier (1..5). Defaults fail-closed (< H5) when omitted. */
    readonly operatorTier?: number;
}

/** Filter by q over the named fields, then page. The one place every non-audit list is cut. */
export function listPart<T>(rows: readonly T[], query: OversightQuery, text: (row: T) => readonly (string | number | null | undefined)[], truncated = false): ListPart<T> {
    const page = pageOf(rows.filter((r) => matchesText(query.q, text(r))), query);
    return truncated ? { ...page, truncated: true } : page;
}

const sha256 = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

const isHumanDidOrWallet = (v: string): boolean => HUMAN_DID_RE.test(v) || ETH_ADDRESS_RE.test(v);

/** P-OVERSIGHT-05..06: true iff the resolved server-trusted operator tier is H5 (>= 5). */
export function isH5OversightTier(operatorTier?: number): boolean {
    return typeof operatorTier === 'number' && Number.isInteger(operatorTier) && operatorTier >= 5;
}

/**
 * P-OVERSIGHT-05 (D-SEC-12): hash any human existence DID or raw 0x wallet string to SHA-256 hex
 * for < H5 callers; preserve unredacted for H5 sovereign callers.
 */
export function redactHumanIdentityForTier(value: string | null | undefined, operatorTier?: number): string | null {
    if (value === null || value === undefined) return null;
    if (isH5OversightTier(operatorTier)) return value;
    if (isHumanDidOrWallet(value)) {
        return sha256(value.toLowerCase());
    }
    return value;
}

/**
 * Sovereign/private audit event types whose unredacted payloads require H5 (P-OVERSIGHT-06).
 */
export const H5_SENSITIVE_AUDIT_EVENTS: ReadonlySet<string> = new Set([
    'portal.notification_dispatched',
    'operator.exported',
    'operator.nous_deleted',
    'operator.human_banned',
    'operator.human_frozen',
    'operator.slashed',
    'operator.telos_forced',
    'portal.brain_pq_rebind_allowed',
    'portal.brain_first_key_allowed',
]);

const SENSITIVE_AUDIT_KEY_RE =
    /^(?:email|eth_address|wallet|wallet_address|ip|ip_address|user_agent|ua|session_id|token|jwt|cookie|password|password_hash|secret|private_key|plaintext|reason_plain|body_text|prompt|response|thought|reflection|message|utterance)$/i;

function sanitizeAuditValueForNonH5(node: unknown): unknown {
    if (typeof node === 'string') {
        return isHumanDidOrWallet(node) ? sha256(node.toLowerCase()) : node;
    }
    if (node === null || typeof node !== 'object') return node;
    if (Array.isArray(node)) {
        return node.map((item) => sanitizeAuditValueForNonH5(item));
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        if (SENSITIVE_AUDIT_KEY_RE.test(k)) {
            out[k] = '[REDACTED]';
        } else {
            out[k] = sanitizeAuditValueForNonH5(v);
        }
    }
    return out;
}

/**
 * P-OVERSIGHT-06: gate unredacted sensitive audit payloads and human DIDs/wallets to H5 (`operatorTier >= 5`).
 */
export function redactAuditItemForTier(item: AuditItem, operatorTier?: number): AuditItem {
    if (isH5OversightTier(operatorTier)) return item;
    const actor_did = redactHumanIdentityForTier(item.actor_did, operatorTier) ?? item.actor_did;
    const target_did = redactHumanIdentityForTier(item.target_did, operatorTier);
    const payload = H5_SENSITIVE_AUDIT_EVENTS.has(item.event_type.toLowerCase())
        ? { redacted: true, ...(typeof item.tick === 'number' ? { tick: item.tick } : {}) }
        : (sanitizeAuditValueForNonH5(item.payload) as Record<string, unknown>);
    return {
        ...item,
        actor_did,
        target_did,
        payload,
    };
}

/** At most ROW_CAP rows of one query (the SQL must end without a LIMIT). */
async function capped(pool: Pool, sql: string, params: unknown[]): Promise<{ rows: RowDataPacket[]; truncated: boolean }> {
    const [rows] = await pool.query<RowDataPacket[]>(`${sql} LIMIT ${ROW_CAP + 1}`, params);
    return rows.length > ROW_CAP ? { rows: rows.slice(0, ROW_CAP), truncated: true } : { rows, truncated: false };
}

async function count(pool: { query(sql: string, values?: unknown[]): Promise<[unknown, unknown]> }, sql: string, params: unknown[]): Promise<number> {
    const [rows] = await pool.query(sql, params);
    const n = (rows as Array<{ n: unknown }>)[0]?.n;
    if (n == null) throw new Error('Missing count');
    return Number(n);
}

function govStoreOf(services: GridServices): GovBillStore | null {
    if (services.govStore) return services.govStore;
    return services.pool ? new MySqlGovBillStore(services.pool, services.gridName) : null;
}

// ── Nous ─────────────────────────────────────────────────────────────────────────────────────────

export interface NousItem {
    did: string; name: string; region: string; status: NousRecord['status']; lifecycle_phase: string;
    reputation: number; balance_wei: number; spawned_at_tick: number; last_active_tick: number;
    deleted_at_tick: number | null; human_owner: string | null; quarantined: boolean; hidden: boolean;
}

/** Every Nous record but the Grid's infrastructure accounts (did:noesis:system:*), deleted ones included. */
function nousRecords(services: GridServices, operatorTier?: number): NousItem[] | null {
    if (!services.registry) return null;
    return services.registry.all()
        .filter((r) => !r.did.startsWith('did:noesis:system:'))
        .sort((a, b) => a.spawnedAtTick - b.spawnedAtTick || a.did.localeCompare(b.did))
        .map((r) => ({
            did: r.did, name: r.name, region: r.region, status: r.status, lifecycle_phase: r.lifecyclePhase,
            reputation: r.reputation, balance_wei: r.balance_wei, spawned_at_tick: r.spawnedAtTick,
            last_active_tick: r.lastActiveTick, deleted_at_tick: r.deletedAtTick ?? null,
            human_owner: redactHumanIdentityForTier(r.humanOwner ?? null, operatorTier),
            quarantined: r.quarantineFlag === true, hidden: r.hiddenFlag === true,
        }));
}

export async function readNous({ services, query, operatorTier }: ReadCtx): Promise<ListPart<NousItem>> {
    const rows = nousRecords(services, operatorTier);
    return rows ? listPart(rows, query, (n) => [n.did, n.name, n.region, n.status]) : unavailable();
}

export async function readNousDetail(services: GridServices, did: string, operatorTier?: number): Promise<{ nous: NousItem; audit: ListPart<AuditItem> } | null> {
    const nous = nousRecords(services, operatorTier)?.find((n) => n.did === did);
    if (!nous) return null;
    const audit = await readAudit({ services, query: { limit: 50, offset: 0, q: null, fromMs: null, toMs: null, type: null, actor: did }, operatorTier });
    return { nous, audit };
}

// ── People ───────────────────────────────────────────────────────────────────────────────────────

export interface HumanItem { did: string; eth_address: string | null; region: string; created_at_ms: number }

/**
 * Audit 2026-12-10 C3/C4 (P-PERSON-01): one person on this Grid, for the admin site's person page —
 * the account (no email), the Nous they sponsor, the registrations they filed and their support
 * tickets. Each part is null when its store is not wired, never a guess.
 */
export interface HumanDetail {
    person: HumanItem;
    nous: string[] | null;
    registrations: { request_id: string; nous_did: string; type: string; status: string; reason_code: string | null; filed_tick: number }[] | null;
    tickets: { id: string; subject: string; status: string; reply_count: number; last_activity_ms: number }[] | null;
}

export async function readHumanDetail(services: GridServices, did: string, operatorTier?: number): Promise<HumanDetail | null> {
    const h = services.humanRegistry?.findByDid(services.gridName, did);
    if (!h) return null;
    const isH5 = isH5OversightTier(operatorTier);
    const pool = services.pool;
    const [nous, registrations, tickets] = await Promise.all([
        pool ? new NousSponsorStore(pool).sponsorsOf(services.gridName, did) : Promise.resolve(null),
        pool
            ? pool.query<RowDataPacket[]>(
                `SELECT request_id, nous_type, nous_did, \`status\`, reason_code, filed_tick FROM nous_registrations
                  WHERE target_grid = ? AND registrant_did = ? ORDER BY filed_tick DESC, request_id ASC LIMIT 50`,
                [services.gridName, did],
            ).then(([rows]) => rows.map((r) => ({
                request_id: String(r.request_id), nous_did: String(r.nous_did), type: String(r.nous_type), status: String(r.status),
                reason_code: r.reason_code == null ? null : String(r.reason_code), filed_tick: Number(r.filed_tick ?? 0),
            })))
            : Promise.resolve(null),
        services.operatorServices
            ? services.operatorServices.support.listForPerson(did, 50).then((ts) => ts.map((t) => ({
                id: t.id, subject: t.subject, status: t.status, reply_count: t.reply_count, last_activity_ms: t.last_activity_ms,
            })))
            : Promise.resolve(null),
    ]);
    return {
        person: { did: h.did, eth_address: isH5 ? h.eth_address : null, region: h.region, created_at_ms: h.created_at.getTime() },
        nous, registrations, tickets,
    };
}

export async function readHumans({ services, query, operatorTier }: ReadCtx): Promise<ListPart<HumanItem>> {
    if (!services.humanRegistry) return unavailable();
    const isH5 = isH5OversightTier(operatorTier);
    const rows = services.humanRegistry.listByGrid(services.gridName)
        .map((h) => ({ did: h.did, eth_address: isH5 ? h.eth_address : null, region: h.region, created_at_ms: h.created_at.getTime() }))
        .sort((a, b) => b.created_at_ms - a.created_at_ms || a.did.localeCompare(b.did));
    return listPart(rows, query, (h) => [h.did, h.eth_address, h.region]);
}

// ── Polis & law ──────────────────────────────────────────────────────────────────────────────────

export interface LawItem {
    source: 'polis' | 'logos'; id: string; title: string | null; status: string;
    severity: string | null; bill_id: string | null; enacted_at_tick: number | null;
}

/** Laws in force: the Polis's enacted laws (gov store) and the rule engine's active laws (logos). */
export async function lawsInForce(services: GridServices): Promise<LawItem[]> {
    const gov = govStoreOf(services);
    const polis: LawItem[] = [];
    if (gov) {
        const [laws, bills] = await Promise.all([gov.getActiveLaws(), gov.listBills()]);
        const titleOf = new Map(bills.map((b) => [b.bill_id, b.title]));
        for (const l of laws) {
            polis.push({ source: 'polis', id: l.law_id, title: titleOf.get(l.bill_id) ?? null, status: l.status, severity: null, bill_id: l.bill_id, enacted_at_tick: l.enacted_at_tick });
        }
    }
    const logos: LawItem[] = services.logos.activeLaws().map((l) => ({
        source: 'logos', id: l.id, title: l.title, status: l.status, severity: l.severity, bill_id: null, enacted_at_tick: null,
    }));
    return [...polis, ...logos];
}

export async function readLaws({ services, query }: ReadCtx): Promise<ListPart<LawItem>> {
    return listPart(await lawsInForce(services), query, (l) => [l.id, l.title, l.bill_id, l.source]);
}

export interface ProposalItem {
    proposal_id: string; proposer_did: string; title_hash: string; status: string; outcome: string | null;
    quorum_pct: number; supermajority_pct: number; deadline_tick: number; opened_at_tick: number; tallied_at_tick: number | null;
}

/** Open proposals (the governance store has no read of closed ones). The body is never read out. */
export async function readProposals({ services, query }: ReadCtx): Promise<ListPart<ProposalItem>> {
    if (!services.governance) return unavailable();
    const rows = (await services.governance.store.getOpenProposals()).map((p): ProposalItem => ({
        proposal_id: p.proposal_id, proposer_did: p.proposer_did, title_hash: p.title_hash, status: p.status,
        outcome: p.outcome, quorum_pct: p.quorum_pct, supermajority_pct: p.supermajority_pct,
        deadline_tick: p.deadline_tick, opened_at_tick: p.opened_at_tick, tallied_at_tick: p.tallied_at_tick,
    }));
    return listPart(rows, query, (p) => [p.proposal_id, p.proposer_did, p.status]);
}

export interface BillItem {
    bill_id: string; title: string; category: string; status: string; author_civic_did: string;
    cosponsor_count: number; proposal_id: string | null; created_at_tick: number;
}

export const OPEN_BILL_STATUSES: ReadonlySet<string> = new Set(['drafted', 'cosponsored', 'in_session']);

async function billItems(services: GridServices): Promise<BillItem[] | null> {
    const gov = govStoreOf(services);
    if (!gov) return null;
    return (await gov.listBills()).map((b) => ({
        bill_id: b.bill_id, title: b.title, category: b.category, status: b.status, author_civic_did: b.author_civic_did,
        cosponsor_count: b.cosponsor_count, proposal_id: b.proposal_id, created_at_tick: b.created_at_tick,
    }));
}

export async function readBills({ services, query }: ReadCtx): Promise<ListPart<BillItem>> {
    const rows = await billItems(services);
    return rows ? listPart(rows, query, (b) => [b.bill_id, b.title, b.category, b.status]) : unavailable();
}

// ── Economy ──────────────────────────────────────────────────────────────────────────────────────

export interface EconomySummary {
    treasury: { balance_wei: string; last_updated_tick: number; irs_rate_percent: number };
    dues: Record<string, { count: number; amount_wei: string }>;
    trades_settled: number;
}

export async function readEconomy({ services }: ReadCtx): Promise<EconomySummary | null> {
    const pool = services.pool;
    if (!pool) return null;
    const grid = services.gridName;
    const treasury = await new IrsStore(pool).getTreasuryBalance(grid);
    const [dueRows] = await pool.query<RowDataPacket[]>(
        `SELECT status, COUNT(*) AS n, SUM(amount_wei) AS amount FROM civic_dues WHERE grid_name = ? GROUP BY status`,
        [grid],
    );
    const dues: EconomySummary['dues'] = {};
    for (const r of dueRows) dues[String(r.status)] = { count: Number(r.n), amount_wei: BigInt(String(r.amount ?? 0).split('.')[0]).toString() };
    return {
        treasury: { balance_wei: treasury.balance_wei, last_updated_tick: treasury.last_updated_tick, irs_rate_percent: treasury.current_rate_percent },
        dues,
        trades_settled: services.audit.query({ eventType: 'trade.settled' }).length,
    };
}

// ── Justice ──────────────────────────────────────────────────────────────────────────────────────

export interface Justice {
    officers: ListPart<{ officer_civic_did: string; law_id: string; appointed_at_tick: number }>;
    cases: ListPart<Record<string, unknown>>;
    exiles: ListPart<{ did_hash: string; recorded_at_ms: number }>;
}

export async function readJustice({ services, query }: ReadCtx): Promise<Justice> {
    const pool = services.pool;
    const officers = pool
        ? listPart((await new PoliceStore(pool, services.audit).listOfficers(services.gridName)).map((o) => ({
            officer_civic_did: o.officer_civic_did, law_id: o.law_id, appointed_at_tick: Number(o.appointed_at_tick),
        })), query, (o) => [o.officer_civic_did, o.law_id])
        : unavailable<Justice['officers']['items'][number]>();
    const cases = services.court
        ? listPart((await services.court.screen()).cases as Array<Record<string, unknown>>, query, (c) => [String(c.case_no), String(c.kind), String(c.stage)])
        : unavailable<Record<string, unknown>>();
    let exiles = unavailable<Justice['exiles']['items'][number]>();
    if (pool) {
        const { rows, truncated } = await capped(pool,
            `SELECT existence_did, recorded_at FROM portal_sanction_register WHERE grid_name = ? AND kind = 'exile' ORDER BY recorded_at DESC`,
            [services.gridName]);
        exiles = listPart(rows.map((r) => ({ did_hash: sha256(String(r.existence_did)), recorded_at_ms: Number(r.recorded_at) })), query, (e) => [e.did_hash], truncated);
    }
    return { officers, cases, exiles };
}

// ── Works ────────────────────────────────────────────────────────────────────────────────────────

export interface Works {
    notices: ListPart<Record<string, unknown>>;
    contracts: ListPart<Record<string, unknown>>;
    built: ListPart<Record<string, unknown>>;
    cards: ListPart<Record<string, unknown>>;
}

export async function readWorks({ services, query }: ReadCtx): Promise<Works> {
    const pool = services.pool;
    const grid = services.gridName;
    const out: Works = { notices: unavailable(), contracts: unavailable(), built: unavailable(), cards: unavailable() };
    if (pool) {
        const procurement = new ProcurementStore(pool, services.audit);
        out.notices = listPart((await procurement.listNotices(grid)).map((n) => ({
            notice_id: str(n.notice_id), title: str(n.title), budget_wei: str(n.budget_wei), zone: str(n.zone),
            function_type: str(n.function_type), status: str(n.status), deadline_tick: num(n.deadline_tick),
        })), query, (n) => [n.notice_id, n.title, n.zone, n.function_type]);
        const { rows, truncated } = await capped(pool,
            `SELECT contract_id, notice_id, winner_did, award_wei, status, attested_tick, created_at, updated_at
               FROM procurement_contracts WHERE grid_name = ? ORDER BY updated_at DESC`,
            [grid]);
        out.contracts = listPart(rows.map((c) => ({
            contract_id: str(c.contract_id), notice_id: str(c.notice_id), winner_did: str(c.winner_did), award_wei: str(c.award_wei),
            status: str(c.status), attested_tick: num(c.attested_tick), created_at_ms: num(c.created_at), updated_at_ms: num(c.updated_at),
        })), query, (c) => [c.contract_id, c.notice_id, c.winner_did, c.status], truncated);
        out.built = listPart((await procurement.listBuilt(grid)).map((b) => ({
            contract_id: str(b.contract_id), notice_id: str(b.notice_id), parcel_id: str(b.parcel_id), structure_name: str(b.structure_name),
            title: str(b.title), importance: str(b.importance), updated_at_ms: num(b.updated_at),
        })), query, (b) => [b.contract_id, b.title, b.structure_name, b.parcel_id]);
    }
    const workStore = services.workStore ?? (pool ? new MysqlWorkStore(pool) : null);
    if (workStore) {
        const rows = await workStore.list(grid, { limit: ROW_CAP + 1 });
        out.cards = listPart(rows.slice(0, ROW_CAP).map(({ card }) => ({
            work_id: card.work_id, stage: card.stage, goal: card.goal, owner: card.owner, owner_kind: card.owner_kind,
            builder: card.builder, refusals: card.refusals, created_tick: card.created_tick, updated_tick: card.updated_tick,
        })), query, (w) => [w.work_id, w.goal, w.owner, w.builder, w.stage], rows.length > ROW_CAP);
    }
    return out;
}

// ── Registry ─────────────────────────────────────────────────────────────────────────────────────

export interface Registry { civic: ListPart<Record<string, unknown>>; business: ListPart<Record<string, unknown>> }

/** Civic and business DIDs. The existence DID and the credential behind a Civic-DID are not read. */
export async function readRegistry({ services, query }: ReadCtx): Promise<Registry> {
    const pool = services.pool;
    if (!pool) return { civic: unavailable(), business: unavailable() };
    const civic = await capped(pool,
        `SELECT civic_did, status, issued_at_tick, revoked_at_tick FROM civic_did_registry WHERE grid_name = ? ORDER BY issued_at_tick DESC, civic_did`,
        [services.gridName]);
    const business = await capped(pool,
        `SELECT business_did, civic_did, business_name, category, status, issued_at_tick, dissolved_at_tick
           FROM business_did_registry WHERE grid_name = ? ORDER BY issued_at_tick DESC, business_did`,
        [services.gridName]);
    return {
        civic: listPart(civic.rows.map((r) => ({
            civic_did: str(r.civic_did), status: str(r.status), issued_at_tick: num(r.issued_at_tick), revoked_at_tick: num(r.revoked_at_tick),
        })), query, (r) => [r.civic_did, r.status], civic.truncated),
        business: listPart(business.rows.map((r) => ({
            business_did: str(r.business_did), civic_did: str(r.civic_did), business_name: str(r.business_name), category: str(r.category),
            status: str(r.status), issued_at_tick: num(r.issued_at_tick), dissolved_at_tick: num(r.dissolved_at_tick),
        })), query, (r) => [r.business_did, r.civic_did, r.business_name, r.category, r.status], business.truncated),
    };
}

// ── Immigration ──────────────────────────────────────────────────────────────────────────────────

export const REFUSAL_EVENT_TYPES = ['immigration.pass_refused', 'immigration.foreign_refused'] as const;

export interface ImmigrationView {
    mode: string | null;
    visitors_present: number | null;
    passes: ListPart<Record<string, unknown>>;
    refusals: ListPart<AuditItem>;
}

export async function readImmigration({ services, query, operatorTier }: ReadCtx, nowMs: number): Promise<ImmigrationView> {
    const pool = services.pool;
    const immigration = services.immigration;
    let passes = unavailable<Record<string, unknown>>();
    if (pool) {
        const { rows, truncated } = await capped(pool,
            `SELECT pass_id, existence_did, basis, issued_at, expires_at, revoked_at FROM immigration_passes WHERE grid_name = ? ORDER BY issued_at DESC, pass_id`,
            [services.gridName]);
        passes = listPart(rows.map((p) => ({
            pass_id: str(p.pass_id), did_hash: sha256(String(p.existence_did)), basis: str(p.basis),
            issued_at_ms: num(p.issued_at), expires_at_ms: num(p.expires_at), revoked_at_ms: num(p.revoked_at),
            live: p.revoked_at === null && Number(p.expires_at) > nowMs,
        })), query, (p) => [p.pass_id, p.did_hash, p.basis], truncated);
    }
    const refused = await Promise.all(REFUSAL_EVENT_TYPES.map((type) =>
        readAudit({ services, query: { limit: ROW_CAP, offset: 0, q: null, fromMs: null, toMs: null, type, actor: null }, operatorTier })));
    const refusals = refused.flatMap((r) => r.items).sort((a, b) => (b.id ?? 0) - (a.id ?? 0));
    return {
        mode: immigration?.mode ?? null,
        visitors_present: immigration ? await immigration.passes.visitorsPresent() : null,
        passes,
        refusals: listPart(refusals, query, (r) => [r.event_type, r.actor_did], refused.some((r) => r.total > ROW_CAP)),
    };
}

// ── Brain keys ───────────────────────────────────────────────────────────────────────────────────

export interface BrainKeys { tokens: ListPart<Record<string, unknown>>; first_key_allowances: ListPart<Record<string, unknown>> }

/** Brain tokens and the first-key allowances not yet used. Which keys are bound, never the keys. */
export async function readBrainKeys({ services, query, operatorTier }: ReadCtx): Promise<BrainKeys> {
    const pool = services.pool;
    if (!pool) return { tokens: unavailable(), first_key_allowances: unavailable() };
    const tokens = await capped(pool,
        `SELECT brain_did, operator_did, issued_at, expires_at, revoked, revoked_at_tick,
                pq_public_key_jwk IS NOT NULL AS has_pq_key, kem_public_key_jwk IS NOT NULL AS has_kem_key,
                pq_rebind_kid IS NOT NULL AS pq_rebind_allowed
           FROM brain_tokens WHERE grid_name = ? ORDER BY issued_at DESC, brain_did`,
        [services.gridName]);
    const allowances = await capped(pool,
        `SELECT brain_did, pq_kid IS NOT NULL AS pq_pinned FROM brain_first_key_allowances WHERE grid_name = ? ORDER BY brain_did`,
        [services.gridName]);
    return {
        tokens: listPart(tokens.rows.map((t) => ({
            brain_did: str(t.brain_did),
            operator_did: redactHumanIdentityForTier(str(t.operator_did), operatorTier),
            issued_at_ms: num(t.issued_at), expires_at_ms: num(t.expires_at),
            revoked: Number(t.revoked) === 1, revoked_at_tick: num(t.revoked_at_tick), has_pq_key: Number(t.has_pq_key) === 1,
            has_kem_key: Number(t.has_kem_key) === 1, pq_rebind_allowed: Number(t.pq_rebind_allowed) === 1,
        })), query, (t) => [t.brain_did, t.operator_did], tokens.truncated),
        first_key_allowances: listPart(allowances.rows.map((a) => ({
            brain_did: str(a.brain_did), pq_pinned: Number(a.pq_pinned) === 1,
        })), query, (a) => [a.brain_did], allowances.truncated),
    };
}

// ── Regions ──────────────────────────────────────────────────────────────────────────────────────

export interface RegionItem { id: string; name: string; description: string; region_type: string; capacity: number; nous_count: number }

export async function readRegions({ services, query }: ReadCtx): Promise<ListPart<RegionItem>> {
    const rows = services.space.allRegions().map((r) => ({
        id: r.id, name: r.name, description: r.description, region_type: r.regionType, capacity: r.capacity,
        nous_count: services.space.getNousInRegion(r.id).length,
    }));
    return listPart(rows, query, (r) => [r.id, r.name, r.region_type]);
}

// ── Audit trail ──────────────────────────────────────────────────────────────────────────────────

export interface AuditItem {
    id: number | null; event_type: string; actor_did: string; target_did: string | null;
    payload: Record<string, unknown>; created_at_ms: number;
    /** The tick the payload records, when it records one (audit_trail has no tick column). */
    tick: number | null;
}

function auditItem(e: { id: number | null; eventType: string; actorDid: string; targetDid: string | null; payload: unknown; createdAt: number }): AuditItem {
    const payload = (typeof e.payload === 'string' ? JSON.parse(e.payload) : e.payload) as Record<string, unknown>;
    return {
        id: e.id, event_type: e.eventType, actor_did: e.actorDid, target_did: e.targetDid, payload, created_at_ms: e.createdAt,
        tick: typeof payload?.tick === 'number' ? payload.tick : null,
    };
}

/**
 * The audit trail, newest first, with the full payload. With a database it is filtered and paged in
 * SQL on audit_trail's indexes; without one (tests, a DB-less Grid) the in-memory chain is filtered by
 * the same predicate (P-OVERSIGHT-02) and paged by the same rule (P-OVERSIGHT-03).
 */
export async function readAudit({ services, query, operatorTier }: ReadCtx): Promise<ListPart<AuditItem>> {
    // P-OVERSIGHT-06: prevent < H5 HTTP callers from probing raw human DIDs/wallets via ?actor=...
    if (operatorTier !== undefined && !isH5OversightTier(operatorTier) && query.actor !== null && isHumanDidOrWallet(query.actor)) {
        return { items: [], total: 0 };
    }
    const pool = services.pool;
    if (pool) {
        const sql = auditSql(services.gridName, query);
        const [[rows], total] = await Promise.all([
            pool.query<RowDataPacket[]>(sql.list, sql.listParams),
            count(pool, sql.count, sql.countParams),
        ]);
        return {
            items: rows.map((r) => redactAuditItemForTier(auditItem({
                id: Number(r.id), eventType: String(r.event_type), actorDid: String(r.actor_did), targetDid: str(r.target_did),
                payload: r.payload, createdAt: Number(r.created_at),
            }), operatorTier)),
            total,
        };
    }
    const matched: AuditEntry[] = services.audit.query().filter((e) => auditMatches(e, query)).reverse();
    const page = pageOf(matched, query);
    return {
        items: page.items.map((e) => redactAuditItemForTier(auditItem({ id: e.id ?? null, eventType: e.eventType, actorDid: e.actorDid, targetDid: e.targetDid ?? null, payload: e.payload, createdAt: e.createdAt }), operatorTier)),
        total: page.total,
    };
}

// ── Overview ─────────────────────────────────────────────────────────────────────────────────────

export interface Overview {
    grid: { name: string; tick: number; epoch: number; paused: boolean; uptime_s: number };
    counts: {
        nous: number | null; humans: number | null; citizens: number | null; open_registrations: number | null;
        open_inspections: number | null; open_tickets: number | null; laws: number; open_bills: number | null;
    };
}

export async function readQueueCounts({ pool, humanPool, gridName }: GridServices) {
    const [open_registrations, open_inspections, open_tickets] = await Promise.all([
        pool ? count(pool, `SELECT COUNT(*) AS n FROM nous_registrations WHERE target_grid = ? AND status IN ('requested','polis_pending')`, [gridName]) : null,
        pool ? count(pool, `SELECT COUNT(*) AS n FROM procurement_contracts c JOIN procurement_notices n ON n.notice_id = c.notice_id
            WHERE c.grid_name = ? AND c.status = 'built' AND n.importance = 'important'`, [gridName]) : null,
        humanPool ? count(humanPool, `SELECT COUNT(*) AS n FROM support_tickets WHERE status = 'open'`, []) : null,
    ]);
    return { open_registrations, open_inspections, open_tickets };
}

/** Each count comes from the store its own page reads; null when that store is not wired. */
export async function readOverview(services: GridServices, startedAtMs: number, nowMs: number): Promise<Overview> {
    const pool = services.pool;
    const grid = services.gridName;
    const [nous, citizens, queues, laws, bills] = await Promise.all([
        nousRecords(services)?.filter((n) => n.status !== 'deleted').length ?? null,
        pool ? count(pool, `SELECT COUNT(*) AS n FROM civic_did_registry WHERE grid_name = ? AND status = 'active'`, [grid]) : null,
        readQueueCounts(services),
        lawsInForce(services),
        billItems(services),
    ]);
    const clock = services.clock.state;
    return {
        grid: { name: grid, tick: clock.tick, epoch: clock.epoch, paused: services.clock.isPaused, uptime_s: Math.max(0, Math.floor((nowMs - startedAtMs) / 1000)) },
        counts: {
            nous,
            humans: services.humanRegistry ? services.humanRegistry.listByGrid(grid).length : null,
            citizens,
            ...queues,
            laws: laws.length,
            open_bills: bills ? bills.filter((b) => OPEN_BILL_STATUSES.has(b.status)).length : null,
        },
    };
}
