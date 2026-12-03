/-
Model of viz-rs/src/camera_input.rs. Zoom is modelled on the log scale: one wheel event moves the
zoom level by its clamped step (a notch at most ±1 level = 8 %), so zoom factors multiply as levels add.
Pan is modelled over integer vectors: the offset is −dx·R + dy·U for the camera's screen-right R and
screen-up U.
P-MAPCTL-01: a notch moves at most one level, and the same scroll back returns to the same level.
P-MAPCTL-02: if R and U are both across the view direction D, the offset never moves toward D, and it
scales with the drag. (That R, U ⟂ D for every azimuth and elevation is trigonometry, checked by the
property tests.) Nothing is bounded.
P-MAPCTL-03 (dashboard map-pan.ts `panDrag`): an arrow is one step of 40 px along one axis, its own way;
opposite arrows cancel; any sequence of arrows pans as its net drag does (pan is additive), so the map
ends where the counts of ←/→ and ↑/↓ put it.
P-MAPCTL-04 (map-pan.ts `stepsAfter`, Delay 350 ms, Repeat 70 ms): holding gives one step at the press,
never fewer as time goes on, and one more per Repeat after the Delay. The timer behaviour itself is
verification/tla/MapPanHold.tla.
-/
namespace MapControls

def clampStep (y : Int) : Int := max (-1) (min 1 y)
/-- Zoom level change for a wheel notch of size y (y > 0 = in = closer). -/
def notch (y : Int) : Int := - clampStep y

theorem notch_small (y : Int) : -1 ≤ notch y ∧ notch y ≤ 1 := by
  unfold notch clampStep; omega

theorem notch_back (y : Int) : notch y + notch (-y) = 0 := by
  unfold notch clampStep; omega

theorem notch_in (y : Int) (h : 0 < y) : notch y < 0 := by
  unfold notch clampStep; omega

structure V where
  x : Int
  y : Int
  z : Int

def dot (a b : V) : Int := a.x * b.x + a.y * b.y + a.z * b.z
def comb (a : Int) (r : V) (b : Int) (u : V) : V := ⟨a * r.x + b * u.x, a * r.y + b * u.y, a * r.z + b * u.z⟩
def pan (r u : V) (dx dy : Int) : V := comb (-dx) r dy u

theorem dot_comb (a b : Int) (r u d : V) : dot (comb a r b u) d = a * dot r d + b * dot u d := by
  simp only [dot, comb, Int.add_mul, Int.mul_assoc, Int.mul_add]; omega

/-- P-MAPCTL-02: the pan never moves toward or away from the camera. -/
theorem pan_sideways (r u d : V) (dx dy : Int) (hr : dot r d = 0) (hu : dot u d = 0) :
    dot (pan r u dx dy) d = 0 := by
  unfold pan; rw [dot_comb, hr, hu]; simp

/-- …and it scales with the drag: twice the drag, twice the offset. -/
theorem pan_scales (r u : V) (dx dy k : Int) :
    pan r u (k * dx) (k * dy) = ⟨k * (pan r u dx dy).x, k * (pan r u dx dy).y, k * (pan r u dx dy).z⟩ := by
  simp only [pan, comb, V.mk.injEq]
  refine ⟨?_, ?_, ?_⟩ <;> simp only [Int.mul_add, Int.neg_mul, Int.mul_neg, Int.mul_assoc, Int.mul_left_comm]

-- P-MAPCTL-03 -------------------------------------------------------------------------------------------

inductive Dir where
  | left | right | up | down
deriving DecidableEq

def step : Int := 40

/-- The drag (dx, dy; y down) one arrow stands for: the world follows the drag. -/
def drag : Dir → Int × Int
  | .left => (step, 0)
  | .right => (-step, 0)
  | .up => (0, step)
  | .down => (0, -step)

def opp : Dir → Dir
  | .left => .right
  | .right => .left
  | .up => .down
  | .down => .up

theorem drag_one_axis (d : Dir) : (drag d).1 = 0 ∨ (drag d).2 = 0 := by
  cases d <;> simp [drag]

theorem drag_one_step (d : Dir) : (drag d).1.natAbs + (drag d).2.natAbs = 40 := by
  cases d <;> simp [drag, step]

theorem drag_opp_cancels (d : Dir) : (drag d).1 + (drag (opp d)).1 = 0 ∧ (drag d).2 + (drag (opp d)).2 = 0 := by
  cases d <;> simp [drag, opp, step]

/-- The net drag of a sequence of arrows. -/
def net : List Dir → Int × Int
  | [] => (0, 0)
  | d :: ds => ((drag d).1 + (net ds).1, (drag d).2 + (net ds).2)

def count (d : Dir) : List Dir → Int
  | [] => 0
  | e :: es => (if e = d then 1 else 0) + count d es

theorem net_counts (ds : List Dir) :
    net ds = (step * (count .left ds - count .right ds), step * (count .up ds - count .down ds)) := by
  induction ds with
  | nil => simp [net, count]
  | cons d ds ih =>
    cases d <;> simp only [net, count, ih, drag, step, Prod.mk.injEq] <;> simp <;> omega

def vadd (a b : V) : V := ⟨a.x + b.x, a.y + b.y, a.z + b.z⟩

/-- Pan is additive: two drags in a row move the view as their sum does. -/
theorem pan_add (r u : V) (dx1 dy1 dx2 dy2 : Int) :
    pan r u (dx1 + dx2) (dy1 + dy2) = vadd (pan r u dx1 dy1) (pan r u dx2 dy2) := by
  simp only [pan, comb, vadd, V.mk.injEq]
  refine ⟨?_, ?_, ?_⟩ <;> simp only [Int.neg_add, Int.add_mul] <;> omega

/-- The view after a sequence of arrows, one step at a time. -/
def panAll (r u : V) : List Dir → V
  | [] => ⟨0, 0, 0⟩
  | d :: ds => vadd (pan r u (drag d).1 (drag d).2) (panAll r u ds)

/-- P-MAPCTL-03: a sequence of arrows ends where its net drag puts it (so ← then → comes back). -/
theorem panAll_net (r u : V) (ds : List Dir) : panAll r u ds = pan r u (net ds).1 (net ds).2 := by
  induction ds with
  | nil => simp only [panAll, net, pan, comb, V.mk.injEq]; omega
  | cons d ds ih => rw [panAll, ih, net, pan_add]

-- P-MAPCTL-04 -------------------------------------------------------------------------------------------

def delay : Nat := 350
def rep : Nat := 70

/-- Steps after holding an arrow for t ms (the press is the first). -/
def stepsAfter (t : Nat) : Nat := if t < delay then 1 else 2 + (t - delay) / rep

theorem steps_at_press : stepsAfter 0 = 1 := by decide

theorem steps_pos (t : Nat) : 1 ≤ stepsAfter t := by
  simp only [stepsAfter, delay, rep]; split <;> omega

theorem steps_mono (a b : Nat) (h : a ≤ b) : stepsAfter a ≤ stepsAfter b := by
  simp only [stepsAfter, delay, rep]; split <;> split <;> omega

/-- One more step each Repeat once the Delay has passed. -/
theorem steps_repeat (t : Nat) (h : delay ≤ t) : stepsAfter (t + rep) = stepsAfter t + 1 := by
  simp only [stepsAfter, delay, rep] at *; split <;> split <;> omega

end MapControls

#print axioms MapControls.notch_small
#print axioms MapControls.notch_back
#print axioms MapControls.notch_in
#print axioms MapControls.dot_comb
#print axioms MapControls.pan_sideways
#print axioms MapControls.pan_scales
#print axioms MapControls.drag_one_axis
#print axioms MapControls.drag_one_step
#print axioms MapControls.drag_opp_cancels
#print axioms MapControls.net_counts
#print axioms MapControls.pan_add
#print axioms MapControls.panAll_net
#print axioms MapControls.steps_at_press
#print axioms MapControls.steps_pos
#print axioms MapControls.steps_mono
#print axioms MapControls.steps_repeat
