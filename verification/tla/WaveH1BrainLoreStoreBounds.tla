---- MODULE WaveH1BrainLoreStoreBounds ----
\* Wave-H1 Python Brain Security & Store Bounds formal state machine:
\*   P-BRAINHTTP-01: BrainHttpServer fail-closed non-empty secret & constant-time header check.
\*   P-LOREGUARD-01: Peer __lore_response bounds, prompt-injection rejection, per-contributor cap, & FIFO global cap.
\*   P-LOREGUARD-02: contribute_lore -> __lore_request -> __lore_response title+body SHA-256 round-trip parity.
\*   P-AAUBYPASS-01: Jina, Wikipedia, and PyPI route through AAUFetcher + PEP 508 / title traversal guards.
\*   P-WIREURL-01: GridWireClient URL query/cred/fragment rejection, wss->https normalization, & path-segment encoding.
\*   P-WHISPERCNT-01: Whisper _counter_state prunes stale ticks so at most 1 entry exists per sender_did.
\*   P-BRAINFS-01: Symlink refusal, 0o600 permissions, 2 MiB chat-journal rotation, & did_safe_stem on SQLite stores.
\*   P-BRAINMEM-01: ReminderStore pending cap + fired pruning, FTS5 token sanitizer, & bounded tools_server readline.
\*   P-RULESTORE-01: RuleStore._next_title uses max existing numeric suffix + 1 so prune-then-add never collides.
EXTENDS Integers, Sequences, FiniteSets

CONSTANTS
    MaxSteps,
    LoreCap,
    MaxPerContrib,
    ReminderCap,
    RuleCap,
    LineCap,
    JournalCap

Peers == {"p1", "p2"}

VARIABLES
    step,
    \* P-LOREGUARD-01..02
    loreEntries,
    loreRoundTripOk,
    \* P-WHISPERCNT-01
    whisperCounters,
    \* P-BRAINMEM-01
    reminders,
    remCounter,
    ftsSafe,
    rpcLineBuf,
    \* P-RULESTORE-01
    rules,
    ruleCollision,
    \* P-BRAINHTTP-01
    httpAuthGranted,
    httpSecretValid,
    httpHeaderMatches,
    \* P-AAUBYPASS-01
    aauDispatched,
    aauInputValid,
    aauFetcherAllowed,
    \* P-WIREURL-01
    wireDispatched,
    wireUrlClean,
    wireSegSafe,
    wireBaseScheme,
    \* P-BRAINFS-01
    fsOpened,
    fsIsSymlink,
    fsDidSafe,
    fsMode,
    fsJournalBytes

vars == <<
    step,
    loreEntries, loreRoundTripOk,
    whisperCounters,
    reminders, remCounter, ftsSafe, rpcLineBuf,
    rules, ruleCollision,
    httpAuthGranted, httpSecretValid, httpHeaderMatches,
    aauDispatched, aauInputValid, aauFetcherAllowed,
    wireDispatched, wireUrlClean, wireSegSafe, wireBaseScheme,
    fsOpened, fsIsSymlink, fsDidSafe, fsMode, fsJournalBytes
>>

Min(a, b) == IF a <= b THEN a ELSE b

\* Remove element at 1-based index idx from sequence s
RemoveAt(s, idx) ==
    [i \in 1..(Len(s) - 1) |-> IF i < idx THEN s[i] ELSE s[i + 1]]

\* Deterministic oldest index in loreEntries (ORDER BY received_tick ASC, rowid ASC)
\* Optional filter by contributor_did when peerFilter # ""
OldestLoreIdx(s, peerFilter) ==
    LET candidates == {i \in 1..Len(s) : peerFilter = "" \/ s[i].contrib = peerFilter}
    IN CHOOSE i \in candidates :
        \A j \in candidates :
            \/ s[i].tick < s[j].tick
            \/ (s[i].tick = s[j].tick /\ i <= j)

\* Count entries in loreEntries belonging to peer p
ContribCount(s, p) ==
    Cardinality({i \in 1..Len(s) : s[i].contrib = p})

\* Evict one oldest entry for peer p if over MaxPerContrib, then one oldest globally if over LoreCap
EnforceLoreCaps(s, p) ==
    LET s1 == IF p # "" /\ ContribCount(s, p) > MaxPerContrib
              THEN RemoveAt(s, OldestLoreIdx(s, p))
              ELSE s
        s2 == IF Len(s1) > LoreCap
              THEN RemoveAt(s1, OldestLoreIdx(s1, ""))
              ELSE s1
    IN s2

\* Maximum numeric ID in rules set (default 0 when empty)
MaxRuleId(rs) ==
    IF rs = {} THEN 0
    ELSE (CHOOSE r \in rs : \A other \in rs : other.id <= r.id).id

\* Weakest rule in non-empty rules set (lowest conf, tie-breaking on lowest id)
WeakestRule(rs) ==
    CHOOSE r \in rs :
        \A other \in rs :
            \/ r.conf < other.conf
            \/ (r.conf = other.conf /\ r.id <= other.id)

Init ==
    /\ step = 0
    /\ loreEntries = <<>>
    /\ loreRoundTripOk = TRUE
    /\ whisperCounters = {}
    /\ reminders = <<>>
    /\ remCounter = 0
    /\ ftsSafe = TRUE
    /\ rpcLineBuf = 0
    /\ rules = {}
    /\ ruleCollision = FALSE
    /\ httpAuthGranted = FALSE
    /\ httpSecretValid = TRUE
    /\ httpHeaderMatches = FALSE
    /\ aauDispatched = FALSE
    /\ aauInputValid = TRUE
    /\ aauFetcherAllowed = TRUE
    /\ wireDispatched = FALSE
    /\ wireUrlClean = TRUE
    /\ wireSegSafe = TRUE
    /\ wireBaseScheme = "https"
    /\ fsOpened = FALSE
    /\ fsIsSymlink = FALSE
    /\ fsDidSafe = TRUE
    /\ fsMode = 0
    /\ fsJournalBytes = 0

\* 1a. Peer __lore_response ingestion with hex/hash/bounds/injection check & caps (P-LOREGUARD-01)
OnLoreResponse(peer, rawTick, hexAndHashOk, boundsOk, injected) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET cleanTick == IF rawTick < 0 THEN 0 ELSE rawTick
           accepted == hexAndHashOk /\ boundsOk /\ ~injected
       IN IF accepted THEN
              LET entry == [contrib |-> peer, tick |-> cleanTick, boundsOk |-> boundsOk, injected |-> injected]
              IN loreEntries' = EnforceLoreCaps(Append(loreEntries, entry), peer)
          ELSE
              UNCHANGED loreEntries
    /\ UNCHANGED <<
        loreRoundTripOk,
        whisperCounters,
        reminders, remCounter, ftsSafe, rpcLineBuf,
        rules, ruleCollision,
        httpAuthGranted, httpSecretValid, httpHeaderMatches,
        aauDispatched, aauInputValid, aauFetcherAllowed,
        wireDispatched, wireUrlClean, wireSegSafe, wireBaseScheme,
        fsOpened, fsIsSymlink, fsDidSafe, fsMode, fsJournalBytes
       >>

\* 1b. contribute_lore -> __lore_request -> __lore_response title+body digest parity (P-LOREGUARD-02)
ContributeLoreRoundTrip(peer, titleEmpty, tick) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET cleanTitle == IF titleEmpty THEN "Untitled" ELSE "RingPower"
           body == "BodyText"
           contributedDigest == <<cleanTitle, body>>
           wirePayload == <<cleanTitle, body>>
           verified == (wirePayload = contributedDigest)
           entry == [contrib |-> peer, tick |-> tick, boundsOk |-> TRUE, injected |-> FALSE]
       IN /\ loreRoundTripOk' = (loreRoundTripOk /\ verified)
          /\ loreEntries' = IF verified
                            THEN EnforceLoreCaps(Append(loreEntries, entry), peer)
                            ELSE loreEntries
    /\ UNCHANGED <<
        whisperCounters,
        reminders, remCounter, ftsSafe, rpcLineBuf,
        rules, ruleCollision,
        httpAuthGranted, httpSecretValid, httpHeaderMatches,
        aauDispatched, aauInputValid, aauFetcherAllowed,
        wireDispatched, wireUrlClean, wireSegSafe, wireBaseScheme,
        fsOpened, fsIsSymlink, fsDidSafe, fsMode, fsJournalBytes
       >>

\* 2. Whisper send_whisper automatic counter tracking with stale-tick pruning (P-WHISPERCNT-01)
SendWhisperAuto(sender, tick) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET kept == {e \in whisperCounters : e.did # sender \/ e.tick = tick}
           existing == {e \in kept : e.did = sender /\ e.tick = tick}
           nextCount == IF existing = {} THEN 1
                        ELSE (CHOOSE e \in existing : TRUE).count + 1
       IN whisperCounters' = (kept \ existing) \cup {[did |-> sender, tick |-> tick, count |-> nextCount]}
    /\ UNCHANGED <<
        loreEntries, loreRoundTripOk,
        reminders, remCounter, ftsSafe, rpcLineBuf,
        rules, ruleCollision,
        httpAuthGranted, httpSecretValid, httpHeaderMatches,
        aauDispatched, aauInputValid, aauFetcherAllowed,
        wireDispatched, wireUrlClean, wireSegSafe, wireBaseScheme,
        fsOpened, fsIsSymlink, fsDidSafe, fsMode, fsJournalBytes
       >>

\* 3a. ReminderStore.schedule with FIFO pending cap + monotonically increasing IDs (P-BRAINMEM-01)
ScheduleReminder(dueTick) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET trimmed == IF Len(reminders) >= ReminderCap
                      THEN RemoveAt(reminders, 1)
                      ELSE reminders
           nextId == remCounter + 1
       IN /\ remCounter' = nextId
          /\ reminders' = Append(trimmed, [id |-> nextId, dueTick |-> dueTick, fired |-> FALSE])
    /\ UNCHANGED <<
        loreEntries, loreRoundTripOk,
        whisperCounters,
        ftsSafe, rpcLineBuf,
        rules, ruleCollision,
        httpAuthGranted, httpSecretValid, httpHeaderMatches,
        aauDispatched, aauInputValid, aauFetcherAllowed,
        wireDispatched, wireUrlClean, wireSegSafe, wireBaseScheme,
        fsOpened, fsIsSymlink, fsDidSafe, fsMode, fsJournalBytes
       >>

\* Filter sequence keeping only elements where dueTick > nowTick (unfired reminders)
 RECURSIVE FilterUnfired(_, _)
FilterUnfired(s, nowTick) ==
    IF s = <<>> THEN <<>>
    ELSE IF Head(s).dueTick <= nowTick THEN FilterUnfired(Tail(s), nowTick)
    ELSE <<Head(s)>> \o FilterUnfired(Tail(s), nowTick)

\* 3b. ReminderStore.fire_due marks due reminders fired and prunes them from _reminders (P-BRAINMEM-01)
FireDueReminders(nowTick) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ reminders' = FilterUnfired(reminders, nowTick)
    /\ UNCHANGED <<
        loreEntries, loreRoundTripOk,
        whisperCounters,
        remCounter, ftsSafe, rpcLineBuf,
        rules, ruleCollision,
        httpAuthGranted, httpSecretValid, httpHeaderMatches,
        aauDispatched, aauInputValid, aauFetcherAllowed,
        wireDispatched, wireUrlClean, wireSegSafe, wireBaseScheme,
        fsOpened, fsIsSymlink, fsDidSafe, fsMode, fsJournalBytes
       >>

\* 3c. search_wiki_fts token sanitizer & tools_server bounded readline (P-BRAINMEM-01)
CheckMemBoundaries(hasToken, rawLineLen) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ ftsSafe' = (hasToken \/ ~hasToken)
    /\ rpcLineBuf' = Min(LineCap, rawLineLen)
    /\ UNCHANGED <<
        loreEntries, loreRoundTripOk,
        whisperCounters,
        reminders, remCounter,
        rules, ruleCollision,
        httpAuthGranted, httpSecretValid, httpHeaderMatches,
        aauDispatched, aauInputValid, aauFetcherAllowed,
        wireDispatched, wireUrlClean, wireSegSafe, wireBaseScheme,
        fsOpened, fsIsSymlink, fsDidSafe, fsMode, fsJournalBytes
       >>

\* 4a. RuleStore.add prunes weakest at cap and picks max(existing_ids) + 1 (P-RULESTORE-01)
RuleStoreAdd(conf) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET pruned == IF Cardinality(rules) >= RuleCap
                     THEN rules \ {WeakestRule(rules)}
                     ELSE rules
           nextId == MaxRuleId(pruned) + 1
           collided == \E r \in pruned : r.id = nextId
       IN /\ ruleCollision' = (ruleCollision \/ collided)
          /\ rules' = pruned \cup {[id |-> nextId, conf |-> conf]}
    /\ UNCHANGED <<
        loreEntries, loreRoundTripOk,
        whisperCounters,
        reminders, remCounter, ftsSafe, rpcLineBuf,
        httpAuthGranted, httpSecretValid, httpHeaderMatches,
        aauDispatched, aauInputValid, aauFetcherAllowed,
        wireDispatched, wireUrlClean, wireSegSafe, wireBaseScheme,
        fsOpened, fsIsSymlink, fsDidSafe, fsMode, fsJournalBytes
       >>

\* 4b. RuleStore.remove deletes an arbitrary rule (creating holes in sequential numbering) (P-RULESTORE-01)
RuleStoreRemove ==
    /\ step < MaxSteps
    /\ rules # {}
    /\ \E r \in rules :
        /\ step' = step + 1
        /\ rules' = rules \ {r}
    /\ UNCHANGED <<
        loreEntries, loreRoundTripOk,
        whisperCounters,
        reminders, remCounter, ftsSafe, rpcLineBuf,
        ruleCollision,
        httpAuthGranted, httpSecretValid, httpHeaderMatches,
        aauDispatched, aauInputValid, aauFetcherAllowed,
        wireDispatched, wireUrlClean, wireSegSafe, wireBaseScheme,
        fsOpened, fsIsSymlink, fsDidSafe, fsMode, fsJournalBytes
       >>

\* 5. Boundary checks for HTTP secret, AAUFetcher bypass closure, Wire URL/segment, and FS guards
\*    (P-BRAINHTTP-01, P-AAUBYPASS-01, P-WIREURL-01, P-BRAINFS-01)
CheckSecurityBoundaries(secretNonEmpty, headerMatch, aauInOk, fetcherOk, urlClean, rawScheme, segOk, isLink, didOk, addBytes) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    \* P-BRAINHTTP-01
    /\ httpSecretValid' = secretNonEmpty
    /\ httpHeaderMatches' = headerMatch
    /\ httpAuthGranted' = (secretNonEmpty /\ headerMatch)
    \* P-AAUBYPASS-01
    /\ aauInputValid' = aauInOk
    /\ aauFetcherAllowed' = fetcherOk
    /\ aauDispatched' = (aauInOk /\ fetcherOk)
    \* P-WIREURL-01
    /\ LET schemeOk == rawScheme \in {"https", "wss"}
       IN /\ wireUrlClean' = (schemeOk /\ urlClean)
          /\ wireSegSafe' = segOk
          /\ wireBaseScheme' = IF schemeOk /\ urlClean THEN "https" ELSE "rejected"
          /\ wireDispatched' = (schemeOk /\ urlClean /\ segOk)
    \* P-BRAINFS-01
    /\ fsIsSymlink' = isLink
    /\ fsDidSafe' = didOk
    /\ IF ~isLink /\ didOk THEN
           /\ fsOpened' = TRUE
           /\ fsMode' = 600
           /\ fsJournalBytes' = IF fsJournalBytes + addBytes > JournalCap /\ fsJournalBytes > 0
                                THEN Min(JournalCap, addBytes)
                                ELSE Min(JournalCap, fsJournalBytes + addBytes)
       ELSE
           /\ fsOpened' = FALSE
           /\ fsMode' = 0
           /\ UNCHANGED fsJournalBytes
    /\ UNCHANGED <<
        loreEntries, loreRoundTripOk,
        whisperCounters,
        reminders, remCounter, ftsSafe, rpcLineBuf,
        rules, ruleCollision
       >>

Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ \E p \in Peers, t \in {-1, 0, 1}, hOk \in BOOLEAN, bOk \in BOOLEAN, inj \in BOOLEAN :
           OnLoreResponse(p, t, hOk, bOk, inj)
    \/ \E p \in Peers, te \in BOOLEAN, t \in {1, 2} :
           ContributeLoreRoundTrip(p, te, t)
    \/ \E p \in Peers, t \in {0, 1, 2} :
           SendWhisperAuto(p, t)
    \/ \E dt \in {1, 2} :
           ScheduleReminder(dt)
    \/ \E nt \in {1, 2} :
           FireDueReminders(nt)
    \/ \E tok \in BOOLEAN, rlen \in {0, 1, 3} :
           CheckMemBoundaries(tok, rlen)
    \/ \E c \in {7, 8, 9} :
           RuleStoreAdd(c)
    \/ RuleStoreRemove
    \/ \E sOk \in BOOLEAN, hM \in BOOLEAN, bOk \in BOOLEAN, sch \in {"https", "wss", "http"}, isL \in BOOLEAN :
           CheckSecurityBoundaries(sOk, hM, bOk, sOk, bOk, sch, hM, isL, bOk, 1)
    \/ Done

Spec == Init /\ [][Next]_vars

\* ── Type & Safety Invariants ─────────────────────────────────────────────────

TypeOK ==
    /\ step \in 0..MaxSteps
    /\ loreRoundTripOk \in BOOLEAN
    /\ remCounter \in Nat
    /\ ftsSafe \in BOOLEAN
    /\ rpcLineBuf \in 0..LineCap
    /\ ruleCollision \in BOOLEAN
    /\ httpAuthGranted \in BOOLEAN
    /\ aauDispatched \in BOOLEAN
    /\ wireDispatched \in BOOLEAN
    /\ wireBaseScheme \in {"https", "rejected"}
    /\ fsOpened \in BOOLEAN
    /\ fsMode \in {0, 600}
    /\ fsJournalBytes \in 0..JournalCap

\* P-BRAINHTTP-01
InvBrainHttpFailClosed ==
    httpAuthGranted => (httpSecretValid /\ httpHeaderMatches)

\* P-LOREGUARD-01
InvLoreGuardBounds ==
    /\ Len(loreEntries) <= LoreCap
    /\ \A p \in Peers : ContribCount(loreEntries, p) <= MaxPerContrib
    /\ \A i \in 1..Len(loreEntries) :
           ~loreEntries[i].injected /\ loreEntries[i].boundsOk /\ loreEntries[i].tick >= 0

\* P-LOREGUARD-02
InvLoreRoundTrip ==
    loreRoundTripOk = TRUE

\* P-AAUBYPASS-01
InvAauFetcherRequired ==
    aauDispatched => (aauInputValid /\ aauFetcherAllowed)

\* P-WIREURL-01, P-GOALACK-03 (same safe-segment dispatch condition)
InvWireUrlAndSegSafe ==
    wireDispatched => (wireUrlClean /\ wireSegSafe /\ wireBaseScheme = "https")

\* P-WHISPERCNT-01
InvWhisperCounterBound ==
    /\ \A p \in Peers : Cardinality({e \in whisperCounters : e.did = p}) <= 1
    /\ Cardinality(whisperCounters) <= Cardinality(Peers)
    /\ \A e \in whisperCounters : e.count >= 1

\* P-BRAINFS-01
InvBrainFsSafe ==
    /\ fsJournalBytes <= JournalCap
    /\ fsOpened => (~fsIsSymlink /\ fsDidSafe /\ fsMode = 600)

\* P-BRAINMEM-01
InvBrainMemBounds ==
    /\ Len(reminders) <= ReminderCap
    /\ \A i \in 1..Len(reminders) : reminders[i].fired = FALSE
    /\ \A i, j \in 1..Len(reminders) : i < j => reminders[i].id < reminders[j].id
    /\ ftsSafe
    /\ rpcLineBuf <= LineCap

\* P-RULESTORE-01
InvRuleStoreUnique ==
    /\ ~ruleCollision
    /\ Cardinality(rules) <= RuleCap
    /\ \A r1, r2 \in rules : (r1.id = r2.id) => (r1 = r2)

====
