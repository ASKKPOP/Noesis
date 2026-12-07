/-
The team board of one Nous (2026-12-02, D-MIND-14). docs/superpowers/specs/2026-12-02-nous-helpers-board-design.md

  brain-rs/src/board.rs   `Board::check` (who may write what), `owner`, append-only `write`
  brain-rs/src/agents.rs  `choose` (at most 4 helpers), `may_use` (never `assign`)

Interleavings of the lead and helpers are verification/tla/Board.tla; the property tests run the real board.
-/

namespace Board

inductive Member | lead | helper (n : Nat)
  deriving DecidableEq

inductive Act | announce | assign | note | subtask | take | finish | land
  deriving DecidableEq

/-- The rights table, before the per-subtask conditions (P-BOARD-01). -/
def mayWrite : Member → Act → Bool
  | .lead, .announce => true
  | .lead, .assign => true
  | .lead, .note => true
  | .lead, .subtask => true
  | .lead, _ => false
  | .helper _, .assign => false
  | .helper _, _ => true

/-- P-BOARD-01: only the lead assigns; the lead never takes, finishes or lands. -/
theorem board_01_assign_is_the_leads (m : Member) (h : mayWrite m .assign = true) : m = .lead := by
  cases m <;> simp_all [mayWrite]

theorem board_01_lead_does_no_subtask_work (a : Act) (h : a = .take ∨ a = .finish ∨ a = .land) :
    mayWrite .lead a = false := by
  rcases h with rfl | rfl | rfl <;> rfl

/-- `take`: succeeds only when nobody owns the subtask; the owner afterwards. -/
def take (owner : Option Nat) (h : Nat) : Option Nat × Bool :=
  match owner with
  | none => (some h, true)
  | some o => (some o, false)

/-- P-BOARD-02: the first taker owns it, and no later take changes the owner. -/
theorem board_02_first_owns (h : Nat) : take none h = (some h, true) := rfl

theorem board_02_owner_never_changes (o h : Nat) : take (some o) h = (some o, false) := rfl

/-- `land`: only by the owner, only once, only after finishing. -/
def mayLand (owner : Option Nat) (h : Nat) (finished landed : Bool) : Bool :=
  owner == some h && finished && !landed

/-- P-BOARD-03: nothing lands twice; unfinished work never lands; only its owner lands it. -/
theorem board_03_once (o : Option Nat) (k : Nat) (f : Bool) : mayLand o k f true = false := by
  simp [mayLand]

theorem board_03_finished_first (o : Option Nat) (k : Nat) (l : Bool) : mayLand o k false l = false := by
  simp [mayLand]

theorem board_03_owner_only (o k : Nat) (f l : Bool) (h : o ≠ k) : mayLand (some o) k f l = false := by
  simp [mayLand, h]

/-- P-BOARD-05: a helper may announce only if it has not announced. -/
def mayAnnounce (m : Member) (already : Bool) : Bool :=
  match m with
  | .lead => true
  | .helper _ => !already

theorem board_05_once (n : Nat) : mayAnnounce (.helper n) true = false := rfl

/-- P-BOARD-04: writing appends — every earlier entry is still there, in place. -/
def write (entries : List α) (e : α) : List α := entries ++ [e]

theorem board_04_append_only (entries : List α) (e : α) : entries <+: write entries e :=
  List.prefix_append entries [e]

/-- P-AGENTS-01: at most four helpers are kept. -/
def choose (found : List Nat) : List Nat := (found.eraseDups).take 4

theorem agents_01_at_most_four (found : List Nat) : (choose found).length ≤ 4 := by
  simp [choose]; omega

end Board
