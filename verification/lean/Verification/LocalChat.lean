/-
The Rust Brain's chat for the Mac app (port piece P1 step 2, D-V3-42). P-LOCALCHAT-01…05.

  brain-rs/server/src/chat.rs   `read_request`, `read_history` (the request checks, the trim)
  brain-rs/server/src/llm.rs    `Router::generate` (primary, then large)
  brain-rs/server/src/brain.rs  `Brain::chat` (triggers, settling, the memory)
  brain-rs/src/thymos.rs        `feel`, `decay`

A message is a list of characters after stripping; the mood is one emotion in steps of 0.05
(20 steps = 1.0). The behaviour over time (turns in flight together) is
verification/tla/LocalChat.tla; the property tests run the real code.
-/

namespace LocalChat

/-! ### P-LOCALCHAT-03 — what a message must be, and the history the model sees -/

def textMax : Nat := 4000
def historyMax : Nat := 20

/-- `read_request`'s checks on the stripped text: not empty, not too long, not a protocol frame. -/
def accepts (t : List Char) : Bool :=
  !t.isEmpty && t.length ≤ textMax && !(t.take 2 == ['_', '_'])

theorem accepted_text_in_bounds (t : List Char) (h : accepts t = true) :
    1 ≤ t.length ∧ t.length ≤ 4000 ∧ t.take 2 ≠ ['_', '_'] := by
  cases t with
  | nil => simp [accepts] at h
  | cons c cs =>
    simp only [accepts, textMax, List.isEmpty_cons, Bool.not_false, Bool.true_and, Bool.and_eq_true,
      decide_eq_true_eq, Bool.not_eq_true', beq_eq_false_iff_ne] at h
    exact ⟨by simp, h.1, h.2⟩

/-- `turns.split_off(len - 20)`: the most recent turns, at most 20. -/
def keepLast (xs : List α) : List α := xs.drop (xs.length - historyMax)

theorem kept_at_most_20 (xs : List α) : (keepLast xs).length ≤ 20 := by
  simp [keepLast, historyMax]
  omega

/-- The kept turns are the end of the conversation, in their order. -/
theorem kept_is_the_end (xs : List α) : keepLast xs <:+ xs := List.drop_suffix _ _

/-- A short conversation is shown whole. -/
theorem short_history_kept_whole (xs : List α) (h : xs.length ≤ 20) : keepLast xs = xs := by
  simp [keepLast, historyMax, Nat.sub_eq_zero_of_le h]

/-- A long one shows exactly 20 turns. -/
theorem long_history_shows_20 (xs : List α) (h : 20 ≤ xs.length) : (keepLast xs).length = 20 := by
  simp [keepLast, historyMax]
  omega

/-! ### P-LOCALCHAT-04 — the router -/

/-- How one model's turn ends: not up, an `LLMError` (its text), a reply, or another failure. -/
inductive End where
  | down
  | llmError (why : String)
  | reply (text : String)
  | crash
  deriving DecidableEq, Repr

inductive Answer where
  | reply (text : String)
  | failed (lastError : Option String)
  | crash
  deriving DecidableEq, Repr

/-- `Router::generate` over the tiers in order. -/
def route : List End → Option String → Answer
  | [], last => .failed last
  | .down :: rest, last => route rest last
  | .llmError why :: rest, _ => route rest (some why)
  | .reply text :: _, _ => .reply text
  | .crash :: _, _ => .crash

/-- The first model that answers is the answer; earlier ones were down or failed. -/
theorem first_reply_wins (pre : List End) (text : String) (rest : List End) (last : Option String)
    (h : ∀ e ∈ pre, e = .down ∨ ∃ w, e = .llmError w) :
    route (pre ++ .reply text :: rest) last = .reply text := by
  induction pre generalizing last with
  | nil => rfl
  | cons e pre ih =>
    have hpre : ∀ e ∈ pre, e = .down ∨ ∃ w, e = .llmError w := fun x hx => h x (List.mem_cons_of_mem _ hx)
    rcases h e (List.mem_cons_self _ _) with rfl | ⟨w, rfl⟩
    · exact ih last hpre
    · exact ih (some w) hpre

/-- When no model is up, the error names none (`Last error: None`). -/
theorem nobody_up (n : Nat) : route (List.replicate n .down) none = .failed none := by
  induction n with
  | zero => rfl
  | succ n ih => simpa [List.replicate_succ, route] using ih

/-- The error reported is the last `LLMError`. -/
theorem last_error_reported (w1 w2 : String) : route [.llmError w1, .llmError w2] none = .failed (some w2) := rfl

/-- A failure that is not an `LLMError` ends the call: the large model is not asked. -/
theorem crash_stops (rest : List End) (last : Option String) : route (.crash :: rest) last = .crash := rfl

/-- The SDK sends a call at most `1 + 2` times. -/
def maxRetries : Nat := 2
def sends (retryable : List Bool) : Nat := 1 + ((retryable.take maxRetries).takeWhile id).length

theorem takeWhile_length_le (p : α → Bool) : ∀ l : List α, (l.takeWhile p).length ≤ l.length
  | [] => by simp
  | x :: xs => by
    simp only [List.takeWhile]
    split
    · simpa using takeWhile_length_le p xs
    · simp

theorem at_most_three_sends (r : List Bool) : sends r ≤ 3 := by
  unfold sends maxRetries
  have h1 := takeWhile_length_le id (r.take 2)
  have h2 : (r.take 2).length ≤ 2 := by simp; omega
  omega

/-! ### P-LOCALCHAT-02 — one memory per answered turn -/

/-- How a chat request ends, as far as memory goes. -/
inductive TurnEnd where
  | refused (status : Nat)   -- 400, 401, 405, 413: the model was not asked
  | modelFailed              -- 503
  | unreadable               -- 500
  | answered (reply : String)
  deriving DecidableEq, Repr

/-- `Brain::chat`: a memory only for a reply that is not empty. -/
def memoriesKept : TurnEnd → Nat
  | .answered reply => if reply = "" then 0 else 1
  | _ => 0

/-- P-LOCALCHAT-02: a turn keeps exactly one memory iff it was answered with text. -/
theorem one_memory_iff_answered_with_text (e : TurnEnd) :
    memoriesKept e = 1 ↔ ∃ r, e = .answered r ∧ r ≠ "" := by
  cases e with
  | answered r => by_cases h : r = "" <;> simp [memoriesKept, h]
  | _ => simp [memoriesKept]

/-- A sequence of turns keeps one memory per turn answered with text, never more. -/
theorem memories_counted (es : List TurnEnd) :
    (es.map memoriesKept).sum = (es.filter (fun e => memoriesKept e = 1)).length := by
  induction es with
  | nil => rfl
  | cons e es ih =>
    have h : memoriesKept e = 0 ∨ memoriesKept e = 1 := by
      cases e with
      | answered r => by_cases hr : r = "" <;> simp [memoriesKept, hr]
      | _ => simp [memoriesKept]
    rcases h with h | h <;> simp [List.filter_cons, h, ih] <;> omega

/-! ### P-LOCALCHAT-05 — the mood stays in range -/

def cap : Nat := 20

/-- `feel`: add, capped at 1.0. -/
def feel (m a : Nat) : Nat := min cap (m + a)
/-- `decay`: down one step (0.05), never below 0. -/
def decay (m : Nat) : Nat := m - 1

theorem feel_in_range (m a : Nat) : feel m a ≤ 20 := Nat.min_le_left _ _
theorem decay_in_range (m : Nat) (h : m ≤ 20) : decay m ≤ 20 := by unfold decay; omega
theorem decay_lowers_by_one (m : Nat) (h : 0 < m) : decay m + 1 = m := by unfold decay; omega

/-- A turn: triggers (k words of `a` steps each), then settled only if the reply was read. -/
def turnMood (m a k : Nat) (read : Bool) : Nat :=
  let raised := (List.replicate k a).foldl feel m
  if read then decay raised else raised

theorem turn_mood_in_range (m a k : Nat) (read : Bool) (h : m ≤ 20) : turnMood m a k read ≤ 20 := by
  have hf : ∀ (l : List Nat) (x : Nat), x ≤ 20 → l.foldl feel x ≤ 20 := by
    intro l
    induction l with
    | nil => intro x hx; simpa using hx
    | cons y l ih => intro x _; exact ih _ (feel_in_range x y)
  unfold turnMood
  split
  · exact decay_in_range _ (hf _ _ h)
  · exact hf _ _ h

/-- A failed turn leaves the mood as the triggers set it. -/
theorem failed_turn_not_settled (m a k : Nat) : turnMood m a k false = (List.replicate k a).foldl feel m := rfl

#print axioms accepted_text_in_bounds
#print axioms kept_at_most_20
#print axioms kept_is_the_end
#print axioms short_history_kept_whole
#print axioms long_history_shows_20
#print axioms first_reply_wins
#print axioms nobody_up
#print axioms last_error_reported
#print axioms crash_stops
#print axioms at_most_three_sends
#print axioms one_memory_iff_answered_with_text
#print axioms memories_counted
#print axioms feel_in_range
#print axioms decay_in_range
#print axioms decay_lowers_by_one
#print axioms turn_mood_in_range
#print axioms failed_turn_not_settled

end LocalChat
