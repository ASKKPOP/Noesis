/-
The Nous API catalog and relay (D-MIND-16, 2026-12-04). P-CHATCTL-01, -02, -03, -04, -06, -07, -08.

  grid/src/api/brain-catalog/check.ts          `catalogViolations`          (P-CHATCTL-02)
  brain/src/noesis_brain/tools/grid_catalog.py  `GridTools`, `read_answer`  (P-CHATCTL-01, -03)
  brain-rs/server/src/grid_tools.rs             the same, in Rust
  brain/src/noesis_brain/tools/own.py           `goal_add`, `goal_drop`     (P-CHATCTL-06)
  apps/nous-mac/Sources/NousMac/BrainAPI.swift  `ChatReply.init`            (P-CHATCTL-07)
  apps/nous-mac/Sources/NousMac/ChatActions.swift `LiveTurn.apply`          (P-CHATCTL-07, live view)
  brain/src/noesis_brain/rpc/handler.py         `local_chat`, `ToolSets`    (P-CHATCTL-08)
  brain-rs/server/src/own_tools.rs              `ChatTools`                 (P-CHATCTL-08)

Routes are abstract; a policy says who may call a route. The check passes exactly when every
offered route is one a Nous may call (or public), and every route a Nous may call is offered or
excused with a reason. These are statements about this model; the property test
grid/test/brain-catalog/catalog.property.test.ts runs the real check on generated tables.
-/

namespace NousApi

inductive Policy where
  | publicRoute | civic | visitorOrCivic | business
  | government | operator | police | portalSession
  deriving DecidableEq

/-- A Nous's own Civic-DID token can reach the route. -/
def nousMay : Policy → Bool
  | .civic | .visitorOrCivic | .business => true
  | _ => false

/-- A route that may be offered as a tool: one a Nous may call, or a public one. -/
def offerable (p : Policy) : Bool := nousMay p || p == .publicRoute

variable {R : Type} [DecidableEq R]

/-- `catalogViolations(...) = []`, as a Bool: the two halves of the check. -/
def passes (routes : List R) (policy : R → Policy) (offered excused : List R) : Bool :=
  offered.all (fun r => offerable (policy r) && !excused.contains r) &&
  routes.all (fun r => !nousMay (policy r) || offered.contains r || excused.contains r)

/-- P-CHATCTL-02 (safety): a passing catalog never offers a Polis, operator, police or Portal-session route. -/
theorem never_offers_forbidden (routes offered excused : List R) (policy : R → Policy)
    (h : passes routes policy offered excused = true) (r : R) (hr : r ∈ offered) :
    policy r ≠ .government ∧ policy r ≠ .operator ∧ policy r ≠ .police ∧ policy r ≠ .portalSession := by
  simp only [passes, Bool.and_eq_true, List.all_eq_true] at h
  have := (h.1 r hr)
  simp only [Bool.and_eq_true] at this
  have ho := this.1
  cases hp : policy r <;> simp_all [offerable, nousMay]

/-- P-CHATCTL-02 (completeness): every route a Nous may call is offered or excused. -/
theorem covers_every_nous_route (routes offered excused : List R) (policy : R → Policy)
    (h : passes routes policy offered excused = true) (r : R) (hr : r ∈ routes)
    (hn : nousMay (policy r) = true) : r ∈ offered ∨ r ∈ excused := by
  simp only [passes, Bool.and_eq_true, List.all_eq_true] at h
  have := h.2 r hr
  simp_all [List.contains_iff_mem]

/-- P-CHATCTL-02: an excused route is never also offered. -/
theorem excused_not_offered (routes offered excused : List R) (policy : R → Policy)
    (h : passes routes policy offered excused = true) (r : R) (hr : r ∈ offered) : r ∉ excused := by
  simp only [passes, Bool.and_eq_true, List.all_eq_true] at h
  have := h.1 r hr
  simp_all [List.contains_iff_mem]

/-! ### The relay (P-CHATCTL-01, P-CHATCTL-03) -/

/-- What the model may put in a tool call: any input. The relay builds a request from it. -/
structure Call where
  input : List (String × String)

structure Request where
  bearer : String
  base : String
  data : List (String × String)

/-- `GridTools._get`: the token and the Grid come from the Nous's own wire client, never the input. -/
def relay (ownToken ownGrid : String) (c : Call) : Request :=
  { bearer := ownToken, base := ownGrid, data := c.input }

/-- P-CHATCTL-01: every request carries the Nous's own token and goes to its own Grid, whatever the input. -/
theorem relay_is_the_nous_itself (t g : String) (calls : List Call) :
    ∀ r ∈ calls.map (relay t g), r.bearer = t ∧ r.base = g := by
  intro r hr
  simp only [List.mem_map] at hr
  obtain ⟨c, _, rfl⟩ := hr
  exact ⟨rfl, rfl⟩

structure Answer where
  denied : Bool
  rule : Option String

/-- `read_answer`, its outcome: 2xx passes on, anything else is a refusal with the table's rule for a known code. -/
def readAnswer (status : Nat) (code : Option String) (table : String → Option String) : Answer :=
  if 200 ≤ status ∧ status < 300 then { denied := false, rule := none }
  else { denied := true, rule := code.bind table }

/-- P-CHATCTL-03: a call the Grid did not accept is never reported as done. -/
theorem refused_is_denied (s : Nat) (code : Option String) (table : String → Option String)
    (h : ¬ (200 ≤ s ∧ s < 300)) : (readAnswer s code table).denied = true := by
  simp [readAnswer, h]

/-- P-CHATCTL-03: a refusal with a known code names the rule from the catalog's table. -/
theorem refusal_names_rule (s : Nat) (c r : String) (table : String → Option String)
    (h : ¬ (200 ≤ s ∧ s < 300)) (ht : table c = some r) : (readAnswer s (some c) table).rule = some r := by
  simp [readAnswer, h, ht]

/-- An accepted call is not a refusal. -/
theorem accepted_not_denied (s : Nat) (code : Option String) (table : String → Option String)
    (h : 200 ≤ s ∧ s < 300) : (readAnswer s code table).denied = false := by
  simp [readAnswer, h]

/-! ### Own goals (P-CHATCTL-06) -/

structure Goal where
  text : String
  abandoned : Bool

/-- `goal_add`: refuse an empty text (none), else append one active goal. -/
def goalAdd (gs : List Goal) (t : String) : Option (List Goal) :=
  if t = "" then none else some (gs ++ [{ text := t, abandoned := false }])

/-- `goal_drop`: refuse an index out of range (none), else abandon exactly that goal. -/
def goalDrop (gs : List Goal) (i : Nat) : Option (List Goal) :=
  if i < gs.length then some (gs.modify (fun g => { g with abandoned := true }) i) else none

/-- P-CHATCTL-06: an added goal keeps every earlier goal and adds one active, non-empty goal. -/
theorem goal_add_appends_one (gs gs' : List Goal) (t : String) (h : goalAdd gs t = some gs') :
    gs' = gs ++ [{ text := t, abandoned := false }] ∧ t ≠ "" := by
  unfold goalAdd at h
  split at h
  · cases h
  · rename_i ht; cases h; exact ⟨rfl, ht⟩

/-- P-CHATCTL-06: dropping changes only the goal at that index, and keeps the list's length. -/
theorem goal_drop_only_index (gs gs' : List Goal) (i j : Nat) (h : goalDrop gs i = some gs') (hj : j ≠ i) :
    gs'[j]? = gs[j]? ∧ gs'.length = gs.length := by
  unfold goalDrop at h
  split at h
  · cases h
    exact ⟨by simp [List.getElem?_modify, Ne.symm hj], by simp⟩
  · cases h

/-! ### What Chat shows (P-CHATCTL-07) -/

structure Shown where
  tool : String
  refused : Bool

/-- `ChatReply.init`: each action with a tool name, in order; the rest are dropped. -/
def shown (raw : List Shown) : List Shown := raw.filter (fun a => a.tool ≠ "")

/-- P-CHATCTL-07: every action shown has a tool name, and it was in the answer. -/
theorem shown_named (raw : List Shown) : ∀ a ∈ shown raw, a.tool ≠ "" ∧ a ∈ raw := by
  intro a ha
  simp only [shown, List.mem_filter, decide_eq_true_eq] at ha
  exact ⟨ha.2, ha.1⟩

/-- P-CHATCTL-07: no well-formed action is lost, and order is kept. -/
theorem shown_keeps_named (raw : List Shown) (h : ∀ a ∈ raw, a.tool ≠ "") : shown raw = raw := by
  simp only [shown]
  exact List.filter_eq_self.mpr (fun a ha => by simpa using h a ha)

/-- The refused count in the folded line is the refused actions shown. -/
def refusedCount (xs : List Shown) : Nat := (xs.filter (·.refused)).length

theorem refused_at_most_shown (raw : List Shown) : refusedCount (shown raw) ≤ (shown raw).length := by
  simp only [refusedCount]
  exact List.length_filter_le _ _

/-! ### Stop (P-CHATCTL-04) -/

/-- `ToolRunner.run`'s tool loop: before each tool (the i-th of the run), Stop is checked; the
number of tools that start. `stop i` = Stop (or a question) is seen at the i-th check. -/
def started {α : Type} : List α → (Nat → Bool) → Nat → Nat
  | [], _, _ => 0
  | _ :: cs, stop, i => if stop i then 0 else 1 + started cs stop (i + 1)

/-- P-CHATCTL-04: once Stop is seen at check k, no tool at or after k starts. -/
theorem none_after_stop {α : Type} (cs : List α) (stop : Nat → Bool) (i k : Nat)
    (hk : stop k = true) (hi : i ≤ k) : started cs stop i ≤ k - i := by
  induction cs generalizing i with
  | nil => simp [started]
  | cons c cs ih =>
    simp only [started]
    split
    · omega
    · rename_i hs
      have hne : i ≠ k := fun h => by subst h; simp_all
      have := ih (i + 1) (by omega)
      omega

/-- Without Stop every tool starts. -/
theorem all_without_stop {α : Type} (cs : List α) (i : Nat) : started cs (fun _ => false) i = cs.length := by
  induction cs generalizing i with
  | nil => rfl
  | cons c cs ih => simp [started, ih]; omega

/-! ### The live view (P-CHATCTL-07) -/

inductive Ev where
  | say (nonEmpty : Bool)
  | toolStart
  | toolEnd
  | other

/-- How many lines one event adds to the live view (`LiveTurn.apply`). -/
def adds : Ev → Nat
  | .say true => 1
  | .toolStart => 1
  | _ => 0

/-- The live view's length after a stream. -/
def viewLen (evs : List Ev) : Nat := (evs.map adds).sum

/-- P-CHATCTL-07: the live view has exactly one line per tool start and per non-empty say,
whatever else the stream holds (ends, questions, unknown lines add none). -/
theorem view_counts (evs : List Ev) :
    viewLen evs = (evs.filter (fun e => match e with | .say true => true | .toolStart => true | _ => false)).length := by
  induction evs with
  | nil => rfl
  | cons e es ih =>
    simp only [viewLen, List.map_cons, List.sum_cons] at *
    cases e with
    | say b => cases b <;> simp [adds, List.filter, ih] <;> omega
    | toolStart => simp [adds, List.filter, ih]; omega
    | toolEnd => simp [adds, List.filter, ih]
    | other => simp [adds, List.filter, ih]

/-! ### Where the turn runs (P-CHATCTL-08, owner 2026-12-04) -/

/-- The tools a chat turn offers (`ToolSets.specs`, `ChatTools::specs`): the own tools, then the
Grid's whose names no own tool has. `grid` is `some names` only on a Grid whose catalog was read and
offers something; off a Grid, or without a usable catalog, it is `none`. -/
def offered (own : List String) (grid : Option (List String)) : List String :=
  own ++ match grid with
    | some g => g.filter (fun n => !own.contains n)
    | none => []

/-- P-CHATCTL-08: off a Grid (or without a usable catalog) a turn offers exactly the own tools. -/
theorem off_grid_offers_only_own (own : List String) : offered own none = own := by
  simp [offered]

/-- P-CHATCTL-08: the own tools come first, unchanged, wherever the turn runs. -/
theorem own_first (own : List String) (grid : Option (List String)) :
    (offered own grid).take own.length = own := by
  simp [offered]

/-- P-CHATCTL-08: a name offered that is not an own tool is a Grid tool from a usable catalog. -/
theorem grid_name_needs_catalog (own : List String) (grid : Option (List String)) (n : String)
    (h : n ∈ offered own grid) (hn : n ∉ own) : ∃ g, grid = some g ∧ n ∈ g := by
  unfold offered at h
  rcases List.mem_append.mp h with h | h
  · exact absurd h hn
  · cases grid with
    | none => simp at h
    | some g => exact ⟨g, rfl, (List.mem_filter.mp h).1⟩

/-- Where a call goes (`ToolSets.execute` / `ChatTools::execute`); a name not offered is refused by
the tool loop and runs nothing. -/
inductive Route where
  | own
  | grid
  | refused
  deriving DecidableEq

def route (own : List String) (grid : Option (List String)) (n : String) : Route :=
  if own.contains n then .own
  else if (offered own grid).contains n then .grid
  else .refused

/-- P-CHATCTL-08: off a Grid (or without a usable catalog) no call goes to a Grid, whatever name the
model puts in it. -/
theorem off_grid_no_grid_call (own : List String) (n : String) : route own none n ≠ .grid := by
  unfold route
  by_cases h : n ∈ own <;> simp [h, off_grid_offers_only_own]

/-- P-CHATCTL-08: the Live State's list of acts in the Grid grows only on a turn with Grid tools. -/
def logAfter (grid : Option (List String)) (log acts : List α) : List α :=
  match grid with
  | some _ => log ++ acts
  | none => log

theorem off_grid_log_unchanged (log acts : List α) : logAfter none log acts = log := rfl

#print axioms off_grid_offers_only_own
#print axioms own_first
#print axioms grid_name_needs_catalog
#print axioms off_grid_no_grid_call
#print axioms off_grid_log_unchanged

end NousApi
