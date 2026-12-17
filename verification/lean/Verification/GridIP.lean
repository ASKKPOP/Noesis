namespace GridIP

-- Parsed identifiers and normalized metadata. A reply carries the Civic-DID
-- on the linked Grid transport. Local notes and links have no wire fields.
abbrev Scope := Nat × Nat
abbrev Key := Scope × Nat
abbrev Metadata := Nat × Nat
abbrev Registry := Key → Option Metadata

def register (db : Registry) (key : Key) (value : Metadata) : Registry × Bool :=
  match db key with
  | none => (fun q => if q = key then some value else db q, true)
  | some old => (db, decide (old = value))

-- P-GRIDIP-01
theorem immutable_registration (db : Registry) (k q : Key) (v : Metadata) :
    let result := register db k v
    (result.2 = true ↔ db k = none ∨ db k = some v) ∧
    result.1 q = (if q = k then (db k).or (some v) else db q) ∧
    register result.1 k v = result := by
  cases h : db k with
  | none => simp [register, h, Option.or]
  | some old =>
    by_cases he : q = k
    · simp [register, h, he, Option.or]
    · simp [register, h, he, Option.or]

structure Draft where
  scope : Scope
  id : Nat
  metadata : Metadata
  notes : Nat
  reference : Nat

def forward (link : Option Scope) (d : Draft) : Option (Nat × Metadata) :=
  if link = some d.scope then some (d.id, d.metadata) else none

def accepts (link : Option Scope) (d : Draft) (owner id : Nat) (value : Metadata) : Prop :=
  match forward link d with
  | none => False
  | some wire => owner = d.scope.2 ∧ wire = (id, value)

-- P-GRIDIP-02
theorem linked_projection (link : Option Scope) (d : Draft) (notes reference owner id : Nat)
    (value : Metadata) :
    forward link {d with notes, reference} = forward link d ∧
    (accepts link d owner id value ↔ link = some d.scope ∧ owner = d.scope.2 ∧
      d.id = id ∧ d.metadata = value) := by
  by_cases h : link = some d.scope <;> simp [accepts, forward, h]

-- Each side has at most one entry per UUID. Project that ID independently.
def rows (active source : Scope) (draft remote : Option Metadata) : List Metadata :=
  let visible := if active = source then remote else none
  visible.toList ++ (if draft = visible then [] else draft.toList)

-- P-GRIDIP-03
theorem scoped_merge (active source : Scope) (draft remote : Option Metadata) (v : Metadata) :
    (v ∈ rows active source draft remote ↔ draft = some v ∨ (source = active ∧ remote = some v)) ∧
    (rows active source draft remote).Nodup := by
  by_cases same : active = source
  · subst source
    cases draft <;> cases remote <;> simp [rows, eq_comm]
    split <;> simp_all [or_comm,eq_comm]
  · cases draft <;> simp [rows, same, Ne.symm same, eq_comm]

#print axioms immutable_registration
#print axioms linked_projection
#print axioms scoped_merge
end GridIP
