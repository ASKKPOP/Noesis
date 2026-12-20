namespace PublicationSend
-- P-GOALPUBSEND-01
def send (ready current exact approved claimed used : Bool) : Bool :=
 ready && current && exact && approved && claimed && !used
theorem unavailable (c e a k u : Bool) : send false c e a k u = false := by simp [send]
theorem stale (r e a k u : Bool) : send r false e a k u = false := by simp [send]
theorem mismatched (r c a k u : Bool) : send r c false a k u = false := by simp [send]
theorem revoked (r c e k u : Bool) : send r c e false k u = false := by simp [send]
theorem replay (r c e a k : Bool) : send r c e a k true = false := by simp [send]
def receipt (exact posted : Bool) : Bool := exact && posted
theorem unknown (e : Bool) : receipt e false = false := by simp [receipt]
theorem foreign (p : Bool) : receipt false p = false := by simp [receipt]
#print axioms unavailable
#print axioms stale
#print axioms mismatched
#print axioms revoked
#print axioms replay
#print axioms unknown
#print axioms foreign
end PublicationSend
