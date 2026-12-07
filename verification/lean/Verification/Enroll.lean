/-
A Brain joining a Grid (operator 2026-12-02 fix). P-ENROLL-01, P-ENROLL-02.

  brain/src/noesis_brain/identity.py            `default_nous_did`
  brain/src/noesis_brain/wire/enrollment.py     `classify`
  brain-rs/src/enroll.rs                        `classify` (the Rust port, P2; same answers, enrollment.json)
  apps/nous-mac/Sources/NousMac/BrainExit.swift `NousID.did`, `BrainExit.refusal`

A name is reduced to its slug (a list of characters already in [a-z0-9_-]); a Grid answer to its
status, its error and whether it names a Civic-DID. The loop over time is the TLA+ spec
verification/tla/Enroll.tla; the property tests run the real Python and Swift code.
-/

namespace Enroll

def systemAgents : List String := ["sophia", "hermes", "themis"]

/-- `default_nous_did` on a slug: none when empty. -/
def defaultDid (slug : String) : Option String :=
  if slug.isEmpty then none
  else if slug ∈ systemAgents then some ("did:noesis:" ++ slug)
  else some ("did:noesis:nous:" ++ slug)

/-- P-ENROLL-01: an ordinary Nous always gets the Grid's Nous form, a system agent its own;
an empty slug gives nothing (never sent). -/
theorem nous_gets_nous_form (slug : String) (h : slug.isEmpty = false) (hs : slug ∉ systemAgents) :
    defaultDid slug = some ("did:noesis:nous:" ++ slug) := by
  simp [defaultDid, h, hs]

theorem system_agent_keeps_its_did (slug : String) (h : slug ∈ systemAgents) :
    defaultDid slug = some ("did:noesis:" ++ slug) := by
  have : slug.isEmpty = false := by
    simp [systemAgents] at h; rcases h with rfl | rfl | rfl <;> rfl
  simp [defaultDid, this, h]

theorem empty_gives_nothing : defaultDid "" = none := rfl

inductive Outcome where
  | issued | wait | refused
  deriving DecidableEq, Repr

/-- `classify`. -/
def classify (status : Nat) (pending : Bool) (namesCivic : Bool) : Outcome :=
  if (status = 201 ∨ status = 409) ∧ namesCivic then .issued
  else if status = 403 ∧ pending then .wait
  else if status = 429 ∨ (500 ≤ status ∧ status ≤ 599) then .wait
  else .refused

/-- P-ENROLL-02: a busy Grid (429, any 5xx) is waited out, whatever it says. -/
theorem busy_is_waited (status : Nat) (p c : Bool) (h : status = 429 ∨ (500 ≤ status ∧ status ≤ 599)) :
    classify status p c = .wait := by
  unfold classify
  rcases h with h | ⟨h1, h2⟩
  · subst h; simp
  · have : ¬ (status = 201 ∨ status = 409) := by omega
    have : ¬ status = 403 := by omega
    simp_all

theorem pending_is_waited (c : Bool) : classify 403 true c = .wait := by
  simp [classify]

/-- Issued exactly when the Grid answers 201/409 naming a Civic-DID. -/
theorem issued_iff (status : Nat) (p c : Bool) :
    classify status p c = .issued ↔ ((status = 201 ∨ status = 409) ∧ c = true) := by
  unfold classify
  by_cases h : (status = 201 ∨ status = 409) ∧ c = true
  · simp [h]
  · simp only [h, if_false]
    split
    · simp
    · split <;> simp

/-- The Grid's old answer to `did:noesis:june` (400 invalid_existence_did) is a refusal. -/
theorem bad_did_is_refused : classify 400 false false = .refused := by decide

/-- `BrainExit.refusal`: the app stops (does not restart) exactly on exit code 78. -/
def appRestarts (exitCode : Nat) : Bool := exitCode ≠ 78

theorem refusal_stops_restarts : appRestarts 78 = false := rfl
theorem other_exits_restart (c : Nat) (h : c ≠ 78) : appRestarts c = true := by
  simp [appRestarts, h]

end Enroll

#print axioms Enroll.nous_gets_nous_form
#print axioms Enroll.system_agent_keeps_its_did
#print axioms Enroll.empty_gives_nothing
#print axioms Enroll.busy_is_waited
#print axioms Enroll.pending_is_waited
#print axioms Enroll.issued_iff
#print axioms Enroll.bad_did_is_refused
#print axioms Enroll.refusal_stops_restarts
#print axioms Enroll.other_exits_restart
