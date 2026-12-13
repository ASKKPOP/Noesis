/-
Brain wire path-segment validation and local chat stream guards (2026-12-13).
Properties: P-WIREPATH-01, P-P2PPATH-01, P-CHATSTREAM-01, P-CHATSTREAM-02.

  brain/src/noesis_brain/wire/client.py      _encode_path_segment, economic_route, fetch_relationships
  brain/src/noesis_brain/wire/p2p.py         get_peer_status, get_peer_public_key, get_peer_kem_key, _post_signal
  brain/src/noesis_brain/http/local_chat.py  handle_local_chat_stream, handle_local_chat_stop
  brain/src/noesis_brain/rpc/handler.py      BrainHandler.local_chat (_chat_lock, request_chat_stop)
-/

namespace BrainWireChatGuards

-- ── Part A: Path-segment validation (P-WIREPATH-01, P-P2PPATH-01) ────────────

/-- True iff `c` is a forbidden URL path/query/fragment/encoding delimiter. -/
def isForbiddenChar (c : Char) : Bool :=
  c == '/' || c == '\\' || c == '?' || c == '#' || c == '%'

/-- True iff `c` is a control character or ASCII whitespace. -/
def isControlOrSpace (c : Char) : Bool :=
  c.toNat < 0x20 || c.toNat == 0x7F || c == ' ' || c == '\t' || c == '\n' || c == '\r'

/-- True iff the character list contains consecutive dots `".."`. -/
def hasDotDot : List Char → Bool
  | '.' :: '.' :: _ => true
  | _ :: rest => hasDotDot rest
  | [] => false

/-- Strict single path-segment validator matching `_encode_path_segment`. -/
def validPathSegment (s : List Char) : Bool :=
  !s.isEmpty &&
  s.all (fun c => !isControlOrSpace c && !isForbiddenChar c) &&
  !(s == ['.']) &&
  !hasDotDot s

/-- P-WIREPATH-01 / P-P2PPATH-01: a valid path segment is never empty. -/
theorem valid_nonempty (s : List Char) (h : validPathSegment s = true) : s ≠ [] := by
  intro hempty
  subst hempty
  simp [validPathSegment] at h

/-- P-WIREPATH-01 / P-P2PPATH-01: a valid path segment contains no forbidden delimiter. -/
theorem valid_no_forbidden (s : List Char) (c : Char)
    (hv : validPathSegment s = true) (hm : c ∈ s) : isForbiddenChar c = false := by
  unfold validPathSegment at hv
  simp only [Bool.and_eq_true, Bool.not_eq_true'] at hv
  have hall := List.all_eq_true.mp hv.1.1.2 c hm
  simp only [Bool.and_eq_true, Bool.not_eq_true'] at hall
  exact hall.2

theorem valid_no_slash (s : List Char) (hv : validPathSegment s = true) : '/' ∉ s := by
  intro hm
  have h := valid_no_forbidden s '/' hv hm
  simp [isForbiddenChar] at h

theorem valid_no_backslash (s : List Char) (hv : validPathSegment s = true) : '\\' ∉ s := by
  intro hm
  have h := valid_no_forbidden s '\\' hv hm
  simp [isForbiddenChar] at h

theorem valid_no_query (s : List Char) (hv : validPathSegment s = true) : '?' ∉ s := by
  intro hm
  have h := valid_no_forbidden s '?' hv hm
  simp [isForbiddenChar] at h

theorem valid_no_fragment (s : List Char) (hv : validPathSegment s = true) : '#' ∉ s := by
  intro hm
  have h := valid_no_forbidden s '#' hv hm
  simp [isForbiddenChar] at h

theorem valid_no_percent (s : List Char) (hv : validPathSegment s = true) : '%' ∉ s := by
  intro hm
  have h := valid_no_forbidden s '%' hv hm
  simp [isForbiddenChar] at h

/-- P-WIREPATH-01 / P-P2PPATH-01: a valid path segment is never `.` and never contains `..`. -/
theorem valid_no_dotdot (s : List Char) (hv : validPathSegment s = true) :
    hasDotDot s = false := by
  unfold validPathSegment at hv
  simp only [Bool.and_eq_true, Bool.not_eq_true'] at hv
  exact hv.2

theorem valid_not_single_dot (s : List Char) (hv : validPathSegment s = true) :
    s ≠ ['.'] := by
  unfold validPathSegment at hv
  simp only [Bool.and_eq_true, Bool.not_eq_true'] at hv
  intro heq
  subst heq
  simp at hv

-- ── Part B: Stream disconnect cancellation (P-CHATSTREAM-01) ─────────────────

structure StreamState where
  activeStreams : Nat
  chatStreaming : Bool
  chatStop : Bool
  taskDone : Bool
  taskCancelled : Bool
  deriving DecidableEq

/-- Disconnect handler before awaiting task: signals stop and cancels unfinished task,
    keeping `chatStreaming = true` until `onTaskComplete`. -/
def onDisconnect (st : StreamState) : StreamState :=
  if st.taskDone then st
  else { st with chatStop := true, taskCancelled := true }

/-- Final cleanup after `await task` finishes: decrements active stream count and updates flag. -/
def onTaskComplete (st : StreamState) : StreamState :=
  let rem := st.activeStreams - 1
  { st with activeStreams := rem, chatStreaming := decide (rem > 0), taskDone := true }

/-- P-CHATSTREAM-01: disconnecting an active stream sets stop, cancels task, and keeps
    `chatStreaming = true` until the task actually completes. -/
theorem disconnect_sets_stop_cancels_keeps_streaming (st : StreamState)
    (hstream : st.chatStreaming = true) (hnotdone : st.taskDone = false) :
    (onDisconnect st).chatStop = true ∧
    (onDisconnect st).taskCancelled = true ∧
    (onDisconnect st).chatStreaming = true := by
  simp [onDisconnect, hnotdone, hstream]

/-- P-CHATSTREAM-01: when the last active stream completes, `chatStreaming` becomes false. -/
theorem last_stream_complete_clears_streaming (st : StreamState) (h1 : st.activeStreams = 1) :
    (onTaskComplete st).chatStreaming = false ∧ (onTaskComplete st).taskDone = true := by
  simp [onTaskComplete, h1]

-- ── Part C: Chat turn mutual exclusion & lock-free stop (P-CHATSTREAM-02) ────

structure ChatLockState where
  lockOwner : Option Nat
  activeTurns : Nat
  chatStop : Bool
  deriving DecidableEq

def lockInv (st : ChatLockState) : Prop :=
  (st.lockOwner = none → st.activeTurns = 0) ∧
  (∀ cid, st.lockOwner = some cid → st.activeTurns = 1)

def acquireLock (st : ChatLockState) (cid : Nat) : ChatLockState :=
  match st.lockOwner with
  | none => { st with lockOwner := some cid, activeTurns := st.activeTurns + 1, chatStop := false }
  | some _ => st

def releaseLock (st : ChatLockState) (cid : Nat) : ChatLockState :=
  if st.lockOwner == some cid then
    { st with lockOwner := none, activeTurns := st.activeTurns - 1 }
  else st

def requestStop (st : ChatLockState) : ChatLockState :=
  { st with chatStop := true }

/-- P-CHATSTREAM-02: `lockInv` implies at most one active chat turn. -/
theorem mutex_bound (st : ChatLockState) (h : lockInv st) : st.activeTurns ≤ 1 := by
  cases ho : st.lockOwner with
  | none =>
    have := h.1 ho
    omega
  | some cid =>
    have := h.2 cid ho
    omega

/-- P-CHATSTREAM-02: `acquireLock` preserves `lockInv`. -/
theorem acquire_preserves_inv (st : ChatLockState) (cid : Nat) (h : lockInv st) :
    lockInv (acquireLock st cid) := by
  cases ho : st.lockOwner with
  | none =>
    have h0 := h.1 ho
    constructor
    · intro hn; simp [acquireLock, ho] at hn
    · intro c hc
      simp [acquireLock, ho, h0]
  | some owner =>
    simpa [acquireLock, ho] using h

/-- P-CHATSTREAM-02: `releaseLock` preserves `lockInv`. -/
theorem release_preserves_inv (st : ChatLockState) (cid : Nat) (h : lockInv st) :
    lockInv (releaseLock st cid) := by
  by_cases heq : st.lockOwner = some cid
  · have h1 := h.2 cid heq
    constructor
    · intro _; simp [releaseLock, heq, h1]
    · intro c hc; simp [releaseLock, heq] at hc
  · have hbeq : (st.lockOwner == some cid) = false := beq_false_of_ne heq
    simpa [releaseLock, hbeq] using h

/-- P-CHATSTREAM-02: `requestStop` is lock-free (sets `chatStop = true` without altering lock state). -/
theorem request_stop_lock_free (st : ChatLockState) (h : lockInv st) :
    (requestStop st).chatStop = true ∧
    (requestStop st).lockOwner = st.lockOwner ∧
    lockInv (requestStop st) := by
  exact ⟨rfl, rfl, h⟩

#print axioms valid_nonempty
#print axioms valid_no_slash
#print axioms valid_no_backslash
#print axioms valid_no_query
#print axioms valid_no_fragment
#print axioms valid_no_percent
#print axioms valid_no_dotdot
#print axioms valid_not_single_dot
#print axioms disconnect_sets_stop_cancels_keeps_streaming
#print axioms last_stream_complete_clears_streaming
#print axioms mutex_bound
#print axioms acquire_preserves_inv
#print axioms release_preserves_inv
#print axioms request_stop_lock_free

end BrainWireChatGuards
