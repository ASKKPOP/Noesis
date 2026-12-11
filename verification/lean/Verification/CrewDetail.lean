/-
Model of `parseDetails` in `dashboard/src/components/worldmap/crew-detail.ts`: the structure detail of
the crew-built Grid as the crew's viewer reads it — the first 800 parts of a file, and of those only
the parts that are well formed (a known kind, three sizes); every other part is dropped, never an
error. Nothing is bounded: any parts, any validity test. Where a part is placed (its frame on the
hull) needs trigonometry and is checked by the property tests and the TS = Rust parity only.
-/

namespace CrewDetail

variable {α : Type}

/-- `parseDetails` on one file's parts. -/
def parseParts (cap : Nat) (valid : α → Bool) (xs : List α) : List α := (xs.take cap).filter valid

/-- P-CREWDETAIL-01: at most `cap` (800) parts are read from a file. -/
theorem parts_capped (cap : Nat) (valid : α → Bool) (xs : List α) : (parseParts cap valid xs).length ≤ cap :=
  Nat.le_trans (List.length_filter_le _ _) (List.length_take_le cap xs)

/-- P-CREWDETAIL-01: every part read is well formed. -/
theorem parts_valid (cap : Nat) (valid : α → Bool) (xs : List α) : ∀ y ∈ parseParts cap valid xs, valid y = true :=
  fun _ hy => (List.mem_filter.mp hy).2

/-- P-CREWDETAIL-01: a well-formed part among the first `cap` is read (none is lost). -/
theorem parts_kept (cap : Nat) (valid : α → Bool) (xs : List α) (y : α) (hy : y ∈ xs.take cap) (hv : valid y = true) :
    y ∈ parseParts cap valid xs :=
  List.mem_filter.mpr ⟨hy, hv⟩

/-- P-CREWDETAIL-01: the parts read keep the file's order. -/
theorem parts_in_order (cap : Nat) (valid : α → Bool) (xs : List α) : List.Sublist (parseParts cap valid xs) xs :=
  (List.filter_sublist _).trans (List.take_sublist cap xs)

/-! P-CREWDETAIL-02: every kind the crew publishes is drawn. Model: the kinds as a finite type, the view's
list of kinds it draws (`DETAIL_KINDS` in crew-detail.ts = `KINDS` in crew_detail.rs), and the fewest pieces
each kind's builder draws whatever its sizes (counted from the builders; the property tests on the code check
that every generated part reaches its minimum: dashboard/test/crew-detail.property.test.ts,
viz-rs/src/crew_detail.rs `props`). -/

/-- The 26 hull part kinds the crew publishes (builder packages/model/src/detail.ts, 2026-12-07). -/
inductive Kind
  | hull_rib | plating_band | window_row | antenna | sensor_dish | radiator_fin | docking_port | thruster
  | truss | beacon | conduit | hatch | vent_grille | edge_light | status_light | gyro_housing
  | address_plate | hull_camera | grapple_fixture | robot_rail
  | star_tracker | laser_link | power_coupling | manipulator_arm | propellant_tank | coolant_pump
  deriving DecidableEq, Repr

open Kind in
/-- Every kind the crew publishes. -/
def crewKinds : List Kind :=
  [hull_rib, plating_band, window_row, antenna, sensor_dish, radiator_fin, docking_port, thruster, truss, beacon,
   conduit, hatch, vent_grille, edge_light, status_light, gyro_housing, address_plate, hull_camera,
   grapple_fixture, robot_rail, star_tracker, laser_link, power_coupling,
   manipulator_arm, propellant_tank, coolant_pump]

open Kind in
/-- The kinds the station view draws. -/
def drawnKinds : List Kind :=
  [hull_rib, plating_band, window_row, antenna, sensor_dish, radiator_fin, docking_port, thruster, truss, beacon,
   conduit, hatch, vent_grille, edge_light, status_light, gyro_housing, address_plate, hull_camera,
   grapple_fixture, robot_rail, star_tracker, laser_link, power_coupling,
   manipulator_arm, propellant_tank, coolant_pump]

/-- The fewest pieces a kind's builder draws, whatever its sizes. -/
def minPieces : Kind → Nat
  | .hull_rib => 2 | .plating_band => 1 | .window_row => 2 | .antenna => 6 | .sensor_dish => 5
  | .radiator_fin => 4 | .docking_port => 5 | .thruster => 5 | .truss => 9 | .beacon => 2
  | .conduit => 3 | .hatch => 6 | .vent_grille => 6 | .edge_light => 2 | .status_light => 2
  | .gyro_housing => 7 | .address_plate => 4 | .hull_camera => 4 | .grapple_fixture => 7 | .robot_rail => 4
  | .star_tracker => 4 | .laser_link => 6 | .power_coupling => 5
  | .manipulator_arm => 6 | .propellant_tank => 8 | .coolant_pump => 7

/-- P-CREWDETAIL-02: the view draws every kind the crew publishes. -/
theorem crew_kinds_drawn : ∀ k ∈ crewKinds, k ∈ drawnKinds := by decide

/-- P-CREWDETAIL-02: no kind is drawn with nothing. -/
theorem every_kind_has_pieces (k : Kind) : 0 < minPieces k := by cases k <;> decide

/-- P-CREWDETAIL-02: a part the view reads (its kind is drawn) is drawn with at least one piece. -/
theorem read_part_drawn (k : Kind) (_h : k ∈ crewKinds) : 1 ≤ minPieces k := every_kind_has_pieces k

/-! P-CREWDETAIL-03: space thermal radiator blade spacing. In vacuum, heat leaves only by infrared
radiation, so parallel radiator blades must be separated by at least 1.5× blade height (and ≥ 6 m)
to keep an unobstructed view factor to deep space. Modelled over Nat in decimetres (or any scaled
positive unit) where `pitch = max ((3 * h + 1) / 2) 6` and `blades = max 1 (b / pitch)`. -/

/-- Minimum centre-to-centre blade pitch for blade height `h`: at least ⌈1.5·h⌉ and at least 6. -/
def radiatorPitch (h : Nat) : Nat := max ((3 * h + 1) / 2) 6

/-- Number of unfolded radiator wing blades across width `b` for blade height `h`. -/
def radiatorBlades (b h : Nat) : Nat := max 1 (b / radiatorPitch h)

/-- P-CREWDETAIL-03: every radiator has at least one unfolded wing blade. -/
theorem radiator_blades_pos (b h : Nat) : 1 ≤ radiatorBlades b h := Nat.le_max_left 1 _

/-- P-CREWDETAIL-03: whenever a radiator has multiple blades, their pitch satisfies `blades * pitch ≤ b`,
so centre-to-centre spacing `b / blades` is at least `radiatorPitch h` (≥ 1.5× height and ≥ 6). -/
theorem radiator_spacing_clear (b h : Nat) (hm : 1 < radiatorBlades b h) :
    radiatorBlades b h * radiatorPitch h ≤ b := by
  have hdiv : 1 < b / radiatorPitch h := by
    unfold radiatorBlades at hm
    omega
  have hEq : radiatorBlades b h = b / radiatorPitch h := by
    unfold radiatorBlades
    omega
  rw [hEq, Nat.mul_comm]
  exact Nat.mul_div_le b (radiatorPitch h)

/-- P-CREWDETAIL-03: when width `b` is narrower than the required clearance pitch (including all Hub
and Spine coolers), exactly one unfolded wing blade is drawn. -/
theorem radiator_single_when_narrow (b h : Nat) (hn : b < radiatorPitch h) :
    radiatorBlades b h = 1 := by
  unfold radiatorBlades
  rw [Nat.div_eq_of_lt hn]
  rfl

end CrewDetail

#print axioms CrewDetail.crew_kinds_drawn
#print axioms CrewDetail.every_kind_has_pieces
#print axioms CrewDetail.read_part_drawn
#print axioms CrewDetail.parts_capped
#print axioms CrewDetail.parts_valid
#print axioms CrewDetail.parts_kept
#print axioms CrewDetail.parts_in_order
#print axioms CrewDetail.radiator_blades_pos
#print axioms CrewDetail.radiator_spacing_clear
#print axioms CrewDetail.radiator_single_when_narrow
