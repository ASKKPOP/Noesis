namespace Progress

-- P-ACTCARD-01
def review (current other tested approved pending allowed evidence : Bool) :=
  current && other && tested && approved && pending && allowed && evidence

theorem independent (c o t a p r e : Bool) :
    review c o t a p r e = true ↔
    c = true ∧ o = true ∧ t = true ∧ a = true ∧ p = true ∧ r = true ∧ e = true := by
  simp [review, and_assoc]

-- P-HABITAT-01
def setup (active disabled owned free optIn buy claimed : Bool) :=
  active && !disabled && !claimed && ((owned && free) || (!owned && optIn && buy))

theorem ownOrGranted (a d o f g b c : Bool) :
    setup a d o f g b c = true ↔
    a = true ∧ d = false ∧ c = false ∧
      ((o = true ∧ f = true) ∨ (o = false ∧ g = true ∧ b = true)) := by
  simp [setup, and_assoc]

-- P-HABITAT-02
def offer (active enabled sharing reciprocal present ack : Bool) :=
  active && enabled && sharing && reciprocal && present && ack

theorem mutualVisit (a e s m p g : Bool) :
    offer a e s m p g = true ↔
    a = true ∧ e = true ∧ s = true ∧ m = true ∧ p = true ∧ g = true := by
  simp [offer, and_assoc]

-- P-NEWREAD-01
def reserve (allowed terminal ready : Bool) (now due : Nat) :=
  allowed && terminal && ready && decide (due ≤ now)

theorem singleSlot (a t r : Bool) (now due next : Nat) (later : now < next) :
    (reserve a t r now due = true ↔ a = true ∧ t = true ∧ r = true ∧ due ≤ now) ∧
    reserve a t r now next = false := by
  simp [reserve, and_assoc, Nat.not_le.mpr later]

-- P-ACTPLAN-01
def revise (current builder waiting unstarted survey provenance evidence : Bool) :=
  current && builder && waiting && unstarted && survey && provenance && evidence

theorem builderOnly (c b w u s p e : Bool) :
    revise c b w u s p e = true ↔
    c = true ∧ b = true ∧ w = true ∧ u = true ∧ s = true ∧ p = true ∧ e = true := by
  simp [revise, and_assoc]

-- P-ACTPLAN-02
def put (current ours evidence : Bool) (old fresh : Nat) :=
  if current && ours && evidence && decide (old ≠ fresh) then fresh else old

theorem contentOnly (c o e : Bool) (x y : Nat) :
    put c o e x y ≠ x ↔ c = true ∧ o = true ∧ e = true ∧ x ≠ y := by
  by_cases h : x = y
  · subst y
    simp [put]
  · simp [put, h, Ne.symm h, and_assoc]

-- P-ACTNOTE-01
def draft (current idle : Bool) (recent : Nat) :=
  current && idle && decide (recent < 2)

theorem capped (c i : Bool) (n : Nat) (allowed : draft c i n = true) :
    c = true ∧ i = true ∧ n + 1 ≤ 2 := by
  simp [draft, and_assoc] at allowed
  exact ⟨allowed.1, allowed.2.1, allowed.2.2⟩

#print axioms independent
#print axioms ownOrGranted
#print axioms mutualVisit
#print axioms singleSlot
#print axioms builderOnly
#print axioms contentOnly
#print axioms capped
end Progress
