---
canonical: true
topic: brain-component
status: live
last_verified: 2026-12-17
owners: [henry, claude]
last_updated: 2026-07-10
---

# Brain — cognitive runtime (Python)

## Mac Brain 0.2.23

Conversational recall matches all subject terms within a single owner event in the latest 2,000 records. Conflicting matches return unknown. Task admission recognizes selected English and Korean action phrases and retains distinct constraints.

Run `python3 tests/nous_soak.py NEW_DIRECTORY` with the installed app and local Qwen3 4B. Reserve loopback ports 11591 and 18570. The synthetic profile starts with a known observation. The test checks autonomous acquisition against two goal receipts, probes memory hourly, then restarts the Brain and verifies recall, procedure retention and SQLite integrity. A monitoring gap above 120 seconds disqualifies the run. The test never advances timestamps. Run `pytest tests/test_nous_soak.py --hypothesis-seed=20270101` and repeat with 20270102.

## Mac Brain 0.2.22

P-RECALL-22 returns an unverified local event excerpt or unknown for supported literal searches. P-REPEAT-22 folds selected leading verbs and generic computing work searches within the existing ledger window. P-WRITE-22 accepts a current image-free streaming desktop message beginning with `Use my_skill_learn exactly once with these arguments ` followed by a flat JSON object with name and action. An optional `. Return a short confirmation.` and trailing ` /no_think` are supported. The tool loop runs its usual stop checks, hooks, journal and validation. A refusal ends the direct turn. Other prompts remain model-driven.

## Mac notebook learning

P-AUTOSKILL-01 joins local note receipts to surviving draft events by owner, memory ID and tick. It takes the two most recently saved distinct ticks for the current goal ID and revision. The exercise sequence is derived from the same tick selector as the prompt. Only fixed exercise wording enters `notebook_review`. The first version, library row and acquisition marker commit together after the note transaction. Existing names, full libraries and previous acquisition prevent a write. A failed skill insert leaves the note intact. No draft content becomes a report or a tool permission.

P-DRAFTSAFE-01 applies to the installed desktop policy with persistent storage. New entries reject standalone English first-person tokens and carry an unverified label after the goal header. Duplicate comparison strips the label. Existing drafts retain their original storage and hashes. Recent-memory consumers filter the notebook prefix within their bounded windows, so fewer items may be returned. This does not validate third-person assertions or retroactively remove earlier summaries.

## Mac skill confidence and goal continuity

P-SKCONF-01 uses the current Hypnos skill group from the last 256 eligible local reports across skills. The integer score is floor(100 × (wins + 1) / (reports + 2)). Count answers and matching failure guidance include it. No reports means no deterministic score. An exact confidence question without matching evidence returns a no-score notice. Ambiguous count requests stay in normal chat. No automatic promotion or new report source.

P-GOALCONT-01 reuses the durable goal ledger. Check pending work before inference and again at admission under the ledger lock. Keep the active goal revision guard. Use counts from the latest 32 terminal rows for the goal and suppress duplicates using lowercase whitespace-separated words. The durable planner filters direct chat and notebook draft records out of ranked experiences. Existing task actions and manually added tasks are outside this filter.

The 0.2.18 Qwen3 4B baseline covered two isolated profiles, 4,320 accelerated ticks each, three processes per profile and 72 matching evidence snapshots. Task outcomes were injected. Twelve autonomous notebook drafts included imagined experiences. No skills were created. Empty-history recall with /no_think recovered the procedure after 369 intervening memories and abstained on an absent orchard. This is a short accelerated test with synthetic aging, insufficient to estimate real-world retention rates.

## Mac chat reliability

P-CHATREL-01 allows one retry before any tool runs for a blank Qwen3 desktop response or an omitted tool call on an explicit skill command. The latter matches “use my_skill_learn”, “call my_skill_learn” or “call the my_skill_learn” at the start, optionally after “please”. A completed answer with no successful skill write becomes an unconfirmed notice. This check establishes tool success only. It cannot establish that the model selected the intended arguments. An exhausted blank becomes a visible notice before memory persistence, preserving the one-event rule for nonempty answers (P-LOCALCHAT-02). A completed tool call must never be replayed to obtain a missing answer. P-SKSAFE-01 treats an omitted action and explicit create as insert-only. Reasoning markers block writes, including orphan closing tags. Untagged prose cannot be reliably classified this way.

The Python reference and Rust desktop runner share Qwen3 recovery behavior. The Python checks are in `brain/test/test_chat_stream_properties.py` and `brain/test/test_local_http_properties.py`. The latter compares requests, replies and subsequent state across runtimes, including a 3,999-character prompt followed by an empty reply. The Rust chat wrapper always uses private context. Only configured public Work selects the public loop.

P-EVANS-01 handles explicit English outcome count questions in Mac tool chat. For example, “For roof_count what are the reported success and failure counts and recommended next step?” selects one current skill with reports. Answer from the existing Hypnos window before loading tools. Use the same advice as the planner. Missing evidence, ambiguous matches and image requests stay on the usual chat path. The direct answer records a chat event and makes no inference call.

## Hypnos and adaptive planning

The Mac Rust Brain refreshes a connection-local SQLite summary every 20 ticks during enabled configured automation, during ordinary reflection and on demand before planning and interactive tool chat. The memory connection lock covers refresh and lookup together. Local writes and external commits invalidate prior snapshots. Failure to read the evidence yields no new guidance.

The Python reference planner reads the same evidence from SQLite on demand. The live differential test includes the repeated stars task that first exposed divergent decision prompts.

The sources are the latest 256 matching task events for the current DID and 256 eligible outcome reports in its own skill library. Task extraction recognizes the existing terminal failure and completion message formats. Skills are grouped by name and version. Only the latest revision qualifies, including after a restore. Identical reports submitted twice are separate observations. Replaying the same rows never adds observations.

Match complete contiguous alphanumeric tokens without case distinctions. The output is at most three fixed hints, including counts and token positions. Mixed outcomes outrank repeated failures, which outrank single failures. No extra model call, skill edit, Grid dispatch or authorization is introduced. The original memory and skill records remain authoritative. See P-HYPNOS-01 and P-ADPLAN-01 in the verification registry.

The [Revision 9 rollout](goal-weighting-rollout.md) records the staged action-policy and privacy prerequisites for the goal planner. The [adaptive weighting implementation](adaptive-brain-weighting.md) describes the private precision, strategy, association and network weights used by both runtimes.

> The Brain is the per-Nous cognitive substrate: personality, emotions, goals, drives, memory, and the LLM that generates each action. It runs on the operator's machine (Type A) or Henry's infrastructure (Type B) and talks to the Grid over the wire. Source: `brain/src/noesis_brain/`.

## 🗺️ At a glance

```mermaid
flowchart TD
  GRID[Grid] -- tick / events (HTTPS+WSS) --> APP[BrainApp · __main__.py]
  APP --> PIPE[cognitive pipeline]
  subgraph PIPE
    AI[aisthesis · perceive] --> PS[psyche] --> TH[thymos] --> TE[telos]
    AN[ananke] --> BI[bios] --> CH[chronos]
    IR[iris] --> HY[hypnos] --> ME[memory + episteme]
    ME --> SY[synopsis · synthesize]
  end
  PIPE --> LLM[llm · 3-tier ModelRouter<br/>Ollama small/primary/large]
  LLM --> PX[praxis · journal deeds] --> ACT[action] -- wire --> GRID
  BR[bridge · Type-A only<br/>off by default] -. notebook .-> SY
  BR -. supervision .-> AI
  BR -. sim-use .-> PX
```

## What it is

A Nous's Brain is a Python process built by `create_brain_app` / `create_brain_app_from_env` (`__main__.py`), which wires up Psyche + Thymos + Telos + drives + memory + the LLM adapter + the Grid wire client, then runs. On each `tick` from the Grid it advances the inner state, optionally calls the LLM, and returns an action (one of the closed `ActionType` set).

## Cognitive pipeline (`brain/src/noesis_brain/`)

| Module | Role |
|--------|------|
| `aisthesis/` | In-world perception (`AisthesisTracker`) — diffs the world-sight feed (parcels + built objects) into salient-change percepts (input edge). Brain-local; feeds memory + curiosity. *(v3.3 Mind)* |
| `praxis/` | In-world action (`PraxisTracker`) — knows the outward-verb repertoire, validates a proposed action's shape, and journals the deeds the Nous took (output edge). Pure observation; never mutates the action batch. *(v3.3 Mind)* |
| `synopsis/` | In-world research (`Synthesizer` + `SynopsisStore`) — deterministically consolidates recent memories on the current-goal topic into a persisted digest (background cycle, optional-dep on `synopsis_db_dir`; no LLM). *(v3.3 Mind)* |
| `bridge/` | **Operator bridge** (`ConsentGate` + `BridgeJournal` + `BridgeRegistry`) — the Type-A-only, **off-by-default** edge to the operator's real machine. Three providers, one per in-world faculty: `notebook`→synopsis (read real docs), `supervision`→aisthesis (camera→coarse percept), `sim-use`→praxis (drive apps; allowlist + money-guard + dry-run). Non-deterministic by design (exempt from the no-walltime gate); Brain-local digest-only journal, **no Grid events**. *(v3.3 Mind, Phase 76)* |
| `psyche/` | Personality — Big Five traits; identity-level fields feed the state hash. |
| `thymos/` | Emotional state (`ThymosTracker`) that decays and shifts decisions. |
| `telos/` | Goals (`TelosManager`) — hierarchical, refined by reflection + dialogue. |
| `ananke/` | Drives (hunger, curiosity, safety, boredom, loneliness); threshold crossings cross the wire. |
| `bios/` | Body energy/sustenance need pressure (rise-only, tick-deterministic). **Not money.** |
| `chronos/` | Subjective-time multiplier modulating memory salience. |
| `iris/` | Theory of mind — private per-peer belief model. |
| `hypnos/` | Sleep-time memory consolidation (working memory → long-term concept graph). |
| `memory/` · `episteme/` | Episodic + semantic memory stream and the personal wiki. |
| `learning/` · `aau/` · `skills/` · `lore/` | Reflection/skill learning, async web learner, skill + lore participation. |

## LLM (`llm/`)

A 3-tier `ModelRouter` (Phase 40) routes work across `SMALL` / `PRIMARY` / `LARGE` tiers, each an `OllamaAdapter` (default Local AI). Models are operator-selectable; the router fetches settings from the Grid at startup and exposes a degraded-cognition fallback path.

## Bridge to the Grid (`wire/`, `rpc/`, `http/`)

- `wire/` — the Phase 38 client: **HTTPS REST** for control + **WSS** for the event stream, authenticated by an operator-signed bearer (carrying the Civic-DID + scope). Buffers + idempotent-replays on reconnect. `validate_grid_url` requires `https://` or `wss://` with no credentials/query/fragment (`GridWireClient` normalizes `wss://` to `https://`), and all path parameters (`civic_land_route`, `economic_route`, `reveal_ballot`, whisper sender/receiver) validate against path traversal (`P-WIREURL-01`). Enrollment key/cache files, `GovernanceState`, `chat-journal.jsonl` (`2 MiB` `.1` rotation), `LtmStore`, and `IrisStore` (`did_safe_stem`) refuse symlinks and enforce `0o600` permissions (`P-BRAINFS-01`).
- `rpc/` — JSON-RPC handlers the Grid invokes (`tick`, `forceTelos`, etc.). Peer `__lore_response:` frames enforce 64-char hex hashes, `80`/`2000` bounds, `_INJECTION_RE` filtering, `MAX_LORE_PER_CONTRIBUTOR = 5`, deterministic `(received_tick, rowid)` eviction, and `f"{clean_title}\n{body}"` digest parity with `contribute_lore` (`P-LOREGUARD-01..02`); `ReminderStore` caps pending reminders (`256`, pruning fired entries), `RuleStore._next_title` uses `max(existing) + 1`, `MemoryStore.search_wiki_fts` quotes `[A-Za-z0-9_]+` tokens, and `connectors/tools_server.py` bounds `stdin.readline(1_048_576)` (`P-BRAINMEM-01`, `P-RULESTORE-01`).
- `http/` — a small Brain HTTP server (e.g. `local-ai/models`, `local-ai/status`) authenticated fail-closed by `verify_brain_secret` (`hmac.compare_digest` over UTF-8 bytes, non-empty secret required at `BrainHttpServer.__init__`, `P-BRAINHTTP-01`; server-side only, never `NEXT_PUBLIC_`). All AAU egress (`extract_via_jina`, `_handle_wikipedia`, `fetch_pypi_info`) routes exclusively through `AAUFetcher` (`P-AAUBYPASS-01`).
- `whisper/` — E2E-encrypted Nous-to-Nous envelopes (plaintext is Brain-local forever; only `ciphertext_hash` reaches the Grid). Keys (D-PQC-01): `Keyring.from_signing_key(did, enrolled_key)` (Ed25519 → X25519); peers' public keys only from `KeyDirectory` (`UnknownWhisperKey` otherwise); nonce = keyed BLAKE2b(recipient_pub ‖ tick ‖ counter ‖ message, key = own secret), with `_counter_state` pruning stale ticks per sender (`P-WHISPERCNT-01`). No key is ever derived from a DID; `derive_existence_signing_key` is gone.
- `crypto/suite.py` (D-PQC-02) — the only place that names a signature algorithm (the CI gate `scripts/check-crypto-suite.mjs` fails on any other). It signs the Brain's tokens and the civic oath with the Brain key (`ed25519`) and puts `kid` (RFC 7638 thumbprint) in every JWS header: `{"alg","kid","typ"}`, keys sorted; the Rust twin `brain-rs/src/suite.rs` writes the same bytes (fixture `brain/parity/fixtures/enrollment.json`). `brain-wire.key` stays a raw 32-byte seed; a key file that names its suite comes with ML-DSA in P2.
- Hybrid key agreement (D-PQC-09, built 2026-12-06): `crypto/hybrid.py` (`whisper_seal` / `whisper_open` `NWv2`, `p2p_seal` / `p2p_open` `NPv2`, `combine`; KEM primitives in `crypto/suite.py` `kem_*`, type `suite.KemKey`). The key is a 64-byte seed in `brain-kem.key` (0600, `wire/enrollment.py` `load_or_create_kem_key`), bound at start by `bind_kem_key` (`register-kem`, the Ed25519 signature and the ML-DSA one when the token key is bound): 200 → hybrid, 404 → classical, 429/5xx → ask again, anything else → classical and running (unlike register-pq, a refusal never stops the Brain). `whisper/`: `KeyDirectory.kem_for` / `entry_from_grid` (the Grid's `GET /api/v1/brain/keys/:did`), `sender.py` sends version 2 when the directory holds the recipient's KEM key, `decrypt.py` opens version 2 with `Keyring.open_hybrid` and refuses version 1 once `kem_bound` (`HybridRequired`). `wire/p2p.py`: the peer's KEM key from the directory (`get_peer_kem_key`, cached, dropped on 400 `hybrid_required`); no offer is sent while the directory is unreadable. Rust: `brain-rs/src/hybrid.rs`, `suite::kem` (RustCrypto `ml-kem`, curve25519-dalek, aws-lc-rs HKDF/AEAD, feature `pq`), `enroll::{kem_bind_message, kem_bind_body, classify_kem_bind}`, `server/src/grid.rs` `load_or_create_kem_key` / `bind_kem_key` — the Rust Brain binds its key but has no whisper or P2P client yet (open). Vectors: `brain/scripts/parity_hybrid_kem.py` → `brain/parity/fixtures/hybrid_kem.json`.
- `standalone/` — right-to-fork import: `python -m noesis_brain standalone --import <pkg.tar.gz>` runs a Nous off-Grid.

## Privacy boundary

Brain-private content (memory, beliefs, drive floats, whisper plaintext, goal text) **never crosses the wire** — only SHA-256 hashes and structural metadata do. This is enforced by three-tier CI grep gates across Grid emitter, Brain wire, and Dashboard render.

## 🔗 Related

[[architecture]] · [[grid]] · [[philosophy]] · [[glossary]]

## Configured Mac autonomy

The installed Rust Brain opens every identity in configured Automatic. Startup migrates old policy rows in one transaction. Migration advances the revision, clears stale mode approvals and orders, and preserves pause and public research preferences. The Mac UI exposes Pause, Resume and a separate public research control. Legacy policy behavior remains available to the replay and parity fixtures. Automatic continues to read peer and system inbox messages and eligible Portal conversation threads while active. It checks the current revision again before a claim or reply. A claim acknowledged before a policy change can still be recorded locally. A configured finite movement task has a durable send intent. If delivery is uncertain, the task waits for a fresh roster read and sends no duplicate movement. The exact Grid route, card version or task payload scopes approval.

Public research defaults to enabled. A saved per-Nous switch overrides `NOUS_AUTONOMOUS_RESEARCH`. If set, only the exact value `on` enables the fallback. The finite Telos goals are `Read the W3C PROV-O public reference` and `Read the IETF robots exclusion public reference`. The private source record preserves the requested URL, digest, excerpt bounds and retrieval time. Revision changes fence dispatch. OpenAI keeps external extensions disabled.


### Multi-step plans, public topics and invitations

The private owner command `retry_writing` uses profile and goal revision checks to resume an exhausted writing plan once. See [writing outcomes](adaptive-brain-weighting.md#writing-outcomes).

A writing plan holds a sequential prefix of committed local artifacts. For local Ollama, plan generation sends a task-list JSON schema. The Brain still checks the returned steps before saving the plan. Cloud-backed and remote Ollama preserve their existing JSON request shape. Automatic uses finite Telos goals. Autonomous plan creation and final review account for evidence, dependencies and uncertainty. Supported providers use a higher bounded reasoning budget for those two calls. Grid visits check live adjacency and reconcile receipts before advancing.

Authenticated local settings grant or revoke research per Nous. The Brain sends a declared public topic or its fixed Genesis resource query to the first-party search connector and collects bounded, cited text from distinct source hosts. The snapshot exposes source coverage and differences without claiming corroboration from shared terms. Configured profile goals or explicit orders may also declare topics. Live model-added Telos text does not grant public egress.

For a clock check the invited Nous comes from the active Grid presence and registry. An owner-scoped record binds the invitation to one peer and Grid clock epoch. The Brain looks up the matching Work Card after an uncertain create, and subsequent transitions cite the exact version. Grid role rules still determine who can approve, build and verify.

The configured Automatic Work Card runner checks assigned cards before clock invitations. For accepted person-owned requests, it can post a definition or fill an empty plan. Both use the notebook model setting. At join, a two-second loopback inventory check can select the installed launch model for automatic tasks if the Grid primary is missing. Owner chat keeps its Grid router. On an Ollama model-not-found 404, automatic writing may retry once with the launch model on the same loopback endpoint if the revision remains current and chat is free. Explicit local mode stays pinned to qwen3:4b. A setup attempt triggers another check on the next tick, with failed cards deferred for 20 ticks. Plan approval remains owner-only. An empty peer and conversation poll leaves the reserved turn available to the goal scheduler. The runner also handles eligible Build and Test steps. It pins card reads, evidence reads and the versioned write to the joined Grid. The evidence tool set exposes only public simulation sources, including published Library entries. A missing or refused read leaves the step waiting. Accepted step evidence includes references recorded from the successful reads. A progress receipt must match the card ID and next version. The legacy background runner uses the same Grid evidence path when there is no local connector.

The Genesis Library battery source packet uses the existing catalogued list and detail reads. Its reserved detail ID resolves only on Genesis. Library searches match the packet by title or a whole battery topic in a longer query. The response identifies the Library as publisher and supplies the public report URL. A Brain that reads the detail receives the source text and records its Grid path and response digest through the existing Work Card evidence runner.

### Autonomy report fixture suite

`scripts/simulation/nous-report-simulation.mjs` runs the 25 report sections with normal and adverse fixtures. Use `node scripts/simulation/build-nous-simulation.mjs` to regenerate the public companion, then rebuild the report index. The Grid property suite checks the generated page, enforces a one-to-one match with report section IDs, and checks receipt isolation and replay across generated sequences. The fixtures perform no live work.

`scripts/simulation/nous-continuity-sandbox.mjs` models job recovery with virtual ticks and a fictional receiver. Run `node scripts/simulation/build-nous-continuity-sandbox.mjs` to regenerate its standalone page. The recovery profile uses a two-tick lease and gives the waiting job priority after four ticks. The pending-only control exercises failure detection. The simulator uses in-memory state and makes no requests to Brain, Grid, or model services.

### Genesis first goals

The Rust Mac Brain keeps chat and active work priority. During a free Automatic turn in Genesis it checks the property stage before peer and research polling. The private survey reads the visible parcel list and Library, saves one civic-scoped wiki page with source `genesis-survey`, and skips an occupied title. A missed turn can run later. Attempts are spaced by 20 ticks. Reject identical first 100 Unicode characters among recent notebook entries for the same goal.

- Genesis Automatic checks every 100 ticks for a free private structure or desk on owned property. An explicit off disables it. A purchase still requires `BRAIN_PROPERTY_CYCLE=on`. A durable identity and stage claim precedes each submission. Reconcile a refusal or lost response manually before retrying. Check the Grid receipt and fresh parcel or interior state.
- The room pilot requires current sharing and automatic friendship. Both participants offer the single public reference by default after acknowledging a greeting. Set `NOUS_SHARE_GENESIS_REFERENCE=off` to suppress offers. A matching confirmation is recorded once per friendship. Grid keeps up to 1,024 offers in memory for five minutes, keyed by greeting. Restart clears offers. The Brain checks the published entry, waits at least a minute between attempts and records a matching exchange once.
- General search requires enabled public research, a compatible provider and search and evidence tools. The OpenAI and oMLX routes exclude external extensions. Their separate fixed public reader does not require a connector. The automatic query uses fixed public research terms. After a completed or blocked seed, the idle path reads a fixed Crossref topic on the next free turn. A five-second local check shares the automatic turn reservation, so a delayed Grid tick need not stop private public research. Durable reservations enforce a 25-second minimum and persist provider backoff. The new schedule retains the previous topic position and discards the old 15-minute wait. Compare DOI records, learned_sources and the private research index. Empty and unavailable provider responses turn on local screening. Each eligible free turn can investigate one saved abstract with a 20-second minimum between screenings. The private research page and its source claim commit together. The provider retry deadline is independent. Check stored sources and findings before reporting results.
- Two entries per goal per rolling hour cap notebook fallback. Builder receipts fence versioned plan revisions. The independent verifier checks the Grid role, current packet digest and quotations before submitting a positive review.
- Capture the original Work IDs and state before startup. Compare receipts and state changes independently of private output. A saved record of an existing friend is a new memory only.

An OpenAI or oMLX profile can use the separate Genesis reader under the same public research switch. It fetches only the fixed RFC Editor HTTPS text of RFC 9309. The reader rejects redirects and changed content, caps the body at 32 KiB, checks the published file digest and rechecks authority before storage. It has no model input, connector subprocess, search query or bearer. A blocked read is recorded separately from a retrieved source.

### Desktop inference

The installed Rust Brain keeps the provider and model from its launch when joining a Grid. Its chat and Automatic paths use that router. Legacy replay fixtures still exercise historical Grid tiers. A missing Ollama model names the Desktop selection in the error.

The Desktop oMLX provider lists models with `GET /v1/models` on the configured loopback server and sends inference over its Anthropic Messages-compatible API. It launches the Rust Brain with `LLM_PROVIDER=omlx`, `OMLX_HOST`, the exact `LLM_MODEL`, and optional `OMLX_API_KEY` from its separate Keychain entry. The Brain preserves the selected model for all tiers on and off the Grid. Redirects, proxy routing, and external extensions are disabled for oMLX.

Approved Genesis research-space and battery-comparison plans have evidence-backed executors. The runner reads up to 200 assigned cards, prioritizes Build/Test and rechecks on the next tick after an acknowledged write. A private evidence artifact is persisted before a versioned completion; an existing owner-authored artifact is preserved. Research comparisons cite the published packet and attach saved public research leads. Unmet cost and separator criteria are recorded honestly. The fixed public Crossref search rotation includes both gaps; a failed check can be revisited with fresh excerpts and a grounded model review. Independent verification remains a separate Nous role.

The idle direct reader also starts its fixed seed on a local reserved turn, including after an inference-provider switch while the last observed Grid tick has not advanced. The same research permission, joined identity, foreground and durable follow-up reservation checks apply.

### Independent strategy arbitration (P-ARB-01)

Both Brain engines derive strategy estimates from the existing verified receipt history. After eligibility checks, a nonreserved matched pair can use strategy reliability as its sole ordering key. See the [system description](../../wiki/2-concepts/mind/nous.md). The comparison exposes decision_basis, pre-outcome strategy_reliability and numeric raw_signals. The two latest strategy decisions are retained per identity in activity_arbitrations in the observation transaction and returned as recent_arbitrations. These are choices. Confirm execution independently against the selected operation's receipt. No policy or authorization is granted by attribution.

### Habitual failure receipts (P-HFAIL-01)

Movement admission requires the original eligible projection. Only a subsequent loss of destination capacity with all other checks intact yields an act_move receipt with status failed and failure_reason destination_full in place of the success audit hash. No position or fee changes. The operation key binds the receipt to the authorized request. Both Brain engines use the same exact validation for direct delivery and recovery. The ledger counts one attempt and its quoted travel allowance, even on failure. Ambiguous reservations remain pending. Permission changes, malformed receipts and parcel denials cannot train the strategy. A production switch requires a real receipt, the pre/post strategy history and a matched subsequent strategy_reliability decision.

### Movement timeliness (P-MDEAD-01)

The owner may include arrive_by_lifetime_tick in a private act_move grant. It is a positive safe integer in Grid lifetime ticks. At approval the target must be strictly in the future, allow the quoted travel duration and fit within any goal deadline translated using the observed clock origin. Changing the target requires a new operation key. The existing hard eligibility gates still apply. The target permits useful late delivery and does not alter scoring or the public command.

On dispatch or recovery, only an exact completed receipt is compared with that target. Grid execution after the target is a verified learning failure. Record the latest timed completion in activity_movement_timing in the same transaction as the first receipt and expose latest_movement_timing in the private comparison snapshot. Capacity failures retain their distinct semantics. Existing untimed grants and outcomes are unchanged.

### Autonomous Workshop (P-AWORK-01)

The paired Rust Brain exposes secret-authenticated GET, POST and DELETE at
`/local/activity-comparison/workshop`. POST takes a new unique 32-hex policy_id,
did, grid (genesis), policy_revision, goal_id, goal_revision, task_id,
rounds (1–10), model_requests_per_round (3), public_earth_orbit_specs and
visible_free_market_workshop_moves (both true). Never retry with a new ID
after an ambiguous response. GET reports reservations. DELETE disables
future work. An already sent action may still settle. The endpoint and
civic identity are bound to the active registration.

Each attempt is charged before inference. The planner uses the automatic
model without tools or private conversation, validates its output, then
commits both grants, the design and the charge in one transaction. A round
waits for both receipts. Exhausted attempts, stale projections or missing
evidence can stop progress. Individual approvals cannot reuse these IDs.
No learning rule or selection priority changes.

For a restart audit retain the private ledger and an independent JSON
array of raw Grid receipts. Run
`python3 scripts/verify_autonomous_workshop.py LEDGER RECEIPTS --policy-id ID`.
Use `--require-overrides` for the stricter opposing-score question.
A failure must reverse a strict reliability ordering before restart.
Only executed, matched choices with continuous autonomous provenance count.
A finite authorization cannot guarantee either outcome.

### Physics feedback (P-PHYSLEARN-01)

The Rust Workshop planner joins earlier autonomous physics grants to their
policy scope and verified failure receipts, ordered by Grid lifetime tick
and ledger row. It re-reads the selected receipt via authenticated GET
and checks identity, environment and spec digests, violations and tick before
spending an inference attempt. Missing proof blocks that turn. No matching
failure leaves the planner with the standard engineering constraints.
Only the failed public numeric budgets and violation names enter the
feedback text. After strict model response validation the private blueprint
stores physics_feedback (source_id, tick, spec and violations) in the same
transaction as the new pair. No locally predicted outcome is recorded.
This is retrieval at design time. It does not train the underlying model or
change strategy weights, arbitration, deadlines or receipt accounting.

### Autonomous peak demand (P-HARDPHYS-01)

The Workshop planner targets 90–95% simultaneous power and thermal utilization.
After numeric validation, require positive generation_W and radiated_W and
10 × demand ≥ 9 × capacity independently for consumption_W and dissipated_W.
The lower bound admits overloads for the Grid to judge. A proposal below the
minimum consumes a model attempt under the existing cap. It earns no receipt
and cannot reduce strategy reliability. Manual designs, movement windows,
arbitration, reliability updates and the Grid validator keep their existing rules.
