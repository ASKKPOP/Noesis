namespace H4RuntimeDelivery

-- P-H4DELIVERY-01: exact authenticated recipient, purpose and metadata, bounded delivery.
def deliver (joined recipient purpose scope fresh revision : Bool) : Bool :=
  joined && recipient && purpose && scope && fresh && revision

theorem acceptedExact (j r p s f v : Bool) (h : deliver j r p s f v = true) :
    j = true ∧ r = true ∧ p = true ∧ s = true ∧ f = true ∧ v = true := by
  simpa [deliver, Bool.and_assoc] using h

-- P-H4DELIVERY-02: transaction commits effect and receipt atomically; ACK only reconciles.
structure State where
  applied : Bool
  pending : Bool
  completed : Bool
deriving DecidableEq

def valid (s : State) : Prop :=
  s.applied = (s.pending || s.completed) ∧ ¬ (s.pending = true ∧ s.completed = true)

def mutate (s : State) (authorized : Bool) : State :=
  if authorized && !s.applied then ⟨true,true,false⟩ else s

def ack (s : State) (exact : Bool) : State :=
  if s.pending && exact then ⟨s.applied,false,true⟩ else s

theorem mutationPreserves (s : State) (a : Bool) (h : valid s) : valid (mutate s a) := by
  cases s with
  | mk applied pending completed =>
    cases applied <;> cases pending <;> cases completed <;> cases a <;> simp_all [valid, mutate]

theorem ackPreserves (s : State) (e : Bool) (h : valid s) : valid (ack s e) := by
  cases s with
  | mk applied pending completed =>
    cases applied <;> cases pending <;> cases completed <;> cases e <;> simp_all [valid, ack]

theorem mutationReplay (s : State) (a : Bool) : mutate (mutate s a) a = mutate s a := by
  cases s with
  | mk applied pending completed =>
    cases applied <;> cases pending <;> cases completed <;> cases a <;> rfl

theorem ackNeverMutates (s : State) (e : Bool) : (ack s e).applied = s.applied := by
  cases s with
  | mk applied pending completed =>
    cases applied <;> cases pending <;> cases completed <;> cases e <;> rfl

end H4RuntimeDelivery
