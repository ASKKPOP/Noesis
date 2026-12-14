namespace Indoor

structure State where
  path : List Nat
  running : Bool

inductive Event where
  | select (destination : Nat)
  | play | pause | tick

abbrev Router := Nat → Nat → Option (List Nat)

def step (route : Router) (s : State) : Event → State
  | .select d =>
    match s.path.head?.bind (fun a => route a d) with
    | some p => ⟨p, false⟩
    | none => s
  | .play => { s with running := decide (1 < s.path.length) }
  | .pause => { s with running := false }
  | .tick =>
    if s.running then ⟨s.path.tail, decide (2 < s.path.length)⟩ else s

variable (edge : Nat → Nat → Prop) (route : Router)

def walk (dest : Nat) : List Nat → Prop
  | [] => False
  | [a] => a = dest
  | a :: b :: rest => edge a b ∧ walk dest (b :: rest)

-- P-INDOOR-01 The router supplies connected paths. Selection previews one without moving.
theorem preview (a d : Nat) (rest p : List Nat) (running : Bool)
    (found : route a d = some p)
    (valid : ∀ x y q, route x y = some q → q.head? = some x ∧ walk edge y q) :
    let next := step route ⟨a :: rest, running⟩ (.select d)
    next.path.head? = some a ∧ walk edge d next.path ∧ next.running = false := by
  simpa [step, found] using valid a d p found

-- P-INDOOR-01
theorem unknown (a d : Nat) (rest : List Nat) (running : Bool) (missing : route a d = none) :
    step route ⟨a :: rest, running⟩ (.select d) = ⟨a :: rest, running⟩ := by
  simp [step, missing]

-- P-INDOOR-02 A tick follows one edge and keeps the same destination, stopping on arrival.
theorem advance (a b d : Nat) (rest : List Nat) (connected : walk edge d (a :: b :: rest)) :
    let next := step route ⟨a :: b :: rest, true⟩ .tick
    edge a b ∧ next.path = b :: rest ∧ walk edge d next.path ∧
      (next.running = false ↔ rest = []) := by
  cases rest <;> simp [step, walk] at connected ⊢ <;> exact connected

-- P-INDOOR-02
theorem paused (p : List Nat) : step route ⟨p, false⟩ .tick = ⟨p, false⟩ := by
  simp [step]

-- P-INDOOR-02 Play cannot restart a completed walk.
theorem arrived (a : Nat) : step route ⟨[a], false⟩ .play = ⟨[a], false⟩ := by
  simp [step]

#print axioms preview
#print axioms unknown
#print axioms advance
#print axioms paused
#print axioms arrived
end Indoor
