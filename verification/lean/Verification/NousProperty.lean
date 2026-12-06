/-
Model of a Nous's property cycle, the part that decides what may be sent (pure functions).

  brain/src/noesis_brain/property_logic.py   `candidates`, `plan_stage`, `validate`, `reserve_for`
  brain-rs/src/property.rs                   the same, in Rust

A parcel is its id and its price. What the Grid says about the zone, the status and the owner
is already in the list: the model starts at the list of parcels that are for sale, in a zone that
may be bought (the code checks the rest, and the property tests check the code). Text is not
modelled; a name is a length. Whether a choice is wise is not modelled.
-/
namespace NousProperty

/-- `reserve_for`: a tenth of the price, kept back at a purchase (`price * 1000 // 10000`). -/
def reserve (price : Nat) : Nat := price / 10

/-- A parcel for sale: its id and its price in wei. -/
structure Parcel where
  id : Nat
  price : Nat
  deriving DecidableEq

/-- `candidates`, without the five-parcel cap: for sale at a positive price the balance covers
together with the reserve. -/
def candidates (balance : Nat) (feed : List Parcel) : List Parcel :=
  feed.filter fun p => 0 < p.price && decide (p.price + reserve p.price ≤ balance)

/-- What a model may say. -/
inductive Decision where
  | none
  | buy (id : Nat)
  | build (kind : Nat) (nameLen : Nat)
  | furnish (kind : Nat) (placed : Nat)
  | unreadable
  deriving DecidableEq

/-- What the Brain would send: a purchase of this parcel, a structure of this kind, or an object
of this kind. -/
inductive Act where
  | buy (p : Parcel)
  | build (kind : Nat)
  | furnish (kind : Nat)
  deriving DecidableEq

/-- `validate` in the land stage. A price is read from the parcel that was offered, never from
what the model said. -/
def validateLand (offered : List Parcel) (balance : Nat) : Decision → Option Act
  | .buy id =>
    match offered.find? (fun p => p.id == id) with
    | some p => if p.price + reserve p.price ≤ balance then some (.buy p) else none
    | none => none
  | _ => none

/-- `validate` in the build stage (`nameMax` is `NAME_MAX`). -/
def validateBuild (types : List Nat) (nameMax : Nat) : Decision → Option Act
  | .build k n => if k ∈ types ∧ 1 ≤ n ∧ n ≤ nameMax then some (.build k) else none
  | _ => none

/-- `validate` in the furnish stage (`cap` is `FURNISH_CAP`). -/
def validateFurnish (kinds : List Nat) (cap : Nat) : Decision → Option Act
  | .furnish k placed => if k ∈ kinds ∧ placed < cap then some (.furnish k) else none
  | _ => none

/-- P-PROPERTY-01: the parcel the Brain buys is one that was offered. -/
theorem bought_parcel_was_offered {offered : List Parcel} {balance : Nat} {d : Decision} {p : Parcel}
    (h : validateLand offered balance d = some (.buy p)) : p ∈ offered := by
  cases d <;> simp only [validateLand] at h <;> try cases h
  rename_i id
  cases hf : offered.find? (fun q => q.id == id) with
  | none => simp [hf] at h
  | some q =>
    simp only [hf] at h
    split at h
    · cases h
      exact List.mem_of_find?_eq_some hf
    · cases h

/-- P-PROPERTY-01: the parcels offered are for sale at a price that can be paid with its reserve. -/
theorem offered_is_listed_and_payable {balance : Nat} {feed : List Parcel} {p : Parcel}
    (h : p ∈ candidates balance feed) : p ∈ feed ∧ 0 < p.price ∧ p.price + reserve p.price ≤ balance := by
  unfold candidates at h
  rw [List.mem_filter] at h
  obtain ⟨hm, hc⟩ := h
  simp only [Bool.and_eq_true, decide_eq_true_eq] at hc
  exact ⟨hm, hc.1, hc.2⟩

/-- P-PROPERTY-01: a structure or an object is sent only if its kind was offered. -/
theorem built_kind_was_offered {types : List Nat} {nameMax : Nat} {d : Decision} {k : Nat}
    (h : validateBuild types nameMax d = some (.build k)) : k ∈ types := by
  cases d <;> simp only [validateBuild] at h <;> try cases h
  split at h
  · rename_i hc
    cases h
    exact hc.1
  · cases h

theorem furnished_kind_was_offered {kinds : List Nat} {cap : Nat} {d : Decision} {k : Nat}
    (h : validateFurnish kinds cap d = some (.furnish k)) : k ∈ kinds := by
  cases d <;> simp only [validateFurnish] at h <;> try cases h
  split at h
  · rename_i hc
    cases h
    exact hc.1
  · cases h

/-- P-PROPERTY-02: whatever the model says, a purchase leaves the balance at least the reserve of
the price of the parcel that was offered. -/
theorem spend_leaves_the_reserve {offered : List Parcel} {balance : Nat} {d : Decision} {p : Parcel}
    (h : validateLand offered balance d = some (.buy p)) : p.price + reserve p.price ≤ balance := by
  cases d <;> simp only [validateLand] at h <;> try cases h
  rename_i id
  cases hf : offered.find? (fun q => q.id == id) with
  | none => simp [hf] at h
  | some q =>
    simp only [hf] at h
    split at h
    · rename_i hc
      cases h
      exact hc
    · cases h

/-- P-PROPERTY-02: buying from the candidates, the price paid and the reserve both fit in the balance. -/
theorem buying_from_candidates_is_affordable {feed : List Parcel} {balance : Nat} {d : Decision} {p : Parcel}
    (h : validateLand (candidates balance feed) balance d = some (.buy p)) :
    p ∈ feed ∧ p.price + reserve p.price ≤ balance :=
  ⟨(offered_is_listed_and_payable (bought_parcel_was_offered h)).1, spend_leaves_the_reserve h⟩

/-- P-PROPERTY-03: `none` and an answer that cannot be read send nothing, at every stage. -/
theorem nothing_from_none_or_unreadable (offered : List Parcel) (balance : Nat) (types kinds : List Nat)
    (nameMax cap : Nat) (d : Decision) (hd : d = .none ∨ d = .unreadable) :
    validateLand offered balance d = none ∧ validateBuild types nameMax d = none ∧ validateFurnish kinds cap d = none := by
  rcases hd with rfl | rfl <;> simp [validateLand, validateBuild, validateFurnish]

/-- P-PROPERTY-03: a decision of another stage sends nothing in this one. -/
theorem other_stage_sends_nothing (offered : List Parcel) (balance : Nat) (k n : Nat) :
    validateLand offered balance (.build k n) = none ∧ validateBuild [] 0 (.buy k) = none
      ∧ validateFurnish [] 0 (.build k n) = none := by
  simp [validateLand, validateBuild, validateFurnish]

end NousProperty

#print axioms NousProperty.bought_parcel_was_offered
#print axioms NousProperty.offered_is_listed_and_payable
#print axioms NousProperty.built_kind_was_offered
#print axioms NousProperty.furnished_kind_was_offered
#print axioms NousProperty.spend_leaves_the_reserve
#print axioms NousProperty.buying_from_candidates_is_affordable
#print axioms NousProperty.nothing_from_none_or_unreadable
#print axioms NousProperty.other_stage_sends_nothing
