namespace ActivityWeighting

-- P-ACTWEIGHT-01: normalized fixed-point scores are bounded.
def score (g e u m a c : Int) : Int := 35*g + 25*e + 20*u + 10*m + 10*a - 10*c

theorem score_bounds (g e u m a c : Int)
    (hg : 0 ≤ g ∧ g ≤ 10000) (he : 0 ≤ e ∧ e ≤ 10000)
    (hu : 0 ≤ u ∧ u ≤ 10000) (hm : 0 ≤ m ∧ m ≤ 10000)
    (ha : 0 ≤ a ∧ a ≤ 10000) (hc : 0 ≤ c ∧ c ≤ 10000) :
    -100000 ≤ score g e u m a c ∧ score g e u m a c ≤ 1000000 := by
  unfold score
  omega

def eligible (paused busy auth dependencies cooldown commitments expired funded known probe : Bool)
    (points : Int) : Bool :=
  !paused && !busy && auth && dependencies && cooldown && commitments && !expired && funded && (known || probe) && (points > 0)

theorem hard_gates (paused busy auth dependencies cooldown commitments expired funded known probe : Bool)
    (points : Int) (h : eligible paused busy auth dependencies cooldown commitments expired funded known probe points = true) :
    paused = false ∧ busy = false ∧ auth = true ∧ dependencies = true ∧ cooldown = true ∧ commitments = true ∧ expired = false ∧ funded = true ∧ (known = true ∨ probe = true) ∧ points > 0 := by
  simpa [eligible, and_assoc] using h

structure Plan where
  id : Nat
  points : Int
  age : Nat

def older (a b : Plan) : Bool := a.age > b.age || (a.age == b.age && a.id < b.id)
def better (reserved : Bool) (a b : Plan) : Bool :=
  if reserved then older a b else a.points > b.points || (a.points == b.points && older a b)
def choosePair (reserved : Bool) (a b : Plan) : Plan := if better reserved a b then a else b

-- P-ACTWEIGHT-02: reserved turn ignores score magnitude and uses age then ID.
theorem tenth_oldest (a b : Plan) (h : a.age > b.age) : choosePair true a b = a := by
  simp [choosePair, better, older, h]
theorem stable_tie (reserved : Bool) (a b : Plan) (hAge : a.age = b.age) (hPoints : a.points = b.points) (hId : a.id < b.id) : choosePair reserved a b = a := by
  cases reserved <;> simp [choosePair, better, older, hAge, hPoints, hId]
theorem ordinary_score (a b : Plan) (h : a.points > b.points) : choosePair false a b = a := by
  simp [choosePair, better, h]

-- P-ACTWEIGHT-03: identical source insertion is idempotent; ambiguity or no
-- precision cannot supply a known support value.
def record (existing new : Option (Nat × Nat)) : Option (Nat × Nat) :=
  if existing = none then new else if existing = new then existing else none

def support (conflict : Bool) (numerator denominator : Nat) : Option Nat :=
  if conflict || denominator == 0 then none else some (numerator / denominator)

theorem duplicate_source (v : Nat × Nat) : record (some v) (some v) = some v := by
  simp [record]
theorem contradictory_source (v w : Nat × Nat) (h : v ≠ w) : record (some v) (some w) = none := by
  simp [record, h]
theorem unknown_evidence (conflict : Bool) (num den : Nat) (h : conflict = true ∨ den = 0) : support conflict num den = none := by
  rcases h with h | h <;> simp [support, h]

-- P-ACTWEIGHT-04: move by ceil(distance / 10), including the last step.
def step (distance : Nat) : Nat := (distance + 9) / 10
def toward (old target : Nat) : Nat := if old < target then old + step (target-old) else old-step (old-target)

theorem step_bounded (d : Nat) : step d ≤ d := by
  unfold step
  omega

theorem toward_bounded (old target : Nat) (hOld : old ≤ 10000) (hTarget : target ≤ 10000) : toward old target ≤ 10000 := by
  unfold toward
  split
  · have h := step_bounded (target-old)
    omega
  · omega

theorem decay_toward_neutral (old : Nat) :
    (old ≤ 5000 → old ≤ toward old 5000 ∧ toward old 5000 ≤ 5000) ∧
    (5000 ≤ old → 5000 ≤ toward old 5000 ∧ toward old 5000 ≤ old) := by
  unfold toward
  split
  · have h := step_bounded (5000-old)
    omega
  · have h := step_bounded (old-5000)
    omega

def applyReceipt (alreadySeen verified : Bool) (old target : Nat) : Nat :=
  if alreadySeen || !verified then old else toward old target

theorem duplicate_receipt (verified : Bool) (old target : Nat) : applyReceipt true verified old target = old := by
  rfl

theorem missing_receipt (seen : Bool) (old target : Nat) : applyReceipt seen false old target = old := by
  cases seen <;> rfl

end ActivityWeighting

#print axioms ActivityWeighting.score_bounds
#print axioms ActivityWeighting.hard_gates
#print axioms ActivityWeighting.tenth_oldest
#print axioms ActivityWeighting.stable_tie
#print axioms ActivityWeighting.ordinary_score
#print axioms ActivityWeighting.duplicate_source
#print axioms ActivityWeighting.contradictory_source
#print axioms ActivityWeighting.unknown_evidence
#print axioms ActivityWeighting.toward_bounded
#print axioms ActivityWeighting.decay_toward_neutral
#print axioms ActivityWeighting.duplicate_receipt
#print axioms ActivityWeighting.missing_receipt
