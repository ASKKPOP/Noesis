/-
  Table rows of the wiki (`scripts/lib/wiki-tables.mjs`, itself a port of Python-Markdown's
  `TableProcessor._split`). A row is a list of tokens; `split` cuts it at the pipes outside a
  code span. P-WIKITBL-01…03.
-/
namespace Verification.WikiTables

inductive Tok where
  /-- any other character, `\|` and `\\` included -/
  | chr (c : Char)
  /-- a run of `n` backticks; `esc` when a backslash precedes it -/
  | tick (n : Nat) (esc : Bool)
  | pipe
  deriving DecidableEq, Repr

/-- The length a run opens a code span with: an escaped run gives up one backtick. -/
def opens (n : Nat) (esc : Bool) : Nat := if esc then n - 1 else n

/-- Cut `ts` after the first backtick run of length `size`. -/
def closeAt (size : Nat) : List Tok → Option (List Tok × List Tok)
  | [] => none
  | .tick n e :: r =>
    if n = size then some ([.tick n e], r)
    else (closeAt size r).map fun p => (.tick n e :: p.1, p.2)
  | t :: r => (closeAt size r).map fun p => (t :: p.1, p.2)

theorem closeAt_eq {size : Nat} {ts code after : List Tok}
    (h : closeAt size ts = some (code, after)) : ts = code ++ after := by
  induction ts generalizing code with
  | nil => simp [closeAt] at h
  | cons t r ih =>
    have step : ∀ (u : Tok), (closeAt size r).map (fun p => (u :: p.1, p.2)) = some (code, after) →
        u :: r = code ++ after := by
      intro u hu
      match hr : closeAt size r with
      | none => simp [hr] at hu
      | some (c, a) =>
        rw [hr] at hu
        cases hu
        exact congrArg (u :: ·) (ih hr)
    cases t with
    | chr c => exact step _ (by simpa [closeAt] using h)
    | pipe => exact step _ (by simpa [closeAt] using h)
    | tick n e =>
      simp only [closeAt] at h
      split at h
      · simp only [Option.some.injEq, Prod.mk.injEq] at h
        have ⟨hc, ha⟩ := h
        subst hc; subst ha; rfl
      · exact step _ h

/-- Put `pre` at the front of the first cell. -/
def prepend (pre : List Tok) : List (List Tok) → List (List Tok)
  | [] => [pre]
  | c :: cs => (pre ++ c) :: cs

def split : List Tok → List (List Tok)
  | [] => [[]]
  | .pipe :: r => [] :: split r
  | .chr c :: r => prepend [.chr c] (split r)
  | .tick n e :: r =>
    if opens n e = 0 then prepend [.tick n e] (split r)
    else
      match h : closeAt (opens n e) r with
      | none => prepend [.tick n e] (split r)
      | some (code, after) => prepend (.tick n e :: code) (split after)
  termination_by ts => ts.length
  decreasing_by
    all_goals simp_wf
    have := congrArg List.length (closeAt_eq h)
    simp at this
    omega

/-- Cells written back with the pipes between them. -/
def joined : List (List Tok) → List Tok
  | [] => []
  | [c] => c
  | c :: d :: cs => c ++ .pipe :: joined (d :: cs)

theorem split_ne_nil (ts : List Tok) : split ts ≠ [] := by
  have hp : ∀ pre cs, prepend pre cs ≠ [] := by
    intro pre cs; cases cs <;> simp [prepend]
  match ts with
  | [] => simp [split]
  | .pipe :: r => simp [split]
  | .chr c :: r => simp [split, hp]
  | .tick n e :: r =>
    rw [split]
    split
    · exact hp _ _
    · split <;> exact hp _ _

theorem joined_prepend (pre : List Tok) (cs : List (List Tok)) (h : cs ≠ []) :
    joined (prepend pre cs) = pre ++ joined cs := by
  match cs with
  | [] => exact absurd rfl h
  | [c] => simp [prepend, joined]
  | c :: d :: r => simp [prepend, joined]

/-- P-WIKITBL-01: splitting loses nothing. -/
theorem joined_split : ∀ ts : List Tok, joined (split ts) = ts
  | [] => by simp [split, joined]
  | .pipe :: r => by
    have hr := joined_split r
    rw [split]
    match hs : split r with
    | [] => exact absurd hs (split_ne_nil r)
    | c :: cs => rw [hs] at hr; simp [joined, hr]
  | .chr c :: r => by
    rw [split, joined_prepend _ _ (split_ne_nil r), joined_split r]
    rfl
  | .tick k e :: r => by
    have plain : joined (prepend [.tick k e] (split r)) = .tick k e :: r := by
      rw [joined_prepend _ _ (split_ne_nil r), joined_split r]; rfl
    rw [split]
    split
    · exact plain
    · split
      · exact plain
      · rename_i code after h
        have he := closeAt_eq h
        have : after.length < r.length + 1 := by
          have := congrArg List.length he
          simp at this
          omega
        rw [joined_prepend _ _ (split_ne_nil after), joined_split after, he]
        rfl
  termination_by ts => ts.length

theorem closeAt_append (size : Nat) (body after : List Tok) (e : Bool)
    (hb : ∀ n x, Tok.tick n x ∈ body → n ≠ size) :
    closeAt size (body ++ .tick size e :: after) = some (body ++ [.tick size e], after) := by
  induction body with
  | nil => simp [closeAt]
  | cons t r ih =>
    have ih' := ih fun n x hm => hb n x (List.mem_cons_of_mem _ hm)
    cases t with
    | chr c => simp [closeAt, ih']
    | pipe => simp [closeAt, ih']
    | tick n x =>
      have : n ≠ size := hb n x (List.mem_cons_self ..)
      simp [closeAt, this, ih']

/-- P-WIKITBL-02: whatever sits inside a code span, pipes included, stays in one cell. -/
theorem split_code (size : Nat) (body after : List Tok) (hs : size ≠ 0)
    (hb : ∀ n x, Tok.tick n x ∈ body → n ≠ size) :
    split (.tick size false :: (body ++ .tick size false :: after)) =
      prepend (.tick size false :: (body ++ [.tick size false])) (split after) := by
  have hc := closeAt_append size body after false hb
  rw [split]
  simp only [opens, Bool.false_eq_true, if_false, hs]
  split
  · rename_i h
    have := h.symm.trans hc
    cases this
  · rename_i code a h
    have := h.symm.trans hc
    simp only [Option.some.injEq, Prod.mk.injEq] at this
    have ⟨h1, h2⟩ := this
    rw [h1, h2]

/-- A cell made of ordinary characters (`\|` is one of them). -/
def Plain (cell : List Tok) : Prop := ∀ t ∈ cell, ∃ c, t = Tok.chr c

theorem split_plain (cell : List Tok) (h : Plain cell) : split cell = [cell] := by
  induction cell with
  | nil => simp [split]
  | cons t r ih =>
    cases h t (List.mem_cons_self ..) with | intro c hc => ?_
    subst hc
    rw [split, ih fun u hu => h u (List.mem_cons_of_mem _ hu)]
    rfl

theorem split_plain_pipe (cell rest : List Tok) (h : Plain cell) :
    split (cell ++ .pipe :: rest) = cell :: split rest := by
  induction cell with
  | nil => simp [split]
  | cons t r ih =>
    cases h t (List.mem_cons_self ..) with | intro c hc => ?_
    subst hc
    rw [List.cons_append, split, ih fun u hu => h u (List.mem_cons_of_mem _ hu)]
    rfl

theorem split_joined (cells : List (List Tok)) (hne : cells ≠ []) (h : ∀ c ∈ cells, Plain c) :
    split (joined cells) = cells := by
  induction cells with
  | nil => exact absurd rfl hne
  | cons c cs ih =>
    have hc := h c (List.mem_cons_self ..)
    cases cs with
    | nil => simpa [joined] using split_plain c hc
    | cons d r =>
      rw [joined, split_plain_pipe c _ hc,
        ih (by simp) fun x hx => h x (List.mem_cons_of_mem _ hx)]

/-- The checker's test on one row. -/
def overflows (columns : Nat) (row : List Tok) : Bool := decide (columns < (split row).length)

/-- P-WIKITBL-03: a written row is reported exactly when its cells outnumber the header's. -/
theorem overflows_iff (columns : Nat) (cells : List (List Tok)) (hne : cells ≠ [])
    (h : ∀ c ∈ cells, Plain c) :
    overflows columns (joined cells) = true ↔ columns < cells.length := by
  simp [overflows, split_joined cells hne h]

#print axioms joined_split
#print axioms split_code
#print axioms overflows_iff

end Verification.WikiTables
