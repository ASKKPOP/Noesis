import Verification.Indoor

namespace StationNavigation
open Indoor

variable (edge : Nat → Nat → Prop) (weight : Nat → Nat → Nat)

def cost : List Nat → Nat
  | a :: b :: rest => weight a b + cost (b :: rest)
  | _ => 0

-- Shortest-distance certificate for one destination. Relaxation gives the
-- inequality on every edge, and the chosen predecessor edges attain equality.
def tight (label : Nat → Nat) : List Nat → Prop
  | a :: b :: rest => label a = weight a b + label b ∧ tight label (b :: rest)
  | _ => True

variable (label : Nat → Nat)

-- P-STATION-01
theorem lowerBound (relaxed : ∀ a b, edge a b → label a ≤ weight a b + label b)
    (a d : Nat) (rest : List Nat) (valid : walk edge d (a :: rest)) :
    label a ≤ cost weight (a :: rest) + label d := by
  induction rest generalizing a with
  | nil => simp [walk] at valid; simp [cost, valid]
  | cons b rest ih =>
    rw [walk] at valid
    rw [cost, Nat.add_assoc]
    exact Nat.le_trans (relaxed a b valid.1) (Nat.add_le_add_left (ih b valid.2) _)

-- P-STATION-01
theorem exactCost (a d : Nat) (rest : List Nat) (valid : walk edge d (a :: rest))
    (chosen : tight weight label (a :: rest)) :
    label a = cost weight (a :: rest) + label d := by
  induction rest generalizing a with
  | nil => simp [walk] at valid; simp [cost, valid]
  | cons b rest ih =>
    rw [walk] at valid
    rw [tight] at chosen
    rw [chosen.1, ih b valid.2 chosen.2, cost, Nat.add_assoc]

variable (route : Router)

-- P-STATION-01 Compare a selected route with every walk from the current node.
theorem shortestPreview (a d : Nat) (old selected : List Nat) (running : Bool)
    (found : route a d = some (a :: selected))
    (valid : walk edge d (a :: selected))
    (chosen : tight weight label (a :: selected))
    (relaxed : ∀ x y, edge x y → label x ≤ weight x y + label y) :
    let next := step route ⟨a :: old, running⟩ (.select d)
    next.path.head? = some a ∧ walk edge d next.path ∧ next.running = false ∧
      ∀ other, walk edge d (a :: other) → cost weight next.path ≤ cost weight (a :: other) := by
  simp only [step, List.head?_cons, Option.bind, found]
  refine ⟨trivial, valid, trivial, ?_⟩
  intro other ok
  have bound := lowerBound edge weight label relaxed a d other ok
  rw [exactCost edge weight label a d selected valid chosen] at bound
  exact Nat.le_of_add_le_add_right bound

-- P-STATION-01
theorem unavailable (a d : Nat) (rest : List Nat) (running : Bool)
    (missing : route a d = none) :
    step route ⟨a :: rest, running⟩ (.select d) = ⟨a :: rest, running⟩ :=
  Indoor.unknown route a d rest running missing

def start (available : Nat → Bool) (s : State) (id : Nat) : State :=
  if available id then ⟨[id], false⟩ else s

-- P-STATION-02
theorem reset (available : Nat → Bool) (s : State) (id : Nat) :
    let next := start available s id
    (available id = false → next = s) ∧
    (available id = true → next = ⟨[id], false⟩ ∧ step route next .play = next) := by
  cases h : available id <;> simp [start, h, step]

-- P-STATION-02
theorem playback (a b d : Nat) (rest : List Nat) (running : Bool)
    (connected : walk edge d (a :: b :: rest)) :
    let s : State := ⟨a :: b :: rest, running⟩
    let next := step route (step route s .play) .tick
    step route (step route s .pause) .tick = ⟨s.path, false⟩ ∧
    edge a b ∧ next.path = b :: rest ∧ walk edge d next.path ∧
      (next.running = false ↔ rest = []) := by
  cases rest <;> simp [step, walk] at connected ⊢ <;> exact connected

-- P-STATION-03 A detour through a leaf would increase the distance.
theorem noDoorTransit (door : Nat → Prop)
    (symmetric : ∀ x y, edge x y → edge y x)
    (leaf : ∀ x y z, door x → edge x y → edge x z → y = z)
    (a b c d : Nat) (rest : List Nat)
    (valid : walk edge d (a :: b :: c :: rest))
    (positive : ∀ x y, edge x y → 0 < weight x y)
    (chosen : tight weight label (a :: b :: c :: rest)) : ¬ door b := by
  rw [walk, walk] at valid
  intro room
  have back := leaf b a c room (symmetric a b valid.1) valid.2.1
  subst c
  rw [tight, tight] at chosen
  have := positive a b valid.1
  omega

-- P-STATION-03 The accessible component is closed under edges. This rules
-- out even a multi-edge path to a closed, unpublished or isolated room.
theorem inaccessible (accessible : Nat → Prop)
    (closed : ∀ x y, accessible x → edge x y → accessible y)
    (a d : Nat) (rest : List Nat) (origin : accessible a) (hidden : ¬ accessible d) :
    ¬ walk edge d (a :: rest) := by
  induction rest generalizing a with
  | nil => simp [walk]; intro h; exact hidden (h ▸ origin)
  | cons b rest ih =>
    rw [walk]
    exact fun h => ih b (closed a b origin h.1) h.2

#print axioms lowerBound
#print axioms exactCost
#print axioms shortestPreview
#print axioms unavailable
#print axioms reset
#print axioms playback
#print axioms noDoorTransit
#print axioms inaccessible
end StationNavigation
