namespace Assets

-- Owner is the exact DID or its digest, in the identifier space of that feed.
-- The input for an unavailable or malformed feed is none. Zero is invalid.
structure Row where
  owner : Nat
  builder : Nat

def owned (caller : Nat) (rows : Option (List Row)) : Option (List Row) :=
  rows.map (·.filter (fun row => caller != 0 && row.owner == caller))

-- P-ASSETS-01. Builder identity cannot add a row.
theorem owner_only (caller : Nat) (rows : Option (List Row)) (item : Row) :
    (owned caller rows = none ↔ rows = none) ∧
    (item ∈ (owned caller rows).getD [] ↔
      item ∈ rows.getD [] ∧ caller ≠ 0 ∧ item.owner = caller) := by
  cases rows <;> simp [owned]

structure Key where
  grid : Nat
  civic : Nat
  id : Nat
  deriving DecidableEq

-- The URL parser supplies three facts for a nonempty reference.
structure Reference where
  https : Bool
  host : Bool
  credentials : Bool

def safeRef (ref : Option Reference) : Bool :=
  match ref with
  | none => true
  | some r => r.https && r.host && !r.credentials

-- P-ASSETS-02. The title length is measured after trimming.
theorem fields (length : Nat) (ref : Option Reference) :
    (length != 0 && safeRef ref) = true ↔
    0 < length ∧ ∀ r, ref = some r → r.https = true ∧ r.host = true ∧ r.credentials = false := by
  cases ref <;> simp [safeRef, Nat.pos_iff_ne_zero, and_assoc]

-- None deletes, some stores the new value. A rejected edit is a no-op.
def edit (store : Key → Option Nat) (grid civic : Nat) (key : Key)
    (value : Option Nat) (validFields : Bool) (query : Key) : Option Nat :=
  if grid = 0 ∨ civic = 0 ∨ key.grid ≠ grid ∨ key.civic ≠ civic then store query
  else if value.isSome && !validFields then store query
  else if key = query then value else store query

-- P-ASSETS-02. At all keys the new store is precisely the accepted update.
theorem scoped_edit (store : Key → Option Nat) (grid civic : Nat) (key query : Key)
    (value : Option Nat) (validFields : Bool) :
    edit store grid civic key value validFields query =
    if query = key ∧ grid ≠ 0 ∧ civic ≠ 0 ∧ key.grid = grid ∧ key.civic = civic ∧
       (value = none ∨ validFields = true) then value else store query := by
  by_cases q : query = key
  · subst query
    cases value <;> cases validFields <;> simp [edit] <;> split <;> split <;> first | rfl | omega
  · simp [edit, q, Ne.symm q]

inductive Destination where
  | details
  | zone
  | parcel
  | room (id : Nat)
  deriving DecidableEq

def destinations (physical passed : Bool) (grid loaded crew : Nat)
    (rooms : List Nat) (hasParcel hasZone : Bool) : List Destination :=
  [.details] ++
    if !physical then []
    else if passed && grid == loaded && rooms.contains crew then [.room crew]
    else if hasParcel then [.parcel]
    else if hasZone then [.zone]
    else []

-- P-ASSETS-03. The loaded list has valid room IDs only.
theorem detail_location (physical passed : Bool) (grid loaded crew id : Nat)
    (rooms : List Nat) (hasParcel hasZone : Bool) :
    let ds := destinations physical passed grid loaded crew rooms hasParcel hasZone
    .details ∈ ds ∧
    (physical = false → ds = [.details]) ∧
    (.room id ∈ ds ↔ physical = true ∧ passed = true ∧ grid = loaded ∧ crew ∈ rooms ∧ id = crew) ∧
    (physical = true → .room crew ∉ ds →
      (.parcel ∈ ds ↔ hasParcel = true) ∧
      (.zone ∈ ds ↔ hasParcel = false ∧ hasZone = true)) := by
  cases physical <;> cases hasParcel <;> cases hasZone <;> simp [destinations, and_assoc] <;>
    split <;> simp_all [and_assoc]

inductive Edge where
  | offered | friends | declined | withdrawn | removed | expired
  deriving DecidableEq

-- Grid IDs stand for exact URL strings. A label is a separate local record.
def relationship (grid civic source subject : Nat) (edge : Option Edge) (saved : Bool) :=
  let visible := if grid = source ∧ civic = subject then edge else none
  (visible, visible == some Edge.friends, saved)

-- P-ASSETS-04. Saved labels survive independently and never confer friendship.
theorem scoped_relationship (grid civic source subject : Nat) (edge : Option Edge) (saved : Bool) :
    let result := relationship grid civic source subject edge saved
    (∀ state, result.1 = some state ↔ grid = source ∧ civic = subject ∧ edge = some state) ∧
    (result.2.1 = true ↔ grid = source ∧ civic = subject ∧ edge = some .friends) ∧
    result.2.2 = saved := by
  by_cases g : grid = source <;> by_cases c : civic = subject <;> simp [relationship, g, c]

#print axioms scoped_relationship
#print axioms owner_only
#print axioms fields
#print axioms scoped_edit
#print axioms detail_location
end Assets
