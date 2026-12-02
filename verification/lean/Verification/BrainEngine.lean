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
  | rust (program : String) (config : String) (shared : Shared)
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
    if s.joinsGrid then .refused "rust on a grid"
    else match program with
      | none => .refused "no program"
      | some p => if s.config = "" then .refused "no config" else .rust p (configFile s) sh

def needsPythonInstall (s : Settings) : Bool := s.engine == .python && s.brainDir == ""

/-- P-BRAINENG-02: the Rust Brain is never started for a Nous that joins a Grid. -/
theorem rust_never_on_a_grid (s : Settings) (p : Option String) (sh : Shared) (h : s.joinsGrid = true) :
    ∀ q c x, command s p sh ≠ .rust q c x := by
  intro q c x
  unfold command
  cases s.engine <;> simp [h]
  repeat' split
  all_goals simp

/-- P-BRAINENG-02: nor without the program inside the app. -/
theorem rust_needs_the_program (s : Settings) (sh : Shared) : ∀ q c x, command s none sh ≠ .rust q c x := by
  intro q c x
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
    (h1 : s.engine = .rust) (h2 : s.joinsGrid = false) (h3 : s.config ≠ "") :
    command s (some p) sh = .rust p (configFile s) sh := by
  simp [command, h1, h2, h3]

/-- P-BRAINENG-01: the app downloads the Python Brain only for the Python engine. -/
theorem no_download_for_rust (s : Settings) (h : s.engine = .rust) : needsPythonInstall s = false := by
  simp [needsPythonInstall, h]

/-- P-BRAINENG-03: when both engines start, they are given the same Nous and the same file
(a relative path, which Python reads from its Brain folder, is resolved against that folder). -/
theorem same_nous_both_engines (s : Settings) (p : String) (sh : Shared)
    (hp : s.brainDir ≠ "") (hc : s.config ≠ "") (hpy : s.pythonOk = true) (hg : s.joinsGrid = false) :
    command { s with engine := .python } (some p) sh = .python s.brainDir s.config sh ∧
    command { s with engine := .rust } (some p) sh = .rust p (configFile s) sh ∧
    configFile s = (if s.config.startsWith "/" then s.config else s.brainDir ++ "/" ++ s.config) := by
  refine ⟨by simp [command, hp, hpy, hc], by simp [command, hg, hc, configFile], ?_⟩
  unfold configFile
  by_cases hs : s.config.startsWith "/" <;> simp [hs, hp]

#print axioms rust_never_on_a_grid
#print axioms rust_needs_the_program
#print axioms python_ignores_the_program
#print axioms rust_needs_no_python
#print axioms no_download_for_rust
#print axioms same_nous_both_engines

end BrainEngine
