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

import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { AuditChain } from '../../audit/chain.js';
import type { GovernanceStore } from '../../governance/store.js';
import type { LogosEngine } from '../../logos/engine.js';
import { openProposal, commitBallot, revealBallot, type BallotBoxDeps } from '../../governance/ballot-box.js';
import { DID_REGEX, COMMIT_HASH_RE } from './_validation.js';
import { GovernanceError } from '../../governance/errors.js';
import { revealDeadline, votePhase } from '../../governance/vote-phase.js';

import type { DIDContext } from '../preHandlers/types.js';
import { CIVIC_HUMAN_DID_PREFIX_RE, HUMAN_DID_RE } from '../../util/id-patterns.js';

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
/** 201 with the ballot box's answer, or its refusal as { error: code }. */
async function answer(reply: FastifyReply, act: () => Promise<object>): Promise<object> {
    try {
        const result = await act();
        reply.code(201);
        return result;
    } catch (err) {
        if (!(err instanceof GovernanceError)) throw err;
        reply.code(err.httpStatus);
        return { error: err.code };
    }
}

/** One explicit opt-in; duplicate or malformed query selectors convey no authority. */
export function isOwnBallotRead(url: string): boolean {
    const fields = new URLSearchParams(url.split('?')[1] ?? '').getAll('commit_self');
    return fields.length === 1 && fields[0] === '1';
}

export interface GovernanceRouteDeps extends BallotBoxDeps {
    readonly polisHearings?: import('../../gov/polis-automatic-hearing.js').MySqlPolisHearings;
    readonly logos: LogosEngine | { addLaw(): void; activeLaws(): unknown[] };
}

/**
 * Register all five governance routes on the Fastify instance.
 * Called from index.ts and from server.ts via the plugin pattern.
 */
export async function registerGovernanceRoutes(
    fastify: FastifyInstance,
    deps: GovernanceRouteDeps,
): Promise<void> {
    const { store, currentTick } = deps;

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
            if(['hearing_cas_version','operation_key','session_id','expected_hearing_sha256'].some(k=>Object.hasOwn(body,k))){
                if(req.didContext?.operatorDid!==acting.did||!deps.polisHearings)return reply.code(403).send({error:'hearing_proposal_unavailable'});
                if(Object.keys(body).length!==5||body.hearing_cas_version!==1||typeof body.operation_key!=='string'||typeof body.session_id!=='string'||typeof body.expected_hearing_sha256!=='string'||typeof body.body_text!=='string')return reply.code(400).send({error:'invalid_hearing_proposal'});
                try {
                    const receipt=await deps.polisHearings.propose(deps,req.didContext.did,acting.did,body.session_id,body.operation_key,body.expected_hearing_sha256,body.body_text);
                    return reply.code(201).send({ok:true,hearing_cas_version:1,civic_did:req.didContext.did,receipt});
                } catch(e){
                    const reason=e instanceof Error?e.message:'';
                    if(e instanceof GovernanceError)return reply.code(e.httpStatus).send({error:e.code});
                    if(reason==='hearing_role_changed')return reply.code(403).send({error:reason});
                    if(reason==='invalid_hearing_proposal')return reply.code(400).send({error:reason});
                    if(reason==='hearing_changed'||(e as {code?:string}).code==='ER_DUP_ENTRY')return reply.code(409).send({error:'hearing_conflict'});
                    return reply.code(503).send({error:'hearing_proposal_unavailable'});
                }
            }
            return answer(reply, async () => openProposal(deps, acting.did, body));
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
            commit_self_version?: unknown;
            expected_proposal_hash?: unknown;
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
            return answer(reply, async () => {
                const versioned = body['commit_self_version'] !== undefined || body['expected_proposal_hash'] !== undefined;
                const expectedHash = body['expected_proposal_hash'];
                if (versioned && (body['commit_self_version'] !== 1 || typeof expectedHash !== 'string' || !COMMIT_HASH_RE.test(expectedHash)
                    || req.didContext?.operatorDid !== acting.did)) {
                    throw new GovernanceError('invalid_commit_precondition', 400);
                }
                await commitBallot(deps, acting.did, proposalId, body['commit_hash'], versioned ? expectedHash as string : undefined);
                return {
                    proposal_id: proposalId, voter_did: acting.did,
                    ...(versioned ? { commit_self_version: 1, civic_did: req.didContext!.did, commit_hash: body['commit_hash'], proposal_hash: expectedHash } : {}),
                };
            });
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
            return answer(reply, async () => {
                try {
                    await revealBallot(deps, acting.did, proposalId, body['choice'], body['nonce']);
                } catch (err) {
                    // D-12-02: a mismatch is logged on the server; 422; no audit emit.
                    if (err instanceof GovernanceError && err.code === 'ballot_reveal_mismatch') {
                        req.log.warn({ proposal_id: proposalId }, 'ballot_reveal_mismatch');
                        throw new GovernanceError('reveal_hash_mismatch', 422);
                    }
                    throw err;
                }
                return { proposal_id: proposalId, voter_did: acting.did, choice: body['choice'] };
            });
        },
    );

    // ─────────────────────────────────────────────────────────────────────────
    // GET /api/v1/governance/proposals — list proposals (H1+, aggregate only)
    // ─────────────────────────────────────────────────────────────────────────
    fastify.get('/api/v1/governance/proposals', async (req, reply) => {
        // P-GOALVOTECOM-01: the public aggregate shape stays unchanged. The opt-in
        // read is authorized by the same civic gate as a commitment (server hook).
        const own = req.method === 'GET' && isOwnBallotRead(req.url);
        const voter = own ? callerNousDid(req.didContext) : null;
        if (own && req.headers['x-noesis-independent-ballot'] !== '1') {
            return reply.code(403).send({ error: 'independent_ballot_view_required' });
        }
        if (own && (!voter || req.didContext?.operatorDid !== voter || !DID_REGEX.test(voter))) {
            return reply.code(403).send({ error: 'nous_only' });
        }
        if (voter && deps.registry.isTombstoned(voter)) return reply.code(410).send({ error: 'tombstoned' });
        if (own) reply.header('cache-control', 'private, no-store');

        const collect = async () => {
            const openProposals = await store.getOpenProposals();
            const observed = await Promise.all(openProposals.map(async (p) => ({
                p,
                allBallots: await store.getCommittedDidsForProposal(p.proposal_id),
                reveals: await store.getRevealsForProposal(p.proposal_id),
                // Only the authenticated voter's commitment is read, including after
                // voting closes so an uncertain response can be reconciled. No choices.
                selfBallot: voter ? await store.getBallot(p.proposal_id, voter) : null,
            })));
            // Resolve phase after database reads, immediately before projecting text.
            const now = currentTick();
            if (voter && deps.registry.isTombstoned(voter)) return reply.code(410).send({ error: 'tombstoned' });
            const proposals = observed.map(({ p, allBallots, reveals, selfBallot }) => {
                const voting = p.status === 'open' && votePhase(now, p.deadline_tick) === 'voting';
                return {
                    proposal_id: p.proposal_id,
                    status: p.status === 'open' && !voting ? 'reveal' : p.status,
                    opened_at_tick: p.opened_at_tick,
                    deadline_tick: p.deadline_tick,
                    reveal_deadline_tick: revealDeadline(p.deadline_tick),
                    commit_count: allBallots.length,
                    reveal_count: reveals.length,
                    outcome: p.outcome ?? null,
                    ...(voter ? {
                        own_commit_hash: selfBallot?.commit_hash ?? null,
                        proposal_hash: createHash('sha256').update(p.body_text).digest('hex'),
                        body_text: voting && !selfBallot ? p.body_text : null,
                        quorum_pct: p.quorum_pct, supermajority_pct: p.supermajority_pct,
                    } : {}),
                };
                // The public list never returns text or per-voter information.
            });
            return reply.code(200).send({ proposals, ...(voter ? { commit_self_version: 1, voter_did: voter, civic_did: req.didContext!.did, current_tick: now } : {}) });
        };
        return voter ? store.exclusive(collect) : collect();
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
