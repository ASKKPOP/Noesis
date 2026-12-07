/-
The Court hall's screen (crew #330, 2026-12-04). P-COURT-08.

  grid/src/court/court-logic.ts    `onScreen`, `screenList`
  grid/src/api/routes/court.ts     `GET /api/v1/court/open`

A case is listed while it is not decided, and for `window` ticks after. A line is made from the
case's kind, stage, jury size, votes cast, deadline and (once decided) outcome — and from nothing
else: who sits, who is accused, which charge, the nonce and how anyone voted are not inputs.
Statements about this model; grid/test/court/court-screen.property.test.ts runs the real code.
-/

namespace CourtScreen

structure Row where
  number : Nat
  decided : Option Nat      -- the tick it was decided; none = still open
  jurySize : Nat
  votesCast : Nat
  outcome : Nat
  secret : Nat              -- everything the screen must not depend on

def onScreen (now window : Nat) (r : Row) : Bool :=
  match r.decided with
  | none => true
  | some t => decide (now - t < window)

inductive Line where
  | open_ (number jurySize votesCast : Nat)
  | done (number outcome : Nat)
  deriving DecidableEq

def line (r : Row) : Line :=
  match r.decided with
  | none => .open_ r.number r.jurySize r.votesCast
  | some _ => .done r.number r.outcome

def screen (now window cap : Nat) (rows : List Row) : List Line :=
  (((rows.filter (fun r => r.decided.isNone)) ++
    (rows.filter (fun r => r.decided.isSome && onScreen now window r))).take cap).map line

/-- P-COURT-08: an open case is always eligible, however long ago it was opened. -/
theorem open_always_listed (now window : Nat) (r : Row) (h : r.decided = none) :
    onScreen now window r = true := by
  simp [onScreen, h]

/-- P-COURT-08: a decided case leaves the screen once the window has passed. -/
theorem old_verdict_not_listed (now window t : Nat) (r : Row) (h : r.decided = some t)
    (old : window ≤ now - t) : onScreen now window r = false := by
  simp [onScreen, h]; omega

/-- P-COURT-08: the secret part of a case changes nothing on its line. -/
theorem line_ignores_secret (r : Row) (s : Nat) : line { r with secret := s } = line r := by
  cases h : r.decided <;> simp [line, h]

/-- P-COURT-08: a decided line shows no counts — only its number and outcome. -/
theorem decided_line_only_outcome (r : Row) (t : Nat) (h : r.decided = some t) :
    line r = .done r.number r.outcome := by
  simp [line, h]

/-- The screen never holds more than its cap. -/
theorem at_most_cap (now window cap : Nat) (rows : List Row) :
    (screen now window cap rows).length ≤ cap := by
  simp only [screen, List.length_map, List.length_take]
  exact Nat.min_le_left _ _

/-- P-COURT-08: with room on the screen every open case is shown. -/
theorem open_cases_shown (now window cap : Nat) (rows : List Row)
    (room : (rows.filter (fun r => r.decided.isNone)).length ≤ cap) (r : Row) (m : r ∈ rows)
    (h : r.decided = none) : line r ∈ screen now window cap rows := by
  have hr : r ∈ rows.filter (fun r => r.decided.isNone) := List.mem_filter.mpr ⟨m, by simp [h]⟩
  have head : r ∈ ((rows.filter (fun r => r.decided.isNone)) ++
      (rows.filter (fun r => r.decided.isSome && onScreen now window r))).take cap := by
    rw [List.take_append_eq_append_take, List.take_of_length_le room]
    exact List.mem_append.mpr (Or.inl hr)
  simp only [screen]
  exact List.mem_map.mpr ⟨r, head, rfl⟩

end CourtScreen
