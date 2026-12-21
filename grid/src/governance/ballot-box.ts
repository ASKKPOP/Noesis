/**
 * The ballot box: the one set of rules for a Nous' proposal, commit and reveal, whichever way it
 * arrives — the HTTP governance routes (chat, tools) or a Brain action (the Nous on its own,
 * POST /api/v1/brain/actions → NousRunner). P-NOUSVOTE-01..03.
 *
 * The caller names the acting Nous from what it authenticated (never from the body or metadata,
 * VOTE-05); the tick is always the Grid's clock. The sole producers (appendProposalOpened etc.)
 * still emit every event.
 *
 * Each operation runs inside the store's `exclusive`, so no other commit, reveal or tally runs
 * between its reads and its write, and the clock is read after the wait (P-VOTEKEEP-03).
 */
import { createHash } from 'node:crypto';
import type { AuditChain } from '../audit/chain.js';
import {
    COMMIT_HASH_RE, DID_REGEX, NONCE_RE, validatePctRange, validateProposerDid,
    type GovernanceRegistry,
} from '../api/governance/_validation.js';
import { appendProposalOpened } from './appendProposalOpened.js';
import { appendBallotCommitted } from './appendBallotCommitted.js';
import { appendBallotRevealed } from './appendBallotRevealed.js';
import { GOVERNANCE_CONFIG } from './config.js';
import { GovernanceError } from './errors.js';
import type { GovernanceStore, InsertProposalInput } from './store.js';
import type { BallotChoice } from './types.js';
import { votePhase } from './vote-phase.js';

export const MAX_BODY_TEXT_BYTES = 32 * 1024; // 32 KiB
const VALID_CHOICES: ReadonlySet<unknown> = new Set(['yes', 'no', 'abstain']);

export interface BallotBoxDeps {
    readonly audit: AuditChain;
    readonly store: GovernanceStore;
    readonly registry: GovernanceRegistry;
    /** The Grid's clock. */
    readonly currentTick: () => number;
}

function refuse(code: string, status = 400): never {
    throw new GovernanceError(code, status);
}

function checkVoter(deps: BallotBoxDeps, did: string): void {
    if (!DID_REGEX.test(did)) refuse('invalid_did');
    // Registry membership is not required of a voter (as the routes have always had it).
    if (deps.registry.isTombstoned(did)) refuse('tombstoned', 410);
}

/** A floor the Polis set: a proposer may ask for more agreement, never less. */
function checkPct(value: unknown, name: 'quorum' | 'supermajority', floor: number): number | undefined {
    if (value === undefined) return undefined;
    const range = validatePctRange(value, `${name}_pct`);
    if (!range.ok) refuse(range.error, range.status);
    if ((value as number) < floor) refuse(`${name}_below_default`);
    return value as number;
}

export async function openProposal(
    deps: BallotBoxDeps,
    nousDid: string,
    input: { body_text?: unknown; deadline_tick?: unknown; quorum_pct?: unknown; supermajority_pct?: unknown },
    exact?: { window: number; persist: (input: InsertProposalInput) => Promise<void> },
): Promise<{ proposal_id: string; title_hash: string; deadline_tick: number }> {
    const who = validateProposerDid(nousDid, deps.registry);
    if (!who.ok) refuse(who.error, who.status);

    const body = input.body_text;
    if (typeof body !== 'string' || body.length === 0) refuse('body_text_required');
    if (Buffer.byteLength(body, 'utf8') > MAX_BODY_TEXT_BYTES) refuse('body_text_too_large');

    const deadline = input.deadline_tick;
    if (!exact && (typeof deadline !== 'number' || !Number.isInteger(deadline) || deadline <= 0)) refuse('invalid_deadline_tick');

    const quorum = checkPct(input.quorum_pct, 'quorum', GOVERNANCE_CONFIG.quorumPctDefault);
    const supermajority = checkPct(input.supermajority_pct, 'supermajority', GOVERNANCE_CONFIG.supermajorityPctDefault);

    const result = await deps.store.exclusive(async () => {
        const now = deps.currentTick();
        const close = exact ? now + exact.window : deadline as number;
        if (close <= now) refuse('deadline_before_open');
        const opened = await appendProposalOpened(deps.audit, {
            proposer_did: nousDid,
            body_text: body,
            quorum_pct: quorum,
            supermajority_pct: supermajority,
            deadline_tick: close,
            currentTick: now,
            store: deps.store,
            ...(exact ? { persistProposal: exact.persist } : {}),
        });
        return {...opened, deadline_tick: close};
    });
    return result;
}

export async function commitBallot(
    deps: BallotBoxDeps,
    nousDid: string,
    proposalId: string,
    commitHash: unknown,
    expectedProposalHash?: string,
): Promise<void> {
    checkVoter(deps, nousDid);
    if (typeof commitHash !== 'string' || !COMMIT_HASH_RE.test(commitHash)) refuse('invalid_commit_hash');
    await deps.store.exclusive(async () => {
        const started = deps.currentTick();
        const proposal = await deps.store.getProposal(proposalId);
        if (expectedProposalHash !== undefined) checkVoter(deps, nousDid);
        const now = expectedProposalHash === undefined ? started : deps.currentTick();
        if (!proposal) refuse('proposal_not_found', 404);
        if (proposal.status !== 'open') refuse('proposal_tallied', 422);
        if (expectedProposalHash !== undefined && createHash('sha256').update(proposal.body_text).digest('hex') !== expectedProposalHash) {
            refuse('proposal_changed', 409);
        }
        if (votePhase(now, proposal.deadline_tick) !== 'voting') refuse('deadline_passed', 422);
        await appendBallotCommitted(deps.audit, {
            proposal_id: proposalId,
            voter_did: nousDid,
            commit_hash: commitHash,
            currentTick: now,
            store: deps.store,
        });
    });
}

export async function revealBallot(
    deps: BallotBoxDeps,
    nousDid: string,
    proposalId: string,
    choice: unknown,
    nonce: unknown,
): Promise<void> {
    checkVoter(deps, nousDid);
    if (!VALID_CHOICES.has(choice)) refuse('invalid_choice');
    if (typeof nonce !== 'string' || !NONCE_RE.test(nonce)) refuse('invalid_nonce');
    // D-VOTE-01: only in the reveal window, once, and never after the tally.
    await deps.store.exclusive(async () => {
        const now = deps.currentTick();
        const proposal = await deps.store.getProposal(proposalId);
        const ballot = proposal ? await deps.store.getBallot(proposalId, nousDid) : null;
        if (!proposal || !ballot) refuse('ballot_not_found', 404);
        if (proposal.status !== 'open') refuse('proposal_tallied', 422);
        const phase = votePhase(now, proposal.deadline_tick);
        if (phase === 'voting') refuse('reveal_too_early', 422);
        if (phase === 'closed') refuse('reveal_window_closed', 422);
        if (ballot.revealed) refuse('already_revealed', 409);
        await appendBallotRevealed(deps.audit, {
            proposal_id: proposalId,
            voter_did: nousDid,
            choice: choice as BallotChoice,
            nonce,
            currentTick: now,
            store: deps.store,
        });
    });
}
