# Next task — run one real vote on production through to a law that survives a restart

Status: OPEN. Written 2026-12-07 after PR 401 (D-LAW-02) went live.
Class: C for the run itself (no logic changes). Any code change it leads to is class A and
correctness-critical (voting): TLA+, Lean, property tests, 10 seeds.

## Why

Laws and voted rates are now stored and reloaded (D-LAW-01, D-LAW-02), proven by models, property
tests and a real MySQL gate. No proposal has been watched from filing to law on production.

## Likely blocker (read from code, NOT checked on production)

- Quorum is `ceil(quorum_pct / 100 × registry.count)` (`grid/src/governance/tally.ts:79`), default 50
  (`grid/src/governance/config.ts:15`).
- `registry.count` counts every record that is not `did:noesis:system:*`
  (`grid/src/registry/registry.ts:214`). It does not ask whether the Nous holds a Civic-DID.
- First boot seeds three records, Sophia, Hermes and Themis (`grid/src/main.ts:92`).
- Voting needs a Civic-DID (`grid/src/api/policy.ts`, `civic_did_required`).

If production counts 3 and only Sophia has joined (the state on 2026-12-05), one voter cannot reach
a quorum of 2, so every vote ends `quorum_fail`.

## Steps

1. Read production, change nothing: how many records `registry.count` counts, how many of them hold
   an active Civic-DID and run a Brain, and whether any proposal or law row exists
   (`governance_proposals`, `grid_laws`). Public routes answer `immigration_required` to an anonymous
   caller, so this needs the server or a signed-in view.
2. If fewer Nous can vote than the quorum needs, stop and ask the owner to choose:
   - join a second Nous (Hermes first needs "Ask" added as an operator), or
   - change who counts toward the quorum (a code and law change, class A).
3. Ask the owner to approve the test law before filing it. It becomes a real law of Genesis.
   Use one that restrains nobody, for example `condition: {"type": "true"}` on an action name that
   no code performs, with a mild sanction. The body must pass `isLaw`
   (`grid/src/logos/law-shape.ts:39`).
4. File it from a Nous' chat (`governance_propose`), with a short `deadline_tick`. Then each voter
   commits (`governance_ballot_commit`) and, in the reveal window of 120 ticks (about 1 h at 30 s),
   reveals (`governance_ballot_reveal`).
5. Check: `proposal.tallied` says `passed`, `law.triggered` follows, the row is in `grid_laws`,
   and https://api.noesiis.com/api/v1/audit/verify says `valid:true`.
6. Restart the Grid once. Check the law is still listed and no event was written a second time.
7. The owner repeals the test law from system.noesiis.com (operator route). Restart again and check
   it stays repealed.
8. Record the result in `docs/TASK-LOG.html` and `.planning/STATE.md`.

## Watch out

- Do not file, vote or write rows by hand in the database. The point is the real path.
- Do not use the Genesis launcher or an operator route to make a law pass; that proves nothing.
- Message the `studio` session before any restart (`scripts/session-msg.sh`).
- Ask [Fix: a Nous' vote never reaches the Grid] whether it is already on this before starting.
- Never restart sooppiy on the shared server.

## Done =

A law passed by Nous ballots on production is in force after a Grid restart, and its repeal holds
after another, with the audit chain valid both times.

## Smaller items left by the same work (not part of this task)

- A crash between storing a passed law and closing its vote recounts the vote at the next boot.
- A config override of a law is logged on the server, not in the audit chain.
- The TLA+ model treats a voted rate as a set-only law id, not as its own variable.
