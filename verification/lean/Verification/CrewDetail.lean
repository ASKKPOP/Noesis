/-
Model of `parseDetails` in `dashboard/src/components/worldmap/crew-detail.ts`: the structure detail of
the crew-built Grid as the crew's viewer reads it — the first 1000 parts of a file, and of those only
the parts that are well formed (a known kind, three sizes); every other part is dropped, never an
error. Nothing is bounded: any parts, any validity test. Where a part is placed (its frame on the
hull) needs trigonometry and is checked by the property tests and the TS = Rust parity only.
-/

namespace CrewDetail

variable {α : Type}

/-- `parseDetails` on one file's parts. -/
def parseParts (cap : Nat) (valid : α → Bool) (xs : List α) : List α := (xs.take cap).filter valid

/-- P-CREWDETAIL-01: at most `cap` (1000, MAX_DETAIL_PARTS) parts are read from a file. -/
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

/-- The 33 hull part kinds the crew publishes (builder packages/model/src/detail.ts, 2026-12-11). -/
inductive Kind
  | hull_rib | plating_band | window_row | antenna | sensor_dish | radiator_fin | docking_port | thruster
  | truss | beacon | conduit | hatch | vent_grille | edge_light | status_light | gyro_housing
  | address_plate | hull_camera | grapple_fixture | robot_rail
  | star_tracker | laser_link | power_coupling | manipulator_arm | propellant_tank | coolant_pump
  | service_bay | bay_gallery
  | habitat_block | exchange_block | city_walk | garden_court | water_channel
  deriving DecidableEq, Repr

open Kind in
/-- Every kind the crew publishes. -/
def crewKinds : List Kind :=
  [hull_rib, plating_band, window_row, antenna, sensor_dish, radiator_fin, docking_port, thruster, truss, beacon,
   conduit, hatch, vent_grille, edge_light, status_light, gyro_housing, address_plate, hull_camera,
   grapple_fixture, robot_rail, star_tracker, laser_link, power_coupling,
   manipulator_arm, propellant_tank, coolant_pump, service_bay, bay_gallery,
   habitat_block, exchange_block, city_walk, garden_court, water_channel]

open Kind in
/-- The kinds the station view draws. -/
def drawnKinds : List Kind :=
  [hull_rib, plating_band, window_row, antenna, sensor_dish, radiator_fin, docking_port, thruster, truss, beacon,
   conduit, hatch, vent_grille, edge_light, status_light, gyro_housing, address_plate, hull_camera,
   grapple_fixture, robot_rail, star_tracker, laser_link, power_coupling,
   manipulator_arm, propellant_tank, coolant_pump, service_bay, bay_gallery,
   habitat_block, exchange_block, city_walk, garden_court, water_channel]

/-- The fewest pieces a kind's builder draws, whatever its sizes. -/
def minPieces : Kind → Nat
  | .hull_rib => 2 | .plating_band => 1 | .window_row => 2 | .antenna => 6 | .sensor_dish => 5
  | .radiator_fin => 4 | .docking_port => 5 | .thruster => 5 | .truss => 9 | .beacon => 2
  | .conduit => 3 | .hatch => 6 | .vent_grille => 6 | .edge_light => 2 | .status_light => 2
  | .gyro_housing => 7 | .address_plate => 4 | .hull_camera => 4 | .grapple_fixture => 7 | .robot_rail => 4
  | .star_tracker => 4 | .laser_link => 6 | .power_coupling => 5
  | .manipulator_arm => 6 | .propellant_tank => 8 | .coolant_pump => 7
  | .service_bay => 16 | .bay_gallery => 4
  | .habitat_block => 6 | .exchange_block => 7 | .city_walk => 5 | .garden_court => 7 | .water_channel => 4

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

/-! P-DETAIL-BAY-01: the service bay and its gallery stay inside their part (`service_bay`, `bay_gallery` in
crew-detail.ts = crew_detail.rs). Every piece is a box `[x0,x1]×[y0,y1]×[z0,z1]`; the model keeps the builder's
boxes in the same order with coordinates doubled (so `a/2` is `a`) over `Int`. The clamps of the code become
hypotheses (`dw ≤ 0.4a`, `j ≤ (a−dw)/4`, `j ≤ 0.1b`, `min(1, 0.12b)`, `min(6, 0.6b)`); the ease step is
`j = 3t` so the three steps are whole. The quarter-cosine tops are only known to lie in `[c−dep, c]`, `c−dep > 0`
(`cos` of 15°, 45°, 75° is in (0, 1)): the theorem holds for any such tops. The property tests check the code's
real numbers (dashboard/test/crew-detail.property.test.ts, viz-rs/src/crew_detail.rs `props`). -/

/-- An axis-aligned box in a part's frame (doubled coordinates). -/
structure Bx where
  x0 : Int
  x1 : Int
  y0 : Int
  y1 : Int
  z0 : Int
  z1 : Int

/-- Inside the part's envelope `[-a/2,a/2]×[-b/2,b/2]×[0,c]` (doubled: `[-A,A]×[-B,B]×[0,2C]`) and positive in each axis. -/
def Bx.inside (A B C : Int) (p : Bx) : Prop :=
  -A ≤ p.x0 ∧ p.x0 < p.x1 ∧ p.x1 ≤ A ∧ -B ≤ p.y0 ∧ p.y0 < p.y1 ∧ p.y1 ≤ B ∧ 0 ≤ p.z0 ∧ p.z0 < p.z1 ∧ p.z1 ≤ 2 * C

/-- Two boxes do not overlap: they are apart (or only touch) along some axis. -/
def Bx.apart (p q : Bx) : Prop :=
  p.x1 ≤ q.x0 ∨ q.x1 ≤ p.x0 ∨ p.y1 ≤ q.y0 ∨ q.y1 ≤ p.y0 ∨ p.z1 ≤ q.z0 ∨ q.z1 ≤ p.z0

/-- The service bay's sizes, as the code's clamps leave them (doubled coordinates, any unit): part `A×B×C`
(`A = a`, `B = b`, `C = c`), door width `D` (= dw), ease step `t` (j = 3t), sill height
`S` (= min(1, 0.12b)), door height `H` (= dh), recess floor `P` (= c − dep) and the three step tops `T0 T1 T2`. -/
structure Bay where
  A : Int
  B : Int
  C : Int
  D : Int
  t : Int
  S : Int
  H : Int
  P : Int
  T0 : Int
  T1 : Int
  T2 : Int

/-- The clamps of `service_bay` (dw = min(4, 0.4a) ≤ 0.4a; j = min(0.9, dw/4, (a−dw)/4, 0.1b) > 0;
sill = min(1, 0.12b) > 0; dh = min(6, 0.6b) > 0; dep = 0.6c, so 0 < c−dep ≤ top ≤ c). Coordinates doubled: the
envelope is `[-A,A]×[-B,B]×[0,2C]` with `A = a`, `B = b`, `C = c`; the door edges are `±D` (`D = dw`). -/
def Bay.ok (g : Bay) : Prop :=
  0 < g.D ∧ 10 * g.D ≤ 4 * g.A ∧ 0 < g.t ∧ 4 * (3 * g.t) ≤ g.A - g.D ∧ 10 * (3 * g.t) ≤ g.B ∧
  0 < g.S ∧ 100 * g.S ≤ 12 * g.B ∧ 0 < g.H ∧ 10 * g.H ≤ 6 * g.B ∧
  0 < g.P ∧ g.P ≤ g.T0 ∧ g.T0 ≤ g.C ∧ g.P ≤ g.T1 ∧ g.T1 ≤ g.C ∧ g.P ≤ g.T2 ∧ g.T2 ≤ g.C

/-- The 14 wall pieces of `service_bay`, in the builder's order (piers, head, sill; per step k the left jamb,
right jamb and head step; the recess floor). Doubled: x = ±dw/2 is ±D, j is 6t, a step 2t; z doubled too. -/
def Bay.walls (g : Bay) : List Bx :=
  let xl := -g.D - 6 * g.t
  let xr := g.D + 6 * g.t
  let y0 := -g.B + 2 * g.S
  let y1 := y0 + 2 * g.H
  let J := 6 * g.t
  let step (k : Int) (T : Int) : List Bx :=
    [⟨xl + 2 * k * g.t, xl + 2 * (k + 1) * g.t, y0, y1 + J, 0, 2 * T⟩,
     ⟨xr - 2 * (k + 1) * g.t, xr - 2 * k * g.t, y0, y1 + J, 0, 2 * T⟩,
     ⟨-g.D, g.D, y1 + J - 2 * (k + 1) * g.t, y1 + J - 2 * k * g.t, 0, 2 * T⟩]
  [⟨-g.A, xl, -g.B, g.B, 0, 2 * g.C⟩,
   ⟨xr, g.A, -g.B, g.B, 0, 2 * g.C⟩,
   ⟨xl, xr, y1 + J, g.B, 0, 2 * g.C⟩,
   ⟨xl, xr, -g.B, y0, 0, 2 * g.C⟩] ++ step 0 g.T0 ++ step 1 g.T1 ++ step 2 g.T2 ++
  [⟨-g.D, g.D, y0, y1, 0, 2 * g.P⟩]

/-- P-DETAIL-BAY-01: a service bay has 14 wall pieces (with the seam and the lamp, the code's 16). -/
theorem bay_wall_count (g : Bay) : g.walls.length = 14 := rfl

/-- P-DETAIL-BAY-01: under the clamps every wall piece of a service bay is positive in each axis and inside the
part's envelope (head and sill always exist). -/
theorem bay_walls_inside (g : Bay) (h : g.ok) : ∀ p ∈ g.walls, p.inside g.A g.B g.C := by
  obtain ⟨hD, hDa, ht, hta, htb, hS, hSb, hH, hHb, hP, h0a, h0b, h1a, h1b, h2a, h2b⟩ := h
  intro p hp
  simp only [Bay.walls, List.cons_append, List.nil_append, List.mem_cons, List.not_mem_nil, or_false] at hp
  rcases hp with rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl <;>
    simp only [Bx.inside] <;> omega

/-- P-DETAIL-BAY-01: the wall pieces of a service bay do not overlap one another. -/
theorem bay_walls_apart (g : Bay) (h : g.ok) : g.walls.Pairwise Bx.apart := by
  obtain ⟨hD, hDa, ht, hta, htb, hS, hSb, hH, hHb, hP, h0a, h0b, h1a, h1b, h2a, h2b⟩ := h
  simp only [Bay.walls, List.cons_append, List.nil_append, List.pairwise_cons, List.mem_cons, List.not_mem_nil,
    or_false, forall_eq_or_imp, forall_eq, List.Pairwise.nil, Bx.apart, and_true]
  and_intros
  all_goals first | omega | exact fun _ h => h.elim

/-- P-DETAIL-BAY-01: a bay gallery segment has at least 4 pieces: the deck, n ≥ 1 brackets, m ≥ 1 posts and the
top rail (n = max 1 (round(a/3)), m = max 1 (round(a/2))). -/
theorem gallery_pieces (n m : Nat) : 4 ≤ 1 + max 1 n + max 1 m + 1 := by omega

/-- P-DETAIL-BAY-01: a gallery's rail and posts (in cm, doubled: rail ±(b/2 − 6) ± 5, posts ±(b/2 − 6) ± 4) lie
across inside `[-b/2, b/2]` on either edge `s = ±1` exactly when b ≥ 11 cm (the property's floor 0.11 m). -/
theorem gallery_rail_inside (b s : Int) (hb : 11 ≤ b) (hs : s = 1 ∨ s = -1) :
    -b ≤ s * (b - 12) - 10 ∧ s * (b - 12) + 10 ≤ b ∧ -b ≤ s * (b - 12) - 8 ∧ s * (b - 12) + 8 ≤ b := by
  rcases hs with rfl | rfl <;> omega

/-- P-DETAIL-BAY-01: a gallery post `[0.72c, c − 0.1]` is positive in height when c ≥ 36 cm (the property's floor
0.36 m); in cm × 100: 72·c < 100·(c − 10). -/
theorem gallery_post_positive (c : Int) (hc : 36 ≤ c) : 72 * c < 100 * (c - 10) := by omega

/-! P-DETAIL-CITY-01: the 5 ring-interior AI city kinds (`habitat_block`, `exchange_block`, `city_walk`,
`garden_court`, `water_channel`, D-V3-61). In 1/100th units (doubled envelope `[-50a,50a]×[-50b,50b]×[0,100c]`
represented via `Bx.inside (50*a) (50*b) (50*c)`), every piece is positive on each axis, inside the envelope,
and pairwise `Bx.apart` for all `a, b, c > 0`. -/

def cityHabitat (a b c : Int) : List Bx :=
  [⟨-50 * a, 50 * a, -50 * b, 50 * b, 0, 16 * c⟩,
   ⟨-46 * a, 46 * a, -44 * b, 44 * b, 16 * c, 58 * c⟩,
   ⟨-36 * a, 36 * a, -40 * b, 20 * b, 58 * c, 92 * c⟩,
   ⟨-30 * a, 30 * a, -34 * b, 14 * b, 92 * c, 100 * c⟩,
   ⟨-42 * a, 42 * a, 44 * b, 48 * b, 32 * c, 44 * c⟩,
   ⟨-32 * a, 32 * a, 20 * b, 24 * b, 70 * c, 82 * c⟩]

def cityExchange (a b c : Int) : List Bx :=
  [⟨-50 * a, 50 * a, -50 * b, 50 * b, 0, 15 * c⟩,
   ⟨-48 * a, -28 * a, -45 * b, 42 * b, 15 * c, 78 * c⟩,
   ⟨28 * a, 48 * a, -45 * b, 42 * b, 15 * c, 78 * c⟩,
   ⟨-28 * a, 28 * a, -45 * b, 24 * b, 15 * c, 78 * c⟩,
   ⟨-48 * a, 48 * a, -45 * b, 45 * b, 78 * c, 92 * c⟩,
   ⟨-40 * a, 40 * a, -38 * b, 30 * b, 92 * c, 100 * c⟩,
   ⟨-42 * a, 42 * a, 45 * b, 49 * b, 80 * c, 90 * c⟩]

def cityWalk (a b c : Int) : List Bx :=
  [⟨-50 * a, 50 * a, -50 * b, 50 * b, 0, 45 * c⟩,
   ⟨-50 * a, 50 * a, -42 * b, 42 * b, 45 * c, 72 * c⟩,
   ⟨-50 * a, 50 * a, -50 * b, -42 * b, 45 * c, 100 * c⟩,
   ⟨-50 * a, 50 * a, 42 * b, 50 * b, 45 * c, 100 * c⟩,
   ⟨-48 * a, 48 * a, -5 * b, 5 * b, 72 * c, 82 * c⟩]

def cityGarden (a b c : Int) : List Bx :=
  [⟨-50 * a, 50 * a, -50 * b, 50 * b, 0, 30 * c⟩,
   ⟨-50 * a, 50 * a, -50 * b, -42 * b, 30 * c, 58 * c⟩,
   ⟨-50 * a, 50 * a, 42 * b, 50 * b, 30 * c, 58 * c⟩,
   ⟨-50 * a, -42 * a, -42 * b, 42 * b, 30 * c, 58 * c⟩,
   ⟨42 * a, 50 * a, -42 * b, 42 * b, 30 * c, 58 * c⟩,
   ⟨-42 * a, 42 * a, -42 * b, 42 * b, 30 * c, 52 * c⟩,
   ⟨-24 * a, 24 * a, -24 * b, 24 * b, 52 * c, 100 * c⟩]

def cityWater (a b c : Int) : List Bx :=
  [⟨-50 * a, 50 * a, -50 * b, 50 * b, 0, 35 * c⟩,
   ⟨-50 * a, 50 * a, -50 * b, -38 * b, 35 * c, 100 * c⟩,
   ⟨-50 * a, 50 * a, 38 * b, 50 * b, 35 * c, 100 * c⟩,
   ⟨-50 * a, 50 * a, -38 * b, 38 * b, 35 * c, 78 * c⟩]

theorem city_habitat_inside (a b c : Int) (ha : 0 < a) (hb : 0 < b) (hc : 0 < c) :
    ∀ p ∈ cityHabitat a b c, p.inside (50 * a) (50 * b) (50 * c) := by
  intro p hp; simp only [cityHabitat, List.mem_cons, List.not_mem_nil, or_false] at hp
  rcases hp with rfl | rfl | rfl | rfl | rfl | rfl <;> simp only [Bx.inside] <;> omega

theorem city_habitat_apart (a b c : Int) (_ha : 0 < a) (hb : 0 < b) (hc : 0 < c) :
    (cityHabitat a b c).Pairwise Bx.apart := by
  simp only [cityHabitat, List.pairwise_cons, List.mem_cons, List.not_mem_nil, or_false,
    forall_eq_or_imp, forall_eq, List.Pairwise.nil, Bx.apart, and_true]
  and_intros
  all_goals first | omega | exact fun _ h => h.elim

theorem city_exchange_inside (a b c : Int) (ha : 0 < a) (hb : 0 < b) (hc : 0 < c) :
    ∀ p ∈ cityExchange a b c, p.inside (50 * a) (50 * b) (50 * c) := by
  intro p hp; simp only [cityExchange, List.mem_cons, List.not_mem_nil, or_false] at hp
  rcases hp with rfl | rfl | rfl | rfl | rfl | rfl | rfl <;> simp only [Bx.inside] <;> omega

theorem city_exchange_apart (a b c : Int) (ha : 0 < a) (hb : 0 < b) (hc : 0 < c) :
    (cityExchange a b c).Pairwise Bx.apart := by
  simp only [cityExchange, List.pairwise_cons, List.mem_cons, List.not_mem_nil, or_false,
    forall_eq_or_imp, forall_eq, List.Pairwise.nil, Bx.apart, and_true]
  and_intros
  all_goals first | omega | exact fun _ h => h.elim

theorem city_walk_inside (a b c : Int) (ha : 0 < a) (hb : 0 < b) (hc : 0 < c) :
    ∀ p ∈ cityWalk a b c, p.inside (50 * a) (50 * b) (50 * c) := by
  intro p hp; simp only [cityWalk, List.mem_cons, List.not_mem_nil, or_false] at hp
  rcases hp with rfl | rfl | rfl | rfl | rfl <;> simp only [Bx.inside] <;> omega

theorem city_walk_apart (a b c : Int) (_ha : 0 < a) (hb : 0 < b) (hc : 0 < c) :
    (cityWalk a b c).Pairwise Bx.apart := by
  simp only [cityWalk, List.pairwise_cons, List.mem_cons, List.not_mem_nil, or_false,
    forall_eq_or_imp, forall_eq, List.Pairwise.nil, Bx.apart, and_true]
  and_intros
  all_goals first | omega | exact fun _ h => h.elim

theorem city_garden_inside (a b c : Int) (ha : 0 < a) (hb : 0 < b) (hc : 0 < c) :
    ∀ p ∈ cityGarden a b c, p.inside (50 * a) (50 * b) (50 * c) := by
  intro p hp; simp only [cityGarden, List.mem_cons, List.not_mem_nil, or_false] at hp
  rcases hp with rfl | rfl | rfl | rfl | rfl | rfl | rfl <;> simp only [Bx.inside] <;> omega

theorem city_garden_apart (a b c : Int) (ha : 0 < a) (hb : 0 < b) (hc : 0 < c) :
    (cityGarden a b c).Pairwise Bx.apart := by
  simp only [cityGarden, List.pairwise_cons, List.mem_cons, List.not_mem_nil, or_false,
    forall_eq_or_imp, forall_eq, List.Pairwise.nil, Bx.apart, and_true]
  and_intros
  all_goals first | omega | exact fun _ h => h.elim

theorem city_water_inside (a b c : Int) (ha : 0 < a) (hb : 0 < b) (hc : 0 < c) :
    ∀ p ∈ cityWater a b c, p.inside (50 * a) (50 * b) (50 * c) := by
  intro p hp; simp only [cityWater, List.mem_cons, List.not_mem_nil, or_false] at hp
  rcases hp with rfl | rfl | rfl | rfl <;> simp only [Bx.inside] <;> omega

theorem city_water_apart (a b c : Int) (_ha : 0 < a) (hb : 0 < b) (_hc : 0 < c) :
    (cityWater a b c).Pairwise Bx.apart := by
  simp only [cityWater, List.pairwise_cons, List.mem_cons, List.not_mem_nil, or_false,
    forall_eq_or_imp, forall_eq, List.Pairwise.nil, Bx.apart, and_true]
  and_intros
  all_goals first | omega | exact fun _ h => h.elim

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
#print axioms CrewDetail.bay_wall_count
#print axioms CrewDetail.bay_walls_inside
#print axioms CrewDetail.bay_walls_apart
#print axioms CrewDetail.gallery_pieces
#print axioms CrewDetail.gallery_rail_inside
#print axioms CrewDetail.gallery_post_positive
#print axioms CrewDetail.city_habitat_inside
#print axioms CrewDetail.city_habitat_apart
#print axioms CrewDetail.city_exchange_inside
#print axioms CrewDetail.city_exchange_apart
#print axioms CrewDetail.city_walk_inside
#print axioms CrewDetail.city_walk_apart
#print axioms CrewDetail.city_garden_inside
#print axioms CrewDetail.city_garden_apart
#print axioms CrewDetail.city_water_inside
#print axioms CrewDetail.city_water_apart
