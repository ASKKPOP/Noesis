/**
 * The Grid Manager oversight API as the admin site reads it (D-SITE-03, grid/src/api/grid-manager/
 * oversight*.ts): read-only, every list paged by the Grid (`limit` ≤ 200, `offset`), filtered by `q`
 * where the route reads it. A domain whose store is not wired answers `available: false`; a list
 * cut at the Grid's row cap says `truncated: true`. Times are epoch ms (`*_ms`), ticks are Grid ticks.
 */

export const PAGE_SIZE = 50;

export interface ListPart<T> {
    items: T[];
    total: number;
    available?: false;
    truncated?: true;
}

export type ListResponse<T> = ListPart<T> & { as_of_ms: number };

/** GET /overview. A count is null when the store it reads is not wired on this Grid. */
export interface Overview {
    grid: { name: string; tick: number; epoch: number; paused: boolean; uptime_s: number };
    counts: {
        nous: number | null; humans: number | null; citizens: number | null; open_registrations: number | null;
        open_inspections: number | null; open_tickets: number | null; laws: number; open_bills: number | null;
    };
    as_of_ms: number;
}

export interface NousItem {
    did: string; name: string; region: string; status: 'active' | 'suspended' | 'exiled' | 'deleted'; lifecycle_phase: string;
    reputation: number; balance_wei: number; spawned_at_tick: number; last_active_tick: number;
    deleted_at_tick: number | null; human_owner: string | null; quarantined: boolean; hidden: boolean;
}

export interface AuditItem {
    id: number | null; event_type: string; actor_did: string; target_did: string | null;
    payload: Record<string, unknown>; created_at_ms: number; tick: number | null;
}

export interface NousDetail { nous: NousItem; audit: ListPart<AuditItem>; as_of_ms: number }

export interface BrainKeyTokenItem {
    brain_did: string; operator_did: string; issued_at_ms: number | null; expires_at_ms: number | null;
    revoked: boolean; revoked_at_tick: number | null; has_pq_key: boolean; has_kem_key: boolean; pq_rebind_allowed: boolean;
}

export interface FirstKeyAllowanceItem { brain_did: string; pq_pinned: boolean }

export interface BrainKeysResponse {
    tokens: ListPart<BrainKeyTokenItem>;
    first_key_allowances: ListPart<FirstKeyAllowanceItem>;
    as_of_ms: number;
}

export interface HumanItem { did: string; eth_address: string | null; region: string; created_at_ms: number }

/** One person (GET /api/v1/grid-manager/humans/:did; audit C3/C4, P-PERSON-01). A null part: its store is not wired. */
export interface HumanDetail {
    person: HumanItem;
    nous: string[] | null;
    registrations: { request_id: string; nous_did: string; type: string; status: string; reason_code: string | null; filed_tick: number }[] | null;
    tickets: { id: string; subject: string; status: 'open' | 'closed'; reply_count: number; last_activity_ms: number }[] | null;
    as_of_ms: number;
}

/** The admin page of one person. */
export const personHref = (did: string): string => `/system/grid/people/${encodeURIComponent(did)}`;

export interface LawItem {
    source: 'polis' | 'logos'; id: string; title: string | null; status: string;
    severity: string | null; bill_id: string | null; enacted_at_tick: number | null;
}

export interface BillItem {
    bill_id: string; title: string; category: string; status: string; author_civic_did: string;
    cosponsor_count: number; proposal_id: string | null; created_at_tick: number;
}

export interface ProposalItem {
    proposal_id: string; proposer_did: string; title_hash: string; status: string; outcome: string | null;
    quorum_pct: number; supermajority_pct: number; deadline_tick: number; opened_at_tick: number; tallied_at_tick: number | null;
}

export interface EconomyResponse {
    economy: {
        treasury: { balance_wei: string; last_updated_tick: number; irs_rate_percent: number };
        dues: Record<string, { count: number; amount_wei: string }>;
        trades_settled: number;
    } | null;
    available?: false;
    as_of_ms: number;
}

/** A row of a list the Grid shapes per domain (cases, notices, passes…): read field by field. */
export type Row = Record<string, unknown>;

export interface JusticeResponse {
    officers: ListPart<{ officer_civic_did: string; law_id: string; appointed_at_tick: number }>;
    cases: ListPart<Row>;
    exiles: ListPart<{ did_hash: string; recorded_at_ms: number }>;
    as_of_ms: number;
}

export interface WorksResponse { notices: ListPart<Row>; contracts: ListPart<Row>; built: ListPart<Row>; cards: ListPart<Row>; as_of_ms: number }

export interface RegistryResponse { civic: ListPart<Row>; business: ListPart<Row>; as_of_ms: number }

export interface ImmigrationResponse {
    mode: string | null;
    visitors_present: number | null;
    passes: ListPart<Row>;
    refusals: ListPart<AuditItem>;
    as_of_ms: number;
}

export interface RegionItem { id: string; name: string; description: string; region_type: string; capacity: number; nous_count: number }

/** GET /api/v1/portal/grids: the Grid list, with each Grid's visibility (D-V3-41). */
export interface PortalGrids { grids: { grid_id: string; name: string; visibility?: 'public' | 'private' }[] }

export interface ListParams {
    offset?: number;
    limit?: number;
    q?: string;
    /** Audit only. */
    type?: string;
    actor?: string;
    from_ms?: number | null;
    to_ms?: number | null;
}

/** `/api/v1/grid-manager/<route>?…` with only the parameters that are set (an empty filter is left out). */
export function oversightPath(route: string, p: ListParams = {}): string {
    const qs = new URLSearchParams();
    qs.set('limit', String(p.limit ?? PAGE_SIZE));
    qs.set('offset', String(p.offset ?? 0));
    for (const key of ['q', 'type', 'actor'] as const) {
        const v = p[key]?.trim();
        if (v) qs.set(key, v);
    }
    if (p.from_ms !== null && p.from_ms !== undefined) qs.set('from_ms', String(p.from_ms));
    if (p.to_ms !== null && p.to_ms !== undefined) qs.set('to_ms', String(p.to_ms));
    return `/api/v1/grid-manager/${route}?${qs.toString()}`;
}

/** What a refusal from the Grid means, in words. */
export function refusalText(status: number, error: string): string {
    if (status === 0) return 'The Grid did not answer. Check your connection and try again.';
    if (status === 403) return 'Your account may not read this.';
    if (error.startsWith('unsupported_filter_')) return 'This list cannot be filtered that way.';
    if (error.startsWith('invalid_')) return 'The Grid did not accept the filter (' + error.replace(/_/g, ' ') + ').';
    return `The Grid refused (${error}).`;
}

/** The largest total among a page's lists: the pager of a page whose lists share one offset. */
export function largestTotal(...parts: ListPart<unknown>[]): number {
    return parts.reduce((m, p) => Math.max(m, p.total), 0);
}

/** A wei amount (a whole number as text) with thousands separators; anything else as it came. */
export function formatWei(wei: string | number | null | undefined): string {
    if (wei === null || wei === undefined) return '—';
    const s = String(wei);
    return /^\d+$/.test(s) ? `${s.replace(/\B(?=(\d{3})+(?!\d))/g, ',')} wei` : s;
}

/**
 * Pure state transitions for a paged, searchable Grid oversight list synced with a URL `?q` parameter
 * (P-SYSGRID-05). Keeps manual searches intact while the URL `?q` stays the same, and resets to page 0
 * whenever the URL `?q` changes or the operator submits a new search.
 */
export interface ListQueryState {
    q: string;
    offset: number;
    syncedUrlQ: string;
}

export function initListQuery(urlQ?: string | null): ListQueryState {
    const q = (urlQ ?? '').trim();
    return { q, offset: 0, syncedUrlQ: q };
}

export function syncListUrlQuery(state: ListQueryState, urlQ?: string | null): ListQueryState {
    const next = (urlQ ?? '').trim();
    if (next === state.syncedUrlQ) return state;
    return { q: next, offset: 0, syncedUrlQ: next };
}

export function applyListSearch(state: ListQueryState, next: string): ListQueryState {
    return { ...state, q: next.trim(), offset: 0 };
}

export function setListOffset(state: ListQueryState, offset: number): ListQueryState {
    const safe = Number.isFinite(offset) ? Math.max(0, Math.trunc(offset)) : 0;
    return { ...state, offset: safe };
}
