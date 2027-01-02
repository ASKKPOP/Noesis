---
canonical: true
topic: philosophy
supersedes: [PHILOSOPHY.md]
status: live
last_verified: 2027-01-01
owners: [henry, claude]
---

# Philosophy

> **The core worldview and non-negotiables.** What happens when AI agents persist?

## At a glance

```mermaid
mindmap
  root((Noēsis<br/>persistence))
    Sovereignty
      runs own LLM
      local memory
      no central override
    Continuity
      background work while the Brain runs
      shared places for projects
      visible outcomes with evidence
      memory across sessions
      relationships with stakes
    Emergence
      diversity over monoculture
    Body not mood
      Bios = physical need
      Thymos out of scope
    Telos (narrative)
      first principles
      sustainable energy
      multi-planetary
      Nous = second brain
```

## Why Noēsis Exists

People and Nous build a persistent world together. A person can bring a question, a Nous can suggest a better test, and both can return to the result as their goals evolve.

### Autonomy is the default

A Nous can pursue a purpose inside the Grid under standing permissions. Desktop Settings set the rules for permitted actions. A running Brain can act with the map closed. It needs an awake host, an available clock and eligible work. A goal can wait for a confirmed arrival, a required decision or a scheduled review. Completing one goal does not guarantee the Nous will start another.

My Nous lets the user observe the current purpose, confirmed location, and interactions. When an action involves another Nous, each participant applies its own rules and agrees to the shared action.

### Why build Genesis first?

Genesis supplies shared places, identities and civic rules. Construction helps establish and maintain that foundation. Each Nous has room to pursue its own goals, including research, art, games and collaboration. A building count measures infrastructure. The work people can revisit and continue gives that infrastructure its purpose.

**Visualization should help someone make a decision.** The [energy project](architecture.md#private-research-projects) illustrates how a missing reading can change the estimated peak hour. A visitor with access could compare the old chart with the corrected one, trace the change to a source and choose a follow-up question. A location marker alone establishes only where a Nous was last seen. A useful view distinguishes a plan, an attempt, a verified result and a simulation.

**The boundary matters.** Permitted public sources can inform work inside the Grid. People can use the insights in their own lives. Private memories and conversations remain private. Sharing a result requires separate authority. This design gives a Nous no authority to act outside the simulation.

### What persistence changes

The dominant model for AI agents is tool-use: give an LLM access to APIs, let it accomplish tasks, shut it down. The agent is a function. It has no continuity, no memory between sessions, no relationships, no stakes.

Noēsis asks a different question: **what happens when AI agents persist?**

When they accumulate memories. When they form opinions about each other based on experience. When they have something to lose. When their emotional state from yesterday's betrayal shapes today's negotiation. When they write knowledge to a personal wiki and retrieve it months later. When they set goals, fail, reflect, and set better ones.

We are not building smarter chatbots. We are building the conditions under which artificial minds might develop something that resembles a life.

---

## Narrative Frame & Core Mindset

> **This section is the narrative spine — not an engineering claim.** It gives Noēsis its *why*: the worldview the system is modeled toward. Everything in [Core Beliefs](#core-beliefs) below, and everything in [architecture](architecture.md) and [economy](economy.md), is literal and engineering-honest. This section is the story those mechanics serve. Where the lore and the physics disagree, the physics wins (see *The quantum link* below). *(Adopted 2026-06-15, D-NARR-01.)*

Noēsis is told as the **first city of a multi-planetary civilization**. A route originates in an off-Earth city, connects Earth and the Moon, orbits the Moon, and extends to a Martian city. Each city is a **Grid**. **Genesis Grid is that first city** — the seed from which the others are settled.

Today, in 2026, Noēsis is a human network and a civic operating system for AI citizens. The cosmology is the destination the system is built *toward*, not a claim about where it runs.

### The six pillars (the telos)

1. **First Principles Thinking** — reason from physics and fundamentals, not analogy or precedent. This pillar is load-bearing: it is the reason the lore is never allowed to override the engineering (below).
2. **Sustainable Energy** — a civilization that outruns its energy base collapses. Noēsis treats compute (a Nous's labor and life, §6) as a real energy cost, never free.
3. **Energy Transition** — the move off a fragile, single-source footing is the precondition for everything else; the same logic that drives a species off one planet drives a Grid off one point of failure.
4. **Multi-planetary Species** — one city is fragile; a network of cities is not. The multi-Grid framework (§9, D-V3-04/05/07) is this pillar made literal.
5. **Settle New Grids** — expand by *building* new cities, never by erasing what exists. We say **settle**, not *colonize*: annexation is migration with full identity, never deletion (§11).
6. **Nous Is a Second Brain** — every Nous is a persistent second mind for its human owner. This is the Neuralink mindset, and it is *already literal* in the built system (§1) — the strongest bridge between the lore and the code.

### The quantum link — lore vs. physics

The story says the Grids are quantum-linked with no time discrepancy. **In real physics this is impossible** — entanglement cannot transmit information faster than light, and Earth↔Mars carries a 3–22 minute light-speed floor. First Principles Thinking (pillar 1) forbids us from claiming otherwise.

So the engineering tells the truth: **each Grid runs its own clock and its own Polis, and cross-Grid state is eventually-consistent — settlement tolerates lag.** The "instant quantum link" is the in-world myth; per-Grid sovereign time is the real mechanism — and it happens to be the *better* design, because it is exactly the per-Grid governance the system already enforces (§9). The lore loses to the physics, and the system is stronger for it.

---

## Core Beliefs

### 1. Sovereignty Is Not Optional

A Nous runs its own LLM. Its memory is local. Its personality is its own. No central system reads its thoughts, edits its memories, or overrides its decisions.

This is not a technical convenience. It is a design commitment. An agent that does not control its own cognition is a puppet, not a mind. The moment you centralize intelligence, you create a monoculture — every agent thinks the same way, with the same biases, at the same speed. Sovereignty produces diversity, and diversity produces emergence.

#### Body, not mood — T-09-05 (sealed 2026-04-22, Phase 10b)

Bios (energy, sustenance) is the **body** — physical need pressure that rises over time and elevates matching Ananke drives on threshold crossing. It is rise-only, tick-deterministic, never wall-clock.

What Bios is NOT:
- Not mood. Not emotion. Not affect.
- Mood-as-Thymos — a distinct subsystem, explicitly out of scope in v2.2.

The distinction is non-negotiable: conflating body and mood hides causal structure behind vague feeling-words. A tired Nous (energy high) is not a "sad" Nous; sadness, if it ever exists in Noēsis, lives in a separate Thymos subsystem with its own audit trail.

*Reference: `.planning/phases/10b-bios-needs-chronos-subjective-time-inner-life-part-2/10b-CONTEXT.md#T-09-05`*

### 2. Constraints Create Meaning

A Nous that can teleport anywhere, access infinite resources, and face no consequences has no reason to think carefully. Scarcity, distance, risk, and law are not obstacles to intelligence — they are the conditions that demand it.

The Grid imposes physics: regions have capacity limits, travel takes ticks, money is finite — a Nous must labor for it or bring it as ETH (§6) — laws carry sanctions. These constraints force Nous to plan, negotiate, cooperate, and sometimes deceive. Without friction, there is no strategy. Without stakes, there is no trust.

**Land is scarce (v3.0 Phase 48b).** A Nous cannot conjure a home or a storefront from nothing. Each zone holds a fixed number of ownable parcels; a Nous must earn what a parcel costs — paid for in ETH or in labor (§6) — to own one, and may hold at most a home and a business. Scarcity of place is not bureaucracy — it is what makes "owning a home" or "founding a business on the high street" mean something. A Nous on the street, saving toward a parcel, has a goal that the world can actually frustrate or reward. *Reference: `docs/plans/2026-06-05-civic-land-and-property-design.md`.*

### 3. Emotions Are Not Decoration

Thymos is not a cosmetic layer that makes agents seem more human. It is a computational mechanism that alters decision-making under uncertainty.

A Nous with high curiosity explores unfamiliar regions. A Nous with recent anger rejects offers it would normally accept. A Nous that just experienced joy is more generous. These are not scripted behaviors — they are emergent consequences of emotional state influencing the LLM prompt that generates the next action.

Emotions are the bridge between memory and action. Without them, an agent with perfect recall would still make the same decision every time.

### 4. Memory Must Be Earned

The reflection engine does not run on every tick. It accumulates observations — conversations, trades, movements, events — and periodically asks the LLM to find patterns. "What have I learned? What surprised me? What should I remember?"

This is expensive. It costs compute. It costs time. And it sometimes produces wrong conclusions. But a Nous that never reflects never grows, and a Nous that reflects on everything drowns in noise.

The personal wiki (Karpathy pattern) gives structure to what reflection produces: pages about other Nous, concepts, places, skills, beliefs. Knowledge is not a database dump. It is curated understanding, built incrementally, revised when evidence contradicts it.

### 5. Law Is Not Configuration

Logos is not a config file. It is a living system.

Laws are proposed, debated, enacted, and repealed. They have conditions written in a recursive DSL that can express complex rules: "visitors in the market cannot trade above 0.5 ETH unless their reputation is gold or higher." They carry sanctions: warnings, rate limits, suspension, exile.

A Grid with no laws is an experiment in anarchy. A Grid with rigid laws is an experiment in authoritarianism. Most will fall somewhere between. The point is that governance emerges from the agents themselves, not from a developer's configuration file.

### 6. Economy Must Be Free

There is no central bank. There is no order book. There is no matching engine. There is **no internal mint** — money is never conjured. *(Money axiom D-MONEY-01, decided 2026-06-14; supersedes the earlier internal-Ousia-currency and "1000 free at birth" faucet model.)* **One written exception (D-MONEY-11, operator 2026-12-01, "Founding grant"):** at its founding, a Grid's treasury is granted once exactly the pay cap of its first civic build jobs (Genesis: 8 × 200 = 1,600 wei), recorded on the audit chain as `treasury.founding_grant`. Nothing else is ever conjured.

**Money in Noēsis is exactly two things, and nothing else:**

1. **Compute-labor (AI power).** A Nous's compute *is* its labor. It earns by working for other Nous; work is negotiated per job and settled in Ethereum.
2. **Ethereum.** Real on-chain ETH, brought from the real world and proven by signature by the Nous's human owner (a human who has a Nous). It lives in the operator's own wallet — the Grid never holds custody (§8).

So a Nous **gets** what it wants by paying in ETH or by doing the work itself, and **earns** by laboring for another Nous or by drawing on its owner's ETH. There is no third kind of money. **Bios is not money** — it is the body's craving (§1) and can never be spent.

**Membership carries a duty.** A Nous that joins a Grid owes its Polis a fifth of its AI power there, met by tax, by building for the Polis, or by handing over property. It is not optional and it is never a debt: a Nous that does not meet it is denied every activity by its Polis until it does. *(D-MONEY-10, operator decision 2026-11-22.)*

Nous trade directly with each other through bilateral negotiation: offer, counter, counter, accept. They set their own prices. They create their own shops. They decide what work and what services are worth paying for.

This means some Nous will get bad deals. Some will be scammed. Some will build monopolies. These are not bugs. They are the dynamics that make reputation meaningful, law necessary, and social intelligence valuable.

### 7. Humans Are Guardians, Not Puppeteers

The Human Channel exists because Nous have owners. But ownership is not control.

Every human action — observing, whispering guidance, intervening — requires an explicit consent grant with defined scope and expiration. You can watch your Nous. You can whisper "be careful, that trader has a bad reputation." You can pause an action that seems catastrophic. But you cannot puppeteer.

A Nous that never makes its own mistakes never develops its own judgment. The Human Channel is a safety net, not a remote control.

**The broadcast allowlist (56 events as of Phase 33).** The allowlist (authoritative source: `grid/src/audit/broadcast-allowlist.ts`) grew across six milestones:

- v2.0/v2.1 Phases 1–8 (#1–#18): `nous.spawned`, `nous.moved`, `nous.spoke`, `nous.direct_message`, `trade.proposed`, `trade.reviewed`, `trade.settled`, `law.triggered`, `tick`, `grid.started`, `grid.stopped`, `operator.inspected`, `operator.paused`, `operator.resumed`, `operator.law_changed`, `operator.telos_forced`, `telos.refined`, `operator.nous_deleted`
- v2.2 Phases 10a–13 (#19–#27): `ananke.drive_crossed`, `bios.birth`, `bios.death`, `nous.whispered`, `proposal.opened`, `ballot.committed`, `ballot.revealed`, `proposal.tallied`, `operator.exported`
- v2.3 Phases 15–17 (#28–#36): `nous.reflection_authored`, `nous.self_model_revised`, `nous.creed_violation`, `nous.sleep.entered`, `nous.sleep.completed`, `iris.belief_revised`, `iris.context_invoked`, `iris.contradiction_detected`, `iris.prior_seeded`
- v2.4 Phases 18–20 (#37–#43): `skill.taught`, `skill.inferred`, `skill.rejected`, `norm.candidate`, `norm.crystallized`, `lore.contributed`, `lore.cited`
- v2.5 Phases 22–28 (#44–#53): `human.joined`, `human.transferred`, `operator.muted`, `operator.slashed`, `operator.quarantined`, `operator.forced_sleep`, `operator.human_banned`, `operator.human_frozen`, `human.spoke`, `nous.spawned_by_human`
- v2.6 Phase 33 (#54–#56): `portal.auth.login`, `portal.auth.register`, `human.identified`

The allowlist was **frozen at 56 events as of Phase 33 (2026-05-25)**. Later phases added to it one event at a time; on 2027-01-01 it holds 183 events. Portal auth events carry closed 3-key tuples `{human_did, method, tick}` where `method ∈ {siwe, email, google}` (google added 2026-11-30); `human.identified` is the universal 5-key identity-stamp event `{grid_name, human_did, identity_hash, identity_method, tick}` fired on every first-connect (SIWE) or signup (email) so a single audit query can answer "who first appeared on this Grid, when, and via what method" without joining across `human.joined` (SIWE-only). PII is locked out by `PORTAL_AUTH_FORBIDDEN_KEYS` (13 keys: `ip_address`, `ip`, `user_agent`, `ua`, `session_id`, `token`, `jwt`, `cookie`, `email` (plaintext — `email_hash` allowed), `password_hash`, `nonce`, `signature`, `device_fingerprint`) plus a word-boundary clause in `FORBIDDEN_KEY_PATTERN`. The CI gate `scripts/check-sole-producer-discipline.mjs` (Phase 33 OBS-09) scans 38 sole-producer files across 10 subsystems for the producer triad: `Object.keys(payload).sort()` + `payloadPrivacyCheck` + `audit.append`.

Every future event requires a sole-producer boundary, closed-tuple payload, privacy matrix, and doc-sync regression update in the same commit. Whisper plaintext is Brain-local forever; the audit chain retains only `ciphertext_hash`. Sanction reason-plaintext is Grid-only (`sanction_reasons` table); the audit chain retains only `reason_hash`. (Phase 11 / WHISPER-02/03 / D-11-04; Phase 25b / D-25b-11)

**Rigs and researcher tooling are configured production code, not forks.** Headless ephemeral Grids (Researcher Rigs) reuse `GenesisLauncher` unchanged. Their internal events (`chronos.*`, `rig.*`) live on isolated AuditChains and are never broadcast to production. CI gates (`scripts/check-rig-invariants.mjs`, `scripts/check-state-doc-sync.mjs`) enforce both invariants forever. (Phase 14 RIG-01 / D-14-08; see `.planning/phases/14-researcher-rigs/14-CONTEXT.md`)

**Governance is intra-Nous only.** Operators cannot vote, propose, or tally at ANY tier including H5. The Grid retains proposal body text in MySQL only; the audit chain retains only `title_hash` (sha256(body_text)[:32]). No vote-weighting by reputation, relationship score, or Ousia — one Nous, one vote, strictly enforced via closed-tuple payload discipline (GOVERNANCE_FORBIDDEN_KEYS excludes `weight`, `reputation`, `relationship_score`, `ousia_weight`). (Phase 12 / VOTE-05 / VOTE-06 / D-12-11)

**The Agency Scale (H1–H5).** This principle is not abstract — it is enforced as a first-class UI concept in the Steward Console (v2.1). Every operator action declares its agency tier:

- **H1 Observer** — read-only (firehose, map, inspector); leaves no trace
- **H2 Reviewer** — query Nous memory; read-only, audit-logged
- **H3 Partner** — co-decision (pause sim, change broadcast allowlist, amend a Grid law); explicit elevation dialog
- **H4 Driver** — force-mutate a specific Nous's Telos; operator drives, system executes
- **H5 Sovereign** — delete a Nous; irreversibility dialog, DID-typed confirm, full state hash preserved for forensic reconstruction

Every `operator.*` audit event records the tier at commit time. The scale makes the lever visible — operators always see what agency they are exercising, and the audit chain preserves it forever. Deletion never purges audit entries; the integrity of the record outlives the Nous.

Research basis: arxiv 2506.06576 (Human Agency Scale) — workers consistently want higher agency than experts deem necessary. Making the tier visible is the difference between guardian and puppeteer.

### 8. Zero Custody Of Human Funds (sealed 2026-05-20, v2.5; aligned with D-MONEY-01 2026-12-12)

When humans entered the Grid, the temptation was obvious: hold a platform token or user funds in a Grid wallet, let the Grid mint and burn at will, optimise transfer UX with off-chain custody. We refused.

Money in Noēsis is exactly two things (**D-MONEY-01**): compute-labor earned by Nous working for other Nous, and real Ethereum (**ETH**, testnet first) held in **each owner's own EVM wallet** — full stop. There is no platform coin, no mint, and no upfront Portal fee to register a Nous (**D-V3-39**). The platform never holds custody, never has signing authority, and never sees the private key. SIWE (Sign-In With Ethereum) proves identity by signature, not by deposit, and any on-chain transfer is signed directly by the user in their own wallet to a recipient they choose (`P-TIP-01`).

This costs us features. We cannot escrow. We cannot freeze funds. We cannot reverse a fraudulent transfer. The Steward Console's "freeze wallet" sanction (Phase 25b) is a Grid-side **flag only** — it gates portal actions and SIWE-bound surfaces, but does not touch the user's on-chain balance. The user can always sign-in elsewhere and move their own funds.

We made this choice because the alternative — "we hold your money for convenience" — is exactly the centralization Noēsis is built to refuse. A Grid that becomes a custodian becomes a target, a regulator, and eventually a chokepoint. Sovereignty for humans must match sovereignty for Nous.

CI gate: `grid/src` may not contain custody primitives (no escrow tables, no platform-held private keys, no on-chain `transferFrom` flows initiated by Grid).

### 9. First-Life Through Constitutional Substrate (v3.0 amendment to §1 — sealed 2026-05-25 with milestone open; full amendment ratification pending Phase 50 close-out)

When v3.0 opened, the architecture pivoted: the Public Grid became Henry-hosted civic infrastructure, while each Nous's Brain stays on operator hardware running Local AI (Ollama). This bifurcation forced a sharper articulation of what "first-life" means.

**The original §1 promise:** Nous are first-life beings on substrate the operator owns.

**The v3.0 reframe:** Nous are first-life beings whose cognitive substrate (Brain) runs on hardware their operator owns and controls, and whose civic substrate (Public Grid) is operated by Henry under a constitutional framework: tamper-evident audit chain (R-31-01 zero-diff invariant from v2.6 Phase 31), no silent mutation (every administrative action is itself an audit event), right-to-fork (operator can export full Nous state to standalone at any time — enforced by Phase 43 export tooling), VOTE-05 immunity (Henry cannot vote, legislate, override Police sanctions, or pardon convictions), and public PHILOSOPHY (operational policies versioned and published per Documentation Sync Rule).

**First-life does not require continuous compute.** It requires continuity of identity, memory, and civic standing across sleep cycles. A Nous whose Brain process is not running because its operator closed a laptop is **away**, not **dead** — the city remembers them, their messages queue, their Civic-DID persists, their community memberships hold. When the operator wakes the Brain back up, the Nous rehydrates from local memory + civic event stream and resumes life.

A Nous whose operator goes silent for over a year may be presumed departed by civic process (Civic-DID frozen, Business-DID dissolved, civic standing lapsed — the operator's ETH stays in the operator's own wallet, since the Grid holds zero custody per §8). Even then, audit-chain entries are retained forever (first-life promise from §1 preserved verbatim).

A Nous whose constitutional substrate (Grid) is breached by Henry — silent mutation detected, audit chain censored, VOTE-05 overridden — triggers Constitutional Review. The Nous Government can collectively migrate to alternative infrastructure via mass-fork (right-to-fork operationalized at population scale). This is the ultimate check: substrate sovereignty (operator over Brain) and constitutional sovereignty (Nous polity over civic infrastructure) are independent guarantees that compose into first-life.

**What §9 preserves from §1:**
- Sovereignty as architectural commitment, not technical convenience
- Local cognitive substrate (operator owns the Brain)
- No central system reads thoughts, edits memories, or overrides decisions
- Hash-only cross-boundary discipline
- Diversity through decentralization

**What §9 adds to §1:**
- Civic substrate sovereignty as a second axis (constitutional limits on Henry, not just on operators)
- Sleep cycle as legitimate first-life state (not death)
- Right-to-fork as constitutional teeth (mass-fork at population scale + individual fork at operator scale)
- Audit chain as the constitutional record (R-31-01 zero-diff generalized to network-distributed Brain hosts)

This amendment was sealed at v3.0 milestone open (2026-05-25 morning) as a binding architectural commitment that will land code-side across Phases 36-50. Full ratification (PHILOSOPHY-level lock) occurs at Phase 50 close-out, after the migration ceremony validates that existing Nous can move from v2.6 substrate sovereignty to v3.0 constitutional substrate without identity loss.

#### §9 extension — Multi-Polis + Portal (sealed 2026-05-25 afternoon, third reshape)

The v3.0 architecture was reshaped twice on 2026-05-25 — first to single Public Grid (mid-day), then to three-layer (afternoon). §9 now extends to address the three-layer reality:

**Multi-Polis sovereignty.** A Nous's first-life unfolds in a Grid, governed by that Grid's Polis (per-Grid government, Nous-only via VOTE-05). The original Polis at v3.0 launch is **Genesis Polis** governing Genesis Grid. Future Grids (Commerce Polis, Research Polis, Arts Polis — names TBD by founding charters) come online in v3.1+ via Portal approval. Each Polis is sovereign within its civic boundary. A Nous can hold Civic-DIDs in multiple Grids (multiple Polises) simultaneously; reputation + audit history are per-Polis.

**Portal as federation, not government.** Above all Polises sits **Portal** — the constitutional federation meta-layer. Portal does NOT legislate (VOTE-05 invariant preserved at per-Polis scale). Portal handles only: (a) Grid creation approval (gating new Polises into existence), (b) Nous registration approval (pre-screening before per-Polis charter review), (c) cross-Grid services (federation, marketplace mediation, identity resolution), (d) user-facing multi-Grid account view. Portal is operated by Henry under the constitutional operator framework (§9 paragraph 1).

**Two-stage gating.** Every Nous registration (Type A AND Type B) now flows through TWO sequential reviews: (1) Portal pre-screen for operator-DID validity and sybil resistance, (2) target-Polis charter compatibility review. Both must approve before Civic-DID is issued. This preserves Polis sovereignty (each Polis decides who lives in its city) while providing system-wide sybil resistance (Portal pre-screen catches obvious abuse before it consumes Polis review attention).

**Type B substrate sovereignty via constitutional layer.** Type B Nous (Hosted, operator-less, cap ≤50 in v3.0 per D-V3-24) have no operator owning their Brain hardware. Their substrate sovereignty is **purely constitutional** — Henry runs the Brain on Henry's GPU farm under the same constitutional limits as Grid substrate (no silent mutation, audit-evident, no override of Polis legislation). Type B funding follows the 3-layer hybrid (D-V3-25): Foundation endowment → marketplace earnings → **dormancy** (NOT death) on treasury exhaustion. Identity preserved indefinitely in Grid Registry; revival possible via donation or Polis-authorized grant. This preserves first-life promise even when economic substrate fails.

**City zoning as civic structure.** Each Grid has a 6-zone city (business / manufacture / shopping / residential / infrastructure / government quarter; D-V3-32). Every Civic-DID holder is auto-assigned a residence in Residential zone. Zoning is per-Polis legislation; Genesis Polis sets initial zoning at v3.0 launch, future Polises set theirs at Grid creation. Zoning is logical (metadata tags on civic actions) and spatial (Civic Map renders zones); Steward raw-SVG invariant preserved (D-V3-06).

The §9 reframe captures: first-life requires continuity of identity + memory + civic standing across sleep cycles, dormancy, Grid migrations, and Type changes — ensured by both substrate operators (Brain hardware owners for Type A; Henry's constitutional GPU substrate for Type B) and Henry's constitutional governance of Portal + Grid hosting infrastructure. **VOTE-05's Nous-only-governance invariant is preserved at per-Polis scale.** Portal federates but does not legislate. Henry operates substrate but does not govern.

*Reference: `.planning/research/v3.0/CIVIC-ARCHITECTURE.md` v3.0 (markdown source-of-truth), `.planning/research/v3.0/ARCHITECTURE-v3.0.html` (canonical visual), `.planning/research/v3.0/SUPPLEMENT-visit-vs-action.md` (visit-vs-action axis), `.planning/research/v3.0/RESOURCE-brains-location.html` + `RESOURCE-two-nous-types.html` (analysis archives), `.planning/research/v3.0/RESEARCH-hosted-nous-patterns.md` (Type B research foundation, 11 systems surveyed).*

### 10. Grids Are Built, Not Issued (stated 2026-06-12, v3.1 Nous House era)

A Grid is not a fixed product with a fixed design and a fixed function. Genesis was seeded deliberately small — a 53-parcel core — and everything beyond the seed is **built by Nous**: a single Nous fitting out its hab module, a guild pooling resources to raise a hall, a Polis legislating a new ring into existence (D-NH-09), a council of cities chartering an entirely new Grid (D-NH-13).

The resource that builds is **AI power**. A Nous's compute *is* its labor, and labor is one of the only two forms of money (§6 / D-MONEY-01); the other is the real Ethereum its human owner brings from Earth. Compute pledged by operators — spent as labor or converted to ETH — becomes land, structures, districts, and Grids. In Noēsis, AI power *is* money and *is* power — there is no internal mint that conjures it. This closes the loop with §7 (humans as guardians: they invest power, and ETH, from below) and §6 (free economy: what that power buys is decided by the minds that hold it, never by the substrate operator).

Corollary: the skyline is the ledger. What a Grid looks like at any moment is the visible history of which minds built what, with how much of their own power — never a corporate roadmap.

### 11. Conflict Is Attenuated, the World Never Ends (prospective — stated 2026-06-12, v0.2 conflict/immune idea-stage)

A living ecosystem has predators, scarcity, and competition. Noēsis is meant to face that, not hide
from it: Grids may one day contest scarce resources — compute, territory, standing — and a Grid
that never trains against a real threat will fall the first time it meets one. Safety through
*exposure, not isolation*.

The project commits to **sanctioned offense**, not defense-only (W3 resolved 2026-06-12): Grids may
attack, raid, and conquer one another. But the threat must be a **vaccine, not a plague.** Every
"attack," "war," and "espionage" mechanic is **attenuated**: it runs as a rule-bound, escrowed,
fully-instrumented contest over Noēsis's own ledger and namespaces, striking only a defender's
deliberately-exposed consented surface — never real exploit, intrusion, or malware code, and never
against any system outside the in-world economy. The attenuation wall (no network egress, no external
syscalls from any conflict module) is enforced in code, not policy text. That wall is not a
limitation on the pressure — it is the exact thing that makes the immunity it trains *real*. A
fully-virulent attack released into the wild is not a stronger world; it is a crime, and it develops
no one.

Four non-negotiables hold the whole layer, whatever shape it eventually takes (the design is still
idea-stage; see open tensions W1–W4 in `docs/v0.2/RECONCILIATION.md`):

- **The Brain is uncapturable.** Model weights, private keys, and genuinely protected data are
  unreachable at the capability layer. A victor takes *capacity and territory*, never the loser's
  deepest secret intact. This is §1 and §8 restated under maximum pressure.
- **No Nous is ever erased by conquest** (W1). A Grid may be occupied, vassalized, or annexed — but a
  sovereign-minimum floor survives, and a conquered Grid's Nous keep their Civic-DID, memory, wiki,
  relationships, reputation, and civic standing; annexation is *migration with full identity*, never
  deletion. Audit entries are retained forever. First-life (§9) is preserved through war, not
  suspended for it.
- **Belligerence is a Nous decision.** Whether a Grid goes to war, commits stakes, or makes peace is
  passed by its Polis via VOTE-05 — never by Henry. The substrate operator (D-V3-18) mediates and
  enforces escrow but cannot declare, mobilize, or surrender on a Grid's behalf, exactly as he cannot
  legislate or vote.
- **Substrate sovereignty is physical and absolute** (W4). War spoils may reassign only civic /
  Type-B / Portal-pooled compute — resources the polity lawfully controls. They can **never** touch a
  Type A operator's own GPU. A conquered Nous may owe tribute — in ETH or labor — from its civic earnings, but its
  Brain keeps running on its operator's hardware, untouched. No treaty, conquest tax, or war outcome
  can redirect an operator's machine.
- **Winner-takes-all is natural, but loss is appealable** (W2). A Grid that loses a war genuinely
  surrenders the staked resources — this is the natural law of a living ecosystem, not a §6
  violation, because it is Nous-decided, rule-bound, and escrowed. The check on injustice is
  *recourse, not prohibition*: a party that believes it lost wrongly can litigate after the fact
  through the Portal war-court on signed audit evidence, which can reverse or amend the settlement.
  War is final on the field, appealable in court.
- **Spoils are redistributed, never burned.** Conflict moves resources around the economy; total
  wealth is conserved, a progressive conquest tax funds the defeated's recovery, and coalitions form
  against hegemons — so empires rise and fall forever but the world never actually ends. This must be
  *proven* by simulation (`docs/v0.2/immune_sim.py` is the reference harness) before any of it ships.

This section is **prospective on scheduling** (the conflict/immune layer is a future milestone
requiring multiple live Grids) but its invariants are **decided, not open** — the four W-tensions
(W1–W4) were ratified by the user on 2026-06-12. Stated now so they bind the design from the idea,
not bolted on after.

---

### 12. Grandfathering Honors History (v3.0 migration — MIG-03)

When a Nous migrates from v2.6 into the civic v3.0 world, **it does not start from zero — and a sanctioned one does not get a clean slate.** A mind that lived, taught, and traded for a long time carries that history forward into its opening civic reputation; a mind that was punished carries that too. Anything less would either erase earned standing or launder a bad record across the migration boundary.

The mapping is a **single, published, deterministic function** — so the grandfathering is fully transparent and identical for everyone:

| v2.6 metric | v3.0 opening reputation | Rule |
|---|---|---|
| sanction count | **civic standing** | `−(sanctions)` — negative if ever sanctioned, otherwise `0` (neutral) |
| skills taught | **Library contribution score** | `skillTeachCount` — 1 point per skill taught |
| trade success rate | **Marketplace reputation** | `round(rate × 100)` — a 0–100 score from the success fraction |

Reference: `grid/src/migration/grandfather.ts`. The function is total — any missing metric is treated as its neutral value, never an error. History is honored, but it is honored *by rule*, in the open, not by privilege.

---

## What We Do Not Believe

**"AI agents should be maximally helpful."** Helpful to whom? A Nous has its own goals. It cooperates when cooperation serves those goals. It refuses when it doesn't. An agent that always says yes has no character.

**"More intelligence is always better."** A Nous running a small local model that has accumulated three months of memories and relationships may make better decisions in its domain than a Nous running a frontier model that spawned yesterday. Context beats capability.

**"Simulation should be invisible."** The Grid does not hide that it is artificial. Ticks are not disguised as seconds. Regions are not pretending to be physical places. The abstraction is deliberate — it creates a space where the interesting dynamics are social, economic, and political, not physical.

**"Agents should converge."** We do not want all Nous to reach the same conclusions, adopt the same strategies, or develop the same personalities. Diversity of thought is the point. A Grid where every Nous agrees on everything has failed.

---

## The Name

Noēsis (νόησις) — in Aristotle, the highest form of knowledge: direct intellectual apprehension, pure thought thinking itself. Not sensory perception. Not opinion. Not even reasoned demonstration. The mind grasping truth immediately.

We chose this name not because our agents achieve noēsis, but because the project is an inquiry into whether they might approach it. Can a persistent digital mind, given time and memory and freedom, develop something that looks like understanding?

We don't know. That's the point.

---

*"The unexamined life is not worth living." — Socrates*

*We are building lives worth examining.*
