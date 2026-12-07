/-
Compaction wired into the running Brain (2026-12-07, D-MIND-15). docs/superpowers/specs/2026-12-02-nous-compaction-design.md § Wiring

  brain-rs/src/compact.rs          `context_tokens`, `budget`, `summary_request_within`
  brain-rs/server/src/llm.rs       `num_ctx` in the Ollama bodies, `Router::window`
  brain-rs/server/src/compact.rs   `turns_of` (ids made unique by occurrence), `compact_messages`, `compact_history`

Texts are lengths and lists here; the order of a whole tool loop over time is verification/tla/CompactLoop.tla; the
property tests run the real code.
-/

namespace CompactWired

/-! ## P-COMPACT-05 `NOUS_CONTEXT_TOKENS` -/

/-- What the variable can hold, as `context_tokens` reads it (after `trim`). -/
inductive Raw where
  | unset
  | blank
  | num (n : Nat)
  | bad

def DEFAULT : Nat := 16384
def MIN : Nat := 1024
def MAX : Nat := 1048576

/-- `context_tokens`: (the window, or none when off; whether the value was bad). -/
def contextTokens : Raw → Option Nat × Bool
  | .unset => (some DEFAULT, false)
  | .blank => (some DEFAULT, false)
  | .num n => if n = 0 then (none, false) else if MIN ≤ n ∧ n ≤ MAX then (some n, false) else (some DEFAULT, true)
  | .bad => (some DEFAULT, true)

/-- P-COMPACT-05: a window that is on is always within 1,024 … 1,048,576, whatever was set. -/
theorem compact_05_window_in_range (r : Raw) (w : Nat) (h : (contextTokens r).1 = some w) : MIN ≤ w ∧ w ≤ MAX := by
  cases r with
  | unset => simp [contextTokens] at h; subst h; decide
  | blank => simp [contextTokens] at h; subst h; decide
  | bad => simp [contextTokens] at h; subst h; decide
  | num n =>
    simp only [contextTokens] at h
    split at h
    · simp at h
    · split at h
      · simp at h; subst h; assumption
      · simp at h; subst h; decide

/-- P-COMPACT-05: only `0` turns the window off. -/
theorem compact_05_off_only_zero (r : Raw) (h : (contextTokens r).1 = none) : r = .num 0 := by
  cases r with
  | unset => simp [contextTokens] at h
  | blank => simp [contextTokens] at h
  | bad => simp [contextTokens] at h
  | num n =>
    simp only [contextTokens] at h
    split at h
    · rename_i hn; subst hn; rfl
    · split at h <;> simp at h

/-- P-COMPACT-05: a value out of range gives the default and is said. -/
theorem compact_05_bad_is_default (n : Nat) (h0 : n ≠ 0) (hr : n < MIN ∨ MAX < n) :
    contextTokens (.num n) = (some DEFAULT, true) := by
  simp only [contextTokens, h0, if_false]
  have : ¬(MIN ≤ n ∧ n ≤ MAX) := by omega
  simp [this]

/-! ## P-COMPACT-06 `num_ctx` -/

/-- The `options` object of an Ollama body: the client's own entries, then `num_ctx` when the window is on. -/
def withCtx (base : List (String × Nat)) : Option Nat → List (String × Nat)
  | none => base
  | some n => base ++ [("num_ctx", n)]

/-- P-COMPACT-06: on, the body holds `num_ctx` = the window, and with it taken out it is the body sent when off. -/
theorem compact_06_on_adds_only_num_ctx (base : List (String × Nat)) (n : Nat) (h : ∀ p ∈ base, p.1 ≠ "num_ctx") :
    (withCtx base (some n)).filter (fun p => p.1 != "num_ctx") = withCtx base none
      ∧ (withCtx base (some n)).lookup "num_ctx" = some n := by
  constructor
  · simp only [withCtx, List.filter_append]
    have hb : base.filter (fun p => p.1 != "num_ctx") = base := by
      apply List.filter_eq_self.mpr
      intro p hp
      simpa using h p hp
    simp [hb]
  · simp only [withCtx]
    induction base with
    | nil => simp [List.lookup]
    | cons p ps ih =>
      have hp : p.1 ≠ "num_ctx" := h p (by simp)
      have hps : ∀ q ∈ ps, q.1 ≠ "num_ctx" := fun q hq => h q (by simp [hq])
      have hne : ("num_ctx" == p.1) = false := by
        cases hq : ("num_ctx" == p.1)
        · rfl
        · exact absurd (beq_iff_eq.mp hq).symm hp
      show List.lookup "num_ctx" (p :: (ps ++ [("num_ctx", n)])) = some n
      simp only [List.lookup, hne]
      exact ih hps

/-! ## P-COMPACT-07 the budget -/

inductive Provider where
  | ollama
  | claude

def CLAUDE_WINDOW : Nat := 200000

/-- `Router::window`: Ollama's is the setting; Claude's is 200,000 when the setting is on. -/
def window : Provider → Option Nat → Option Nat
  | .ollama, s => s
  | .claude, s => s.map (fun _ => CLAUDE_WINDOW)

/-- `budget`: the window less what compaction does not see (system prompt, tool specs, task) and the reply. -/
def budget (window reserved : Nat) : Nat := window - reserved

/-- P-COMPACT-07: off, there is no window on either server, so nothing is compacted. -/
theorem compact_07_off_no_window (p : Provider) : window p none = none := by
  cases p <;> rfl

/-- P-COMPACT-07: what is reserved and the budget add up to the window, when the window can hold it … -/
theorem compact_07_budget_exact (w r : Nat) (h : r ≤ w) : budget w r + r = w := by
  simp [budget]; omega

/-- … and the budget is 0, never negative, when it cannot. -/
theorem compact_07_budget_floor (w r : Nat) (h : w ≤ r) : budget w r = 0 := by
  simp [budget]; omega

/-! ## P-COMPACT-08 the tool loop -/

/-- `turns_of`'s ids: each id with its occurrence number (the k-th use of `call_1` is `call_1#k`). -/
def qualifyAux [DecidableEq α] : List α → List α → List (α × Nat)
  | _, [] => []
  | seen, x :: xs => (x, (x :: seen).count x) :: qualifyAux (x :: seen) xs

def qualify [DecidableEq α] (l : List α) : List (α × Nat) := qualifyAux [] l

theorem qualifyAux_above [DecidableEq α] (seen xs : List α) :
    ∀ p ∈ qualifyAux seen xs, seen.count p.1 < p.2 := by
  induction xs generalizing seen with
  | nil => simp [qualifyAux]
  | cons x xs ih =>
    intro p hp
    simp only [qualifyAux, List.mem_cons] at hp
    rcases hp with hp | hp
    · subst hp; simp [List.count_cons]
    · have := ih (x :: seen) p hp
      have hle : seen.count p.1 ≤ (x :: seen).count p.1 := by simp [List.count_cons]
      omega

/-- P-COMPACT-08: made unique by occurrence, no id is listed twice — even when every reply numbers its calls from
`call_1` again — so "answered before the cut" can be read as set membership (`safe_cut`). -/
theorem compact_08_qualified_nodup [DecidableEq α] (seen xs : List α) : (qualifyAux seen xs).Nodup := by
  induction xs generalizing seen with
  | nil => simp [qualifyAux]
  | cons x xs ih =>
    simp only [qualifyAux, List.nodup_cons]
    refine ⟨?_, ih (x :: seen)⟩
    intro hmem
    have := qualifyAux_above (x :: seen) xs _ hmem
    simp at this

/-- `compact_messages`: the task first, then the summary (or drop) message, then the newest messages. -/
def compactMessages (msgs : List α) (cut : Option (Nat × α)) : List α :=
  match msgs, cut with
  | m :: rest, some (start, first) => m :: first :: rest.drop start
  | ms, _ => ms

/-- P-COMPACT-08: the task message stays first, whatever compaction did. -/
theorem compact_08_task_first (m : α) (rest : List α) (c : Option (Nat × α)) :
    (compactMessages (m :: rest) c).head? = some m := by
  cases c with
  | none => rfl
  | some p => rfl

/-- P-COMPACT-08: after the task and the summary, the messages kept are the newest ones, untouched. -/
theorem compact_08_kept_suffix (m : α) (rest : List α) (s : Nat) (f : α) :
    (compactMessages (m :: rest) (some (s, f))).drop 2 <:+ m :: rest := by
  simp only [compactMessages, List.drop_succ_cons, List.drop_zero]
  exact (List.drop_suffix s rest).trans (List.suffix_cons m rest)

/-! ## P-COMPACT-09 chat history -/

inductive Role where
  | human
  | nous
  | earlier
  deriving DecidableEq

/-- `transcript`'s line: the summary line has no speaker. -/
def line (name : String) : Role × String → String
  | (.human, s) => "Your human: " ++ s
  | (.nous, s) => name ++ ": " ++ s
  | (.earlier, s) => s

def compactHistory (h : List (Role × String)) : Option (Nat × String) → List (Role × String)
  | none => h
  | some (start, first) => (.earlier, first) :: h.drop start

/-- P-COMPACT-09: the kept history items are the newest ones, untouched. -/
theorem compact_09_kept_suffix (h : List (Role × String)) (c : Option (Nat × String)) :
    (compactHistory h c).drop (if c.isSome then 1 else 0) <:+ h := by
  cases c with
  | none => simp [compactHistory]
  | some p => simp [compactHistory]; exact List.drop_suffix _ _

/-- P-COMPACT-09: a history from the app (no summary line in it) gets at most one, and only first. -/
theorem compact_09_one_summary_line_first (h : List (Role × String)) (c : Option (Nat × String))
    (hh : ∀ x ∈ h, x.1 ≠ .earlier) : ∀ x ∈ (compactHistory h c).tail, x.1 ≠ .earlier := by
  intro x hx
  cases c with
  | none =>
    simp only [compactHistory] at hx
    exact hh x (List.mem_of_mem_tail hx)
  | some p =>
    simp only [compactHistory, List.tail_cons] at hx
    exact hh x (List.mem_of_mem_drop hx)

/-- P-COMPACT-09: in the prompt, the compacted history begins with the summary itself, no speaker before it. -/
theorem compact_09_no_speaker (name f : String) (h : List (Role × String)) (start : Nat) :
    ((compactHistory h (some (start, f))).map (line name)).head? = some f := by
  rfl

/-! ## P-COMPACT-10 the summary request -/

def SUMMARY_MAX_TOKENS : Nat := 3072

/-- `summary_request_within`, in characters: the whole request when it fits `limit` tokens; otherwise the
instruction (`head`, ending in `[…]`) and the newest `limit × 4 − head` characters of the older turns. -/
def requestChars (full head body limit : Nat) : Nat :=
  if (full + 3) / 4 ≤ limit then full else head + min (limit * 4 - head) body

/-- P-COMPACT-10: the request fits the room left for it whenever that room holds the instruction. -/
theorem compact_10_request_fits (full head body limit : Nat) (h : head ≤ limit * 4) :
    (requestChars full head body limit + 3) / 4 ≤ limit := by
  unfold requestChars
  split
  · assumption
  · omega

/-- `summary_reply_tokens`: 3,072, or half a smaller window; `summary_room`: what it leaves. -/
def summaryReply (window : Nat) : Nat := min SUMMARY_MAX_TOKENS (window / 2)
def summaryRoom (window : Nat) : Nat := window - summaryReply window

/-- P-COMPACT-10: the reply and the request together never take more than the window, and the request has at
least half of it. -/
theorem compact_10_reply_and_room (w : Nat) : summaryReply w + summaryRoom w = w ∧ w / 2 ≤ summaryRoom w := by
  simp only [summaryRoom, summaryReply, SUMMARY_MAX_TOKENS]; omega

/-- P-COMPACT-10: in a window of 6,144 or more the reply has room for the 2,000 tokens the summary prompt asks for. -/
theorem compact_10_reply_room (w : Nat) (h : 6144 ≤ w) : 2000 < summaryReply w := by
  simp only [summaryReply, SUMMARY_MAX_TOKENS]; omega

end CompactWired

#print axioms CompactWired.compact_05_window_in_range
#print axioms CompactWired.compact_05_off_only_zero
#print axioms CompactWired.compact_05_bad_is_default
#print axioms CompactWired.compact_06_on_adds_only_num_ctx
#print axioms CompactWired.compact_07_off_no_window
#print axioms CompactWired.compact_07_budget_exact
#print axioms CompactWired.compact_07_budget_floor
#print axioms CompactWired.compact_08_qualified_nodup
#print axioms CompactWired.compact_08_task_first
#print axioms CompactWired.compact_08_kept_suffix
#print axioms CompactWired.compact_09_kept_suffix
#print axioms CompactWired.compact_09_one_summary_line_first
#print axioms CompactWired.compact_09_no_speaker
#print axioms CompactWired.compact_10_request_fits
#print axioms CompactWired.compact_10_reply_and_room
#print axioms CompactWired.compact_10_reply_room
