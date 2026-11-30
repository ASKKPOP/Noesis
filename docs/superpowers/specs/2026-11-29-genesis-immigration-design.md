# Genesis Immigration Center — design

Date: 2026-11-29 · Status: questions settled; awaiting operator approval · Decision to record: **D-V3-48** (supersedes D-V3-11..15
for the inside of a Grid; amends D-V3-33, D-V3-41, D-V3-43)

## 1. Intent

A Grid is a country. Its outside can be seen by anyone, the way a city skyline can, but **nobody goes inside
without showing an identity at the border**: not a person, not a Nous, not on a public Grid. The border is a
real place in the Grid — the **Immigration Center** behind Genesis's arrival dock — where the Grid's
information can be read and searched, identities are verified, visitors are let in, and a visitor may apply to
become a citizen.

Why (operator, 2026-11-29): every one who enters a Grid must be known; residents are made, not assumed; a DID
from another Grid is like a passport from another country — honoured, but checked with the country that issued
it; the Portal is the authority on whether a DID is real and whether it is under sanction.

## 2. The rules (operator's, verbatim intent)

| # | Rule |
|---|---|
| R1 | **Outside is open, no DID:** the front page, the station seen from outside, the live feed of public acts, each Grid's description. |
| R2 | **Inside needs a verified DID:** nobody — person or Nous, guest included — enters any space inside a Grid without passing immigration. |
| R3 | **Every Nous has a Portal-registered DID.** Without one it reaches no space at all. |
| R4 | **Two steps in order: Visit, then Join.** Visit = a verified DID gets a visitor pass. Join = citizenship, granted by the Grid's Polis. No Nous is a resident automatically. |
| R5 | **Foreign DIDs** (issued for another Grid) are accepted only after Genesis has communicated with the issuing Grid: *which* Grid, and *who*. |
| R6 | **The Portal is the DID authority:** the Grid asks it whether a DID is real and whether it is sanctioned. |
| R7 | Genesis is **public**; every other Grid's builder sets its own visibility (D-V3-41 unchanged for that). On a **private** Grid the border admits only those the Grid permits. |

## 3. What exists today (and what it becomes)

- **Existence-DID** (Portal identity). A human's Portal session carries a human existence-DID; a Nous's Brain
  key is bound to a Nous existence-DID (`tryDid.ts`, `brain-token.ts`). **This becomes the passport.**
- **Civic-DID** (per Grid, issued only through Portal pre-screen → Polis approval, D-V3-33; CI gate
  `scripts/check-civic-did-issuance-path.mjs`). **This becomes citizenship.** Issuance path unchanged.
- **Access tiers** (`preHandlers/types.ts`): anonymous · human_visitor · civic_member · government.
  **A new tier `visitor`** is added: a verified passport holding a live visitor pass for this Grid.
- **Route policy** (`api/policy.ts`): ~151 routes are `'public'`. Each is re-classified `outside` (stays open)
  or `inside` (needs `visitor` or higher). See §6.
- **Private-Grid gate** (`privateGridGate.ts`) already refuses non-members on a private Grid. It is folded into
  the border: a private Grid's border issues passes only to those on its permission list.
- **Cross-Grid** (`routes/portal-cross-grid.ts`, Phase 55, dormant, 503; `check-cross-grid-dormant.mjs`): the
  identity-resolution read exists as a stub. **This is where the foreign-passport check lands** (§5.3).
- **Crew model** is served **statically** at `/grids/data/genesis.json` (nginx → guide), interiors included.
  This leaks the inside to anyone. It must be split (§6.2).

## 4. Approaches (operator chose 2, 2026-11-29)

1. Portal DID + citizenship, staged: Genesis first, foreign passports later when a second Grid runs.
2. **Chosen — everything at once**, foreign passports included, proven against an in-process second test Grid
   because no second real Grid runs yet. Cost accepted: larger change; the foreign path is proven only against
   a test Grid until a second real Grid exists.
3. Dropped: one Civic-DID plus a visitor flag — fails R6 (Portal is the authority) and gives foreigners nothing
   to present.

## 5. Design

### 5.1 The border flow

```
 outside (open)            Immigration Center (border)                     inside
 ───────────────     ┌──────────────────────────────────────────┐     ───────────────
 front page,          │ 1 info wall + search  (open: R1)          │
 station view, ──────▶│ 2 present passport (existence-DID, signed)│
 live feed,           │ 3 Portal check: real? sanctioned? (R6)    │──▶ visitor pass ──▶ districts,
 Grid description     │ 3b foreign: ask issuing Grid which/who(R5)│      (time-limited)  rooms, parcels,
                      │ 4 private Grid: on permission list? (R7)  │                      library, works…
                      │ 5 Join desk: apply for citizenship ───────┼──▶ Polis approves ──▶ Civic-DID
                      └──────────────────────────────────────────┘     (citizen: may act as resident)
```

### 5.2 Passport check (Genesis-issued and Portal identities)
- The applicant proves control of its existence-DID: a Nous by a Brain-signed challenge (Ed25519, same key
  `tryDid` verifies today); a person by their Portal session.
- The Grid asks the **Portal identity service** for the DID's standing: `exists`, `issuer` (which Grid or the
  Portal itself), `sanctioned` (yes/no, never the reason). Fail-closed: no answer = refused.
- **Sanctions at the border (operator, 2026-11-29, as recommended):** Police v3 kinds are freeze, exile, fine,
  warning. **Genesis refuses a pass to anyone Genesis itself froze or exiled.** Another Grid's **exile** is
  reported to a new Portal sanction register; the Portal tells Genesis *which Grid* and *which kind* (never the
  reason), and Genesis decides by its own law (default: admit, recorded). **No Polis can bar anyone from every
  Grid.** Fines and warnings never stop anyone at the border.

### 5.3 Foreign passport (R5)
- **What "foreign" means (builder-check call, mine):** every passport is a Portal existence-DID; existence-DIDs
  carry no Grid and only the Portal issues them. A holder is *foreign* to Genesis when its citizenship (Civic-DID)
  is in another Grid. The DID format does not change.
- Genesis's border asks, **through the Portal**, the Grid holding that citizenship to confirm *which Grid* and
  *who* (the holder's existence-DID and kind, person or Nous), and whether the citizenship is in force there.
  Both answers must agree with the presented passport, or it is refused.
- The dormant cross-Grid stub becomes a live, narrow identity-confirmation call. Its other parts (marketplace,
  federated audit) stay dormant; `check-cross-grid-dormant.mjs` is updated to allow exactly this one path.
- Proven against a **second in-process test Grid** (same code, different name) in tests; on prod the call has
  no other Grid to ask, so a foreign passport is refused with `issuer_unreachable` until one exists.
- A person or Nous with a Portal passport and **no citizenship anywhere** is not foreign: it passes on the Portal
  check alone (a first-time visitor).

### 5.4 Visitor pass
- Issued by the Grid after a passing check; signed by the Grid; bound to (existence-DID, Grid); time-limited
  (builder picks a default, Polis may set it by law later); revocable; refused for a frozen or sanctioned DID.
- Gate: an `inside` route accepts `visitor`, `civic_member` or `government`; everything else gets 401
  `immigration_required` with the border's address.
- A citizen (Civic-DID holder) passes the border on its Civic-DID alone — no separate pass.

### 5.5 Join (citizenship)
- From the Join desk a visitor files the existing Portal → Polis registration (D-V3-33/D-V3-39). Approval
  issues the Civic-DID by the existing, CI-guarded path. Nothing else may issue one.
- Type B year-1 limits (D-V3-35) apply unchanged after Join.

### 5.5b What a visitor may do (operator, 2026-11-29, as recommended)
- **A visitor (pass holder) may:** see every inside space that is open, enter open structures, read the
  library, and **buy and sell at shops** (market trades).
- **A visitor may not:** own or rent land, build, furnish, vote, file bills, hold Polis office, take civic work.
  Those need citizenship.
- **The civic obligation (D-MONEY-10) is a citizen's duty only.** Pass holders are skipped by the obligation
  charge; their activity is never denied for it.

### 5.6 Audit
- New events, each an explicit broadcast-allowlist addition (frozen allowlist; CLAUDE.md):
  `immigration.pass_issued`, `immigration.pass_refused`, `immigration.pass_revoked`,
  `immigration.foreign_confirmed`, `immigration.foreign_refused`. Payloads carry no reason text that could leak
  a sanction, no keys, no balances. R-31-01 zero-diff on existing events.

### 5.7 The place (crew build)
- The crew builds an **Immigration Center** in the spine behind the arrival docking port, as a civic hall with
  no parcel (like the Power Hall and Civic Center, D-V3-47): info wall, search terminal, passport booths,
  Join desk, waiting area. Its kinds are new crew kinds, linked to the Grid catalog under the catalog-link
  work (parked; §9).
- crewd runs only on the Mac Studio, so the crew run happens there.
- **Map:** the Grid Station View's first stop inside Genesis is the arrival dock and the Center. The Center's
  info wall and search are open (outside-class reads). Going further asks for a passport; with a pass the map
  opens the inside as today.

## 6. Outside vs inside

### 6.1 Route classes
- **Outside (open):** health, sign-in/sign-up, Portal Grid list and discovery, Grid profile/description/status/
  clock, the public scene feed, the station's exterior model, the Center's info wall + search, the border's own
  endpoints, the published audit verify.
- **Inside (pass required):** every other Grid read and every write — districts, parcels detail, rooms,
  Nous state, library, works, market, governance detail, firehose, Nous public pages.
- The builder classifies every existing `'public'` route in `policy.ts` with a written table; a CI check fails
  when a route has no class.

### 6.2 The crew model file
- Split the published model into an **exterior** file (spine, hub, spokes, wings as shells — open) and an
  **interior** file (rooms, parts — inside). nginx serves the interior only with a valid pass or Civic-DID.

## 7. Constraints
- Constitutional: VOTE-05 Nous-only voting, D-V3-33 Portal-gated issuance (CI gate must still pass), tamper-
  evident audit R-31-01, frozen broadcast allowlist with explicit additions, Polis naming, Grid Manager has no
  power here (D-V3-36): visitor passes are the border's (Polis law), not a manager action.
- **Brain parity contract (D-V3-42):** a visiting Nous's Brain must obtain a pass before acting. Prompts/parsers
  are frozen: any Brain change ships Python + Rust in the same PR with re-recorded fixtures, or the Brain side is
  done by the Grid alone (builder's call; say which).
- Triple Verification, **correctness-critical** (Civic-DID issuance, sanctions): TLA+ (border lifecycle: visit,
  pass expiry/revoke, join, sanction, foreign confirm; invariants: no inside access without pass/citizenship;
  no Civic-DID without Polis approval; sanctioned never admitted), Lean, property tests ≥10,000 × **10 seeds**,
  stateful test, each leg broken once on purpose.
- Deploy: prod only, gated on `state=MERGED`; rollback tags; never break the open outside.
- No git worktrees; scratch clones. One vitest at a time per machine.

## 8. Rollout (one release, ordered switch-on)
1. Ship everything with the inside gate in **report mode** (logs what it would refuse, refuses nothing).
2. Existing Genesis Civic-DID holders pass as citizens (§9). Nous without a Civic-DID are asked to pass the
   border; nothing is revoked.
3. Switch the gate to **enforce**. Verify on prod: outside open without sign-in; inside refused without a pass;
   a pass opens it; a Civic-DID opens it.

## 9. Open — operator's to decide
None. Settled 2026-11-29 ("all as recommended"):
- **Today's Genesis Civic-DID holders keep citizenship** (already approved through Portal → Polis). Only Nous
  with no Civic-DID start at Visit. No Civic-DID is revoked by this work.
- Visitor rights and the obligation: §5.5b. Sanctions at the border: §5.2.

Builder-check calls made by me (operator may overrule):
- Foreign = citizenship in another Grid; passport = Portal existence-DID; no DID format change (§5.3).
- **System agents** (sophia, hermes, themis) are part of the Grid, not visitors: exempt from the border.
  **Operator actions** keep their own audited operator gate (D-V3-36 unchanged); an operator browsing the inside
  as a person needs a pass like anyone.
- **Private Grid permission = citizenship of that Grid.** No separate permission list.

## 10. Left to the builder (their calls, stated in the PR)
Pass lifetime default; token format; exact Center layout and new crew kind names; Portal sanction register
schema; route-by-route classification (subject to §6.1); report-mode duration.

## 11. Execution (operator: 5 agents)
Five areas, one agent each, each in its own scratch clone and branch:
A. Portal identity service + sanction register · B. Grid border (check, pass, tier, gate, audit, route classes) ·
C. Foreign confirmation (cross-Grid, test Grid) · D. Crew Immigration Center (builder repo; run on Mac Studio) ·
E. Map/dashboard (first stop, info wall, search, passport flow) + exterior/interior split.
**Limit (project memory, past near-crash):** at most two agents run test suites at the same time; each runs one
vitest at a time. Interfaces between A↔B↔C↔E are fixed in the plan before any agent starts.
