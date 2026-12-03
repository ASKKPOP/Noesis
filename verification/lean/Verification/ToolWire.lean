/-
Tool use on the wire in the Rust Brain (port piece P4L step 5a).
P-TOOLWIRE-01, P-TOOLWIRE-02, P-TOOLWIRE-03.

  brain-rs/server/src/llm.rs  `read_ollama_tools`, `to_ollama_messages`, `Router::generate_with_tools`

The reading of a reply and the router's choice, as pure functions (no state between calls, so no TLA+
model: V-9.2).
-/

namespace ToolWire

/-! ### P-TOOLWIRE-01 — Ollama's tool calls get ids `call_1 … call_n`, and the stop reason follows them -/

/-- The ids given to `n` calls, in order: 1, 2, …, n. -/
def ids (n : Nat) : List Nat := List.range' 1 n

theorem ids_length (n : Nat) : (ids n).length = n := by simp [ids]

theorem ids_start_at_one (n : Nat) (h : 0 < n) : (ids n).head? = some 1 := by
  cases n with
  | zero => omega
  | succ k => simp [ids, List.range']

theorem ids_distinct (n : Nat) : (ids n).Nodup := List.nodup_range' 1 n

def stopReason (calls : Nat) : String := if calls = 0 then "end_turn" else "tool_use"

theorem tool_use_iff_calls (n : Nat) : stopReason n = "tool_use" ↔ n ≠ 0 := by
  unfold stopReason; split <;> simp_all

/-! ### P-TOOLWIRE-02 — the loop's messages in Ollama's shape -/

inductive Block where
  | text | toolUse | toolResult | other

inductive Msg where
  | plain                         -- content is text
  | assistant (blocks : List Block)
  | user (blocks : List Block)

/-- How many Ollama messages one loop message becomes. -/
def width : Msg → Nat
  | .plain => 1
  | .assistant _ => 1
  | .user bs => (bs.filter (fun b => match b with | .text | .toolResult => true | _ => false)).length

def converted (system : Bool) (ms : List Msg) : Nat := (if system then 1 else 0) + (ms.map width).sum

/-- A non-empty system prompt comes first, once; every other message is accounted for. -/
theorem converted_counts (ms : List Msg) : converted true ms = converted false ms + 1 := by
  simp [converted]; omega

theorem user_width_bounded (bs : List Block) : width (.user bs) ≤ bs.length := by
  simp only [width]; exact List.length_filter_le _ _

/-! ### P-TOOLWIRE-03 — the router -/

inductive Result where
  | down | answer | llmError | crash
  deriving DecidableEq

/-- The router over the primary then the large model: the first that is up and answers; a crash
ends the call; an error is passed over. -/
def route : List Result → Result
  | [] => .llmError
  | .down :: rest => route rest
  | .llmError :: rest => route rest
  | .answer :: _ => .answer
  | .crash :: _ => .crash

theorem first_answer_wins (rest : List Result) : route (.answer :: rest) = .answer := rfl
theorem crash_not_retried (rest : List Result) : route (.crash :: rest) = .crash := rfl

theorem answer_only_if_someone_answered (rs : List Result) (h : route rs = .answer) : Result.answer ∈ rs := by
  induction rs with
  | nil => simp [route] at h
  | cons r rest ih =>
    cases r with
    | down => simp [route] at h; exact List.mem_cons_of_mem _ (ih h)
    | llmError => simp [route] at h; exact List.mem_cons_of_mem _ (ih h)
    | answer => simp
    | crash => simp [route] at h

#print axioms ids_length
#print axioms ids_start_at_one
#print axioms ids_distinct
#print axioms tool_use_iff_calls
#print axioms converted_counts
#print axioms user_width_bounded
#print axioms first_answer_wins
#print axioms crash_not_retried
#print axioms answer_only_if_someone_answered

end ToolWire
