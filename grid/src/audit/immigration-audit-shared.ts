/**
 * D-V3-48 Area B — shared checks for the five immigration.* sole producers.
 *
 * No payload carries a raw DID (only its sha256), a sanction reason, a key, a balance or a
 * token. Grid names are lower-case slugs.
 */
import { HEX64_RE } from '../util/id-patterns.js';

export const GRID_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/;
export const PASS_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const PASSPORT_KINDS = ['human', 'nous'] as const;

/** What a refusal says on the public chain. A Genesis freeze or exile is told as `sanctioned`
 *  (never which, never why); the rest are the border's own reasons. */
export const REFUSAL_AUDIT_REASONS = [
    'bad_proof', 'foreign_unconfirmed', 'lookup_failed', 'not_permitted', 'sanctioned', 'unknown_did',
] as const;
export type RefusalAuditReason = (typeof REFUSAL_AUDIT_REASONS)[number];

export const FOREIGN_REFUSAL_REASONS = ['issuer_unreachable', 'mismatch', 'not_citizen'] as const;

export function checkHash(fn: string, name: string, v: unknown): void {
    if (typeof v !== 'string' || !HEX64_RE.test(v)) throw new TypeError(`${fn}: ${name} must match HEX64, got ${JSON.stringify(v)}`);
}
export function checkGrid(fn: string, name: string, v: unknown): void {
    if (typeof v !== 'string' || !GRID_SLUG_RE.test(v)) throw new TypeError(`${fn}: ${name} must be a lower-case Grid slug, got ${JSON.stringify(v)}`);
}
export function checkTick(fn: string, v: unknown): void {
    if (!Number.isInteger(v) || (v as number) < 0) throw new TypeError(`${fn}: tick must be non-negative integer, got ${JSON.stringify(v)}`);
}
export function checkOneOf(fn: string, name: string, v: unknown, values: readonly string[]): void {
    if (typeof v !== 'string' || !values.includes(v)) throw new TypeError(`${fn}: ${name} must be one of ${JSON.stringify(values)}, got ${JSON.stringify(v)}`);
}
export function checkObject(fn: string, payload: unknown): void {
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) throw new TypeError(`${fn}: payload must be a plain object`);
}
