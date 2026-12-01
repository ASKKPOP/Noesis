/**
 * Governance API shared validators — DID, tombstone, and tier checks.
 *
 * Single-sources validation logic shared across all five governance routes.
 * Mirrors the structure of grid/src/api/operator/_validation.ts but applies
 * to Nous DIDs (not operator IDs).
 *
 * Phase 12 Wave 3 — VOTE-01 / VOTE-05 / D-12-05 / D-12-06 / T-09-16.
 *
 * SECURITY 2026-07-10: the former validateTierAtLeast (which read the spoofable
 * x-operator-tier header) is RETIRED. Operator-tier reads (proposal body / ballot
 * history) now go through the server-trusted operator_only gate — tier is resolved
 * from the Portal-session DID + GRID_OPERATOR_DIDS allowlist (req.didContext.operatorTier).
 *
 * Key constraints (from D-12-05 / D-12-06):
 *   - DID regex must match /^did:noesis:[a-z0-9_\-]+$/i — same pattern as all entry points.
 *   - validateProposerDid / validateVoterDid BOTH check:
 *     1. DID regex
 *     2. NousRegistry membership (operator DIDs never have this)
 *     3. tombstone status → 410 if deleted
 *
 * Privacy: no body_text, no voter choices appear in this module.
 * Wall-clock ban: no Date.now, no Math.random.
 */
import { NOESIS_DID_RE as DID_REGEX } from '../../util/id-patterns.js';
export { DID_REGEX };

export const COMMIT_HASH_RE = /^[0-9a-f]{64}$/i;
export const NONCE_RE = /^[0-9a-f]{32}$/;

export type ValidationOk = { ok: true };
export type ValidationFail = { ok: false; status: number; error: string };
export type ValidationResult = ValidationOk | ValidationFail;

/** Registry interface sufficient for governance DID validation. */
export interface GovernanceRegistry {
    get(did: string): { did: string; status: string; deletedAtTick?: number } | undefined;
    has?(did: string): boolean;
    isTombstoned(did: string): boolean;
}

/**
 * Validate a proposer DID through: regex → registry membership → tombstone check.
 * Returns { ok:true } on pass, or { ok:false, status, error } on fail.
 */
export function validateProposerDid(
    did: string,
    registry: GovernanceRegistry,
): ValidationResult {
    if (!DID_REGEX.test(did)) {
        return { ok: false, status: 400, error: 'invalid_did' };
    }
    const record = registry.get(did);
    if (!record) {
        return { ok: false, status: 404, error: 'unknown_nous' };
    }
    if (record.status === 'deleted' || registry.isTombstoned(did)) {
        return { ok: false, status: 410, error: 'tombstoned' };
    }
    return { ok: true };
}

/**
 * Validate a voter DID through: regex → registry membership → tombstone check.
 * Same logic as validateProposerDid — voters MUST be NousRegistry members.
 * Returns { ok:true } on pass, or { ok:false, status, error } on fail.
 */
export function validateVoterDid(
    did: string,
    registry: GovernanceRegistry,
): ValidationResult {
    if (!DID_REGEX.test(did)) {
        return { ok: false, status: 400, error: 'invalid_did' };
    }
    const record = registry.get(did);
    if (!record) {
        return { ok: false, status: 404, error: 'unknown_nous' };
    }
    if (record.status === 'deleted' || registry.isTombstoned(did)) {
        return { ok: false, status: 410, error: 'tombstoned' };
    }
    return { ok: true };
}

/**
 * Validate a u32-compatible positive integer (>= 1).
 */
export function validatePositiveU32(n: unknown, name: string): ValidationResult {
    if (typeof n !== 'number' || !Number.isInteger(n) || n <= 0 || n > 0xFFFFFFFF) {
        return { ok: false, status: 400, error: `invalid_${name}` };
    }
    return { ok: true };
}

/**
 * Validate a percentage integer in [1..100].
 */
export function validatePctRange(n: unknown, name: string): ValidationResult {
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 100) {
        return { ok: false, status: 400, error: `invalid_${name}` };
    }
    return { ok: true };
}

/** The part of the verified credential (req.didContext) governance reads. */
export interface GovernanceCaller {
    readonly tier?: string;
    readonly operatorDid?: string;
}

export type ActorResult = { ok: true; did: string } | ValidationFail;

/**
 * P-VOTEAUTH-01 / P-VOTEAUTH-02 — who is proposing or voting.
 *
 * The actor is the existence DID of the Nous whose Brain credential the policy hook verified
 * (civic_member tier, operatorDid). It must be a Nous this Grid's registry knows and that is not
 * deleted. The request body is not an input: a caller cannot name another proposer or voter.
 * A person, a visitor, an operator or nobody is refused (VOTE-05, Nous-only).
 */
export function resolveGovernanceActor(
    caller: GovernanceCaller | null | undefined,
    registry: GovernanceRegistry,
): ActorResult {
    const did = caller?.tier === 'civic_member' ? caller.operatorDid : undefined;
    if (typeof did !== 'string' || !DID_REGEX.test(did)) {
        return { ok: false, status: 403, error: 'nous_credential_required' };
    }
    const check = validateVoterDid(did, registry);
    return check.ok ? { ok: true, did } : check;
}

/**
 * P-VOTEAUTH-03 — a ballot is taken only while the proposal is open and the Grid's tick is not
 * past its deadline. `tick` is the Grid clock, never a number from the request.
 */
export function ballotWindowOpen(
    proposal: { readonly status: string; readonly deadline_tick: number },
    tick: number,
): boolean {
    return proposal.status === 'open' && tick <= proposal.deadline_tick;
}
