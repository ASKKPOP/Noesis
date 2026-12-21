namespace GoalSharing

inductive Role where
  | owner | peer | stranger deriving DecidableEq, Repr
inductive Member where
  | none | invited | accepted | active | left deriving DecidableEq, Repr

-- P-GOALSHARE-01: exact consent from the opposite actor with current Grid evidence.
def confirmAllowed (offeredBy actor : Role) (active sameVisit current exactID blocked : Bool) : Bool :=
  decide (offeredBy ≠ actor) && active && sameVisit && current && exactID && !blocked

theorem same_actor_cannot_confirm (actor : Role) (a v c i b : Bool) :
    confirmAllowed actor actor a v c i b = false := by simp [confirmAllowed]

theorem stale_or_unlocated_cannot_confirm (p q : Role) (a c i b : Bool) :
    confirmAllowed p q a false c i b = false := by simp [confirmAllowed]

def encounterVisible (confirmed active blocked : Bool) (now confirmedAt expiry : Nat) : Bool :=
  confirmed && active && !blocked && decide (confirmedAt ≤ now ∧ now < expiry)

theorem expiry_denies (c a b : Bool) (now confirmedAt expiry : Nat) (h : expiry ≤ now) :
    encounterVisible c a b now confirmedAt expiry = false := by
  have no : ¬ now < expiry := Nat.not_lt.mpr h
  simp [encounterVisible, no]

-- P-GOALSHARE-02: owner and active coworker are the only role branches.
def briefAllowed (role : Role) (member : Member) (active ownerActive isOpen current linked blocked : Bool) : Bool :=
  active && isOpen && current && linked &&
    (decide (role = .owner) || (decide (role = .peer) && ownerActive && !blocked && decide (member = .active)))

theorem stranger_denied (m : Member) (a o p c l b : Bool) :
    briefAllowed .stranger m a o p c l b = false := by simp [briefAllowed]

theorem inactive_member_denied (m : Member) (h : m ≠ .active) (a o p c l b : Bool) :
    briefAllowed .peer m a o p c l b = false := by simp [briefAllowed, h]

theorem stale_version_denied (r : Role) (m : Member) (a o p l b : Bool) :
    briefAllowed r m a o p false l b = false := by simp [briefAllowed]

-- P-GOALSHARE-03: neither reassigned builder nor another actor gains mutation rights.
inductive Action where
  | invite | activate | remove | link | accept | leave deriving DecidableEq, Repr

def actorAllowed (r : Role) (op : Action) (current : Bool) : Bool :=
  current && match op with
    | .invite | .activate | .remove | .link => decide (r = .owner)
    | .accept | .leave => decide (r = .peer)

theorem nonowner_cannot_link (r : Role) (h : r ≠ .owner) (current : Bool) :
    actorAllowed r .link current = false := by simp [actorAllowed, h]
theorem nonpeer_cannot_accept (r : Role) (h : r ≠ .peer) (current : Bool) :
    actorAllowed r .accept current = false := by simp [actorAllowed, h]
theorem stale_cannot_mutate (r : Role) (op : Action) :
    actorAllowed r op false = false := by simp [actorAllowed]

#print axioms same_actor_cannot_confirm
#print axioms stale_or_unlocated_cannot_confirm
#print axioms expiry_denies
#print axioms stranger_denied
#print axioms inactive_member_denied
#print axioms stale_version_denied
#print axioms nonowner_cannot_link
#print axioms nonpeer_cannot_accept
#print axioms stale_cannot_mutate

end GoalSharing
