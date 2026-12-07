/**
 * The Grid Manager oversight API (D-SITE-03): the one query a list endpoint reads, parsed once at the
 * boundary, and the pure rules every endpoint shares — text match, paging, the audit filter and its SQL.
 *
 * P-OVERSIGHT-01  a parsed query always has 0 ≤ limit ≤ LIMIT_MAX and 0 ≤ offset ≤ OFFSET_MAX, and
 *                 from_ms ≤ to_ms when both are given; anything else is refused, never clamped silently
 *                 (except a limit above LIMIT_MAX, which becomes LIMIT_MAX).
 * P-OVERSIGHT-02  the audit filter keeps exactly the events that match every given field.
 * P-OVERSIGHT-03  paging is a partition of the filtered set: the pages of one size cover it in order,
 *                 without overlap or gap, and `total` is its size.
 * (P-OVERSIGHT-04, the gate, is in oversight.ts.)
 */

export const LIMIT_MAX = 200;
export const LIMIT_DEFAULT = 50;
export const OFFSET_MAX = 1_000_000;
export const TEXT_MAX = 200;

export interface OversightQuery {
    readonly limit: number;
    readonly offset: number;
    /** Free text, trimmed, matched case-insensitively against each endpoint's named fields. */
    readonly q: string | null;
    readonly fromMs: number | null;
    readonly toMs: number | null;
    /** An audit event type, lower-case. */
    readonly type: string | null;
    /** An actor DID. */
    readonly actor: string | null;
}

export type ParsedQuery =
    | { readonly ok: true; readonly query: OversightQuery }
    | { readonly ok: false; readonly error: string };

const INT_RE = /^\d{1,16}$/;
const TYPE_RE = /^[a-z0-9_.:-]{1,63}$/;
const ACTOR_RE = /^[A-Za-z0-9:._%-]{1,255}$/;

type Raw = Record<string, unknown>;

/** One value of a query parameter: absent, one string, or a refusal (repeated or not a string). */
function one(raw: Raw, key: string): string | undefined | null {
    const v = raw[key];
    if (v === undefined) return undefined;
    return typeof v === 'string' ? v : null;
}

function wholeNumber(v: string): number | null {
    if (!INT_RE.test(v)) return null;
    const n = Number(v);
    return Number.isSafeInteger(n) ? n : null;
}

/** P-OVERSIGHT-01. `raw` is Fastify's parsed querystring (or anything else: it is never trusted). */
export function parseOversightQuery(raw: unknown): ParsedQuery {
    const r: Raw = raw !== null && typeof raw === 'object' ? (raw as Raw) : {};

    const limitRaw = one(r, 'limit');
    let limit = LIMIT_DEFAULT;
    if (limitRaw !== undefined) {
        const n = limitRaw === null ? null : wholeNumber(limitRaw);
        if (n === null) return { ok: false, error: 'invalid_limit' };
        limit = Math.min(n, LIMIT_MAX);
    }

    const offsetRaw = one(r, 'offset');
    let offset = 0;
    if (offsetRaw !== undefined) {
        const n = offsetRaw === null ? null : wholeNumber(offsetRaw);
        if (n === null || n > OFFSET_MAX) return { ok: false, error: 'invalid_offset' };
        offset = n;
    }

    const times: { fromMs: number | null; toMs: number | null } = { fromMs: null, toMs: null };
    for (const [key, field] of [['from_ms', 'fromMs'], ['to_ms', 'toMs']] as const) {
        const v = one(r, key);
        if (v === undefined) continue;
        const n = v === null ? null : wholeNumber(v);
        if (n === null) return { ok: false, error: `invalid_${key}` };
        times[field] = n;
    }
    if (times.fromMs !== null && times.toMs !== null && times.fromMs > times.toMs) {
        return { ok: false, error: 'invalid_range' };
    }

    const qRaw = one(r, 'q');
    if (qRaw === null) return { ok: false, error: 'invalid_q' };
    const qTrim = qRaw?.trim() ?? '';
    if (qTrim.length > TEXT_MAX) return { ok: false, error: 'invalid_q' };

    const typeRaw = one(r, 'type');
    if (typeRaw === null) return { ok: false, error: 'invalid_type' };
    const type = typeRaw === undefined || typeRaw === '' ? null : typeRaw.toLowerCase();
    if (type !== null && !TYPE_RE.test(type)) return { ok: false, error: 'invalid_type' };

    const actorRaw = one(r, 'actor');
    if (actorRaw === null) return { ok: false, error: 'invalid_actor' };
    const actor = actorRaw === undefined || actorRaw === '' ? null : actorRaw;
    if (actor !== null && !ACTOR_RE.test(actor)) return { ok: false, error: 'invalid_actor' };

    return { ok: true, query: { limit, offset, q: qTrim === '' ? null : qTrim, ...times, type, actor } };
}

/** Whether any of `fields` contains `q`, ignoring case. No `q` matches everything. */
export function matchesText(q: string | null, fields: readonly (string | number | null | undefined)[]): boolean {
    if (q === null) return true;
    const needle = q.toLowerCase();
    return fields.some((f) => f !== null && f !== undefined && String(f).toLowerCase().includes(needle));
}

/** One page of a list, and the list's size (P-OVERSIGHT-03). */
export function pageOf<T>(all: readonly T[], query: Pick<OversightQuery, 'limit' | 'offset'>): { items: T[]; total: number } {
    return { items: all.slice(query.offset, query.offset + query.limit), total: all.length };
}

/** What the audit filter reads of an event. */
export interface AuditFilterRow {
    readonly eventType: string;
    readonly actorDid: string;
    readonly createdAt: number;
}

/**
 * P-OVERSIGHT-02. The type and the actor compare ignoring ASCII case, as MySQL's default utf8mb4
 * collation does for the `audit_trail` columns, so the SQL below and this predicate agree.
 */
export function auditMatches(e: AuditFilterRow, query: OversightQuery): boolean {
    return (query.type === null || e.eventType.toLowerCase() === query.type)
        && (query.actor === null || e.actorDid.toLowerCase() === query.actor.toLowerCase())
        && (query.fromMs === null || e.createdAt >= query.fromMs)
        && (query.toMs === null || e.createdAt <= query.toMs);
}

/**
 * The audit filter as SQL over `audit_trail`, newest first. Every clause starts with grid_name, so
 * each filter is served by an index: type by idx_event_type (grid_name, event_type), actor by
 * idx_actor (grid_name, actor_did), a time range by idx_time (grid_name, created_at), none by the
 * primary key (grid_name, id). InnoDB secondary indexes carry the primary key, so `ORDER BY id DESC`
 * under one equality filter reads the index in order with no sort.
 */
export function auditSql(gridName: string, query: OversightQuery): { list: string; listParams: unknown[]; count: string; countParams: unknown[] } {
    const where = ['grid_name = ?'];
    const params: unknown[] = [gridName];
    if (query.type !== null) { where.push('event_type = ?'); params.push(query.type); }
    if (query.actor !== null) { where.push('actor_did = ?'); params.push(query.actor); }
    if (query.fromMs !== null) { where.push('created_at >= ?'); params.push(query.fromMs); }
    if (query.toMs !== null) { where.push('created_at <= ?'); params.push(query.toMs); }
    const clause = where.join(' AND ');
    return {
        list: `SELECT id, event_type, actor_did, target_did, payload, created_at FROM audit_trail WHERE ${clause} ORDER BY id DESC LIMIT ? OFFSET ?`,
        listParams: [...params, query.limit, query.offset],
        count: `SELECT COUNT(*) AS n FROM audit_trail WHERE ${clause}`,
        countParams: params,
    };
}
