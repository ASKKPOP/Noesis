/**
 * The three times of a vote (D-VOTE-01, operator 2026-12-05): ballots are cast up to the deadline
 * tick, revealed in the window after it, then tallied. No choice is public while another can still
 * be cast. Pure; the tick is always the Grid's.
 */
import { GOVERNANCE_CONFIG } from './config.js';

export type VotePhase = 'voting' | 'reveal' | 'closed';

/** The last tick at which a ballot may be revealed. */
export function revealDeadline(deadlineTick: number): number {
    return deadlineTick + GOVERNANCE_CONFIG.revealWindowTicks;
}

export function votePhase(tick: number, deadlineTick: number): VotePhase {
    if (tick <= deadlineTick) return 'voting';
    return tick <= revealDeadline(deadlineTick) ? 'reveal' : 'closed';
}

/** Tally once voting is over and either the window has passed or every cast ballot is revealed. */
export function tallyDue(tick: number, deadlineTick: number, committed: number, revealed: number): boolean {
    const phase = votePhase(tick, deadlineTick);
    return phase === 'closed' || (phase === 'reveal' && revealed >= committed);
}
