/**
 * Governance Fastify plugin — five tier-gated routes for the commit-reveal
 * governance lifecycle.
 *
 * Routes:
 *   POST /api/v1/governance/proposals             — open a proposal (Nous only)
 *   POST /api/v1/governance/proposals/:id/ballots/commit  — commit blind ballot
 *   POST /api/v1/governance/proposals/:id/ballots/reveal  — reveal nonce + choice
 *   GET  /api/v1/governance/proposals             — list proposals (H1+, aggregate only)
 *   GET  /api/v1/governance/proposals/:id/body    — full body text (H2+)
 *   GET  /api/v1/governance/proposals/:id/ballots/history — ballot list (H5 only)
 *
 * Privacy invariants (T-09-12 / D-12-04):
 *   - body_text NEVER appears in audit payload — only in MySQL + H2+ HTTP body.
 *   - ballot choices only appear in H5 history endpoint.
 *   - voter DIDs only appear in H5 history endpoint.
 *   - GET /proposals list is aggregate-only: no body_text, no voter_did breakdown.
 *
 * Sole-producer contract (D-12-08 / VOTE-05):
 *   This file MUST NOT directly emit governance audit events.
 *   All governance events are emitted exclusively via the sole-producer
 *   functions in grid/src/governance/ (appendProposalOpened etc.).
 *   CI gate `check-governance-isolation.mjs` (Wave 4) enforces this.
 *   NO operator.* audit emit in this file. NO import from operator-events.ts.
 *
 * Wall-clock ban: no Date.now, no Math.random (the tick is the Grid's clock, deps.currentTick).
 *
 * Phase 12 Wave 3 — VOTE-01..05 / D-12-04 / D-12-05 / D-12-06 / D-12-09 / T-09-12.
 */

import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { AuditChain } from '../../audit/chain.js';
import type { GovernanceStore } from '../../governance/store.js';
import type { LogosEngine } from '../../logos/engine.js';
import { appendProposalOpened } from '../../governance/appendProposalOpened.js';
import { appendBallotCommitted } from '../../governance/appendBallotCommitted.js';
import { appendBallotRevealed } from '../../governance/appendBallotRevealed.js';
import { GovernanceError } from '../../governance/errors.js';
import {
    DID_REGEX,
    COMMIT_HASH_RE,
    NONCE_RE,
    validateProposerDid,
    validateVoterDid,
    validatePctRange,
    type GovernanceRegistry,
} from './_validation.js';

import { GOVERNANCE_CONFIG } from '../../governance/config.js';
import type { DIDContext } from '../preHandlers/types.js';
import { CIVIC_HUMAN_DID_PREFIX_RE, HUMAN_DID_RE } from '../../util/id-patterns.js';

const MAX_BODY_TEXT_BYTES = 32 * 1024; // 32 KiB

/**
 * The Nous making this request, as the Grid verified it (SECURITY 2026-12-01): a Brain token's own
 * Nous (`operatorDid` = the token's issuer), else a Civic-DID bearer's subject. Never a person
 * (VOTE-05: Nous only), never a DID named in the request body. Null when the caller is no Nous.
 */
export function callerNousDid(ctx: DIDContext | null | undefined): string | null {
    if (!ctx || ctx.tier !== 'civic_member') return null;
    const did = ctx.operatorDid ?? ctx.did;
    if (HUMAN_DID_RE.test(did) || CIVIC_HUMAN_DID_PREFIX_RE.test(did)) return null;
    return did;
}

/** The acting DID, or the error to send: the caller must be a Nous, and a DID named in the body must be the caller's. */
function actingDid(ctx: DIDContext | null | undefined, named: unknown): { did: string } | { status: number; error: string } {
    const caller = callerNousDid(ctx);
    if (caller === null) return { status: 403, error: 'nous_only' };
    if (named !== undefined && named !== caller) return { status: 403, error: 'did_mismatch' };
    return { did: caller };
}
const VALID_CHOICES = new Set(['yes', 'no', 'abstain']);

export interface GovernanceRouteDeps {
    readonly audit: AuditChain;
    readonly store: GovernanceStore;
    readonly registry: GovernanceRegistry;
    readonly logos: LogosEngine | { addLaw(): void; activeLaws(): unknown[] };
    /** The Grid's clock: proposals open, ballots are cast and revealed at this tick, never at one the caller names. */
    readonly currentTick: () => number;
}

/**
 * Register all five governance routes on the Fastify instance.
 * Called from index.ts and from server.ts via the plugin pattern.
 */
export async function registerGovernanceRoutes(
    fastify: FastifyInstance,
    deps: GovernanceRouteDeps,
): Promise<void> {
    const { audit, store, registry, currentTick } = deps;

    // ─────────────────────────────────────────────────────────────────────────
    // POST /api/v1/governance/proposals — open a proposal
    // ─────────────────────────────────────────────────────────────────────────
    fastify.post<{
        Body: {
            proposer_did?: unknown;
            body_text?: unknown;
            quorum_pct?: unknown;
            supermajority_pct?: unknown;
            deadline_tick?: unknown;
            opened_at_tick?: unknown;
        };
    }>(
        '/api/v1/governance/proposals',
        async (
            req: FastifyRequest<{
                Body: {
                    proposer_did?: unknown;
                    body_text?: unknown;
                    quorum_pct?: unknown;
                    supermajority_pct?: unknown;
                    deadline_tick?: unknown;
                    opened_at_tick?: unknown;
                };
            }>,
            reply: FastifyReply,
        ) => {
            const body = (req.body ?? {}) as Record<string, unknown>;

            // 1. The proposer is the calling Nous (a proposer_did in the body must be it)
            const acting = actingDid(req.didContext, body['proposer_did']);
            if ('error' in acting) {
                reply.code(acting.status);
                return { error: acting.error };
            }
            const proposerDid = acting.did;
            const didResult = validateProposerDid(proposerDid, registry);
            if (!didResult.ok) {
                reply.code(didResult.status);
                return { error: didResult.error };
            }

            // 2. Validate body_text
            const bodyText = body['body_text'];
            if (typeof bodyText !== 'string' || bodyText.length === 0) {
                reply.code(400);
                return { error: 'body_text_required' };
            }
            if (Buffer.byteLength(bodyText, 'utf8') > MAX_BODY_TEXT_BYTES) {
                reply.code(400);
                return { error: 'body_text_too_large' };
            }

            // 3. Validate deadline_tick; the proposal opens now, on the Grid's clock (an opened_at_tick
            //    in the body is ignored)
            const deadlineTick = body['deadline_tick'];
            const openedAtTick = currentTick();
            if (typeof deadlineTick !== 'number' || !Number.isInteger(deadlineTick) || deadlineTick <= 0) {
                reply.code(400);
                return { error: 'invalid_deadline_tick' };
            }
            if (deadlineTick <= openedAtTick) {
                reply.code(400);
                return { error: 'deadline_before_open' };
            }

            // 4. Validate optional quorum/supermajority
            let quorumPct: number | undefined;
            let supermajorityPct: number | undefined;
            if (body['quorum_pct'] !== undefined) {
                const pctResult = validatePctRange(body['quorum_pct'], 'quorum_pct');
                if (!pctResult.ok) {
                    reply.code(400);
                    return { error: pctResult.error };
                }
                quorumPct = body['quorum_pct'] as number;
                // a proposer may ask for more agreement than the Polis default, never less
                if (quorumPct < GOVERNANCE_CONFIG.quorumPctDefault) {
                    reply.code(400);
                    return { error: 'quorum_below_default' };
                }
            }
            if (body['supermajority_pct'] !== undefined) {
                const pctResult = validatePctRange(body['supermajority_pct'], 'supermajority_pct');
                if (!pctResult.ok) {
                    reply.code(400);
                    return { error: pctResult.error };
                }
                supermajorityPct = body['supermajority_pct'] as number;
                if (supermajorityPct < GOVERNANCE_CONFIG.supermajorityPctDefault) {
                    reply.code(400);
                    return { error: 'supermajority_below_default' };
                }
            }

            // 5. Call sole-producer (this is the ONLY caller of appendProposalOpened in this file)
            try {
                const result = await appendProposalOpened(audit, {
                    proposer_did: proposerDid,
                    body_text: bodyText,
                    quorum_pct: quorumPct,
                    supermajority_pct: supermajorityPct,
                    deadline_tick: deadlineTick,
                    currentTick: openedAtTick,
                    store,
                });
                reply.code(201);
                return {
                    proposal_id: result.proposal_id,
                    title_hash: result.title_hash,
                    deadline_tick: deadlineTick,
                };
            } catch (err) {
                if (err instanceof GovernanceError) {
                    reply.code(err.httpStatus);
                    return { error: err.code };
                }
                throw err;
            }
        },
    );

    // ─────────────────────────────────────────────────────────────────────────
    // POST /api/v1/governance/proposals/:id/ballots/commit
    // ─────────────────────────────────────────────────────────────────────────
    fastify.post<{
        Params: { id: string };
        Body: {
            voter_did?: unknown;
            commit_hash?: unknown;
            committed_at_tick?: unknown;
        };
    }>(
        '/api/v1/governance/proposals/:id/ballots/commit',
        async (req, reply) => {
            const proposalId = req.params.id;
            const body = (req.body ?? {}) as Record<string, unknown>;

            // 1. The voter is the calling Nous (a voter_did in the body must be it)
            const acting = actingDid(req.didContext, body['voter_did']);
            if ('error' in acting) {
                reply.code(acting.status);
                return { error: acting.error };
            }
            const voterDid = acting.did;
            if (!DID_REGEX.test(voterDid)) {
                reply.code(400);
                return { error: 'invalid_did' };
            }
            // Tombstone check (registry membership check is optional for voters — they may be any active Nous)
            if (registry.isTombstoned(voterDid)) {
                reply.code(410);
                return { error: 'tombstoned' };
            }

            // 2. Validate commit_hash (64 hex chars)
            const commitHash = body['commit_hash'];
            if (typeof commitHash !== 'string' || !COMMIT_HASH_RE.test(commitHash)) {
                reply.code(400);
                return { error: 'invalid_commit_hash' };
            }

            // 3. The ballot is cast now, on the Grid's clock (a committed_at_tick in the body is ignored)
            const committedAtTick = currentTick();

            // 4. Check proposal exists
            const proposal = await store.getProposal(proposalId);
            if (!proposal) {
                reply.code(404);
                return { error: 'proposal_not_found' };
            }

            // 5. Check deadline not passed
            if (committedAtTick > proposal.deadline_tick) {
                reply.code(422);
                return { error: 'deadline_passed' };
            }

            // 6. Call sole-producer
            try {
                await appendBallotCommitted(audit, {
                    proposal_id: proposalId,
                    voter_did: voterDid,
                    commit_hash: commitHash,
                    currentTick: committedAtTick,
                    store,
                });
                reply.code(201);
                return { proposal_id: proposalId, voter_did: voterDid };
            } catch (err) {
                if (err instanceof GovernanceError) {
                    if (err.httpStatus === 409) {
                        reply.code(409);
                        return { error: 'duplicate_ballot' };
                    }
                    reply.code(err.httpStatus);
                    return { error: err.code };
                }
                throw err;
            }
        },
    );

    // ─────────────────────────────────────────────────────────────────────────
    // POST /api/v1/governance/proposals/:id/ballots/reveal
    // ─────────────────────────────────────────────────────────────────────────
    fastify.post<{
        Params: { id: string };
        Body: {
            voter_did?: unknown;
            choice?: unknown;
            nonce?: unknown;
            revealed_at_tick?: unknown;
        };
    }>(
        '/api/v1/governance/proposals/:id/ballots/reveal',
        async (req, reply) => {
            const proposalId = req.params.id;
            const body = (req.body ?? {}) as Record<string, unknown>;

            // 1. The voter is the calling Nous (a voter_did in the body must be it)
            const acting = actingDid(req.didContext, body['voter_did']);
            if ('error' in acting) {
                reply.code(acting.status);
                return { error: acting.error };
            }
            const voterDid = acting.did;
            if (!DID_REGEX.test(voterDid)) {
                reply.code(400);
                return { error: 'invalid_did' };
            }
            if (registry.isTombstoned(voterDid)) {
                reply.code(410);
                return { error: 'tombstoned' };
            }

            // 2. Validate choice
            const choice = body['choice'];
            if (typeof choice !== 'string' || !VALID_CHOICES.has(choice)) {
                reply.code(400);
                return { error: 'invalid_choice' };
            }

            // 3. Validate nonce (32 lowercase hex chars)
            const nonce = body['nonce'];
            if (typeof nonce !== 'string' || !NONCE_RE.test(nonce)) {
                reply.code(400);
                return { error: 'invalid_nonce' };
            }

            // 4. Revealed now, on the Grid's clock (a revealed_at_tick in the body is ignored)
            const revealedAtTick = currentTick();

            // 5. Call sole-producer — catches HashMismatchError → 422
            try {
                await appendBallotRevealed(audit, {
                    proposal_id: proposalId,
                    voter_did: voterDid,
                    choice: choice as 'yes' | 'no' | 'abstain',
                    nonce,
                    currentTick: revealedAtTick,
                    store,
                });
                reply.code(201);
                return { proposal_id: proposalId, voter_did: voterDid, choice };
            } catch (err) {
                if (err instanceof GovernanceError) {
                    if (err.httpStatus === 422) {
                        // D-12-02: log ballot_reveal_mismatch to server log; return 422; NO audit emit
                        req.log.warn(
                            { proposal_id: proposalId },
                            'ballot_reveal_mismatch',
                        );
                        reply.code(422);
                        return { error: 'reveal_hash_mismatch' };
                    }
                    reply.code(err.httpStatus);
                    return { error: err.code };
                }
                throw err;
            }
        },
    );

    // ─────────────────────────────────────────────────────────────────────────
    // GET /api/v1/governance/proposals — list proposals (H1+, aggregate only)
    // ─────────────────────────────────────────────────────────────────────────
    fastify.get('/api/v1/governance/proposals', async (_req, reply) => {
        const openProposals = await store.getOpenProposals();

        const proposals = await Promise.all(
            openProposals.map(async (p) => {
                const allBallots = await store.getCommittedDidsForProposal(p.proposal_id);
                const reveals = await store.getRevealsForProposal(p.proposal_id);
                return {
                    proposal_id: p.proposal_id,
                    status: p.status,
                    opened_at_tick: p.opened_at_tick,
                    deadline_tick: p.deadline_tick,
                    commit_count: allBallots.length,
                    reveal_count: reveals.length,
                    outcome: p.outcome ?? null,
                };
                // NOTE: body_text intentionally EXCLUDED from response (T-09-12)
            }),
        );

        reply.code(200);
        return { proposals };
    });

    // ─────────────────────────────────────────────────────────────────────────
    // GET /api/v1/governance/proposals/:id/body — full body text (H2+)
    // ─────────────────────────────────────────────────────────────────────────
    fastify.get<{ Params: { id: string } }>(
        '/api/v1/governance/proposals/:id/body',
        async (req, reply) => {
            // SECURITY 2026-07-10: tier is server-trusted — set by the operator_only gate
            // from the Portal-session DID against the allowlist, NEVER from the (spoofable)
            // x-operator-tier header. The gate already rejected anonymous callers (401) and
            // non-operators (403 not_operator); here we enforce the H2+ read minimum.
            if ((req.didContext?.operatorTier ?? 0) < 2) {
                reply.code(403);
                return { error: 'tier_too_low' };
            }

            const proposal = await store.getProposal(req.params.id);
            if (!proposal) {
                reply.code(404);
                return { error: 'proposal_not_found' };
            }

            reply.code(200);
            return {
                proposal_id: proposal.proposal_id,
                body_text: proposal.body_text,
                title_hash: proposal.title_hash,
                proposer_did: proposal.proposer_did,
                quorum_pct: proposal.quorum_pct,
                supermajority_pct: proposal.supermajority_pct,
                deadline_tick: proposal.deadline_tick,
            };
        },
    );

    // ─────────────────────────────────────────────────────────────────────────
    // GET /api/v1/governance/proposals/:id/ballots/history — H5 only
    // ─────────────────────────────────────────────────────────────────────────
    fastify.get<{ Params: { id: string } }>(
        '/api/v1/governance/proposals/:id/ballots/history',
        async (req, reply) => {
            // SECURITY 2026-07-10: server-trusted tier from the operator_only gate, not a
            // client header. Ballot history is H5-only; the gate handles anonymous/non-operator.
            if ((req.didContext?.operatorTier ?? 0) < 5) {
                reply.code(403);
                return { error: 'tier_too_low' };
            }

            const proposal = await store.getProposal(req.params.id);
            if (!proposal) {
                reply.code(404);
                return { error: 'proposal_not_found' };
            }

            // Get all committed ballot DIDs and all revealed ballots
            const committedDids = await store.getCommittedDidsForProposal(req.params.id);
            const reveals = await store.getRevealsForProposal(req.params.id);
            const revealMap = new Map(reveals.map(r => [r.voter_did, r]));

            // For each committed DID, project to history shape
            // committed-but-not-revealed: choice=null, revealed_at_tick=null
            const allBallots = await Promise.all(
                committedDids.map(async (voter_did) => {
                    const revealed = revealMap.get(voter_did);
                    // Get committed_tick from store
                    const ballotRow = await store.getBallot(req.params.id, voter_did);
                    return {
                        voter_did,
                        committed_at_tick: ballotRow?.committed_tick ?? null,
                        revealed_at_tick: revealed?.revealed_tick ?? null,
                        choice: revealed?.choice ?? null,
                    };
                }),
            );

            reply.code(200);
            return { ballots: allBallots };
        },
    );
}
