namespace GenesisDuty

def fresh (issued now : Nat) : Prop := issued ≤ now ∧ now < issued + 180000

instance (issued now : Nat) : Decidable (fresh issued now) := by unfold fresh; infer_instance

def consume (pending : Option Nat) (id issued now : Nat) (bound : Bool) : Option Nat × Bool :=
  if bound = true ∧ pending = some id ∧ fresh issued now then (none, true)
  else (pending, false)

-- P-GOPS-01 The trusted binding, current assignment and time window are all necessary.
theorem currentOnce (pending : Option Nat) (id issued now : Nat) (bound : Bool) :
    (consume pending id issued now bound).2 = true →
    bound = true ∧ pending = some id ∧ issued ≤ now ∧ now < issued + 180000 ∧
    (consume (consume pending id issued now bound).1 id issued now bound).2 = false := by
  unfold consume
  split
  · rename_i h
    intro _
    exact ⟨h.1,h.2.1,h.2.2.1,h.2.2.2,by simp⟩
  · simp

def active (stamp : Option Nat) (now : Nat) (held revoked : Bool) : Bool :=
  match stamp with
  | none => false
  | some t => !held && !revoked && decide (fresh t now)

-- P-GOPS-02 Coverage requires a completed, unexpired check in the past.
theorem coverage (stamp : Option Nat) (now : Nat) (held revoked : Bool) :
    active stamp now held revoked = true ↔
    (∃ t, stamp = some t ∧ t ≤ now ∧ now - t < 180000) ∧ held = false ∧ revoked = false := by
  cases stamp <;> cases held <;> cases revoked <;> simp [active, fresh] <;> omega

inductive Queue where
  | registrations | inspections | support | clock
  deriving DecidableEq
inductive Focus where
  | idle | hold | inspect (q : Queue)
  deriving DecidableEq

def select (pending : List Queue) (proposal : Option Queue) : Focus :=
  match pending with
  | [] => .idle
  | [q] => .inspect q
  | first :: second :: rest =>
    match proposal with
    | none => .hold
    | some q => if q ∈ first :: second :: rest then .inspect q else .hold

-- P-GOPS-03 No command is representable and absent queues cannot be selected.
theorem presentOnly (pending : List Queue) (proposal : Option Queue) (q : Queue) :
    (select pending proposal = .idle ↔ pending = []) ∧
    (select pending proposal = .inspect q → q ∈ pending) := by
  cases pending with
  | nil => simp [select]
  | cons a tail =>
    cases tail with
    | nil => simp [select, eq_comm]
    | cons b rest =>
      cases proposal with
      | none => simp [select]
      | some c =>
        by_cases h : c ∈ a :: b :: rest
        · simp only [select, if_pos h]
          exact ⟨by simp, by intro he; cases he; exact h⟩
        · simp [select, h]

def home (signedIn overview : Bool) (agents : Nat) : List Queue × Option Nat :=
  if signedIn then
    ([.registrations,.inspections,.support], if overview then some agents else none)
  else ([], none)

-- P-GOPS-04 Changing the overview or agent count never removes the three direct queues.
theorem directAccess (overview : Bool) (agents : Nat) (q : Queue)
    (h : q ∈ [Queue.registrations,.inspections,.support]) :
    q ∈ (home true overview agents).1 ∧ q ∉ (home false overview agents).1 := by
  exact ⟨h, by simp [home]⟩

#print axioms currentOnce
#print axioms coverage
#print axioms presentOnly
#print axioms directAccess
end GenesisDuty
