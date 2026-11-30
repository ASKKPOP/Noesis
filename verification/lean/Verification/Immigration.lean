/-
Model of the border of a Grid (D-V3-48, Genesis Immigration Center, Area B).

  grid/src/immigration/border.ts           `decideAdmission`, `foreignGrids` (the border's entry
                                           function runs the lookups, then this decision)
  grid/src/api/preHandlers/insideGate.ts   `gateDecision`
  grid/src/economy/civic-due-driver.ts     `listDutyMembers`

Grid names are compared lower-cased in the code; here they are already normalised strings.
The standing is Area A's answer (`PassportStanding`): `exists_`, whether its kind is known, and the
Grid lists. `none` for the standing is a lookup that failed. Nothing here is bounded; the
lifecycle over time (passes expiring, Join, sanctions, restarts, the mode switch) is the TLA+ spec
verification/tla/Immigration.tla, and the property tests run the real code against this order.
-/

namespace Immigration

structure Standing where
  exists_ : Bool
  hasKind : Bool
  citizenOf : List String
  frozenIn : List String
  exiledFrom : List String

inductive Foreign where
  | none | confirmed | unconfirmed
  deriving DecidableEq, Repr

structure Facts where
  gridName : String
  proofOk : Bool
  standing : Option Standing
  isPrivate : Bool
  foreign : Foreign

inductive Reason where
  | unknown_did | frozen | exiled | foreign_unconfirmed | not_permitted | lookup_failed | bad_proof
  deriving DecidableEq, Repr

inductive Decision where
  | citizen | visit | refused (r : Reason)
  deriving DecidableEq, Repr

/-- `foreignGrids`: the other Grids where the holder is an in-force citizen. -/
def foreignGrids (s : Standing) (here : String) : List String :=
  s.citizenOf.filter (fun g => g != here)

/-- `decideAdmission`, branch for branch, first match wins. -/
def decideAdmission (f : Facts) : Decision :=
  if f.proofOk = false then .refused .bad_proof else
  match f.standing with
  | none => .refused .lookup_failed
  | some s =>
    if s.exists_ = false ∨ s.hasKind = false then .refused .unknown_did
    else if f.gridName ∈ s.frozenIn then .refused .frozen
    else if f.gridName ∈ s.exiledFrom then .refused .exiled
    else if f.gridName ∈ s.citizenOf then .citizen
    else if f.isPrivate = true then .refused .not_permitted
    else if foreignGrids s f.gridName ≠ [] ∧ f.foreign ≠ .confirmed then .refused .foreign_unconfirmed
    else .visit

/-- The decision once the proof is shown and the standing read, as a plain chain of tests. -/
theorem decide_some (f : Facts) (s : Standing) (hp : f.proofOk = true) (hs : f.standing = some s) :
    decideAdmission f =
      (if s.exists_ = false ∨ s.hasKind = false then .refused .unknown_did
       else if f.gridName ∈ s.frozenIn then .refused .frozen
       else if f.gridName ∈ s.exiledFrom then .refused .exiled
       else if f.gridName ∈ s.citizenOf then .citizen
       else if f.isPrivate = true then .refused .not_permitted
       else if foreignGrids s f.gridName ≠ [] ∧ f.foreign ≠ .confirmed then .refused .foreign_unconfirmed
       else .visit) := by
  unfold decideAdmission
  simp [hp, hs]

/-- Not refused means the proof was shown and the standing was read. -/
theorem not_refused_has_standing (f : Facts) (h : ∀ r, decideAdmission f ≠ .refused r) :
    f.proofOk = true ∧ ∃ s, f.standing = some s := by
  cases hp : f.proofOk with
  | false => exact absurd (by unfold decideAdmission; simp [hp]) (h .bad_proof)
  | true =>
    cases hst : f.standing with
    | none => exact absurd (by unfold decideAdmission; simp [hp, hst]) (h .lookup_failed)
    | some s => exact ⟨rfl, s, rfl⟩

/-- P-IMM-03: a passport this Grid froze or exiled is never let in, as citizen or as visitor. -/
theorem sanctioned_never_let_in (f : Facts) (s : Standing) (hs : f.standing = some s)
    (hb : f.gridName ∈ s.frozenIn ∨ f.gridName ∈ s.exiledFrom) :
    decideAdmission f ≠ .citizen ∧ decideAdmission f ≠ .visit := by
  cases hp : f.proofOk with
  | false => unfold decideAdmission; simp [hp]
  | true =>
    rw [decide_some f s hp hs]
    by_cases h1 : s.exists_ = false ∨ s.hasKind = false
    · simp [h1]
    · by_cases h2 : f.gridName ∈ s.frozenIn
      · simp [h1, h2]
      · have h3 : f.gridName ∈ s.exiledFrom := hb.resolve_left h2
        simp [h1, h2, h3]

/-- P-IMM-04: a visitor pass follows only a shown proof and a passing standing — known, not frozen
or exiled here, not already a citizen here, a public Grid — and, for a holder who is a citizen of
other Grids, a confirmation of every such citizenship. -/
theorem visit_only_after_checks (f : Facts) (h : decideAdmission f = .visit) :
    f.proofOk = true ∧ ∃ s, f.standing = some s ∧ s.exists_ = true ∧ s.hasKind = true ∧
      f.gridName ∉ s.frozenIn ∧ f.gridName ∉ s.exiledFrom ∧ f.gridName ∉ s.citizenOf ∧
      f.isPrivate = false ∧ (foreignGrids s f.gridName = [] ∨ f.foreign = .confirmed) := by
  obtain ⟨hp, s, hs⟩ := not_refused_has_standing f (fun r hr => by rw [h] at hr; cases hr)
  refine ⟨hp, s, hs, ?_⟩
  rw [decide_some f s hp hs] at h
  by_cases h1 : s.exists_ = false ∨ s.hasKind = false
  · simp [h1] at h
  by_cases h2 : f.gridName ∈ s.frozenIn
  · simp [h1, h2] at h
  by_cases h3 : f.gridName ∈ s.exiledFrom
  · simp [h1, h2, h3] at h
  by_cases h4 : f.gridName ∈ s.citizenOf
  · simp [h1, h2, h3, h4] at h
  by_cases h5 : f.isPrivate = true
  · simp [h1, h2, h3, h4, h5] at h
  by_cases h6 : foreignGrids s f.gridName ≠ [] ∧ f.foreign ≠ .confirmed
  · simp [h1, h2, h3, h4, h5, h6] at h
  simp only [not_or, Bool.not_eq_false] at h1
  refine ⟨h1.1, h1.2, h2, h3, h4, by simpa using h5, ?_⟩
  by_cases he : foreignGrids s f.gridName = []
  · exact Or.inl he
  · exact Or.inr (Classical.byContradiction fun hc => h6 ⟨he, hc⟩)

/-- A failed lookup or a missing proof is always a refusal (fail-closed). -/
theorem fail_closed (f : Facts) (h : f.proofOk = false ∨ f.standing = none) :
    ∃ r, decideAdmission f = .refused r := by
  rcases h with h | h
  · exact ⟨.bad_proof, by unfold decideAdmission; simp [h]⟩
  · cases hp : f.proofOk with
    | false => exact ⟨.bad_proof, by unfold decideAdmission; simp [hp]⟩
    | true => exact ⟨.lookup_failed, by unfold decideAdmission; simp [hp, h]⟩

/-- One issuing Grid's answer as the border reads it (`classifyForeign`). -/
inductive ForeignAnswer where
  | confirmed | not_in_force | unconfirmed
  deriving DecidableEq, Repr

/-- `foreignStep`: no answers is `none`; any unknowable answer refuses; a citizenship not in force
at its home Grid never does (lead ruling 2026-11-29). -/
def foreignStep (answers : List ForeignAnswer) : Foreign :=
  if answers = [] then .none
  else if answers.any (· == .unconfirmed) then .unconfirmed else .confirmed

/-- P-IMM-09: one passport, one answer — adding a citizenship its home Grid reports not in force
never changes the foreign step's answer when there was at least one other answer. -/
theorem not_in_force_ignored (answers : List ForeignAnswer) (h : answers ≠ []) :
    foreignStep (.not_in_force :: answers) = foreignStep answers := by
  unfold foreignStep
  simp [h]

/-- P-IMM-09: answers that are all "not in force" are never a refusal. -/
theorem only_unknowable_refuses (answers : List ForeignAnswer) :
    foreignStep answers = .unconfirmed ↔ ∃ a ∈ answers, a = .unconfirmed := by
  unfold foreignStep
  by_cases h : answers = []
  · subst h; simp
  · simp [h, List.any_eq_true]

/-- Answers that are all "not in force" (and at least one) are `confirmed`, never a refusal. -/
theorem all_not_in_force_confirmed (n : Nat) :
    foreignStep (List.replicate (n + 1) .not_in_force) = .confirmed := by
  unfold foreignStep
  simp [List.any_eq_true, List.mem_replicate]

/-- The standing with every foreign citizenship dropped (what the Portal shows once its record
has caught up with Grids that froze them). -/
def dropForeign (s : Standing) (here : String) : Standing :=
  { s with citizenOf := s.citizenOf.filter (fun g => g == here) }

theorem dropForeign_mem (s : Standing) (here : String) :
    here ∈ (dropForeign s here).citizenOf ↔ here ∈ s.citizenOf := by
  simp [dropForeign, List.mem_filter]

theorem dropForeign_no_foreign (s : Standing) (here : String) :
    foreignGrids (dropForeign s here) here = [] := by
  unfold foreignGrids dropForeign
  simp only [List.filter_filter]
  apply List.filter_eq_nil_iff.mpr
  intro g _
  by_cases h : g = here <;> simp [h]

/-- P-IMM-09 at the border: one passport, one answer. A holder whose every foreign citizenship
its home Grid reports not in force gets the same decision as the same holder with those
citizenships gone from the Portal's record. -/
theorem stale_citizenship_same_decision (f : Facts) (s : Standing) (hs : f.standing = some s) (n : Nat)
    (hf : f.foreign = foreignStep (List.replicate (n + 1) .not_in_force)) :
    decideAdmission f = decideAdmission { f with standing := some (dropForeign s f.gridName), foreign := .none } := by
  rw [all_not_in_force_confirmed] at hf
  unfold decideAdmission
  simp only [hs, dropForeign_mem, dropForeign_no_foreign, hf]
  simp [dropForeign]

/-- What the decision does to the world: a visit adds a pass; nothing else is written. -/
structure World where
  civic : List (String × String)   -- (grid, existence-DID) with a Civic-DID
  passes : List String

def applyDecision (w : World) (did : String) : Decision → World
  | .visit => { w with passes := did :: w.passes }
  | _ => w

/-- P-IMM-05: the border never creates, changes or removes a Civic-DID, whatever it decides. -/
theorem border_never_issues_civic (w : World) (did : String) (f : Facts) :
    (applyDecision w did (decideAdmission f)).civic = w.civic := by
  cases decideAdmission f <;> rfl

/-- P-IMM-05, the other half: the answer `citizen` only reports a citizenship the standing already
holds here (it never makes one). -/
theorem citizen_only_if_already (f : Facts) (h : decideAdmission f = .citizen) :
    ∃ s, f.standing = some s ∧ f.gridName ∈ s.citizenOf := by
  obtain ⟨hp, s, hs⟩ := not_refused_has_standing f (fun r hr => by rw [h] at hr; cases hr)
  refine ⟨s, hs, ?_⟩
  rw [decide_some f s hp hs] at h
  by_cases h1 : s.exists_ = false ∨ s.hasKind = false
  · simp [h1] at h
  by_cases h2 : f.gridName ∈ s.frozenIn
  · simp [h1, h2] at h
  by_cases h3 : f.gridName ∈ s.exiledFrom
  · simp [h1, h2, h3] at h
  by_cases h4 : f.gridName ∈ s.citizenOf
  · exact h4
  by_cases h5 : f.isPrivate = true
  · simp [h1, h2, h3, h4, h5] at h
  by_cases h6 : foreignGrids s f.gridName ≠ [] ∧ f.foreign ≠ .confirmed
  · simp [h1, h2, h3, h4, h5, h6] at h
  · simp [h1, h2, h3, h4, h5, h6] at h

/-- The inside gate (`gateDecision`). `none` for the tier is an anonymous caller. -/
inductive Tier where
  | human_visitor | visitor | civic_member | government
  deriving DecidableEq, Repr

inductive Cls where
  | outside | inside
  deriving DecidableEq, Repr

inductive CitizenState where
  | citizen | frozen | exiled | none | error
  deriving DecidableEq, Repr

def gateAllows (cls : Cls) (exempt : Bool) (tier : Option Tier) (c : CitizenState) : Bool :=
  if cls = .outside ∨ exempt = true then true
  else match tier with
    | some .visitor => true
    | some .government => true
    | some .civic_member => c == .citizen
    | some .human_visitor => c == .citizen
    | none => false

/-- P-IMM-07 (outside half): an outside route answers every caller, whatever the border knows. -/
theorem outside_always_open (e : Bool) (t : Option Tier) (c : CitizenState) :
    gateAllows .outside e t c = true := by
  simp [gateAllows]

/-- P-IMM-07 / P-IMM-08: a non-exempt inside route answers only a visitor-pass holder, a
Government session, or a caller whose citizenship here is in force (not frozen, not exiled). -/
theorem inside_needs_pass_or_citizenship (t : Option Tier) (c : CitizenState)
    (h : gateAllows .inside false t c = true) :
    t = some .visitor ∨ t = some .government ∨
      ((t = some .civic_member ∨ t = some .human_visitor) ∧ c = .citizen) := by
  unfold gateAllows at h
  simp only [reduceCtorEq, false_or, Bool.false_eq_true, if_false] at h
  cases t with
  | none => simp at h
  | some t =>
    cases t <;> simp_all

/-- P-IMM-08: a frozen or exiled citizen is refused an inside route unless it holds a live pass —
and tryDid gives no pass-tier to a passport frozen or exiled here. -/
theorem barred_citizen_refused (t : Option Tier) (c : CitizenState) (hc : c = .frozen ∨ c = .exiled)
    (ht : t ≠ some .visitor) (hg : t ≠ some .government) :
    gateAllows .inside false t c = false := by
  rcases hc with rfl | rfl <;> cases t with
  | none => simp [gateAllows]
  | some t => cases t <;> simp_all [gateAllows]

/-- The civic obligation's member list (`listDutyMembers`): active Civic-DIDs of this Grid, Nous only. -/
structure CivicRow where
  grid : String
  civicDid : String
  active : Bool
  human : Bool

def dutyMembers (rows : List CivicRow) (grid : String) : List String :=
  (rows.filter (fun r => r.grid == grid && r.active && !r.human)).map (·.civicDid)

/-- P-IMM-06: everyone the obligation charges holds an active Civic-DID in this Grid. -/
theorem duty_member_is_citizen (rows : List CivicRow) (g m : String) (h : m ∈ dutyMembers rows g) :
    ∃ r ∈ rows, r.civicDid = m ∧ r.grid = g ∧ r.active = true := by
  unfold dutyMembers at h
  simp only [List.mem_map, List.mem_filter, Bool.and_eq_true, beq_iff_eq] at h
  obtain ⟨r, ⟨hr, ⟨hg, ha⟩, _⟩, rfl⟩ := h
  exact ⟨r, hr, rfl, hg, ha⟩

/-- P-IMM-06: a pass-only holder (no Civic-DID row) is never charged. -/
theorem pass_only_never_charged (rows : List CivicRow) (g d : String)
    (h : ∀ r ∈ rows, r.civicDid ≠ d) : d ∉ dutyMembers rows g := by
  intro hm
  obtain ⟨r, hr, hrd, _, _⟩ := duty_member_is_citizen rows g d hm
  exact h r hr hrd

#print axioms decide_some
#print axioms sanctioned_never_let_in
#print axioms visit_only_after_checks
#print axioms fail_closed
#print axioms border_never_issues_civic
#print axioms citizen_only_if_already
#print axioms outside_always_open
#print axioms inside_needs_pass_or_citizenship
#print axioms barred_citizen_refused
#print axioms duty_member_is_citizen
#print axioms pass_only_never_charged
#print axioms not_in_force_ignored
#print axioms only_unknowable_refuses
#print axioms all_not_in_force_confirmed
#print axioms stale_citizenship_same_decision

end Immigration
