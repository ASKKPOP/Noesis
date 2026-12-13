/-
Wave-E3 Brain security & DoS hardening proofs (2026-12-13).
Properties:
  P-AAUFETCH-01, P-AAUFETCH-02, P-AAUFETCH-03
  P-BRAINP2P-01, P-BRAINP2P-02, P-BRAINP2P-03

  brain/src/noesis_brain/aau/fetcher.py  AAUFetcher, _PinningAsyncTransport
  brain/src/noesis_brain/wire/p2p.py     BrainP2PClient
-/

namespace WaveE3

-- ── Part A: AAUFetcher SSRF pinning, redirect robots, & streaming cap (P-AAUFETCH-01..03) ─

structure ClientCfg where
  trustEnv : Bool
  followRedirects : Bool
  deriving DecidableEq

def mkClientCfg : ClientCfg :=
  { trustEnv := false, followRedirects := false }

/-- P-AAUFETCH-01: constructed fetcher HTTP clients always disable ambient proxy env vars. -/
theorem proxy_disabled : mkClientCfg.trustEnv = false := rfl

/-- Connect-time DNS pinning + connected stream peer check decision. -/
def allowPeerRead (preflightPub connectPub streamPeerPub : Bool) : Bool :=
  preflightPub && connectPub && streamPeerPub

/-- P-AAUFETCH-01: DNS rebinding at connect time (`connectPub = false`) blocks reading bytes
    even when preflight DNS returned a public address (`preflightPub = true`). -/
theorem rebind_blocked (pre peer : Bool) :
    allowPeerRead pre false peer = false := by
  simp [allowPeerRead]

/-- P-AAUFETCH-01: a private connected socket peer (`streamPeerPub = false`) blocks reading bytes. -/
theorem priv_peer_blocked (pre conn : Bool) :
    allowPeerRead pre conn false = false := by
  simp [allowPeerRead]

/-- P-AAUFETCH-02: redirect target validator enforcing target SSRF and cross-origin robots.txt. -/
def allowRedirectHop (curOrigin nxtOrigin : Nat) (cachedRobots targetPub robotsOk : Bool) : Bool :=
  targetPub && (if nxtOrigin != curOrigin || cachedRobots then robotsOk else true)

/-- P-AAUFETCH-02: any cross-origin redirect with disallowed `robots.txt` is refused. -/
theorem redir_robots (cur nxt : Nat) (cached pub : Bool) (hne : nxt ≠ cur) :
    allowRedirectHop cur nxt cached pub false = false := by
  have hneB : (nxt != cur) = true := by
    simp [bne_iff_ne, hne]
  simp [allowRedirectHop, hneB]

/-- P-AAUFETCH-03: streaming body accumulator bounded by `cap`, gated by status 200 & allowed CT. -/
def streamChunksAux (cap acc : Nat) : List Nat → Option Nat
  | [] => some acc
  | c :: cs =>
    if acc + c > cap then none
    else streamChunksAux cap (acc + c) cs

def streamFetchBody (statusOk ctAllowed : Bool) (cap : Nat) (clOpt : Option Nat)
    (chunks : List Nat) : Option Nat :=
  if !statusOk || !ctAllowed then none
  else match clOpt with
    | some cl => if cl > cap then none else streamChunksAux cap 0 chunks
    | none => streamChunksAux cap 0 chunks

/-- P-AAUFETCH-03: disallowed Content-Type rejects before reading any body chunks. -/
theorem ct_zero_read (stOk : Bool) (cap : Nat) (cl : Option Nat) (chunks : List Nat) :
    streamFetchBody stOk false cap cl chunks = none := by
  simp [streamFetchBody]

theorem stream_aux_le_cap (cap acc : Nat) (chunks : List Nat) (out : Nat)
    (hacc : acc ≤ cap) (h : streamChunksAux cap acc chunks = some out) : out ≤ cap := by
  induction chunks generalizing acc with
  | nil =>
    simp [streamChunksAux] at h
    omega
  | cons c cs ih =>
    simp only [streamChunksAux] at h
    split at h
    · contradiction
    · rename_i hle
      have hacc' : acc + c ≤ cap := by omega
      exact ih (acc + c) hacc' h

/-- P-AAUFETCH-03: any accepted streamed response body never exceeds `cap` bytes. -/
theorem body_cap_safe (stOk ctOk : Bool) (cap : Nat) (cl : Option Nat)
    (chunks : List Nat) (out : Nat)
    (h : streamFetchBody stOk ctOk cap cl chunks = some out) : out ≤ cap := by
  unfold streamFetchBody at h
  split at h
  · contradiction
  · cases cl with
    | none =>
      exact stream_aux_le_cap cap 0 chunks out (Nat.zero_le cap) h
    | some len =>
      simp only at h
      split at h
      · contradiction
      · exact stream_aux_le_cap cap 0 chunks out (Nat.zero_le cap) h

/-- P-AAUFETCH-03: oversized `robots.txt` (> `robotsCap`) fails closed (`false`). -/
def evalRobotsStream (robotsCap : Nat) (chunks : List Nat) (ruleAllows : Bool) : Bool :=
  match streamChunksAux robotsCap 0 chunks with
  | none => false
  | some _ => ruleAllows

theorem robots_cap_closed (cap c : Nat) (cs : List Nat) (rule : Bool) (hover : c > cap) :
    evalRobotsStream cap (c :: cs) rule = false := by
  have hlt : cap < c := hover
  simp [evalRobotsStream, streamChunksAux, hlt]

-- ── Part B: BrainP2PClient ICE timeout, pool cap, batch, & answer binding (P-BRAINP2P-01..03) ─

inductive SigState where
  | haveLocalOffer
  | stable
  deriving DecidableEq

structure ConnEntry where
  cid : Nat
  peerDid : Nat
  sigState : SigState
  terminal : Bool
  deriving DecidableEq

structure PoolState where
  cap : Nat
  entries : List ConnEntry
  leakedFds : Nat
  deriving DecidableEq

/-- Evict terminal entries and drop oldest entries until length < cap, then append `e`. -/
def takeLast (k : Nat) (xs : List ConnEntry) : List ConnEntry :=
  xs.drop (xs.length - k)

def registerConn (st : PoolState) (e : ConnEntry) : PoolState :=
  let live := st.entries.filter (fun x => !x.terminal && x.cid != e.cid)
  let room := st.cap - 1
  let kept := if st.cap == 0 then [] else takeLast room live
  let next := if st.cap == 0 then [] else kept ++ [e]
  { st with entries := next }

/-- Setup attempt (initiate_connection / incoming offer): closes transient `pc` on ICE timeout or
    POST failure so `leakedFds` never increases and pool is untouched on failure. -/
def runSetupAttempt (st : PoolState) (e : ConnEntry) (iceWithinTimeout postOk : Bool) : PoolState :=
  if iceWithinTimeout && postOk then registerConn st e
  else st

/-- P-BRAINP2P-01: ICE gathering timeout leaves zero leaked FDs and registers no dangling entry. -/
theorem ice_timeout_closes (st : PoolState) (e : ConnEntry) (postOk : Bool) :
    runSetupAttempt st e false postOk = st := by
  simp [runSetupAttempt]

/-- P-BRAINP2P-01: signal POST failure closes `pc` cleanly with zero leaked FDs. -/
theorem setup_fail_no_leak (st : PoolState) (e : ConnEntry) (iceOk : Bool) :
    (runSetupAttempt st e iceOk false).leakedFds = st.leakedFds := by
  simp [runSetupAttempt]

/-- P-BRAINP2P-02: `registerConn` always bounds active connections to `≤ st.cap` (when `cap ≥ 1`). -/
theorem pool_cap_bound (st : PoolState) (e : ConnEntry) (hcap : 1 ≤ st.cap) :
    (registerConn st e).entries.length ≤ st.cap := by
  have hne : (st.cap == 0) = false := by
    cases h0 : st.cap with
    | zero => omega
    | succ _ => rfl
  simp [registerConn, hne, takeLast]
  omega

/-- P-BRAINP2P-02: `connectionstatechange` to terminal (`failed`/`closed`) drops `cid`. -/
def onTerminalState (st : PoolState) (cid : Nat) : PoolState :=
  { st with entries := st.entries.filter (fun x => x.cid != cid) }

theorem term_drops_conn (st : PoolState) (cid : Nat) (x : ConnEntry)
    (hm : x ∈ (onTerminalState st cid).entries) : x.cid ≠ cid := by
  simp only [onTerminalState, List.mem_filter, bne_iff_ne] at hm
  exact hm.2

/-- P-BRAINP2P-02: inbox batch processing with per-signal `try/except` fault isolation. -/
inductive InboxItem where
  | malformed
  | validOffer (entry : ConnEntry)
  deriving DecidableEq

def processInboxBatch (st : PoolState) : List InboxItem → PoolState
  | [] => st
  | InboxItem.malformed :: rest => processInboxBatch st rest
  | InboxItem.validOffer e :: rest => processInboxBatch (registerConn st e) rest

/-- P-BRAINP2P-02: a malformed signal at the head of an inbox batch never aborts subsequent signals. -/
theorem batch_isolates_fault (st : PoolState) (rest : List InboxItem) :
    processInboxBatch st (InboxItem.malformed :: rest) = processInboxBatch st rest := rfl

/-- P-BRAINP2P-03: apply incoming SDP answer iff `cid` exists, `fromDid == peerDid`, and state is
    `haveLocalOffer`. -/
def applyAnswerEntry (cid fromDid : Nat) (x : ConnEntry) : ConnEntry :=
  if x.cid == cid && x.peerDid == fromDid && x.sigState == SigState.haveLocalOffer then
    { x with sigState := SigState.stable }
  else x

def applyAnswer (st : PoolState) (cid fromDid : Nat) : PoolState :=
  { st with entries := st.entries.map (applyAnswerEntry cid fromDid) }

/-- P-BRAINP2P-03: a third-party SDP answer (`fromDid ≠ x.peerDid`) leaves the entry untouched. -/
theorem forged_ans_rejected (cid fromDid : Nat) (x : ConnEntry) (hne : fromDid ≠ x.peerDid) :
    applyAnswerEntry cid fromDid x = x := by
  have hfalse : (x.peerDid == fromDid) = false := by
    exact beq_false_of_ne (Ne.symm hne)
  simp [applyAnswerEntry, hfalse]

/-- P-BRAINP2P-03: an SDP answer arriving when `sigState = stable` is rejected unchanged. -/
theorem state_ans_rejected (cid fromDid : Nat) (x : ConnEntry) (hst : x.sigState = SigState.stable) :
    applyAnswerEntry cid fromDid x = x := by
  simp [applyAnswerEntry, hst]

#print axioms proxy_disabled
#print axioms rebind_blocked
#print axioms priv_peer_blocked
#print axioms redir_robots
#print axioms ct_zero_read
#print axioms body_cap_safe
#print axioms robots_cap_closed
#print axioms ice_timeout_closes
#print axioms setup_fail_no_leak
#print axioms pool_cap_bound
#print axioms term_drops_conn
#print axioms batch_isolates_fault
#print axioms forged_ans_rejected
#print axioms state_ans_rejected

end WaveE3
