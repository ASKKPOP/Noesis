namespace MyNousPulse

-- P-PULSE-01 Timestamp comparison agrees with elapsed age in seconds.
def visible (now event : Int) : Bool :=
  decide (event > now - 86400) && decide (event ≤ now)

theorem rollingDay (now event : Int) :
    visible now event = true ↔ 0 ≤ now - event ∧ now - event < 86400 := by
  simp [visible]
  omega

-- Owner identifies a session, Grid and Nous. A target also identifies a community.
abbrev Target := Nat × Nat

def resolve (pending : Option Target) (current : Target) (confirm : Bool) :
    Bool × Option Target :=
  (confirm && pending == some current, none)

-- P-PULSE-02 Matching both fields is necessary and sufficient. Replays fail.
theorem exactConsent (pending : Option Target) (owner community : Nat) (confirm : Bool) :
    (resolve pending (owner, community) confirm).1 = true ↔
      ∃ req : Target, pending = some req ∧ req.1 = owner ∧ req.2 = community ∧ confirm = true := by
  cases pending with
  | none => simp [resolve]
  | some req => simp [resolve, Prod.ext_iff, and_comm, and_left_comm, and_assoc]

theorem singleUse (pending : Option Target) (current next : Target) (confirm : Bool) :
    resolve (resolve pending current confirm).2 next true = (false, none) := by
  rfl

#print axioms rollingDay
#print axioms exactConsent
#print axioms singleUse
end MyNousPulse
