/-
Model of the Immigration Center's open counts (grid/src/api/routes/immigration-info.ts and the
readers it calls: `visitorsPresent` in grid/src/immigration/pass-store.ts, `residentsHoused` in
grid/src/zoning/residence-store.ts). DIDs are naturals; a distinct count is the length of `dedup`
(the code uses a Set). Field names follow the code. Nothing is bounded.

P-IMMINFO-01: visitors present = distinct DIDs holding a live visitor pass of this Grid.
P-IMMINFO-02: residents housed = distinct active Civic-DIDs holding a residence (by either key).
P-IMMINFO-03: homes = land counts over home-kind zones; never more than land.
P-IMMINFO-04: the wall carries no identifier: renaming every DID leaves the counts unchanged, and a
              law's id, proposer and rule never reach its public form.
P-IMMINFO-05: a count that cannot be read is `none` (never 0) exactly when its part is named.
-/
namespace ImmigrationInfo

/-- Keep the last copy of each value: the distinct values of a list. -/
def dedup : List Nat → List Nat
  | [] => []
  | x :: xs => if x ∈ xs then dedup xs else x :: dedup xs

theorem dedup_length_le (l : List Nat) : (dedup l).length ≤ l.length := by
  induction l with
  | nil => simp [dedup]
  | cons x xs ih => by_cases h : x ∈ xs <;> simp [dedup, h] <;> omega

/-! ## P-IMMINFO-01 — visitors present -/

structure PassRow where
  existenceDid : Nat
  here : Bool        -- gridName is this Grid
  visitor : Bool     -- basis = 'visitor'
  expiresAt : Nat
  revoked : Bool     -- revokedAt ≠ null

/-- `isLive` in pass-store.ts: not revoked and expiry after now. -/
def isLive (r : PassRow) (now : Nat) : Bool := !r.revoked && decide (now < r.expiresAt)

def counts (now : Nat) (r : PassRow) : Bool := r.here && r.visitor && isLive r now

def visitorsPresent (rows : List PassRow) (now : Nat) : Nat :=
  (dedup ((rows.filter (counts now)).map PassRow.existenceDid)).length

/-- A pass that is not a live visitor pass of this Grid changes nothing. -/
theorem visitors_ignore (rows : List PassRow) (now : Nat) (r : PassRow) (h : counts now r = false) :
    visitorsPresent (r :: rows) now = visitorsPresent rows now := by
  simp [visitorsPresent, List.filter_cons, h]

/-- A second live visitor pass of a DID already counted counts once. -/
theorem visitors_same_did (rows : List PassRow) (now : Nat) (r : PassRow) (h : counts now r = true)
    (hin : r.existenceDid ∈ (rows.filter (counts now)).map PassRow.existenceDid) :
    visitorsPresent (r :: rows) now = visitorsPresent rows now := by
  simp only [visitorsPresent, List.filter_cons, h, if_true, List.map_cons, dedup, hin]

/-- A live visitor pass of a DID not yet counted adds exactly one. -/
theorem visitors_new_did (rows : List PassRow) (now : Nat) (r : PassRow) (h : counts now r = true)
    (hnot : r.existenceDid ∉ (rows.filter (counts now)).map PassRow.existenceDid) :
    visitorsPresent (r :: rows) now = visitorsPresent rows now + 1 := by
  simp only [visitorsPresent, List.filter_cons, h, if_true, List.map_cons, dedup, hnot, if_false, List.length_cons]

/-- Never more than the live visitor passes of this Grid. -/
theorem visitors_le_passes (rows : List PassRow) (now : Nat) :
    visitorsPresent rows now ≤ (rows.filter (counts now)).length := by
  have := dedup_length_le ((rows.filter (counts now)).map PassRow.existenceDid)
  simpa [visitorsPresent] using this

/-- Once every pass has expired, no one is present. -/
theorem visitors_zero_when_expired (rows : List PassRow) (now : Nat) (h : ∀ r ∈ rows, r.expiresAt ≤ now) :
    visitorsPresent rows now = 0 := by
  have hf : rows.filter (counts now) = [] := by
    rw [List.filter_eq_nil_iff]
    intro r hr
    have := h r hr
    simp [counts, isLive]
    omega
  simp [visitorsPresent, hf, dedup]

/-! ## P-IMMINFO-02 — residents housed -/

structure CivicRow where
  civicDid : Nat
  existenceDid : Nat
  active : Bool      -- status is exactly 'active'

def housedActive (housed : List Nat) (c : CivicRow) : Bool :=
  c.active && (decide (c.civicDid ∈ housed) || decide (c.existenceDid ∈ housed))

def residentsHoused (housed : List Nat) (civic : List CivicRow) : Nat :=
  (dedup ((civic.filter (housedActive housed)).map CivicRow.civicDid)).length

/-- A Civic-DID that is not active never counts, housed or not. -/
theorem residents_ignore_inactive (housed : List Nat) (civic : List CivicRow) (c : CivicRow) (h : c.active = false) :
    residentsHoused housed (c :: civic) = residentsHoused housed civic := by
  simp [residentsHoused, List.filter_cons, housedActive, h]

/-- A Civic-DID with no residence under either key never counts. -/
theorem residents_ignore_unhoused (housed : List Nat) (civic : List CivicRow) (c : CivicRow)
    (h1 : c.civicDid ∉ housed) (h2 : c.existenceDid ∉ housed) :
    residentsHoused housed (c :: civic) = residentsHoused housed civic := by
  simp [residentsHoused, List.filter_cons, housedActive, h1, h2]

/-- An active Civic-DID housed under its existence-DID (the Nous registration path) counts. -/
theorem residents_count_by_existence (housed : List Nat) (civic : List CivicRow) (c : CivicRow)
    (ha : c.active = true) (hh : c.existenceDid ∈ housed)
    (hnew : c.civicDid ∉ (civic.filter (housedActive housed)).map CivicRow.civicDid) :
    residentsHoused housed (c :: civic) = residentsHoused housed civic + 1 := by
  have hc : housedActive housed c = true := by simp [housedActive, ha, hh]
  simp only [residentsHoused, List.filter_cons, hc, if_true, List.map_cons, dedup, hnew, if_false, List.length_cons]

/-- Never more than the Civic-DID rows. -/
theorem residents_le_rows (housed : List Nat) (civic : List CivicRow) :
    residentsHoused housed civic ≤ civic.length := by
  have h1 := dedup_length_le ((civic.filter (housedActive housed)).map CivicRow.civicDid)
  have h2 := List.length_filter_le (housedActive housed) civic
  simp [residentsHoused] at *
  omega

/-! ## P-IMMINFO-03 — homes -/

inductive Kind | home | business | civic deriving DecidableEq

structure Parcel where
  zoneId : Nat
  owned : Bool       -- ownerDid ≠ null

structure Counts where
  parcels : Nat
  owned : Nat
  forSale : Nat
deriving DecidableEq

def landCounts (ps : List Parcel) : Counts :=
  ⟨ps.length, (ps.filter (·.owned)).length, (ps.filter (fun p => !p.owned)).length⟩

def homeCounts (kindOf : Nat → Kind) (ps : List Parcel) : Counts :=
  landCounts (ps.filter (fun p => decide (kindOf p.zoneId = Kind.home)))

theorem owned_add_for_sale (ps : List Parcel) :
    (landCounts ps).owned + (landCounts ps).forSale = (landCounts ps).parcels := by
  induction ps with
  | nil => simp [landCounts]
  | cons p ps ih =>
    cases h : p.owned <;> simp [landCounts, List.filter_cons, h] at * <;> omega

theorem homes_owned_add_for_sale (kindOf : Nat → Kind) (ps : List Parcel) :
    (homeCounts kindOf ps).owned + (homeCounts kindOf ps).forSale = (homeCounts kindOf ps).parcels :=
  owned_add_for_sale _

theorem homes_le_land (kindOf : Nat → Kind) (ps : List Parcel) :
    (homeCounts kindOf ps).parcels ≤ (landCounts ps).parcels
    ∧ (homeCounts kindOf ps).owned ≤ (landCounts ps).owned
    ∧ (homeCounts kindOf ps).forSale ≤ (landCounts ps).forSale := by
  induction ps with
  | nil => simp [homeCounts, landCounts]
  | cons p ps ih =>
    simp only [homeCounts, landCounts] at *
    by_cases hk : kindOf p.zoneId = Kind.home <;> cases ho : p.owned <;>
      simp [List.filter_cons, hk, ho] at * <;> omega

/-- A parcel outside a home-kind zone never moves the home counts. -/
theorem homes_ignore_other_kind (kindOf : Nat → Kind) (ps : List Parcel) (p : Parcel) (h : kindOf p.zoneId ≠ Kind.home) :
    homeCounts kindOf (p :: ps) = homeCounts kindOf ps := by
  simp [homeCounts, List.filter_cons, h]

/-! ## P-IMMINFO-04 — counts only, no identifier -/

theorem dedup_map_length (f : Nat → Nat) (hf : ∀ a b, f a = f b → a = b) (l : List Nat) :
    (dedup (l.map f)).length = (dedup l).length := by
  induction l with
  | nil => simp [dedup]
  | cons x xs ih =>
    have hm : f x ∈ xs.map f ↔ x ∈ xs := by
      constructor
      · intro h
        obtain ⟨y, hy, hxy⟩ := List.mem_map.mp h
        exact (hf y x hxy) ▸ hy
      · intro h; exact List.mem_map.mpr ⟨x, h, rfl⟩
    by_cases h : x ∈ xs
    · simp only [List.map_cons, dedup, hm.mpr h, h, if_true, ih]
    · have h' : f x ∉ xs.map f := fun e => h (hm.mp e)
      simp only [List.map_cons, dedup, h', h, if_false, List.length_cons, ih]

/-- Renaming every DID (one-to-one) leaves the visitor count unchanged: the count depends on how
    many distinct DIDs there are, never on what they are. -/
theorem visitors_rename (f : Nat → Nat) (hf : ∀ a b, f a = f b → a = b) (rows : List PassRow) (now : Nat) :
    visitorsPresent (rows.map (fun r => { r with existenceDid := f r.existenceDid })) now = visitorsPresent rows now := by
  have hfilter : (rows.map (fun r => { r with existenceDid := f r.existenceDid })).filter (counts now)
      = (rows.filter (counts now)).map (fun r => { r with existenceDid := f r.existenceDid }) := by
    induction rows with
    | nil => rfl
    | cons r rs ih =>
      have hc : counts now { r with existenceDid := f r.existenceDid } = counts now r := rfl
      cases h : counts now r
      · simp only [List.map_cons, List.filter_cons, hc, h, ih]; rfl
      · simp only [List.map_cons, List.filter_cons, hc, h, if_true, ih]
  have hmap : ((rows.filter (counts now)).map (fun r => { r with existenceDid := f r.existenceDid })).map PassRow.existenceDid
      = ((rows.filter (counts now)).map PassRow.existenceDid).map f := by
    simp [List.map_map, Function.comp_def]
  simp only [visitorsPresent, hfilter, hmap, dedup_map_length f hf]

structure Law where
  id : Nat
  title : String
  description : String
  proposedBy : Nat
  ruleLogic : Nat

/-- What the wall shows of a law in force: `{ title, description }`. -/
def publicLaw (l : Law) : String × String := (l.title, l.description)

/-- A law's id, proposer and rule logic never change what the wall shows of it. -/
theorem public_law_hides (l : Law) (i p r : Nat) :
    publicLaw { l with id := i, proposedBy := p, ruleLogic := r } = publicLaw l := rfl

/-! ## P-IMMINFO-05 — an unreadable count is `none`, and named -/

structure People where
  visitorsPresent : Option Nat
  residentsHoused : Option Nat
  unavailable : List String

/-- How the route assembles `people`: `part()` gives the count, or (on a throw) `none` and the name. -/
def people (visitors residents : Option Nat) : People :=
  ⟨visitors, residents,
   (if visitors.isNone then ["visitors"] else []) ++ (if residents.isNone then ["residents"] else [])⟩

theorem visitors_none_iff_named (v r : Option Nat) :
    (people v r).visitorsPresent = none ↔ "visitors" ∈ (people v r).unavailable := by
  cases v <;> cases r <;> simp [people]

theorem residents_none_iff_named (v r : Option Nat) :
    (people v r).residentsHoused = none ↔ "residents" ∈ (people v r).unavailable := by
  cases v <;> cases r <;> simp [people]

end ImmigrationInfo

#print axioms ImmigrationInfo.visitors_ignore
#print axioms ImmigrationInfo.visitors_same_did
#print axioms ImmigrationInfo.visitors_new_did
#print axioms ImmigrationInfo.visitors_le_passes
#print axioms ImmigrationInfo.visitors_zero_when_expired
#print axioms ImmigrationInfo.residents_ignore_inactive
#print axioms ImmigrationInfo.residents_ignore_unhoused
#print axioms ImmigrationInfo.residents_count_by_existence
#print axioms ImmigrationInfo.residents_le_rows
#print axioms ImmigrationInfo.homes_owned_add_for_sale
#print axioms ImmigrationInfo.homes_le_land
#print axioms ImmigrationInfo.homes_ignore_other_kind
#print axioms ImmigrationInfo.visitors_none_iff_named
#print axioms ImmigrationInfo.residents_none_iff_named
#print axioms ImmigrationInfo.visitors_rename
#print axioms ImmigrationInfo.public_law_hides
