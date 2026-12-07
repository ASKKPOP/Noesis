/-
What the Live State screen says about feelings and goals (owner 2026-12-04). P-LIVESTATE-01.

  apps/nous-mac/Sources/NousMac/LiveStateText.swift   `feeling`, `focus`, `goalNote`

Levels are hundredths (0..100), so 20 is the Brain's 0.20 (`current_mood`) and 10 its priority floor
(`DEFAULT_PRIORITY_FLOOR`). The generated-input XCTest runs the real Swift code; these are statements
about this model.
-/

namespace LiveState

/-- "Right now": the strongest emotion when it is at 20 or more, else calm (none). -/
def rightNow (strongest : Nat) (name : String) : Option String :=
  if 20 ≤ strongest then some name else none

/-- P-LIVESTATE-01: a felt emotion is named exactly when it reaches the Brain's threshold. -/
theorem named_iff_felt (l : Nat) (n : String) : (rightNow l n).isSome ↔ 20 ≤ l := by
  unfold rightNow; split <;> simp_all

/-- `focus`: the index of the first highest priority above the floor (10), if any. -/
def focus : List Nat → Option Nat
  | ps =>
    (ps.enum.filter (fun x => 10 < x.2)).foldl
      (fun best x => match best with
        | none => some x.1
        | some b => if (ps.getD b 0) < x.2 then some x.1 else some b) none

/-- P-LIVESTATE-01: when every goal rests at or below the floor there is no focus. -/
theorem no_focus_when_all_rest (ps : List Nat) (h : ∀ p ∈ ps, p ≤ 10) : focus ps = none := by
  unfold focus
  have : (ps.enum.filter (fun x => 10 < x.2)) = [] := by
    apply List.filter_eq_nil_iff.mpr
    intro x hx
    have := h x.2 (List.snd_mem_of_mem_enum hx)
    simp; omega
  simp [this]

/-- `goalNote` at the floor: resting, whatever else. -/
def note (p : Nat) (isTop : Bool) : Option String :=
  if p ≤ 10 then some "resting" else if isTop then some "focus" else none

/-- P-LIVESTATE-01: a goal at the floor is never called the focus. -/
theorem resting_not_focus (p : Nat) (t : Bool) (h : p ≤ 10) : note p t = some "resting" := by
  simp [note, h]

/-! P-LIVESTATE-02: the Grid section (apps/nous-mac/Sources/NousMac/GridLifeText.swift) and the acts the
Brain keeps for it (`chat::keep_last`, Python `(log + new)[-20:]`). -/

/-- `GridLifeText.standing`: some true = denied, some false = good standing, none = not known. -/
def standing (s : Option String) : Option Bool :=
  match s with
  | some "met" => some false
  | some "denied" => some true
  | _ => none

/-- P-LIVESTATE-02: denied exactly when the Grid says "denied". -/
theorem denied_iff (s : Option String) : standing s = some true ↔ s = some "denied" := by
  unfold standing; split <;> simp_all

/-- P-LIVESTATE-02: good standing exactly when the Grid says "met"; nothing said is never good. -/
theorem good_iff (s : Option String) : standing s = some false ↔ s = some "met" := by
  unfold standing; split <;> simp_all

/-- The dues line counts each status; the three named ones and the rest. -/
def tally (named : List String) (xs : List String) : Nat :=
  (named.map (fun k => xs.count k)).sum + (xs.filter (fun x => x ∉ named)).length

/-- P-LIVESTATE-02: with distinct names, the counts add up to the dues listed. -/
theorem tally_total (xs : List String) :
    tally ["assessed", "paid", "delinquent"] xs = xs.length := by
  induction xs with
  | nil => simp [tally]
  | cons x xs ih =>
    simp only [tally, List.map, List.sum_cons, List.sum_nil, List.count_cons, List.filter_cons,
      List.length_cons] at ih ⊢
    by_cases h1 : x = "assessed" <;> by_cases h2 : x = "paid" <;> by_cases h3 : x = "delinquent" <;>
      simp_all <;> omega

/-- `keep_last`: the last `n` of the log and the new acts. -/
def keepLast (log new : List α) (n : Nat) : List α :=
  (log ++ new).drop ((log ++ new).length - n)

/-- P-LIVESTATE-02: never more than `n` kept. -/
theorem keepLast_len (log new : List α) (n : Nat) : (keepLast log new n).length ≤ n := by
  simp [keepLast]; omega

/-- P-LIVESTATE-02: what is kept is the newest part, the new acts last (none made up). -/
theorem keepLast_suffix (log new : List α) (n : Nat) : keepLast log new n <:+ log ++ new := by
  unfold keepLast; exact List.drop_suffix _ _

/-- P-LIVESTATE-02: none lost while there is room. -/
theorem keepLast_all (log new : List α) (n : Nat) (h : (log ++ new).length ≤ n) :
    keepLast log new n = log ++ new := by
  unfold keepLast; rw [Nat.sub_eq_zero_of_le h]; rfl

/-! ### The Grid section is always there (P-LIVESTATE-03) -/

inductive Section where
  | reading | unknown | offGrid | joined
  deriving DecidableEq

/-- `GridLifeText.section`: `answer` is none before any answer or after a failed one; `some none`
is an answer without a boolean `joined`. -/
def section_ (answer : Option (Option Bool)) (problem : Bool) : Section :=
  match answer with
  | none => if problem then .unknown else .reading
  | some (some true) => .joined
  | some (some false) => .offGrid
  | some none => .unknown

/-- P-LIVESTATE-03: "in a Grid" and "not in a Grid" are said only when the Brain said so. -/
theorem joined_only_when_said (a : Option (Option Bool)) (p : Bool) :
    section_ a p = .joined ↔ a = some (some true) := by
  cases a with
  | none => cases p <;> simp [section_]
  | some j => cases j with
    | none => simp [section_]
    | some b => cases b <;> simp [section_]

theorem off_only_when_said (a : Option (Option Bool)) (p : Bool) :
    section_ a p = .offGrid ↔ a = some (some false) := by
  cases a with
  | none => cases p <;> simp [section_]
  | some j => cases j with
    | none => simp [section_]
    | some b => cases b <;> simp [section_]

/-- P-LIVESTATE-03: a failed read is "not known", never nothing. -/
theorem failure_is_unknown : section_ none true = .unknown := rfl

end LiveState
