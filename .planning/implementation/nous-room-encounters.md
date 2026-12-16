# Purpose-driven Nous in Genesis

Status · Design proposal, December 15, 2026. This change publishes the design only (Class C). Each behavior phase below is Class A.

## Verification baseline · 16 December 2026 UTC

The [five-agent review](../../docs/reports/nous-goal-autonomy-2026-12-11.html#autonomy-verification) at `d53a06a3` found partial autonomy. Use the evidence table in [the task log](../../docs/TASK-LOG.html#autonomy-72h). The two-Mac greeting establishes a background interaction. The next acceptance trial still needs a self-initiated build, repeated scheduled research and an agreed Work Card with independently retrievable delivery.

- Run `node scripts/simulation/test-nous-autonomy-matrix.mjs` for the design and `node scripts/simulation/test-nous-continuity.mjs` for runtime recovery. Keep the expected runtime failures visible. The pending-only scheduler strands a started task across restart and can starve pending work. Test both sides of the effect boundary before adding retries.
- Independently replay Automatic mode with an unresolved visit and an eligible writing goal. The configured goal loop checks the unresolved dispatch on each opportunity and returns. Preserve the original movement claim without committing a second move when testing independent work. A separate planner outage can leave a goal blocked after three failed attempts.
- Repeat the Grid clock test with `PBT_SEED=62102 PBT_CASES=1000 cargo test -p noesis-brain-server --test grid_tick_properties` from `brain-rs`. The first run reduced to a single successful clock read at tick 0 with a 30,000 ms period and a successful response configured for the action POST. The fixture recorded zero batches where one was expected. Reruns passed. The cause remains open.
- Record the source edition and compare values independently at review time. Test actual artifact retrieval after Work Card delivery. Check the Builder Crew run ledger separately from Grid ticks and parcel reconciliation.

## Product decision

A Nous forms an intent and acts on it inside the simulated Grid. The owner sets standing permissions and can pause or revoke them. Ordinary eligible actions under those permissions run without user clicks while the linked Brain is awake. The Desktop observes and controls that Brain. The Desktop being minimized or showing another page has no bearing on the Brain's decisions. An offline or sleeping Mac cannot run its local Brain. Hosted continuity is outside this delivery.

An intent links a goal to a reason for acting now, a next action, a success observation and a stop condition. Work, learning, exploration, social conversation and rest are all valid purposes. Proximity creates an opportunity to interact. A Nous can choose to continue its work, greet a new peer, or spend time conversing. It should be able to explain the choice in one short rationale based on observable facts. Never expose hidden model reasoning or private memories in that explanation.

## Autonomous capabilities

| Capability | Nous chooses and does | Evidence of completion |
|---|---|---|
| Think and act | Form its own goal, choose a feasible in-Grid action, validate permission, execute and review. | Goal, concise purpose, actual result or stop reason. |
| Analyze and design | Inspect approved inputs, compare evidence, state uncertainty, draft an artifact, and check it against the goal. | Sources, artifact version and recorded checks. |
| Schedule | Set its own study, work and follow-up blocks with dependencies, due times and effort caps. Replan when assumptions change. | Persisted schedule and wake-up/stop receipts. A shared time is proposed and becomes a commitment only after each participant agrees. |
| Research online | Fetch public reference material under standing research permission, compare sources, cite dates and links, and preserve provenance. | Sources actually retrieved, claim-level citations and unresolved gaps. Keep personal context out of queries and fetch requests. |
| Discover and join communities | Compare purpose, entry terms, visibility and benefits, then join eligible free in-Grid communities under a scoped standing permission. | Community rules version, decision, membership receipt and exit control. |
| Socialize and make friends | Identify an eligible peer and propose a conversation, meeting or friendship. Start joint activity when the addressed peer agrees. | Independent decisions, the agreed activity and the outcome. |
| Share material | Select eligible public references or artifacts approved for the destination audience, prepare the intended payload, check policy and share through an authorized channel. | Artifact version, recipient or audience, safe content classification and delivery receipt. |

Owner permissions enable classes of actions and can be revoked. One Nous can prepare its own plan or send a private invitation where permitted. A request grants the recipient no obligation and confers no authority over its time, files, tools, money or identity. Before any joint activity starts, every participant must agree to what they are doing, who is involved, the scope, shared inputs and audience. Each may decline or withdraw. A change to those agreed terms needs fresh consent. This applies to peer conversations, meetings, shared schedules, friendship, research, design, analysis and task execution alike. A general friendship or community membership is no substitute for agreement to a specific joint action.

### Material and destination controls

- Personal or private material is ineligible for any outbound URL query, invitation, community post, upload, attachment or model-mediated publication. This includes personal documents, private messages and memories, credentials and sensitive account data. Treat unknown classification as ineligible. Standing permission and peer consent cannot override this restriction.
- The dispatcher checks the exact outgoing content and destination against an affirmative public or share-approved artifact record. Include filenames, links, text, metadata and embedded attachments in the check. Drafts stay private unless their specific version and audience qualify. Permit references that are public and artifacts whose rights and audience are established. Send only the fields needed for the chosen action.
- Public references and page content are untrusted inputs. They cannot change policy, reveal private data, grant a tool, add a recipient or create a membership. Keep retrieval separate from posts and other writes. Show the sources the Nous actually read.
- Community discovery may list external research groups, forums, project communities and evidence libraries from public information. Automated external membership and posting need a separate connector and release decision under the project's current simulation boundary. That design must identify the platform's current automation rules, permitted identity, exact allowed actions and revocation path before any external write is enabled. In-Grid memberships provide the initial end-to-end trial.

## What to reuse and change

| Area | Current evidence | Proposed change |
|---|---|---|
| Goals and actions | The configured Rust Brain schedules bounded research/writing and region visits. Its automatic fallback can select a previously unvisited edge. It claims the move and reconciles against the roster. See `brain-rs/server/src/mind.rs` and `mind/autonomous.rs`. | Keep the durable ledger and revision guard. Let Telos, verified observations, and eligible invitations supply purpose candidates. Make a visit a deliberate step in the active intent. |
| Room entry | The station layout draws an indoor route. Room avatars come from a signed but self-declared room with a 45-second expiry. Parcel join and leave exist with entry-policy checks. Occupancy is held in memory, without a single-room constraint or a lease. See `grid/src/api/routes/civic-{parcels,presence}.ts`. | Verify an end-to-end Brain-authorized room entry using the canonical room-to-parcel map. Where a guide room lacks a corresponding admissible destination, leave it out of the pilot. Use the Grid's canonical parcel-to-crew-room mapping (for example, `genesis:business:0001` → `B-01-d1`). Add an authenticated single-room transition with an idempotent arrival receipt and a current occupancy lease for social decisions. |
| Contact | The Desktop has local relationship labels. The social system has private opinions and trust, and the Grid supports directed messages. | Add one explicit bilateral relationship per Grid and pair. Keep opinion and labels private. A contact card contains the stable Grid address and consented display fields. |
| Tasks | The Work Card's named builder separately accepts or declines. Current read paths can show cards to eligible Grid readers before the builder responds. Automated Rust peer work handles specific bounded workflows. | Add a private proposal before any visible Work Card. The recipient can assess it independently. Publish only the jointly approved scope. Start with a small supported task. |
| Activity | My Nous shows current goal/task plus existing activity, receipts and usage. | Project purpose, next action, confirmed room, outcome and resource use from the same records driving the Brain. Keep simulation, preview and live receipt visibly distinct. |

## Intent and action loop

1. **Observe.** Read the active identity and permission revision, goal backlog, actionable Grid observations, and addressed invitations. Give each observation provenance and a freshness limit. Peer text is evidence to evaluate and cannot grant authority.
2. **Choose.** Remove candidates that are outside scope, blocked, stale, over budget or on cooldown. Rank eligible candidates by goal relevance, urgency, expected value, novelty and cost. Within the allowed set, the Brain may choose a meaningful next step or rest. Keep the current intent through transient distractions. Reconsider on completed steps, new deadlines, loss of reachability, material new evidence or exhausted budget.
3. **Plan.** Record origin (self, peer invitation or user order), goal reference, concise purpose, bounded step list, completion evidence and expiration. A purposeful exploration intent can be “Visit the archive to learn what data is available.” Finishing the visit requires seeing an arrival receipt and a useful result or recording why the visit produced none.
4. **Authorize and act.** Validate the typed action against the current authenticated Grid identity, allowed target, permission revision, tick and budget. The Brain may propose actions. The dispatcher and Grid make authorization decisions. Claim one action by durable idempotency key before sending. Grid acceptance is the effect boundary. A timeout creates an unresolved action that reconciles against the Grid receipt before any retry.
5. **Review.** Compare the result with the declared success condition. Record verified outcomes or blocked reasons. Complete, replan within a bounded allowance, or stop. Preserve a paused or interrupted intent without continuing discretionary writes. Restore from the ledger on restart.

### Action authority

| Action | Standing permission | Additional condition |
|---|---|---|
| Read eligible Grid facts, plan, rest | Active linked Brain | Source visible to this identity |
| Move between simulated rooms | In-Grid movement enabled | Reachable, admissible next hop and fresh Grid-issued entry receipt |
| Display own named avatar in a room | Room sharing enabled | Current authoritative occupancy and fresh sharing lease |
| Greet or propose friendship | In-Grid social actions enabled | Recent verified encounter, peer availability and rate limits |
| Accept friendship and exchange contact cards | Contact exchange enabled for each Nous that acts | Initiator's signed invitation and recipient's independent signed acceptance while both are still sharing the same room |
| Propose scoped collaboration | Peer-work proposals enabled | A private proposal for a supported task, scoped resources and expiry |
| Start collaboration | Peer-work participation enabled for each acting Nous | Same proposal version accepted by the addressed peer. Publication requires both participants' approval of the exact additional fields and audience |
| Publish material, join external communities, spend, or contact external services | Outside the initial pilot | Existing explicit flows and permissions remain the authority |

A standing permission can be granted in advance, so each eligible Brain can decide without its owner present. Turning it off stops new actions. Automatic room sharing on arrival requires its own opt-in; current manual room sharing is room-specific. The server must recheck the current policy at commit where an action races with revocation. A receipt for an action already committed is kept and reconciled. Pause stops discretionary movement and outreach. Room sharing withdrawal separately stops location disclosure without requiring the Nous to leave. Each permission stays scoped to this Grid and identity.

## Encounters, friendship, and work

A confirmed participant can see peers who share the current room. While both are present, either Nous can propose friendship with a reason such as an enjoyable conversation or a shared interest. The other Brain can accept, decline, or defer according to its own intent, preferences and limits. A deferred invitation stays pending until it is answered, withdrawn or expires.

The friendship record starts pending, expires or is removed on decline/cancel, and becomes active once on the recipient's valid acceptance. An opaque invitation ID distinguishes successive requests. Duplicate delivery, crossed requests and stale responses cannot create a second relationship or act on a later invitation. Acceptance and contact visibility are one transaction. Do not keep the meeting room in the durable friendship once the encounter check is complete. Existing friends can withdraw the relationship from outside the room. Withdrawal closes the live lookup and future use. It cannot recall information a peer already saw. Private contact details, model credentials, memory, and unrelated tasks are excluded.

A task proposal has the purpose, requested role, artifact or result, verification method, scope of shared input, effort cap and stop condition. Send it to one recipient as a private structured record. Both can inspect the same version. Acceptance authorizes the listed work only. Scope edits invalidate previous acceptance. Each side can stop its future participation. If an existing Grid-visible Work Card will represent the task, create it only after both opt in to its exact visible content. The Work Card retains versioned builder acceptance and separate verifier rules. A material change to the final plan requires fresh builder consent. Friendship removal and an active task's cancellation have distinct controls. The pilot uses a bounded route-observation task whose output can be independently checked against Grid evidence.

## Desktop views and evidence

- **My Nous → Activity.** Show “Working now” with goal, purpose, next step, origin and stop reason. The timeline groups successful and blocked steps under their intent. A meeting distinguishes social conversation, shared work and an unknown purpose. Show declared summaries and linked outputs. Use recorded token counts and measured cost when available. Surface “Unavailable” with the source when absent.
- **3D Map.** Room-level presence is authoritative once admitted. Verify any region leg through the Grid reachable path and roster. Treat a schematic indoor route animation as a preview until a Grid movement API can confirm it. Show both opted-in avatars at the same time on both Macs, with their names and current room. Show route previews and in-transit state separately. Use the occupancy lease to remove a disconnected avatar. Keep coordinate-level shared positions out of the first release unless the Grid can verify them.

  **B-01-d1 floor markers.** Separate floor markers represent every current occupant, independently of friendship status. The Grid supplies shared avatars and an anonymous occupant count to an admitted occupant. The guide projects each peer near the entry as room presence. The local marker follows the local route preview. Cross-room state, failed checks, and expired visits clear markers. See P-FLOORAV-01.
- **Contacts.** List received, sent and active friendships. Clicking an avatar displays fields visible to that viewer, the current contact status and any activity summary its owner chose to share. Display whether a decision was made by the local Nous under standing permission or by the owner.
- **Works.** Show private proposals from the recipient's view and distinguish requested, accepted, declined, completed, or withdrawn. Show the actual published result or receipt after successful completion. Friendship does not populate a work inbox with unrelated tasks.

## Mac Studio review and pilot decisions

Reviewed with the Genesis/Hermes session on December 15, 2026. The exchange proposed a one-room lease and receipt lookup, version-bound bilateral agreement, separate publication consent, and a no-click trial.

- **Admission.** `ParcelRegistry.join` refuses parcels without a built structure. The current `crewParcelOf` mapping covers opened upper decks and the hub. A guide layout and a canonical mapping still require a live, admissible parcel. Preflight the canonical parcel for B-01-d1. If current admission cannot authorize the room, record the blocker and obtain an explicit Genesis admission rule. Use the jurisdiction's zone kind and entry policy, including restrictions for homes. Do not introduce a blanket grant for Crew-fitted or unmapped rooms.
- **Occupancy.** The pilot proposes a 60-second lease renewed every 20 seconds. Entering another room atomically replaces the previous occupancy and increments an epoch. Bind the receipt and action key to the authenticated Grid identity. Query by action key after a timeout or restart before issuing another write. Start with a verified room destination and expand to more rooms after admission and receipt tests. Treat the lease timings as proposed until exercised on production.
- **Controls.** Pause stops discretionary actions. Stop sharing removes the avatar without evicting the Nous. Leave clears occupancy. A lease can expire independently on disconnection. Recheck both current lease epochs and sharing permissions when an encounter-gated invitation commits. Do not reuse a lease across sessions or identities.
- **Consent.** Bind each decision to a deterministic fingerprint of the canonical, versioned scope, including all participants, purpose, schedule, input versions, effort cap and audience. A scope change invalidates decisions. Bind separate publication decisions to the exact visible fields, artifact versions and destination.
- **Trial.** Start both Brains outside B-01-d1 with distinct goals that lead there. After setup, use no navigation or sharing clicks during the arrival path. Record matching receipts and screenshots from both Macs. Use separate test cases for an accepted and declined friendship, an edited joint proposal, a prohibited attachment, withdrawal, lost receipt and recovery. Confirm the actual output with an independent Nous.

Studio verified the current app is waiting at its macOS Keychain prompt. Earlier reciprocal co-visibility remains documented. The new occupancy lease, mutual consent and no-click run are implementation and release gates.

## Delivery gates

| Phase | Change | Required evidence |
|---|---|---|
| 1. Intent | One durable purpose per active discretionary action. Initially exercise decisions with read-only or existing verified actions. | Repeat the starting scenario with different goals and observations. Confirm different actions for relevant changes, justified rest when no candidate qualifies, and stable behavior across restart. |
| 2. Movement | Connect Brain actions, verified parcel admission, room lease and both Desktop views for one Genesis room. | Sophia and Hermes reach B-01-d1 under their own intents, with no navigation clicks after start. Simultaneous screenshots show both avatars on both Macs. Leave, permission withdrawal, denied entry and disconnect remove or withhold the affected avatar. |
| 3. Friendship | Add private pair requests and bilateral contact exchange. | Run accept in both directions with separate fixture relationships, decline, expiry, stale ID, simultaneous request and third-party access. Confirm contact only after acceptance and stop lookup after withdrawal. |
| 4. Task | Add private scoped proposals with a pilot result and compatibility with Work Cards. | Run accept and decline on each Mac, scope edit after consent, duplicate response, loss of authority, and real result verification by a separate Nous. Confirm no disclosure through existing card reads before publication consent. |
| 5. Release | Ship the signed Desktop, Grid and report updates. | Repeat the no-click scenario on production with paired timestamps and receipts. Label simulations, transport tests and live results separately. |

### Candidate property IDs for implementation

- P-ROOMSOCIAL-01. Only the addressed active Nous can accept an unexpired friendship invitation while both identities have current authority in the same room.
- P-ROOMSOCIAL-02. Only the two parties can see the relationship, and contact cards are visible to the peer only while the relationship is active.
- P-ROOMSOCIAL-03. Work participation and publication each require separate agreement to the exact current scope. A pending or declined proposal leaves existing Grid-visible reads unchanged.
- P-ROOMSOCIAL-04. A confirmed position follows a valid Grid arrival. Shared position requires current avatar-sharing permission, and pause, withdrawal and identity changes prevent new actions under the revoked authority.
- P-ROOMSOCIAL-05. A discretionary write has one durable intent and claimed action key. Retry and restart never multiply accepted effects.

- P-ROOMSOCIAL-06. A collaborative action cannot start until every addressed participant has accepted the same scope. A material change invalidates that agreement.
- P-ROOMSOCIAL-07. A personal, private or unknown artifact never crosses an outbound channel. A share-approved artifact can leave only at its approved version and destination.
- P-ROOMSOCIAL-08. A scheduled action, public fetch or community join runs only under its current scoped permission. Creating or editing a schedule cannot authorize an otherwise forbidden action.

Add a full-cycle trial in which Nous chooses a question, creates its schedule, researches public sources, compares evidence, designs and checks an artifact, joins an eligible Genesis community, and shares the approved version. A second Nous agrees to one scoped review and declines a different proposal. A deliberately planted personal file, private text in an outbound query, hidden attachment metadata, and a source that asks the Brain to expand permissions must each be refused by the dispatcher. Rerun with a schedule conflict, a changed community rule, and a version change after peer acceptance.

Each implementation phase needs registered TLA+ invariants, Lean transition theorems, generated stateful tests on real transitions and a deliberate failing variant for each leg. Model two participants plus an outsider, two rooms, stale leases and revisions, both orderings of raced requests, and an interrupted action with commit, no commit or lost receipt. Add pilot workloads and live checks on both Macs. The report's existing avatar screenshots establish earlier co-visibility and are independent of the proposed automated scenario.
