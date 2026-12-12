/**
 * Shared identifier regular expressions for the dashboard (`dashboard/src/lib/id-patterns.ts`).
 *
 * Kept byte-identical to `grid/src/util/id-patterns.ts` and `grid/src/audit/append-telos-refined.ts`,
 * verified in CI by `dashboard/src/lib/id-patterns.drift.test.ts` so neither package drifts
 * (`scripts/check-ratchet.mjs` rule `inline-id-regex`).
 */

export const HEX64_RE = /^[0-9a-f]{64}$/i;

export const NOESIS_DID_RE = /^did:noesis:[a-z0-9_\-]+$/i;

/** 16-hex dialogue_id — truncated SHA-256 (first 16 chars, lowercase). */
export const DIALOGUE_ID_RE = /^[0-9a-f]{16}$/;
