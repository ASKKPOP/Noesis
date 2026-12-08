/-
Helpers at work in the owner's chat (2026-12-07, D-MIND-14 wired). docs/superpowers/specs/2026-12-02-nous-helpers-board-design.md § Wiring

  brain-rs/src/agents.rs          `helper_may`, `may_use`, `OWN_READS`
  brain-rs/src/board.rs           `Board::reload` (history checked with everyone in it), `render` (newest lines that fit)
  brain-rs/server/src/helpers.rs  `run_helper` (the run guard, the capped answer)

Tool names are strings; a helper file's `tools` list is any predicate (its globs). The order of runs, Stop and two
chats at once is verification/tla/HelperTurn.tla; the property tests run the real code.
-/

namespace Helpers

/-! ## P-HELPERS-01 what a helper may be given -/

inductive Class | board | boardLead | runHelper | skill | own | research | gridRead | gridAct | connector | unknown
  deriving DecidableEq

def ownReads : List String :=
  ["my_state", "memory_recent", "goals_list", "reminders_list", "memory_search", "my_skills", "my_connectors"]

/-- The own tools that change the owner's goals, reminders, skills or settings, or ask the owner. -/
def ownerChanges : List String :=
  ["goal_add", "goal_drop", "reminder_set", "my_skill_learn", "ask_owner", "plan_set", "my_settings_set",
   "my_connector_add", "my_connector_remove"]

/-- `may_use`: never the lead-only `assign` or `helper_run`; otherwise what the file lists. -/
def mayUse (listed : String → Bool) (tool : String) : Bool :=
  tool != "assign" && tool != "helper_run" && listed tool

def classOk : Class → String → Bool
  | .board, _ => true
  | .skill, _ => true
  | .research, _ => true
  | .gridRead, _ => true
  | .own, n => ownReads.contains n
  | _, _ => false

/-- `helper_may`. -/
def helperMay (listed : String → Bool) (c : Class) (n : String) : Bool := classOk c n && mayUse listed n

/-- P-HELPERS-01: no Grid act, connector tool, lead-only board tool, run tool or unknown tool, whatever the file says. -/
theorem helpers_01_never_these (listed : String → Bool) (n : String) (c : Class)
    (h : c = .boardLead ∨ c = .runHelper ∨ c = .gridAct ∨ c = .connector ∨ c = .unknown) :
    helperMay listed c n = false := by
  rcases h with rfl | rfl | rfl | rfl | rfl <;> simp [helperMay, classOk]

/-- P-HELPERS-01: a helper never starts a helper and never assigns, whatever class a tool by that name has. -/
theorem helpers_01_no_run_no_assign (listed : String → Bool) (c : Class) :
    helperMay listed c "helper_run" = false ∧ helperMay listed c "assign" = false := by
  constructor <;> simp [helperMay, mayUse]

/-- P-HELPERS-01: an own tool a helper is given only reads. -/
theorem helpers_01_own_reads_only (listed : String → Bool) (n : String) (h : helperMay listed .own n = true) :
    n ∈ ownReads := by
  simp [helperMay, classOk] at h
  exact h.1

/-- P-HELPERS-01: no own tool that changes the owner's state or asks the owner. -/
theorem helpers_01_no_owner_change (listed : String → Bool) (n : String) (hn : n ∈ ownerChanges) :
    helperMay listed .own n = false := by
  simp only [ownerChanges, List.mem_cons, List.not_mem_nil, or_false] at hn
  rcases hn with rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl <;> simp [helperMay, classOk, ownReads]

/-- P-HELPERS-01: only what the helper's file lists. -/
theorem helpers_01_listed (listed : String → Bool) (c : Class) (n : String) (h : helperMay listed c n = true) :
    listed n = true := by
  unfold helperMay mayUse at h
  revert h; cases classOk c n <;> cases listed n <;> simp

/-- A helper's tools from its lead's turn: the lead's, filtered. -/
def fromLead (listed : String → Bool) (cls : String → Class) (lead : List String) : List String :=
  lead.filter (fun n => helperMay listed (cls n) n)

/-- P-HELPERS-01: never a tool its lead was not offered in that turn. -/
theorem helpers_01_subset_of_lead (listed : String → Bool) (cls : String → Class) (lead : List String) :
    ∀ n ∈ fromLead listed cls lead, n ∈ lead := by
  intro n hn
  exact (List.mem_filter.mp hn).1

/-! ## P-HELPERS-02 the run guard -/

def RUNS_MAX : Nat := 4

/-- `run_helper`'s guard: a run starts (the count goes up) only under the limit and when no helper runs. -/
def tryRun (runs : Nat) (busy : Bool) : Option Nat :=
  if runs < RUNS_MAX && !busy then some (runs + 1) else none

def afterRequest (runs : Nat) (busy : Bool) : Nat := (tryRun runs busy).getD runs

/-- P-HELPERS-02: whatever the requests of a turn, at most four runs start. -/
theorem helpers_02_at_most_four (reqs : List Bool) : reqs.foldl afterRequest 0 ≤ RUNS_MAX := by
  suffices h : ∀ (r : Nat), r ≤ RUNS_MAX → reqs.foldl afterRequest r ≤ RUNS_MAX from h 0 (by decide)
  induction reqs with
  | nil => intro r hr; simpa using hr
  | cons b bs ih =>
    intro r hr
    apply ih
    simp only [afterRequest, tryRun]
    split <;> simp_all [RUNS_MAX] <;> omega

/-- P-HELPERS-02: no run starts while another helper runs. -/
theorem helpers_02_one_at_a_time (runs : Nat) : tryRun runs true = none := by
  simp [tryRun]

/-! ## P-HELPERS-03 what the lead gets back -/

/-- How a helper's loop ends. -/
inductive End | answer (text : List Char) | modelFailed | stopped | noAnswer

/-- What the lead's tool call gets: a result, or an error result. Neither fails the lead's turn. -/
inductive ToolResult | ok (text : List Char) | error
  deriving DecidableEq

def OUTPUT_MAX : Nat := 8000

def capped (note : List Char) (s : List Char) : List Char :=
  if s.length > OUTPUT_MAX then s.take OUTPUT_MAX ++ note else s

def toLead (note : List Char) : End → ToolResult
  | .answer [] => .error
  | .answer t => .ok (capped note t)
  | .modelFailed => .error
  | .stopped => .error
  | .noAnswer => .error

/-- P-HELPERS-03: a helper whose model failed, that was stopped or that did not answer is an error result. -/
theorem helpers_03_failure_is_a_result (note : List Char) :
    toLead note .modelFailed = .error ∧ toLead note .stopped = .error ∧ toLead note .noAnswer = .error :=
  ⟨rfl, rfl, rfl⟩

/-- P-HELPERS-03: the answer the lead gets is at most 8,000 characters and the cut note. -/
theorem helpers_03_capped_length (note s : List Char) : (capped note s).length ≤ OUTPUT_MAX + note.length := by
  unfold capped
  split
  · simp [List.length_append, List.length_take]; omega
  · omega

/-- P-HELPERS-03: an answer within 8,000 characters reaches the lead whole. -/
theorem helpers_03_short_whole (note s : List Char) (h : s.length ≤ OUTPUT_MAX) : capped note s = s := by
  simp [capped]; omega

/-! ## P-HELPERS-04 without helpers -/

def boardTools : List String := ["team_board_read", "team_board_post", "subtask_add", "subtask_take", "subtask_finish", "land", "assign"]

/-- The lead's tools: its chat tools, then (with a team) the board's it does not already have, then `helper_run`. -/
def leadTools (chat : List String) (team : Bool) : List String :=
  if team then chat ++ (boardTools.filter (fun b => !chat.contains b)) ++ (if chat.contains "helper_run" then [] else ["helper_run"])
  else chat

/-- P-HELPERS-04: without a team the lead is offered exactly its chat tools. -/
theorem helpers_04_off_unchanged (chat : List String) : leadTools chat false = chat := rfl

/-- P-HELPERS-04: with a team, the chat tools come first, unchanged, in their order. -/
theorem helpers_04_chat_first (chat : List String) : chat <+: leadTools chat true := by
  simp only [leadTools, if_true, List.append_assoc]
  exact List.prefix_append _ _

/-- P-HELPERS-04: without a team no run starts: the run tool is not offered. -/
theorem helpers_04_no_run (chat : List String) (h : "helper_run" ∉ chat) : "helper_run" ∉ leadTools chat false := by
  simpa [leadTools] using h

/-! ## P-HELPERS-07 the board under a changed team -/

/-- The board's membership check: a member must be on the team; an assignment's target too. Every other rule of
`Board::check` reads only the entries, never the team. -/
def known (team : List Nat) (by_ : Option Nat) (target : Option Nat) : Bool :=
  (match by_ with | none => true | some h => team.contains h) &&
  (match target with | none => true | some h => team.contains h)

/-- P-HELPERS-07: what a team accepted, a larger team accepts: the history checked with everyone in it keeps every
entry the smaller team wrote. -/
theorem helpers_07_monotone (team more : List Nat) (b t : Option Nat) (h : known team b t = true) :
    known (team ++ more) b t = true := by
  cases b <;> cases t <;> simp_all [known]

/-- P-HELPERS-07: after the reload the team is the current one: a removed helper can write nothing new. -/
theorem helpers_07_removed_writes_nothing (current : List Nat) (h : Nat) (hn : h ∉ current) (t : Option Nat) :
    known current (some h) t = false := by
  simp [known, hn]

/-- `render`'s one pass from the newest line: the newest lines (lengths, newest first) whose total stays within `max`. -/
def keepNewest (max : Nat) : List Nat → Nat → List Nat
  | [], _ => []
  | x :: xs, total => if total + x > max then [] else x :: keepNewest max xs (total + x)

theorem keep_prefix (max : Nat) : ∀ (r : List Nat) (t : Nat), keepNewest max r t <+: r
  | [], _ => by simp [keepNewest]
  | x :: xs, t => by
    by_cases hx : t + x > max
    · simp [keepNewest, hx]
    · simp only [keepNewest, hx, if_false]
      exact (List.prefix_cons_inj x).mpr (keep_prefix max xs (t + x))

theorem keep_fits (max : Nat) : ∀ (r : List Nat) (t : Nat), t ≤ max → t + (keepNewest max r t).sum ≤ max
  | [], t, h => by simpa [keepNewest] using h
  | x :: xs, t, h => by
    by_cases hx : t + x > max
    · simp [keepNewest, hx]; omega
    · simp only [keepNewest, hx, if_false]
      have := keep_fits max xs (t + x) (by omega)
      simp only [List.sum_cons]; omega

/-- P-HELPERS-07: the view keeps newest lines only (a prefix of newest-first), within the cap from an empty start. -/
theorem helpers_07_view_fits (max : Nat) (r : List Nat) : keepNewest max r 0 <+: r ∧ (keepNewest max r 0).sum ≤ max := by
  refine ⟨keep_prefix max r 0, ?_⟩
  have := keep_fits max r 0 (Nat.zero_le _)
  omega

/-- P-HELPERS-07: and as many as fit: when a line is left out, adding the newest one left out would pass the cap. -/
theorem helpers_07_view_maximal (max : Nat) : ∀ (r : List Nat) (t : Nat) (y : Nat),
    (keepNewest max r t).length < r.length → r[(keepNewest max r t).length]? = some y →
    t + (keepNewest max r t).sum + y > max
  | [], _, _, h, _ => by simp at h
  | x :: xs, t, y, hl, hy => by
    by_cases hx : t + x > max
    · simp [keepNewest, hx] at hy ⊢; omega
    · simp only [keepNewest, hx, if_false, List.length_cons, List.getElem?_cons_succ] at hl hy ⊢
      have := helpers_07_view_maximal max xs (t + x) y (by omega) hy
      simp only [List.sum_cons]; omega

end Helpers

#print axioms Helpers.helpers_01_never_these
#print axioms Helpers.helpers_01_no_run_no_assign
#print axioms Helpers.helpers_01_own_reads_only
#print axioms Helpers.helpers_01_no_owner_change
#print axioms Helpers.helpers_01_listed
#print axioms Helpers.helpers_01_subset_of_lead
#print axioms Helpers.helpers_02_at_most_four
#print axioms Helpers.helpers_02_one_at_a_time
#print axioms Helpers.helpers_03_failure_is_a_result
#print axioms Helpers.helpers_03_capped_length
#print axioms Helpers.helpers_03_short_whole
#print axioms Helpers.helpers_04_off_unchanged
#print axioms Helpers.helpers_04_chat_first
#print axioms Helpers.helpers_04_no_run
#print axioms Helpers.helpers_07_monotone
#print axioms Helpers.helpers_07_removed_writes_nothing
#print axioms Helpers.helpers_07_view_fits
#print axioms Helpers.helpers_07_view_maximal
