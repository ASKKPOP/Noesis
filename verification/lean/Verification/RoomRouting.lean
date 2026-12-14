import Verification.StationNavigation

namespace RoomRouting
open Indoor StationNavigation

-- Row-major cells. Movement is one grid interval on exactly one axis.
def cardinal (cols a b : Nat) : Prop :=
  (a / cols = b / cols ∧ (a + 1 = b ∨ b + 1 = a)) ∨
    (a + cols = b ∨ b + cols = a)

def edge (cols : Nat) (free : Nat → Prop) (a b : Nat) :=
  free a ∧ free b ∧ cardinal cols a b

def straight (cols : Nat) : List Nat → Prop
  | a :: b :: rest => cardinal cols a b ∧ straight cols (b :: rest)
  | _ => True

variable (cols : Nat) (free : Nat → Prop)

-- P-ROOM-01 Every step in a reconstructed path is cardinal and clear.
theorem safeSteps (a d : Nat) (rest : List Nat) (start : free a)
    (valid : walk (edge cols free) d (a :: rest)) :
    (∀ x ∈ a :: rest, free x) ∧ straight cols (a :: rest) := by
  induction rest generalizing a with
  | nil => simp [straight, start]
  | cons b rest ih =>
    rw [walk] at valid
    obtain ⟨clear, steps⟩ := ih b valid.1.2.1 valid.2
    exact ⟨by simpa using And.intro start clear, by rw [straight]; exact ⟨valid.1.2.2, steps⟩⟩

-- P-ROOM-01 Compare any two walks using a shortest-distance certificate.
theorem optimal (weight : Nat → Nat → Nat) (label : Nat → Nat)
    (relaxed : ∀ x y, edge cols free x y → label x ≤ weight x y + label y)
    (a d : Nat) (path other : List Nat)
    (valid : walk (edge cols free) d (a :: path))
    (chosen : tight weight label (a :: path))
    (competitor : walk (edge cols free) d (a :: other)) :
    cost weight (a :: path) ≤ cost weight (a :: other) := by
  have bound := lowerBound _ weight label relaxed a d other competitor
  rw [exactCost _ weight label a d path valid chosen] at bound
  exact Nat.le_of_add_le_add_right bound

-- P-ROOM-01 A closed reachable component excludes disconnected targets.
theorem disconnected (component : Nat → Prop)
    (closed : ∀ a b, component a → edge cols free a b → component b)
    (a d : Nat) (rest : List Nat) (start : component a) (outside : ¬ component d) :
    ¬ walk (edge cols free) d (a :: rest) :=
  inaccessible _ component closed a d rest start outside

-- P-ROOM-02 Projected separations and summed radii on the two cell and
-- two rotated item axes, measured in integer units after tolerance.
def blocked (solid : Bool) (sep radius : Fin 4 → Nat) : Prop :=
  solid ∧ ∀ axis, sep axis < radius axis

theorem clearSolid (sep radius : Fin 4 → Nat) (clear : ¬ blocked true sep radius) :
    ∃ axis, radius axis ≤ sep axis := by
  simpa [blocked] using clear

-- P-ROOM-02
theorem overlay (sep radius : Fin 4 → Nat) : ¬ blocked false sep radius := by
  simp [blocked]

def cells (tenths : Nat) := min 512 (max 1 ((tenths + 2) / 3))

-- P-ROOM-02
theorem rasterBound (x y i j : Nat) (row : i < cells y) (col : j < cells x) :
    i * cells x + j < 512 * 512 := by
  have bound := Nat.mul_le_mul (show i ≤ 511 by unfold cells at row; omega)
    (show cells x ≤ 512 by unfold cells; omega)
  unfold cells at col bound ⊢
  omega

-- P-ROOM-02 Snapping chooses a minimum from the filtered candidates.
theorem snapOpen (candidates : List Nat) (available : Nat → Bool)
    (dist : Nat → Nat) (cell : Nat)
    (chosen : cell ∈ candidates.filter available)
    (nearest : ∀ x ∈ candidates.filter available, dist cell ≤ dist x) :
    available cell ∧ ∀ x ∈ candidates, available x → dist cell ≤ dist x := by
  exact ⟨(List.mem_filter.mp chosen).2, fun x h a => nearest x (List.mem_filter.mpr ⟨h,a⟩)⟩

structure Walk where
  distance : Nat
  metres : Nat
  running : Bool

inductive Action where
  | select (n : Nat) | play | pause | tick (n : Nat) | clear | invalid

def roomWalk (s : Walk) : Action → Walk
  | .select n => ⟨0, n, false⟩
  | .clear => ⟨0, 0, false⟩
  | .play => { s with running := decide (s.distance < s.metres) }
  | .pause => { s with running := false }
  | .invalid => s
  | .tick n =>
    if s.running && n > 0 then
      let d := min s.metres (s.distance + n)
      ⟨d, s.metres, decide (d < s.metres)⟩
    else s

def validWalk (s : Walk) := s.distance ≤ s.metres ∧ (s.running → s.distance < s.metres)

-- P-ROOM-03
theorem bounded (s : Walk) (e : Action) (ok : validWalk s) : validWalk (roomWalk s e) := by
  cases e <;> simp [validWalk, roomWalk] at ok ⊢ <;> try omega
  · split <;> simp_all <;> omega
  · exact ok

-- P-ROOM-03
theorem tickProgress (s : Walk) (n : Nat) (go : s.running) (ok : validWalk s) (pos : n > 0) :
    let next := roomWalk s (.tick n)
    s.distance < next.distance ∧ (next.running = false ↔ s.metres ≤ s.distance + n) := by
  simp [validWalk, roomWalk, go, pos] at ok ⊢
  omega

-- P-ROOM-03
theorem pauseStops (s : Walk) (n : Nat) :
    roomWalk (roomWalk s .pause) (.tick n) = roomWalk s .pause := by
  simp [roomWalk]

#print axioms safeSteps
#print axioms optimal
#print axioms disconnected
#print axioms clearSolid
#print axioms overlay
#print axioms rasterBound
#print axioms snapOpen
#print axioms bounded
#print axioms tickProgress
#print axioms pauseStops
end RoomRouting
