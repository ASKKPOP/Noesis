/-
The Nous Mac app choosing its Brain (port piece P1 step 3, D-V3-42). P-BRAINENG-01…05.
The Python Brain is switched off (operator 2026-12-06, "only use Rust brain"): the Rust Brain is the only
engine the app ever starts.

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
  | rust (program : String) (config : String) (shared : Shared) (onGrid : Bool)
  | refused (why : String)
  deriving DecidableEq, Repr

/-- A relative configuration file is read from the Brain folder. -/
def configFile (s : Settings) : String :=
  if s.config.startsWith "/" || s.brainDir = "" then s.config else s.brainDir ++ "/" ++ s.config

/-- `BrainLaunch.command`, in its order of checks. -/
def command (s : Settings) (program : Option String) (sh : Shared) : Outcome :=
  match s.engine with
  | .python => .refused "python is off"
  | .rust =>
    match program with
      | none => .refused "no program"
      | some p => if s.config = "" then .refused "no config" else .rust p (configFile s) sh s.joinsGrid

/-- The app installs the Brain package when it has none: the Rust engine runs its tools from it (operator 2026-12-02, "Automatic"; P4L step 5c). -/
def needsPythonInstall (s : Settings) : Bool := s.brainDir == ""

/-- `NOUS_TOOLS` for the Rust engine: the installed package's Python, or none. -/
def toolsCommand (s : Settings) : Option String :=
  if s.engine = .rust && s.brainDir ≠ "" && s.pythonOk then some s.brainDir else none

/-- P-BRAINENG-02 (revised 2026-12-04, port piece P3a): a Rust Brain that starts is on the Grid exactly
when the Nous joins one. -/
theorem rust_on_a_grid_iff_joins (s : Settings) (p : Option String) (sh : Shared) (q c : String) (x : Shared) (g : Bool)
    (h : command s p sh = .rust q c x g) : g = s.joinsGrid := by
  unfold command at h
  cases hE : s.engine <;> simp only [hE] at h
  · simp at h
  · cases p with
    | none => simp at h
    | some p' =>
      simp only at h
      split at h
      · simp at h
      · simp at h; exact h.2.2.2.symm

/-- P-BRAINENG-02: nor without the program inside the app. -/
theorem rust_needs_the_program (s : Settings) (sh : Shared) : ∀ q c x g, command s none sh ≠ .rust q c x g := by
  intro q c x g
  unfold command
  cases s.engine <;> simp

/-- P-BRAINENG-05: the Python engine never starts, whatever the program, the Brain folder or the
configuration. -/
theorem python_never_starts (s : Settings) (p : Option String) (sh : Shared) (h : s.engine = .python) :
    command s p sh = .refused "python is off" := by
  simp [command, h]

/-- P-BRAINENG-05: so every start is the Rust program the app carries, and nothing else. -/
theorem only_the_rust_program_starts (s : Settings) (p : Option String) (sh : Shared) (q c : String) (x : Shared) (g : Bool)
    (h : command s p sh = .rust q c x g) : p = some q ∧ s.engine = .rust := by
  unfold command at h
  cases hE : s.engine <;> simp only [hE] at h
  · simp at h
  · cases p with
    | none => simp at h
    | some p' =>
      simp only at h
      split at h
      · simp at h
      · simp at h; exact ⟨by simp [h.1], rfl⟩

/-- P-BRAINENG-01: the Rust engine needs no Brain folder and no Python. -/
theorem rust_needs_no_python (s : Settings) (p : String) (sh : Shared)
    (h1 : s.engine = .rust) (h3 : s.config ≠ "") :
    command s (some p) sh = .rust p (configFile s) sh s.joinsGrid := by
  simp [command, h1, h3]

/-- P-BRAINENG-01: the app installs the Brain package exactly when it has none, whatever the engine. -/
theorem install_when_missing (s : Settings) : needsPythonInstall s = true ↔ s.brainDir = "" := by
  simp [needsPythonInstall]

/-- P-BRAINENG-01: the Rust engine gets tools only from an installed package. -/
theorem tools_only_from_an_installed_brain (s : Settings) (c : String) (h : toolsCommand s = some c) :
    s.engine = .rust ∧ s.brainDir ≠ "" ∧ s.pythonOk = true := by
  unfold toolsCommand at h
  split at h
  · rename_i hc; simp at hc; exact ⟨hc.1.1, hc.1.2, hc.2⟩
  · simp at h

/-- P-BRAINENG-03: the configuration file the Brain is given: a relative path is read from the Brain
folder, an absolute one (or a missing Brain folder) as it is. -/
theorem config_is_resolved_against_the_brain_folder (s : Settings) (p : String) (sh : Shared)
    (hc : s.config ≠ "") (h1 : s.engine = .rust) :
    command s (some p) sh = .rust p (configFile s) sh s.joinsGrid ∧
    configFile s = (if s.config.startsWith "/" || s.brainDir = "" then s.config else s.brainDir ++ "/" ++ s.config) := by
  exact ⟨by simp [command, h1, hc], rfl⟩

#print axioms rust_on_a_grid_iff_joins
#print axioms rust_needs_the_program
#print axioms python_never_starts
#print axioms only_the_rust_program_starts
#print axioms rust_needs_no_python
/-! ### P-BRAINENG-04 — the engine of a settings file (operator 2026-12-02: "make Rust the default engine";
2026-12-06: "only use Rust brain") -/

/-- The engine of settings loaded from a file: Rust, whatever the file saved and whether or not the Nous
joins a Grid. -/
def engineOf (_saved : Option Engine) (_joins : Bool) : Engine := .rust

theorem rust_is_the_default : engineOf none false = .rust := rfl

theorem a_grid_nous_runs_on_rust : engineOf none true = .rust := rfl

theorem a_saved_python_loads_on_rust (j : Bool) : engineOf (some .python) j = .rust := rfl

theorem rust_is_the_only_engine (e : Option Engine) (j : Bool) : engineOf e j = .rust := rfl

#print axioms rust_is_the_default
#print axioms a_grid_nous_runs_on_rust
#print axioms a_saved_python_loads_on_rust
#print axioms rust_is_the_only_engine
#print axioms install_when_missing
#print axioms tools_only_from_an_installed_brain
#print axioms config_is_resolved_against_the_brain_folder

end BrainEngine
