/-
Model of `decideGridRead` in `dashboard/src/lib/immigration-refusal.ts` (D-V3-48): whether a dashboard page
shows the "Inside the Grid" notice for a Grid read, from the HTTP status and the parsed body.
Same branch order: the status is 401; the body is an object (not an array, not null, not a scalar); it has its
own `error` field; that field is the string `immigration_required`. The body is modelled after JSON.parse
(the reading of a Response — any status, any text, any content type — is covered by the property tests:
dashboard/test/immigration-refusal.property.test.ts). Nothing is bounded: any status, any strings.

P-IMMPAGES-01: the notice is shown exactly when the read answered 401 with an object whose own `error` is
`immigration_required`; every other answer is left to the page unchanged.
TLA+ leg: N/A (V-9.2) — a pure function of one answer, no state between calls.
-/

namespace ImmigrationPages

/-- A JSON value as JSON.parse returns it, reduced to what the decision looks at. -/
inductive Json where
  | null
  | bool (b : Bool)
  | num
  | str (s : String)
  | arr
  /-- An object; `error` is its own `error` field, if it has one. -/
  | obj (error : Option Json)

inductive Decision where
  | notice
  | unchanged
  deriving DecidableEq

def required : String := "immigration_required"

/-- `decideGridRead`, branch for branch. -/
def decide (status : Nat) (body : Json) : Decision :=
  if status ≠ 401 then .unchanged
  else match body with
    | .obj (some (.str s)) => if s = required then .notice else .unchanged
    | _ => .unchanged

/-- The refusal shape. -/
def isRefusal (status : Nat) (body : Json) : Prop :=
  status = 401 ∧ body = .obj (some (.str required))

/-- P-IMMPAGES-01: the notice exactly on the refusal. -/
theorem notice_iff (status : Nat) (body : Json) : decide status body = .notice ↔ isRefusal status body := by
  unfold decide isRefusal
  by_cases hs : status = 401
  · subst hs
    simp only [ne_eq, not_true_eq_false, if_false, true_and]
    cases body with
    | obj e =>
      cases e with
      | none => simp
      | some j =>
        cases j with
        | str s =>
          by_cases h : s = required
          · subst h; simp
          · simp [h]
        | null => simp
        | bool _ => simp
        | num => simp
        | arr => simp
        | obj _ => simp
    | null => simp
    | bool _ => simp
    | num => simp
    | str _ => simp
    | arr => simp
  · simp [hs]

/-- P-IMMPAGES-01: every other answer leaves the page unchanged (report mode: nothing is refused, so no page
changes). -/
theorem unchanged_otherwise (status : Nat) (body : Json) (h : ¬ isRefusal status body) :
    decide status body = .unchanged := by
  cases hd : decide status body with
  | notice => exact absurd ((notice_iff status body).mp hd) h
  | unchanged => rfl

/-- The refusal at any other status is not the notice (e.g. 403 `immigration_refused` stays the page's own). -/
theorem only_401 (status : Nat) (body : Json) (hs : status ≠ 401) : decide status body = .unchanged := by
  simp [decide, hs]

end ImmigrationPages

#print axioms ImmigrationPages.notice_iff
#print axioms ImmigrationPages.unchanged_otherwise
#print axioms ImmigrationPages.only_401
