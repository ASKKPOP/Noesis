namespace RoomAvatars

-- One Grid per store. Room zero represents absence.
def visible (caller peer room other updated now : Nat) : Bool :=
  caller != peer && room != 0 && room == other && decide (now < updated + 45000)

-- P-PULSE-04
theorem sameRoomOnly (caller peer room other updated now : Nat) (ordered : updated ≤ now) :
    visible caller peer room other updated now = true ↔
    caller ≠ peer ∧ 0 < room ∧ room = other ∧ now - updated < 45000 := by
  simp [visible, and_assoc]
  omega

#print axioms sameRoomOnly

def announce (consent : Option (Nat × Nat)) (session room : Nat) :=
  if consent = some (session, room) then room else 0

-- P-PULSE-05. Invalid or missing rooms are normalized to zero.
theorem exactScope (consent : Option (Nat × Nat)) (session room : Nat) :
    announce consent session room ≠ 0 ↔
      room ≠ 0 ∧ consent = some (session, room) := by
  unfold announce
  split <;> simp_all

#print axioms exactScope
end RoomAvatars
