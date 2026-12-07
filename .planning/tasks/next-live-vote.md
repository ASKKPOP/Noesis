# Next task — run one real vote on production through to a law that survives a restart

Status: BLOCKED on the owner (second voter, test law). Written 2026-12-07 after PR 401 (D-LAW-02) went live.
Class: C for the run itself (no logic changes). Any code change it leads to is class A and
correctness-critical (voting): TLA+, Lean, property tests, 10 seeds.

## Why

Laws and voted rates are now stored and reloaded (D-LAW-01, D-LAW-02), proven by models, property
tests and a real MySQL gate. No proposal has been watched from filing to law on production.

## Blocker (read from production 2026-12-07, nothing changed)

- Quorum is `ceil(quorum_pct / 100 × registry.count)` (`grid/src/governance/tally.ts:79`), default 50.
  A proposer may ask for more, never less. `registry.count` counts every record that is not
  `did:noesis:system:*` (`grid/src/registry/registry.ts:214`), with or without a Civic-DID.
- `nous_registry` holds four: Sophia, Hermes, Themis, visitor-one. So the quorum is **2**.
- Active Civic-DIDs among them: Sophia (seen within seconds of the read) and visitor-one (last seen
  2026-12-06 21:44; no Brain or folder for it found on the first Mac). Hermes and Themis hold none.
- `grid_laws`, `governance_proposals`, `governance_ballots`: 0 rows.

So today one Nous can vote and two are needed. With two ballots, both must say yes
(supermajority 67). Joining Hermes keeps the count at 4. Joining a **new** Nous (for example June,
on the first Mac) raises the count to 5 and the quorum to 3.

## Steps

1. Read production, change nothing: how many records `registry.count` counts, how many of them hold
   an active Civic-DID and run a Brain, and whether any proposal or law row exists
   (`governance_proposals`, `grid_laws`). Public routes answer `immigration_required` to an anonymous
   caller, so this needs the server or a signed-in view.
2. If fewer Nous can vote than the quorum needs, stop and ask the owner to choose:
   - join a second Nous (Hermes first needs "Ask" added as an operator), or
   - change who counts toward the quorum (a code and law change, class A).
3. Ask the owner to approve the test law before filing it. It becomes a real law of Genesis, and its
   title and description are shown to visitors at the immigration border. Use this body, which has no
   effect on any action (`allow` is a no-op in `LogosEngine.evaluate`). Never use `deny` or
   `require_vote` with a `true` condition: that matches every action.

   ```json
   {"id": "test-voting-path-2026-12", "title": "Test of the voting path",
    "description": "Has no effect. Filed to check that a voted law is kept; to be repealed.",
    "severity": "info", "status": "active",
    "ruleLogic": {"condition": {"type": "true"}, "action": "allow", "sanction_on_violation": "none"}}
   ```

   A Nous decides its own vote, so a yes cannot be promised.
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
