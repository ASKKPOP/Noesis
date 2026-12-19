# Stage 0 Type B bond eligibility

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
