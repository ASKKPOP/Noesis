namespace CommunityTransport
-- P-COMMUNITYTRANSPORT-01
def sendAllowed (ready current exact reserved claimed used : Bool) : Bool :=
 ready && current && exact && reserved && claimed && !used
theorem inactive_denied (c e r k u : Bool) : sendAllowed false c e r k u = false := by simp [sendAllowed]
theorem paused_denied (a e r k u : Bool) : sendAllowed a false e r k u = false := by simp [sendAllowed]
theorem mismatch_denied (a c r k u : Bool) : sendAllowed a c false r k u = false := by simp [sendAllowed]
theorem replay_denied (a c e r k : Bool) : sendAllowed a c e r k true = false := by simp [sendAllowed]
theorem unclaimed_denied (a c e r u : Bool) : sendAllowed a c e r false u = false := by simp [sendAllowed]
-- P-COMMUNITYTRANSPORT-02
def readAllowed (ready current exactmember verified : Bool) : Bool :=
 ready && current && exactmember && verified
theorem stale_denied (a m v : Bool) : readAllowed a false m v = false := by simp [readAllowed]
theorem foreign_denied (a c v : Bool) : readAllowed a c false v = false := by simp [readAllowed]
theorem unsafe_denied (a c m : Bool) : readAllowed a c m false = false := by simp [readAllowed]
#print axioms inactive_denied
#print axioms paused_denied
#print axioms mismatch_denied
#print axioms replay_denied
#print axioms unclaimed_denied
#print axioms stale_denied
#print axioms foreign_denied
#print axioms unsafe_denied
end CommunityTransport
