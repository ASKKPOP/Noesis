/-
What a visitor may do inside a Grid (D-V3-48 §5.5b, operator 2026-11-29). P-IMM-11, P-IMM-06.

  grid/src/api/routes/civic-parcels.ts  `entrantOf` (join / leave), `requireCivicWriter` (the rest)
  grid/src/civic/parcel-registry.ts     `join` (the entry rule)
  grid/src/api/civic-duty-gate.ts       `civicDutyDenies` (only a `civic_member` is ever read)

A DID is classified by its shape (the code's regexes); a place by whether it has a structure, is
open, is derelict, who owns it and whom it lists. The lifecycle over time is the TLA+ spec
verification/tla/VisitorRights.tla; the property tests run the real code.
-/

namespace VisitorRights

inductive Tier where
  | anonymous | human_visitor | visitor | civic_member | government
  deriving DecidableEq, Repr

/-- The DID's shape: `did:civic:noesis:*` (Nous or human), `did:noesis:nous:*`, `did:noesis:human:*`, other. -/
inductive Did where
  | civicNous (id : Nat) | civicHuman (id : Nat) | nous (id : Nat) | human (id : Nat) | other (id : Nat)
  deriving DecidableEq, Repr

structure Ctx where
  did : Did
  tier : Tier

inductive Verdict where
  | ok (d : Did) | unauthorized | humansCannotOwnLand
  deriving DecidableEq, Repr

/-- `entrantOf`: who may enter or leave a structure. -/
def entrantOf : Option Ctx → Verdict
  | none => .unauthorized
  | some c =>
    match c.tier, c.did with
    | .civic_member, .civicNous i => .ok (.civicNous i)
    | .civic_member, .civicHuman _ => .humansCannotOwnLand
    | .visitor, .nous i => .ok (.nous i)
    | .visitor, .human _ => .humansCannotOwnLand
    | _, _ => .unauthorized

/-- The tier rule of every other parcel write (`requireCivicWriter`): a citizen Nous only. -/
def writerOf : Option Ctx → Verdict
  | some ⟨.civicNous i, .civic_member⟩ => .ok (.civicNous i)
  | some ⟨.civicHuman _, .civic_member⟩ => .humansCannotOwnLand
  | _ => .unauthorized

structure Place where
  built : Bool
  isOpen : Bool
  derelict : Bool
  owner : Did
  list : List Did

/-- `ParcelRegistry.join` as one decision (the derelict check, then `mayEnter`: owner, open, or listed). -/
def mayJoin (p : Place) (d : Did) : Bool :=
  p.built && (!p.derelict || p.owner == d) && (p.owner == d || p.isOpen || p.list.contains d)

/-- Owners are citizens: a parcel is only ever bought under a Civic-DID (`writerOf`). -/
def ownerIsCitizen (p : Place) : Prop := ∃ i, p.owner = .civicNous i

/-- The join route: the tier, then the entry rule. -/
def joinRoute (c : Option Ctx) (p : Place) : Bool :=
  match entrantOf c with
  | .ok d => mayJoin p d
  | _ => false

/-- P-IMM-11: a visitor is let in only where the place is open or lists its DID. -/
theorem visitor_enters_only_open_or_listed (i : Nat) (p : Place) (h : ownerIsCitizen p)
    (hj : joinRoute (some ⟨.nous i, .visitor⟩) p = true) :
    p.built = true ∧ (p.isOpen = true ∨ Did.nous i ∈ p.list) := by
  obtain ⟨j, hj'⟩ := h
  simp [joinRoute, entrantOf, mayJoin, hj'] at hj
  exact ⟨hj.1.1, hj.2⟩

/-- P-IMM-11: an open, built, sound place admits a Nous visitor. -/
theorem visitor_admitted_to_open (i : Nat) (p : Place)
    (hb : p.built = true) (ho : p.isOpen = true) (hd : p.derelict = false) :
    joinRoute (some ⟨.nous i, .visitor⟩) p = true := by
  simp [joinRoute, entrantOf, mayJoin, hb, ho, hd]

/-- P-IMM-11: no other parcel write is ever done for a visitor, whatever its DID. -/
theorem visitor_writes_nothing_else (d : Did) : ∀ v, writerOf (some ⟨d, .visitor⟩) = v → v = .unauthorized := by
  intro v hv; cases d <;> simp [writerOf] at hv <;> exact hv.symm

/-- Only a Nous may enter: no person (citizen or visitor) is ever let in. -/
theorem no_person_enters (i : Nat) (t : Tier) :
    joinRoute (some ⟨.human i, t⟩) ⟨true, true, false, .civicNous 0, [.human i]⟩ = false
    ∧ joinRoute (some ⟨.civicHuman i, t⟩) ⟨true, true, false, .civicNous 0, [.civicHuman i]⟩ = false := by
  cases t <;> simp [joinRoute, entrantOf]

/-- `civicDutyDenies` reads the standing only for a `civic_member`: a visitor is never denied. -/
def dutyMayDeny (t : Tier) (standingDenied : Bool) : Bool := t == .civic_member && standingDenied

/-- P-IMM-06: a visitor is never denied for the civic obligation. -/
theorem visitor_never_denied (s : Bool) : dutyMayDeny .visitor s = false := by
  simp [dutyMayDeny]

#print axioms visitor_enters_only_open_or_listed
#print axioms visitor_admitted_to_open
#print axioms visitor_writes_nothing_else
#print axioms no_person_enters
#print axioms visitor_never_denied

/-! P-IMM-12 — a citizen here is never a visitor (server.ts visitor branch, registry.ts post-issue). -/

/-- The policy hook on a visitor route: a visitor reaches the handler as a visitor only when it is
    not a citizen here (`citizenHere`: standing or an active Civic-DID record; an error counts as
    citizen). Otherwise it is judged on the citizen path (civic duty, frozen). -/
inductive Path where
  | asVisitor | citizenPath
  deriving DecidableEq, Repr

def hookPath (t : Tier) (citizenHere : Option Bool) : Path :=
  match t, citizenHere with
  | .visitor, some false => .asVisitor
  | _, _ => .citizenPath

/-- P-IMM-12: a citizen (or a failed lookup) is never served as a visitor. -/
theorem citizen_never_visitor (t : Tier) (c : Option Bool) (h : c ≠ some false) :
    hookPath t c = .citizenPath := by
  cases t <;> cases c <;> simp_all [hookPath] <;> rename_i b <;> cases b <;> simp_all

structure Pass where
  did : Nat
  visitor : Bool
  live : Bool

/-- `revokeVisitorPasses`: every live visitor pass of the DID is ended. -/
def revokeVisitor (d : Nat) (ps : List Pass) : List Pass :=
  ps.map fun p => if p.did = d ∧ p.visitor then { p with live := false } else p

/-- P-IMM-12: after naturalising, the DID holds no live visitor pass; other passes are untouched. -/
theorem naturalised_holds_no_visitor_pass (d : Nat) (ps : List Pass) :
    ∀ p ∈ revokeVisitor d ps, p.did = d → p.visitor = true → p.live = false := by
  intro p hp hd hv
  simp only [revokeVisitor, List.mem_map] at hp
  obtain ⟨q, _, rfl⟩ := hp
  by_cases hq : q.did = d ∧ q.visitor = true
  · simp [hq]
  · simp [hq] at hd hv ⊢; exact absurd ⟨hd, hv⟩ hq

#print axioms citizen_never_visitor
#print axioms naturalised_holds_no_visitor_pass

end VisitorRights
