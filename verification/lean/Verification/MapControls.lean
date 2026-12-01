/-
Model of viz-rs/src/camera_input.rs. Zoom is modelled on the log scale: one wheel event moves the
zoom level by its clamped step (a notch at most ±1 level = 8 %), so zoom factors multiply as levels add.
Pan is modelled over integer vectors: the offset is −dx·R + dy·U for the camera's screen-right R and
screen-up U.
P-MAPCTL-01: a notch moves at most one level, and the same scroll back returns to the same level.
P-MAPCTL-02: if R and U are both across the view direction D, the offset never moves toward D, and it
scales with the drag. (That R, U ⟂ D for every azimuth and elevation is trigonometry, checked by the
property tests.) Nothing is bounded.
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
end MapControls

#print axioms MapControls.notch_small
#print axioms MapControls.notch_back
#print axioms MapControls.notch_in
#print axioms MapControls.dot_comb
#print axioms MapControls.pan_sideways
#print axioms MapControls.pan_scales
