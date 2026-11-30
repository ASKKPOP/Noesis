/-
Model of one built structure's public/private setting (D-V3-48, operator 2026-11-29: a home is
public or private, the owner's choice).

  grid/src/civic/parcel-registry.ts   `mayEnter`, `setEntryPolicy`, `admitToAllowlist`, `join`

A home is its owner, whether it is public (`isOpen`), its entry list (`allow`), who is inside
(`inside`) and whether it is derelict. DIDs are natural numbers. Nothing here is bounded.
-/

namespace HomeEntry

structure Home where
  owner : Nat
  isOpen : Bool
  allow : List Nat
  inside : List Nat
  derelict : Bool
  deriving Repr

/-- `mayEnter`: the owner always; anyone when public; otherwise only a DID on the entry list. -/
def mayEnter (h : Home) (d : Nat) : Bool :=
  d == h.owner || h.isOpen || h.allow.contains d

/-- `ParcelRegistry.setEntryPolicy` called by `caller`: only the owner's call takes effect; the
home becomes public exactly when asked, the list is replaced, and whoever is inside and may no
longer enter is sent out. -/
def setPolicy (h : Home) (caller : Nat) (o : Bool) (l : List Nat) : Home :=
  if caller = h.owner then
    let h' := { h with isOpen := o, allow := l }
    { h' with inside := h.inside.filter (mayEnter h') }
  else h

/-- `ParcelRegistry.admitToAllowlist`: an invitation puts one DID on the list. -/
def invite (h : Home) (d : Nat) : Home :=
  if h.allow.contains d then h else { h with allow := h.allow ++ [d] }

/-- The join gate: a derelict home is closed to everyone but its owner; otherwise `mayEnter`. -/
def admitted (h : Home) (d : Nat) : Bool :=
  (d == h.owner || !h.derelict) && mayEnter h d

/-- `ParcelRegistry.join`. -/
def join (h : Home) (d : Nat) : Home :=
  if admitted h d then { h with inside := d :: h.inside } else h

/-- Everyone inside may enter. -/
def onlyPermittedInside (h : Home) : Prop := ∀ d ∈ h.inside, mayEnter h d = true

/-- P-HOME-01: a call by anyone but the owner changes nothing. -/
theorem p_home_01_only_owner (h : Home) (c : Nat) (o : Bool) (l : List Nat) (hc : c ≠ h.owner) :
    setPolicy h c o l = h := by
  simp [setPolicy, hc]

/-- P-HOME-02: after the owner's call the home is public exactly when it asked for public, and
its entry list is the one it gave. -/
theorem p_home_02_owner_choice (h : Home) (o : Bool) (l : List Nat) :
    (setPolicy h h.owner o l).isOpen = o ∧ (setPolicy h h.owner o l).allow = l := by
  simp [setPolicy]

/-- P-HOME-03: who may enter is exactly the owner, or anyone in a public home, or a listed DID. -/
theorem p_home_03_may_enter (h : Home) (d : Nat) :
    mayEnter h d = true ↔ d = h.owner ∨ h.isOpen = true ∨ d ∈ h.allow := by
  simp [mayEnter, or_assoc]

/-- P-HOME-03: the owner is never locked out, whatever the setting, even when derelict. -/
theorem p_home_03_owner_always (h : Home) : admitted h h.owner = true := by
  simp [admitted, mayEnter]

/-- P-HOME-03: nobody but the owner enters a derelict home. -/
theorem p_home_03_derelict_closed (h : Home) (d : Nat) (hd : h.derelict = true) (hne : d ≠ h.owner) :
    admitted h d = false := by
  simp [admitted, hd, hne]

/-- P-HOME-04: after the owner's change, everyone still inside may enter (the rest were sent out). -/
theorem p_home_04_set_policy (h : Home) (o : Bool) (l : List Nat) :
    onlyPermittedInside (setPolicy h h.owner o l) := by
  intro d hd
  simp [setPolicy] at hd
  simpa [setPolicy] using hd.2

/-- P-HOME-04: joining keeps it true. -/
theorem p_home_04_join (h : Home) (d : Nat) (hinv : onlyPermittedInside h) :
    onlyPermittedInside (join h d) := by
  unfold join
  split
  · rename_i ha
    intro x hx
    simp at hx
    rcases hx with rfl | hx
    · have : mayEnter h x = true := by
        simp [admitted] at ha
        exact ha.2
      simpa [mayEnter] using this
    · simpa [mayEnter] using hinv x hx
  · exact hinv

/-- P-HOME-04: an invitation keeps it true (the list only grows). -/
theorem p_home_04_invite (h : Home) (d : Nat) (hinv : onlyPermittedInside h) :
    onlyPermittedInside (invite h d) := by
  unfold invite
  split
  · exact hinv
  · intro x hx
    have hx' := hinv x hx
    simp [mayEnter] at hx' ⊢
    rcases hx' with h1 | h2
    · exact Or.inl h1
    · exact Or.inr (Or.inl h2)

/-- P-HOME-05: an invitation never changes public/private, nor who is inside. -/
theorem p_home_05_invite_keeps_setting (h : Home) (d : Nat) :
    (invite h d).isOpen = h.isOpen ∧ (invite h d).inside = h.inside ∧ (invite h d).owner = h.owner := by
  unfold invite
  split <;> simp

/-- P-HOME-05: an invitation admits the invitee to a home that is not derelict. -/
theorem p_home_05_invitee_admitted (h : Home) (d : Nat) (hd : h.derelict = false) :
    admitted (invite h d) d = true := by
  unfold invite
  split
  · rename_i hc
    have hm : d ∈ h.allow := by simpa using hc
    simp [admitted, mayEnter, hd, hm]
  · simp [admitted, mayEnter, hd]

end HomeEntry

#print axioms HomeEntry.p_home_01_only_owner
#print axioms HomeEntry.p_home_02_owner_choice
#print axioms HomeEntry.p_home_03_may_enter
#print axioms HomeEntry.p_home_03_owner_always
#print axioms HomeEntry.p_home_03_derelict_closed
#print axioms HomeEntry.p_home_04_set_policy
#print axioms HomeEntry.p_home_04_join
#print axioms HomeEntry.p_home_04_invite
#print axioms HomeEntry.p_home_05_invite_keeps_setting
#print axioms HomeEntry.p_home_05_invitee_admitted
