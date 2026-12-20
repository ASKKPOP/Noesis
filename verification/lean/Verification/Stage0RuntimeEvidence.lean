namespace Stage0RuntimeEvidence

structure CaseEvidence where
  reviewed : Bool
  selectorMatches : Bool
  exitPassed : Bool
  passCount : Nat
  markerCount : Nat
  markerMatches : Bool
  sourceCurrent : Bool
  artifactCurrent : Bool
  environmentSafe : Bool

def receipt (e : CaseEvidence) : Bool :=
  e.reviewed && e.selectorMatches && e.exitPassed && (e.passCount == 1) &&
  (e.markerCount == 1) && e.markerMatches && e.sourceCurrent && e.artifactCurrent && e.environmentSafe

def certified (e : CaseEvidence) (otherCases : Bool) : Bool := receipt e && otherCases

-- P-GOALRUNTIME-01
theorem exact_evidence (e : CaseEvidence) (h : receipt e = true) :
    e.reviewed = true ∧ e.selectorMatches = true ∧ e.exitPassed = true ∧ e.passCount = 1 ∧
    e.markerCount = 1 ∧ e.markerMatches = true ∧ e.sourceCurrent = true ∧ e.artifactCurrent = true := by
  simp [receipt] at h
  rcases h with ⟨⟨⟨⟨⟨⟨⟨⟨a,b⟩,c⟩,d⟩,f⟩,g⟩,i⟩,j⟩,_⟩
  exact ⟨a,b,c,d,f,g,i,j⟩

-- P-GOALRUNTIME-02
theorem complete_evidence (e : CaseEvidence) (otherCases : Bool) (h : certified e otherCases = true) :
    receipt e = true ∧ otherCases = true := by
  simpa [certified] using h

-- P-GOALRUNTIME-03: the isolated runner's explicit environment and release-only verdict.
def fixtureEnvironmentKeys : List String :=
  ["HOME", "TMPDIR", "PATH", "LANG", "LC_ALL", "NOESIS_STAGE0_FIXTURE_ONLY",
   "PYTHONDONTWRITEBYTECODE", "PYTEST_DISABLE_PLUGIN_AUTOLOAD"]

def releaseVerdict (e : CaseEvidence) (others : Bool) : Bool × Bool :=
  (certified e others, false)

theorem isolated_evaluation (e : CaseEvidence) (others : Bool) (h : receipt e = true) :
    e.environmentSafe = true ∧ (releaseVerdict e others).2 = false := by
  constructor
  · simp [receipt] at h
    exact h.2
  · rfl

theorem excludes_production_credentials :
    "GRID_TEST_ENDPOINT" ∉ fixtureEnvironmentKeys ∧ "NOESIS_FAKE_PRODUCTION_TOKEN" ∉ fixtureEnvironmentKeys := by
  decide

#print axioms exact_evidence
#print axioms complete_evidence
#print axioms isolated_evaluation
#print axioms excludes_production_credentials
end Stage0RuntimeEvidence
