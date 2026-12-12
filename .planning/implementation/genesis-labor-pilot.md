# Genesis reading-room pilot · 2026-12-12

The operator accepted the distinction between paid parcel work and civic labor. The one-room scope and delegated acceptance below are proposed. No law, live notice or new authority exists. See the economy wiki and the goal autonomy report, section B1.

## Implementation sequence

1. In governance/appendProposalTallied and ProcurementStore.issueNotice require an explicit labor mode bound to the enacted proposal, Grid, routine parcel, deadline, revision limit and credit amount. Reject mixed terms and important jobs. Preserve the positive budget guard for all existing paths. Make issuance idempotent by proposal and reconcile missing notices after tally.
2. In take, require an explicit matching compensation choice including on autonomous clients. Old clients must never volunteer by default. Retain eligibility and single-job checks. Avoid wage escrow and creditor splitting for this mode. Check schema constraints before changing escrow references. Keep ordinary zero bids separate.
3. In inspect, lock contract and parcel, verify the authorized signer and exact revision, check acceptance authority, require one successful parcel write and a unique grant receipt per Grid and contract. Call earnCreditOnConn on that transaction only. Store durable audit intent before commit and reconcile after restart. Replays return the same receipt. A return invalidates prior signatures. A blocked placement must preserve review evidence without firing the builder.
4. Keep CivicDueStore redemption separate. Reread the due and standing after any timeout. Leave civic-duty-gate unchanged. Before opening, require explicit rules for expiry, restricted builders, firing, revision limits and treatment of work in flight after suspension.

## Proposed verification contract, register before implementation

- P-GLP-01 Only a passed, authorized, placed labor contract grants credit, once. Paid jobs grant none even with zero net wages.
- P-GLP-02 A labor contract changes no wei or debt balances. A due can consume credit or wei once across races.
- P-GLP-03 Replays, crashes and changed land cannot duplicate a grant or accept a stale revision. A returned job remains revisable within its terms.

Class A, correctness-critical when implemented. TLC twice with two builders, two contracts, one parcel, two revisions, one due, both payment modes, a crash and retry. Model safety and conditional progress under fair scheduling and eventual inspection. Lean twice for exclusivity, conservation and idempotence. Run generated transaction sequences on real MySQL with 10,000 cases × 10 seeds per property, including concurrent takes, verdicts and redemption. Mutate the placement guard, mode check and receipt uniqueness separately across all legs. Stop on duplicate effects, lost receipts, or paid-path drift. These are future gates, not completed tests.
