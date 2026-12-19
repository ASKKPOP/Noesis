# Stage 0 Type B bond eligibility

**Initial safety correction (superseded by the approved prospective civic-history policy below).**

Class A, correctness-critical treasury settlement. Properties `P-GOALBOND-01` and `P-GOALBOND-02` cover trusted refund eligibility and at-most-once atomic settlement.

The civic design calls for 12 months in good standing. The Type B registry only stores the prospective existence DID and ceremony ticks. The research lists unspecified minimum event and interaction thresholds; the current civic-duty store does not establish complete 12-month standing for that sponsored identity. Consequently the production refund route has no configured authoritative eligibility reader and returns `eligibility_unverified` for a mature held bond. The sponsor retains the bond pending an authoritative source and approved evidence rules. A request-body `meets_minimums` flag cannot establish eligibility and is absent from the catalog schema. A server-side evidence reader is a trusted dependency evaluated against the locked registry row. Tests supply controlled evidence fixtures to exercise the settlement branch. Sponsorship finalization and availability of authoritative civic evidence remain separate prerequisites.

The existing refund transaction already used a registry row lock and treasury transfer on the same connection. The correction removes optional internal settlement and caller-authorization switches. The sponsor or Polis can request settlement, and a verified successful transaction clears the bond, debits the treasury and credits the sponsor together. Concurrent refund/slash operations settle at most once. A repeated call receives a conflict; no second monetary transfer is made. This is an at-most-once success response, not a durable idempotent receipt replay protocol.

## Verification evidence (2026-12-18)

| Leg | Result | Scope |
| --- | --- | --- |
| TLA+ | 2 clean TLC runs; eligibility mutant rejected | `GoalTypeBBondEligibility`, bond 10, initial treasury 5 or 25, sponsor 3, three evidence states, two maturity states, five caller kinds and three legacy flags; 30 generated / 26 distinct states, depth 2 each run |
| Lean 4 | 2 clean runs; mutation removing evidence rejected | `evidence_required`, `authorized_caller`, `refund_conserves`, `refund_idempotent`, `shortfall_preserves` |
| Generated | 10 seeds 20261213–20261222, 10,000 cases each in three properties | Real Grid store and route code, stateful fake MySQL with lock/rollback, concurrent settlement and authorization, missing eligibility. Route seed is base seed +1. Mutating the evidence gate failed after 5 store cases and 4 route cases. Shrunk counterexamples are `[1,1,0,0,"unverified",[{"kind":"refund_gov","meetsMinimums":false,"tickDelta":0}]]` and `[1,1,[["sponsor",false]]]`. The unverified one-wei direct call is retained in the focused regression suite. |
| Real MySQL | Pending CI execution | `grid/scripts/check-type-b-refund-real-mysql.ts` uses actual migrations and InnoDB in a uniquely named scratch database. Local Docker daemon was unavailable. |

The formal model abstracts the locked transaction into an atomic transition and treats evidence as an immutable state within that transition. It does not prove the implementation of any future civic minimums reader or database behavior. The real MySQL fixture exercises the same store paths with an explicit positive test fixture and the production default unverified path.

## Approved 365-day evidence policy (2026-12-18)

The operator approved the exact rules: 365 Grid days after actual Civic-DID issuance, at least 12 distinct verified civic outcomes, at least 12 reciprocal peer interactions with at least three distinct eligible peers, no active civic sanction or overdue assessed dues, and no confirmed sybil/spam sanction within the observation window. History must be complete and attributable.

The refund route now invokes `authoritativeCivicMinimums` under the bond row lock, using Grid lifetime ticks. An issued β ceremony must match exactly one approved Type B Portal registration with `registrant_did` equal to the ceremony request ID and `nous_did` equal to the prospective existence DID; the same Grid must have a unique corresponding Civic-DID. Migration 120 preserves a nullable lifetime coverage marker from that existing Portal-gated issuance path. Issuance age comes from the matching append-only audited issuance event’s position in the lifetime tick history, after the actual issuance commit. The audit chain must validate, and its recorded tick count must agree with the Grid lifetime clock. Legacy records without coverage markers or exact lineage are held. No independent issuance path is introduced.

The closed, conservative verified-outcome baseline is a distinct durable, fully passed, plan-approved Work Card with an independent Nous verification. Its exact stored SHA-256 and builder/verifier transitions must match the audit history after issuance. Other civic outcomes are omitted until similarly attributable evidence is available. This does not count activity logs, candidate goals, votes alone, or unverified model reports.

Only authenticated, server-routed Nous peer messages acquire a prospective lifetime send marker. The recipient’s existing one-time scoped ACK records the lifetime acknowledgement in the same statement that deletes the message content. Two distinct receipts in opposite directions with one eligible peer make one reciprocal exchange; a delivery ID is counted at most once and duplicate/conflicting IDs are rejected or deduplicated. Both markers must fall in the observation window. The subject and sponsor are excluded as peers; eligible peers hold an active, unfrozen Civic-DID and have no active sanction or overdue assessed due. Acknowledged bidirectional delivery is the evidence; the server does not claim to establish semantic quality of any message content.

The reader checks current subject status, all assessed dues and complete period coverage, court/Police history and sanctions, including an authoritative overturned appeal where present. Current active sanctions and unpaid overdue assessments fail eligibility. Historic conviction or sanction classification is not machine-readable in the current civic law schema; where a non-sybil/non-spam classification cannot be established from a confirmed historical sanction, eligibility remains unverified. Mere allegations do not establish a conviction. The conservative policy preserves held bonds rather than guessing the applicable law. Missing assessment periods and missing matching audit-to-record sanction/charge evidence also hold the bond.

The 365-day observation is from issuance through the assessment tick. Legacy rows are deliberately not backfilled from boot-relative ticks or erased message content. Migration 120 is prospective and does not add public audit events or retain message text after acknowledgement.

### Approved policy verification

| Leg | Evidence |
| --- | --- |
| TLA+ | Two clean runs of `GoalBondEvidence`, bounded age one tick short or exactly 365 days, 11 or 12 outcomes, 11 or 12 interactions, 2 or 3 peers. Threshold-11 and fabricated-replay mutations are rejected. |
| Lean | Two clean runs of `eligible_all_thresholds`, `one_tick_early`, `pair_uses_both`, and `replay_no_new_receipt`; threshold-11 mutant fails the exact threshold theorem. |
| Generated | 10 seeds 20261213–20261222, 10,000 generated cases per property for P-GOALBONDEVID-01/02. Changing the civic threshold to 11 fails at seed 20261213, shrunk `[0,11,3,12,true,true]`, retained as the explicit 11-outcome regression. |
| Reader and producer | Authoritative reader fixture checks actual issuance age rather than filing/boot age, exact lineage, legacy/ambiguous data, all threshold edges, deduplication, sanction and assessment history, and missing acknowledgements. Producer regressions check lifetime metadata on the normal issuer and verified-message path, and atomic scoped acknowledgement with text deletion. |
| Real MySQL | Extended CI fixture runs migration 120, seeds a complete authoritative eligibility scenario and a real 1,051,200-tick hash chain, exercises the actual reader, producer receipts and treasury transaction, and retries the refund. Local Docker daemon unavailable; CI result pending. |

The unit reader fixture supplies synthetic chronological events and an explicit valid/invalid audit verdict to isolate reader decisions. The MySQL CI fixture uses a real hash chain and actual InnoDB SQL. No legacy record is retroactively certified. Civic outcomes currently use the Work-only baseline because other potential outcomes lack comparably complete attribution and lifetime evidence. A historic conviction or sanction without machine-readable sybil/spam classification continues to hold eligibility; the reader does not certify an unknown category as safe.
