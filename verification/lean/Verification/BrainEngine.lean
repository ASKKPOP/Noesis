/-
The Nous Mac app choosing its Brain (port piece P1 step 3, D-V3-42). P-BRAINENG-01…03.

  apps/nous-mac/Sources/NousMac/BrainLaunch.swift  `BrainLaunch.command`, `configFile`,
                                                   `needsPythonInstall`

The settings are reduced to what the decision reads; the environment to the entries both
engines must agree on. Behaviour over time (switching while the Brain runs, restarts) is
verification/tla/BrainEngine.tla; the Swift tests run the real code.
-/

namespace BrainEngine

inductive Engine where
  | python | rust
  deriving DecidableEq, Repr

structure Settings where
  engine : Engine
  brainDir : String
  pythonOk : Bool       -- the Python program exists
  config : String
  joinsGrid : Bool      -- the Grid Access switch, or GRID_URL in the extra environment
  deriving Repr

/-- What both engines are given about the Nous (secret, port, host, data folder, name, models). -/
structure Shared where
  dataDir : String
  name : String
  deriving DecidableEq, Repr

inductive Outcome where
  | python (dir : String) (config : String) (shared : Shared)
  | rust (program : String) (config : String) (shared : Shared) (onGrid : Bool)
  | refused (why : String)
  deriving DecidableEq, Repr

/-- A relative configuration file is read from the Brain folder. -/
def configFile (s : Settings) : String :=
  if s.config.startsWith "/" || s.brainDir = "" then s.config else s.brainDir ++ "/" ++ s.config

/-- `BrainLaunch.command`, in its order of checks. -/
def command (s : Settings) (program : Option String) (sh : Shared) : Outcome :=
  match s.engine with
  | .python =>
    if s.brainDir = "" then .refused "not installed"
    else if !s.pythonOk then .refused "no python"
    else if s.config = "" then .refused "no config"
    else .python s.brainDir s.config sh
  | .rust =>
    match program with
      | none => .refused "no program"
      | some p => if s.config = "" then .refused "no config" else .rust p (configFile s) sh s.joinsGrid

/-- The app installs the Brain package when it has none, for either engine: the Python engine runs it,
the Rust engine runs its tools from it (operator 2026-12-02, "Automatic"; P4L step 5c). -/
def needsPythonInstall (s : Settings) : Bool := s.brainDir == ""

/-- `NOUS_TOOLS` for the Rust engine: the installed package's Python, or none. -/
def toolsCommand (s : Settings) : Option String :=
  if s.engine = .rust && s.brainDir ≠ "" && s.pythonOk then some s.brainDir else none

/-- P-BRAINENG-02 (revised 2026-12-04, port piece P3a): a Rust Brain that starts is on the Grid exactly
when the Nous joins one. -/
theorem rust_on_a_grid_iff_joins (s : Settings) (p : Option String) (sh : Shared) (q c : String) (x : Shared) (g : Bool)
    (h : command s p sh = .rust q c x g) : g = s.joinsGrid := by
  unfold command at h
  revert h
  cases s.engine <;> simp
  · repeat' split
    all_goals simp
  · cases p with
    | none => simp
    | some p' =>
      simp only
      split
      · simp
      · intro h; simp at h; exact h.2.2.2.symm

/-- P-BRAINENG-02: nor without the program inside the app. -/
theorem rust_needs_the_program (s : Settings) (sh : Shared) : ∀ q c x g, command s none sh ≠ .rust q c x g := by
  intro q c x g
  unfold command
  cases s.engine <;> simp
  repeat' split
  all_goals simp

/-- P-BRAINENG-01: the Python engine does not depend on the Rust program (it starts as before). -/
theorem python_ignores_the_program (s : Settings) (p q : Option String) (sh : Shared) (h : s.engine = .python) :
    command s p sh = command s q sh := by
  simp [command, h]

/-- P-BRAINENG-01: the Rust engine needs no Brain folder and no Python. -/
theorem rust_needs_no_python (s : Settings) (p : String) (sh : Shared)
    (h1 : s.engine = .rust) (h3 : s.config ≠ "") :
    command s (some p) sh = .rust p (configFile s) sh s.joinsGrid := by
  simp [command, h1, h3]

/-- P-BRAINENG-01: the app installs the Brain package exactly when it has none, whatever the engine. -/
theorem install_when_missing (s : Settings) : needsPythonInstall s = true ↔ s.brainDir = "" := by
  simp [needsPythonInstall]

/-- P-BRAINENG-01: the Rust engine gets tools only from an installed package, and the Python engine
never gets them this way. -/
theorem tools_only_from_an_installed_brain (s : Settings) (c : String) (h : toolsCommand s = some c) :
    s.engine = .rust ∧ s.brainDir ≠ "" ∧ s.pythonOk = true := by
  unfold toolsCommand at h
  split at h
  · rename_i hc; simp at hc; exact ⟨hc.1.1, hc.1.2, hc.2⟩
  · simp at h

/-- P-BRAINENG-03: when both engines start, they are given the same Nous and the same file
(a relative path, which Python reads from its Brain folder, is resolved against that folder). -/
theorem same_nous_both_engines (s : Settings) (p : String) (sh : Shared)
    (hp : s.brainDir ≠ "") (hc : s.config ≠ "") (hpy : s.pythonOk = true) :
    command { s with engine := .python } (some p) sh = .python s.brainDir s.config sh ∧
    command { s with engine := .rust } (some p) sh = .rust p (configFile s) sh s.joinsGrid ∧
    configFile s = (if s.config.startsWith "/" then s.config else s.brainDir ++ "/" ++ s.config) := by
  refine ⟨by simp [command, hp, hpy, hc], by simp [command, hc, configFile], ?_⟩
  unfold configFile
  by_cases hs : s.config.startsWith "/" <;> simp [hs, hp]

#print axioms rust_on_a_grid_iff_joins
#print axioms rust_needs_the_program
#print axioms python_ignores_the_program
#print axioms rust_needs_no_python
/-! ### P-BRAINENG-04 — the default engine (operator 2026-12-02: "make Rust the default engine") -/

/-- The engine of settings that name none (new, or saved before the switch existed): Rust, except for a
Nous that joins a Grid, which only the Python Brain runs; a saved choice is kept. -/
def engineOf (saved : Option Engine) (joins : Bool) : Engine :=
  match saved with
  | some e => e
  | none => if joins then .python else .rust

theorem rust_is_the_default : engineOf none false = .rust := rfl

theorem a_grid_nous_stays_on_python : engineOf none true = .python := rfl

theorem a_choice_is_kept (e : Engine) (j : Bool) : engineOf (some e) j = e := rfl

#print axioms rust_is_the_default
#print axioms a_grid_nous_stays_on_python
#print axioms a_choice_is_kept
#print axioms install_when_missing
#print axioms tools_only_from_an_installed_brain
#print axioms same_nous_both_engines

end BrainEngine
