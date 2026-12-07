/-
Model of the Grid Manager oversight API (D-SITE-03), `grid/src/api/grid-manager/`.

`parseLimit`, `parseOffset`, `rangeOk` are `parseOversightQuery`'s limit, offset and from/to rules: a
raw value is absent, a whole number, or anything else (repeated, signed, not digits). `keeps` is
`auditMatches` over already case-folded keys (the code lower-cases type and actor on both sides, as
MySQL's collation does); `clauses`/`evalClause` are `auditSql`'s WHERE built from the same query.
`page` is `pageOf` (`slice(offset, offset + limit)` is `take limit (drop offset l)`). `answer` is the
policy hook's operator_only gate followed by `isSystemUser`. Nothing is bounded.

P-OVERSIGHT-01: an accepted query has limit ≤ 200 and offset ≤ 1000000, and from ≤ to when both are given.
P-OVERSIGHT-02: the filter keeps exactly the events matching every given field; the SQL WHERE agrees with it.
P-OVERSIGHT-03: pages of one size concatenate to the filtered list, each at most that size.
P-OVERSIGHT-04: only a caller whose session DID has a grant of tier 1..5 is answered.
-/

namespace Oversight

def LIMIT_MAX : Nat := 200
def LIMIT_DEFAULT : Nat := 50
def OFFSET_MAX : Nat := 1000000

inductive RawVal where
  | absent
  | num (n : Nat)
  | other
  deriving DecidableEq, Repr

def parseLimit : RawVal → Option Nat
  | .absent => some LIMIT_DEFAULT
  | .num n => some (min n LIMIT_MAX)
  | .other => none

def parseOffset : RawVal → Option Nat
  | .absent => some 0
  | .num n => if n ≤ OFFSET_MAX then some n else none
  | .other => none

def rangeOk : Option Nat → Option Nat → Bool
  | some f, some t => decide (f ≤ t)
  | _, _ => true

structure Query where
  limit : Nat
  offset : Nat
  fromMs : Option Nat
  toMs : Option Nat
  type : Option Nat
  actor : Option Nat

def parse (limit offset : RawVal) (fromMs toMs : Option Nat) (type actor : Option Nat) : Option Query :=
  match parseLimit limit, parseOffset offset with
  | some l, some o => if rangeOk fromMs toMs then some ⟨l, o, fromMs, toMs, type, actor⟩ else none
  | _, _ => none

theorem parseLimit_le {r : RawVal} {l : Nat} (h : parseLimit r = some l) : l ≤ LIMIT_MAX := by
  cases r <;> simp [parseLimit] at h
  · subst h; simp [LIMIT_DEFAULT, LIMIT_MAX]
  · subst h; exact Nat.min_le_right _ _

theorem parseOffset_le {r : RawVal} {o : Nat} (h : parseOffset r = some o) : o ≤ OFFSET_MAX := by
  cases r <;> simp [parseOffset] at h
  · subst h; simp [OFFSET_MAX]
  · obtain ⟨hn, rfl⟩ := h; exact hn

/-- P-OVERSIGHT-01: every accepted query is inside the bounds. -/
theorem parse_bounded {lr or : RawVal} {f t ty ac : Option Nat} {q : Query}
    (h : parse lr or f t ty ac = some q) :
    q.limit ≤ LIMIT_MAX ∧ q.offset ≤ OFFSET_MAX ∧ rangeOk q.fromMs q.toMs = true := by
  unfold parse at h
  split at h
  · rename_i l o hl ho
    split at h
    · rename_i hr
      simp only [Option.some.injEq] at h
      subst h
      exact ⟨parseLimit_le hl, parseOffset_le ho, hr⟩
    · simp at h
  · simp at h

/-- P-OVERSIGHT-01: a whole-number limit is kept up to 200 and cut to 200 above it, never refused. -/
theorem limit_kept (n : Nat) : parseLimit (.num n) = some (if n ≤ LIMIT_MAX then n else LIMIT_MAX) := by
  simp only [parseLimit, Nat.min_def]

/-- P-OVERSIGHT-01: a value that is not a whole number is refused, for limit and offset alike. -/
theorem other_refused (o : RawVal) (f t ty ac : Option Nat) :
    parse .other o f t ty ac = none ∧ parse o .other f t ty ac = none := by
  constructor <;> cases o <;> simp [parse, parseLimit, parseOffset]
  all_goals split <;> simp

/-- P-OVERSIGHT-01: from after to is refused. -/
theorem inverted_range_refused (lr or : RawVal) (f t : Nat) (ty ac : Option Nat) (h : t < f) :
    parse lr or (some f) (some t) ty ac = none := by
  unfold parse
  have : rangeOk (some f) (some t) = false := by simp [rangeOk]; omega
  split <;> simp [this]

/-! The audit filter and its SQL. -/

structure Event where
  etype : Nat
  actor : Nat
  createdAt : Nat
  grid : Nat

def keeps (q : Query) (e : Event) : Bool :=
  (q.type.all (· = e.etype)) && (q.actor.all (· = e.actor)) &&
  (q.fromMs.all (· ≤ e.createdAt)) && (q.toMs.all (e.createdAt ≤ ·))

inductive Clause where
  | gridEq (g : Nat)
  | typeEq (t : Nat)
  | actorEq (a : Nat)
  | createdGe (n : Nat)
  | createdLe (n : Nat)

def evalClause (e : Event) : Clause → Bool
  | .gridEq g => decide (e.grid = g)
  | .typeEq t => decide (e.etype = t)
  | .actorEq a => decide (e.actor = a)
  | .createdGe n => decide (n ≤ e.createdAt)
  | .createdLe n => decide (e.createdAt ≤ n)

/-- `auditSql`: grid first, then one clause per given field, in the code's order. -/
def clauses (g : Nat) (q : Query) : List Clause :=
  [.gridEq g] ++ (q.type.map .typeEq).toList ++ (q.actor.map .actorEq).toList
    ++ (q.fromMs.map .createdGe).toList ++ (q.toMs.map .createdLe).toList

/-- P-OVERSIGHT-02: the SQL WHERE holds for an event exactly when it is this Grid's and `keeps` holds. -/
theorem sql_agrees (g : Nat) (q : Query) (e : Event) :
    (clauses g q).all (evalClause e) = (decide (e.grid = g) && keeps q e) := by
  rcases q with ⟨l, o, f, t, ty, ac⟩
  cases ty <;> cases ac <;> cases f <;> cases t <;>
    simp [clauses, evalClause, keeps, Option.all, Bool.and_assoc, eq_comm]

/-- P-OVERSIGHT-02: the filtered list holds exactly the events that match. -/
theorem filter_exact (q : Query) (es : List Event) (e : Event) :
    e ∈ es.filter (keeps q) ↔ e ∈ es ∧ keeps q e = true := List.mem_filter

/-- P-OVERSIGHT-02: giving one more field never lets in an event the narrower query refuses. -/
theorem narrowing (q : Query) (t : Nat) (e : Event) (h : keeps { q with type := some t } e = true) :
    keeps { q with type := none } e = true ∧ t = e.etype := by
  simp only [keeps, Option.all, Bool.and_eq_true, decide_eq_true_eq] at h ⊢
  exact ⟨⟨⟨⟨trivial, h.1.1.2⟩, h.1.2⟩, h.2⟩, h.1.1.1⟩

/-! Paging. -/

def page {α : Type} (l : List α) (offset limit : Nat) : List α := (l.drop offset).take limit

def pagesFrom {α : Type} (l : List α) (k : Nat) : Nat → Nat → List α
  | 0, _ => []
  | n + 1, off => page l off k ++ pagesFrom l k n (off + k)

/-- P-OVERSIGHT-03: a page never holds more than the limit. -/
theorem page_le (l : List α) (off k : Nat) : (page l off k).length ≤ k := List.length_take_le _ _

/-- P-OVERSIGHT-03: enough pages of size k from `off` are exactly the list from `off`: no gap, no overlap. -/
theorem pages_partition (l : List α) (k : Nat) :
    ∀ (n off : Nat), l.length ≤ off + n * k → pagesFrom l k n off = l.drop off := by
  intro n
  induction n with
  | zero =>
    intro off h
    simp [pagesFrom, List.drop_eq_nil_of_le (by omega : l.length ≤ off)]
  | succ n ih =>
    intro off h
    have h' : l.length ≤ (off + k) + n * k := by rw [Nat.succ_mul] at h; omega
    rw [pagesFrom, ih (off + k) h', page]
    have : l.drop (off + k) = (l.drop off).drop k := by rw [List.drop_drop, Nat.add_comm]
    rw [this, List.take_append_drop]

/-! The gate. -/

structure Grant where
  tier : Int

/-- The policy hook (operator_only) then `isSystemUser`: 401 no session, 403 no grant or a tier outside 1..5. -/
def answer (session : Option Nat) (grantOf : Nat → Option Grant) : Nat :=
  match session with
  | none => 401
  | some d =>
    match grantOf d with
    | none => 403
    | some g => if 1 ≤ g.tier ∧ g.tier ≤ 5 then 200 else 403

/-- P-OVERSIGHT-04: an answer means a session whose DID has a grant of tier 1..5. -/
theorem answered_only_system_user (s : Option Nat) (grantOf : Nat → Option Grant) (h : answer s grantOf = 200) :
    ∃ d g, s = some d ∧ grantOf d = some g ∧ 1 ≤ g.tier ∧ g.tier ≤ 5 := by
  unfold answer at h
  rcases s with _ | d
  · simp at h
  · rcases hg : grantOf d with _ | g
    · simp [hg] at h
    · simp only [hg] at h
      split at h
      · rename_i hc; exact ⟨d, g, rfl, hg, hc.1, hc.2⟩
      · simp at h

/-- P-OVERSIGHT-04: no session is refused 401 and a DID with no grant 403, whatever else holds. -/
theorem refusals (grantOf : Nat → Option Grant) (d : Nat) (h : grantOf d = none) :
    answer none grantOf = 401 ∧ answer (some d) grantOf = 403 := by
  simp [answer, h]

end Oversight
