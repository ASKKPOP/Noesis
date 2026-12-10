------------------------------- MODULE ChatFirst -------------------------------
(* D-APP-19 (operator 2026-12-09: "Nous is local AI engine, always must be chat with user"):
   the Brain answers its owner's chat from the start, and joins its Grid in the background.
   brain-rs/server/src/main.rs   opens the Brain on the launch's models and serves chat; spawns the join
   brain-rs/server/src/grid.rs   spawn_join / join: enroll_with, bind_pq_key, bind_kem_key, operator_settings
   brain-rs/server/src/brain.rs  attach_grid (the Grid's models, then the link) / router
   Every Grid answer is chosen freely at every step: waiting (approval pending, busy, unreachable),
   deciding, or refusing. The start may already hold a Civic-DID (cached, or CIVIC_DID given).
   P-CHATFIRST-01: chat is answered in every join state.
   P-CHATFIRST-02: nothing reaches the Grid as the Nous (presence, clock, actions, posts, the Grid's tools in
                   chat) before the join completes; after a refusal, nothing at all.
   P-CHATFIRST-03: a refusal ends joining only; the Brain keeps serving chat on the launch's models.
   P-CHATFIRST-04: once the Grid has approved and answered every join step, the Nous ends up joined, and
                   only with the Civic-DID the Grid issued.
   P-CHATFIRST-05: the launch's models until joined; the Grid's choice from then on. *)
EXTENDS Naturals

Stages == {"enrolling", "registering", "binding_pq", "binding_kem", "settings", "attaching", "joined", "refused"}
JoinStages == {"enrolling", "registering", "binding_pq", "binding_kem", "settings"}

VARIABLES
    stage,        \* where joining stands
    serving,      \* the Brain's chat route answers (the HTTP server is up)
    issued,       \* the Grid issued (or the Brain holds) a Civic-DID
    keyOk,        \* the Grid accepted the Brain's token key
    settingsOk,   \* the owner's settings were read
    civic,        \* the Civic-DID the Brain's tokens carry: "none" | "issued"
    tiers,        \* the models chat thinks with: "launch" | "grid"
    attached,     \* brain.grid is set
    waiting,      \* a chat message is sent and not yet answered (the app sends one at a time)
    actedAsNous   \* the Grid received something other than a join request

vars == <<stage, serving, issued, keyOk, settingsOk, civic, tiers, attached, waiting, actedAsNous>>

TypeOK ==
    /\ stage \in Stages
    /\ serving \in BOOLEAN /\ issued \in BOOLEAN /\ keyOk \in BOOLEAN /\ settingsOk \in BOOLEAN
    /\ civic \in {"none", "issued"} /\ tiers \in {"launch", "grid"} /\ attached \in BOOLEAN
    /\ waiting \in BOOLEAN /\ actedAsNous \in BOOLEAN

\* main: Brain::open on the launch's models and serve, then spawn_join. The start may hold a Civic-DID
\* (cached: token registration next; CIVIC_DID given: the token-key binding next).
Init ==
    /\ stage \in {"enrolling", "registering", "binding_pq"}
    /\ issued = (stage # "enrolling")
    /\ keyOk = (stage = "binding_pq")
    /\ serving = TRUE
    /\ settingsOk = FALSE /\ civic = "none" /\ tiers = "launch" /\ attached = FALSE
    /\ waiting = FALSE /\ actedAsNous = FALSE

Keep(v) == UNCHANGED v

\* enroll_with: one Civic-DID request. "wait" is approval pending, a busy or an unreachable Grid.
EnrollWith(a) == stage = "enrolling" /\ Keep(<<serving, keyOk, settingsOk, civic, tiers, attached, waiting, actedAsNous>>) /\
    CASE a = "wait"    -> UNCHANGED <<stage, issued>>
      [] a = "issued"  -> stage' = "registering" /\ issued' = TRUE
      [] a = "refused" -> stage' = "refused" /\ UNCHANGED issued

\* enroll_with: the token-key registration.
Register(a) == stage = "registering" /\ Keep(<<serving, issued, settingsOk, civic, tiers, attached, waiting, actedAsNous>>) /\
    CASE a = "wait"    -> UNCHANGED <<stage, keyOk>>
      [] a = "ok"      -> stage' = "binding_pq" /\ keyOk' = TRUE
      [] a = "refused" -> stage' = "refused" /\ UNCHANGED keyOk

\* bind_pq_key: bound, or a Grid without the route ("ok" both); a refusal ends joining.
BindPq(a) == stage = "binding_pq" /\ Keep(<<serving, issued, keyOk, settingsOk, civic, tiers, attached, waiting, actedAsNous>>) /\
    CASE a = "wait"    -> UNCHANGED stage
      [] a = "ok"      -> stage' = "binding_kem"
      [] a = "refused" -> stage' = "refused"

\* bind_kem_key: a refusal keeps whispers classical and joining goes on. Then the TokenManager is built
\* with the Civic-DID the Brain holds.
BindKem(a) == stage = "binding_kem" /\ Keep(<<serving, issued, keyOk, settingsOk, tiers, attached, waiting, actedAsNous>>) /\
    CASE a = "wait" -> UNCHANGED <<stage, civic>>
      [] a \in {"ok", "refused"} -> stage' = "settings" /\ civic' = "issued"

\* operator_settings: asked again while the Grid does not give them (the start used to exit here).
OperatorSettings(a) == stage = "settings" /\ Keep(<<serving, issued, keyOk, civic, tiers, attached, waiting, actedAsNous>>) /\
    CASE a = "fail" -> UNCHANGED <<stage, settingsOk>>
      [] a = "ok"   -> stage' = "attaching" /\ settingsOk' = TRUE

\* attach_grid: the Grid's models, then the link; spawn_loops starts presence and the clock.
AttachGrid == stage = "attaching" /\ stage' = "joined" /\ tiers' = "grid" /\ attached' = TRUE
    /\ Keep(<<serving, issued, keyOk, settingsOk, civic, waiting, actedAsNous>>)

\* The owner sends a chat message, at any join state; the app sends the next only once this one is
\* answered (AppModel.send: `!waitingForReply`).
ChatRequest == ~waiting /\ waiting' = TRUE
    /\ Keep(<<stage, serving, issued, keyOk, settingsOk, civic, tiers, attached, actedAsNous>>)

\* chat_turn_with answers it, on whichever models `router()` gives now.
ChatAnswer == serving /\ waiting /\ waiting' = FALSE
    /\ Keep(<<stage, serving, issued, keyOk, settingsOk, civic, tiers, attached, actedAsNous>>)

\* Anything sent as the Nous: heartbeat, clock, a tick's actions, a chat turn's Grid tools and its post.
\* Every such path goes through brain.grid.
GridAct == attached /\ actedAsNous' = TRUE
    /\ Keep(<<stage, serving, issued, keyOk, settingsOk, civic, tiers, attached, waiting>>)

Next == \/ \E a \in {"wait", "issued", "refused"} : EnrollWith(a)
        \/ \E a \in {"wait", "ok", "refused"} : Register(a) \/ BindPq(a) \/ BindKem(a)
        \/ \E a \in {"fail", "ok"} : OperatorSettings(a)
        \/ AttachGrid \/ ChatRequest \/ ChatAnswer \/ GridAct

\* Fairness: the Brain answers chat and attaches when it can; the Grid eventually decides each join step
\* (an approval arrives, the Grid answers again, the settings are read) — the assumption P-CHATFIRST-04 names.
Fairness ==
    /\ WF_vars(ChatAnswer) /\ WF_vars(AttachGrid)
    /\ WF_vars(EnrollWith("issued") \/ EnrollWith("refused"))
    /\ WF_vars(Register("ok") \/ Register("refused"))
    /\ WF_vars(BindPq("ok") \/ BindPq("refused"))
    /\ WF_vars(BindKem("ok") \/ BindKem("refused"))
    /\ WF_vars(OperatorSettings("ok"))

Spec == Init /\ [][Next]_vars /\ Fairness

\* P-CHATFIRST-01: the chat route answers in every join state.
ChatServedInEveryStage == serving
\* P-CHATFIRST-02: nothing as the Nous before the join completes (after a refusal, no join step is enabled:
\* RefusalFinal below).
NothingAsNousBeforeJoin == actedAsNous => stage = "joined"
\* P-CHATFIRST-03: a refusal leaves the Brain local, on the launch's models.
RefusalStaysLocal == stage = "refused" => ~attached /\ tiers = "launch" /\ serving
\* P-CHATFIRST-04: attached only once enrolled (issued, key accepted, settings read), with the issued DID.
AttachedOnlyWhenEnrolled == attached => issued /\ keyOk /\ settingsOk /\ civic = "issued"
CivicOnlyIssued == civic = "issued" => issued /\ keyOk
\* P-CHATFIRST-05: the Grid's models exactly when joined.
TiersFollowJoin == (tiers = "grid") <=> attached

\* P-CHATFIRST-01 (liveness): every chat message is answered.
EveryChatAnswered == waiting ~> ~waiting
\* P-CHATFIRST-04 (liveness): joining ends — joined, or refused; with no refusal, joined; and it stays joined.
JoinEnds == <>(stage \in {"joined", "refused"})
NoRefusalMeansJoined == ([](stage # "refused")) => <>(stage = "joined")
StaysJoined == [](attached => [](attached))
\* P-CHATFIRST-02/03: a refusal is final for this run: no join request follows it.
RefusalFinal == [][stage = "refused" => stage' = "refused"]_vars
\* P-CHATFIRST-04: a waiting answer (approval pending, busy, unreachable, settings not given) never ends joining.
WaitsKeepJoining == [][(EnrollWith("wait") \/ Register("wait") \/ BindPq("wait") \/ BindKem("wait") \/ OperatorSettings("fail")) => stage' = stage]_vars
=============================================================================
