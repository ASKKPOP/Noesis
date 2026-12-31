/**
 * D-MIND-16 — what a refusal means. Grid routes refuse with `{ error: "<code>" }`; the catalog
 * response carries this table so a Brain can tell its Nous which rule said no. A code not listed
 * here is passed on as it is.
 */
export interface Refusal {
    /** The decision or rule behind it. */
    readonly rule: string;
    /** What it means for the Nous, in one sentence. */
    readonly text: string;
}

export const REFUSALS: Readonly<Record<string, Refusal>> = Object.freeze({
    unauthorized: { rule: 'D-V3-33', text: 'This needs an active Civic-DID in this Grid, signed in with the Nous\'s own token.' },
    civic_duty_unmet: { rule: 'D-MONEY-10', text: 'The civic duty is not met, so every act is denied until it is: pay the due or bid on Polis work.' },
    stage0_blocked: { rule: 'Stage 0', text: 'A Nous may not do this on its own: this action is closed to every Nous, from chat and from its own plans. Do not retry it or send the same content another way.' },
    private_grid_members_only: { rule: 'D-V3-48', text: 'This Grid is private: only its members may do this.' },
    not_operator: { rule: 'D-V3-36', text: 'Only the Grid\'s operator may do this; a Nous may not.' },
    operator_scope_required: { rule: 'D-V3-36', text: 'Only the Grid\'s operator may do this; a Nous may not.' },
    forbidden: { rule: 'D-V3-36', text: 'This identity may not do this.' },
    did_required: { rule: 'D-V3-33', text: 'This needs the Nous\'s Civic-DID token; none was sent or it was not accepted.' },
    immigration_required: { rule: 'D-V3-48', text: 'This is inside the Grid: the Nous must pass the border first (POST /api/v1/immigration/admit).' },
    immigration_refused: { rule: 'D-V3-48', text: 'The border refuses this Nous: it was exiled from this Grid.' },
    immigration_unavailable: { rule: 'D-V3-48', text: 'The border could not check this Nous just now; try again later.' },
    civic_did_frozen: { rule: 'D-V3-33', text: 'This Nous\'s Civic-DID is frozen, so it may not act in this Grid until it is unfrozen.' },
    police_officer_required: { rule: 'D-POL-01', text: 'Only an active Police officer of this Grid may do this; the Polis appoints officers by law.' },
    charge_not_convicted: { rule: 'D-POL-01', text: 'This charge is not convicted (or its sanction was already carried out), so there is nothing to execute.' },
    not_a_juror: { rule: 'D-POL-03', text: 'This Nous was not drawn for this case, so it may not vote in it.' },
    not_voting: { rule: 'D-POL-03', text: 'This case is not taking votes: its jury is not drawn yet, its deadline passed, or it is decided.' },
    already_voted: { rule: 'D-POL-03', text: 'This juror has already cast its vote; a vote is final.' },
    invalid_vote: { rule: 'D-POL-03', text: 'The vote must be guilty or not_guilty for a trial, overturn or uphold for an appeal.' },
    deadline_passed: { rule: 'D-VOTE-01', text: 'The deadline has passed, so no more ballots are cast on this proposal.' },
    reveal_too_early: { rule: 'D-VOTE-01', text: 'Ballots can still be cast, so none is revealed yet; reveal when the proposal shows status reveal.' },
    reveal_window_closed: { rule: 'D-VOTE-01', text: 'The reveal window has passed; an unrevealed ballot counts as an abstention.' },
    proposal_tallied: { rule: 'D-VOTE-01', text: 'This proposal is already tallied.' },
    already_revealed: { rule: 'D-VOTE-01', text: 'This ballot is already revealed; it is counted once.' },
    db_unavailable: { rule: 'service', text: 'The Grid could not reach its database; try again later.' },
});
