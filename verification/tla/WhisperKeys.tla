---------------------------- MODULE WhisperKeys ----------------------------
(* D-PQC-01 (2026-12-05), findings F-1 and F-2 of the post-quantum analysis.
   brain/src/noesis_brain/whisper/{keyring,nonce,sender}.py   Keyring, derive_nonce, send_whisper
   brain/src/noesis_brain/__main__.py                         create_brain_app_from_env (the key)
   grid/src/api/routes/brain-token.ts                         POST /api/v1/brain/token/register

   One sender Nous "a" whispers to "b" across Grid restarts (the tick goes back to 0) and Brain
   restarts (the per-tick counters go back to 0); a Brain starts with or without its data folder;
   anyone may ask the Grid to bind for "a" any key it can compute.

   The hash and the keyed PRF are ideal: modelled as the record of their inputs, so equal outputs
   mean equal inputs. An outsider can compute any function of public data (the DIDs), so it holds
   Derived(d) for every d, and nothing else.

   Legacy = TRUE is the code before 2026-12-05 (keys from SHA-256(DID), a nonce without the
   message, the Brain's fallback key, a Grid that binds any key). Every invariant fails under it;
   that run is the "able to fail" leg. This configuration checks Legacy = FALSE. *)
EXTENDS Naturals

CONSTANTS Msgs, MaxTick, MaxSends, Legacy

Dids == {"a", "b"}
Derived(d) == <<"sha256-of-did", d>>   \* computable by anyone
Secret(d)  == <<"secret", d>>          \* held only by d's Brain
WhisperKey(d) == IF Legacy THEN Derived(d) ELSE Secret(d)
Nonce(t, c, m) == IF Legacy THEN <<t, c>> ELSE <<t, c, m>>
OutsiderKeys == {Derived(d) : d \in Dids}

VARIABLES tick, counters, sent, sends, dataDir, brainKey, bound

vars == <<tick, counters, sent, sends, dataDir, brainKey, bound>>

Init == /\ tick = 0
        /\ counters = [t \in 0..MaxTick |-> 0]
        /\ sent = {}
        /\ sends = 0
        /\ dataDir \in BOOLEAN
        /\ brainKey = "none"
        /\ bound = {}

\* send_whisper(a -> b, m) at the current tick with the Brain's per-tick counter.
Send(m) == /\ sends < MaxSends
           /\ sent' = sent \cup {[nonce |-> Nonce(tick, counters[tick], m), msg |-> m]}
           /\ counters' = [counters EXCEPT ![tick] = @ + 1]
           /\ sends' = sends + 1
           /\ UNCHANGED <<tick, dataDir, brainKey, bound>>
Tick == tick < MaxTick /\ tick' = tick + 1 /\ UNCHANGED <<counters, sent, sends, dataDir, brainKey, bound>>
GridRestart == tick' = 0 /\ UNCHANGED <<counters, sent, sends, dataDir, brainKey, bound>>
BrainRestart == counters' = [t \in 0..MaxTick |-> 0] /\ UNCHANGED <<tick, sent, sends, dataDir, brainKey, bound>>

\* create_brain_app_from_env with GRID_URL and CIVIC_DID set.
StartBrain == /\ brainKey = "none"
              /\ brainKey' = IF dataDir THEN "own" ELSE IF Legacy THEN "derived" ELSE "refused"
              /\ UNCHANGED <<tick, counters, sent, sends, dataDir, bound>>

\* POST /api/v1/brain/token/register with key k for brain "a".
Binds(k) == Legacy \/ k # Derived("a")
BrainRegisters == /\ brainKey \in {"own", "derived"}
                  /\ LET k == IF brainKey = "own" THEN Secret("a") ELSE Derived("a")
                     IN bound' = IF Binds(k) THEN bound \cup {k} ELSE bound
                  /\ UNCHANGED <<tick, counters, sent, sends, dataDir, brainKey>>
OutsiderRegisters == \E k \in OutsiderKeys :
                  /\ bound' = IF Binds(k) THEN bound \cup {k} ELSE bound
                  /\ UNCHANGED <<tick, counters, sent, sends, dataDir, brainKey>>

Next == \/ \E m \in Msgs : Send(m)
        \/ Tick \/ GridRestart \/ BrainRestart
        \/ StartBrain \/ BrainRegisters \/ OutsiderRegisters

Spec == Init /\ [][Next]_vars

TypeOK == /\ tick \in 0..MaxTick
          /\ counters \in [0..MaxTick -> 0..MaxSends]
          /\ sends \in 0..MaxSends
          /\ dataDir \in BOOLEAN
          /\ brainKey \in {"none", "own", "derived", "refused"}

\* P-WHISPER-01: no whisper key is one an outsider can compute.
WhisperKeySecret == \A d \in Dids : WhisperKey(d) \notin OutsiderKeys
\* P-WHISPER-02: one nonce never seals two different messages.
NoNonceSealsTwoMessages == \A p, q \in sent : p.nonce = q.nonce => p.msg = q.msg
\* P-BRAINKEY-02: a Brain signs only with its own key; without a data folder it does not join.
BrainUsesOwnKey == /\ brainKey \in {"none", "own", "refused"}
                   /\ (brainKey = "refused" => ~dataDir)
\* P-BRAINKEY-01: the Grid never binds, for a Brain, the key computable from that Brain's own DID
\* (the removed fallback). NOT claimed: that no other publicly known key can be bound — for a
\* Civic-DID issued without an enrolled key, first registration is open (D-V3-39); only an
\* enrolled Civic-DID pins the key.
NothingDerivableBound == Derived("a") \notin bound
=============================================================================
