namespace OMLX

inductive Provider where
  | ollama
  | omlx
  deriving DecidableEq

structure Route where
  provider : Provider
  model : String
  sendKey : Bool

def start (provider : Provider) (loopback : Bool) (model : Option String) (key : Bool) :
    Option Route :=
  match provider, model with
  | .omlx, some name => if loopback then some ⟨.omlx, name, key⟩ else none
  | .omlx, none => none
  | .ollama, some name => some ⟨.ollama, name, false⟩
  | .ollama, none => none

-- P-OMLX-01
theorem omlx_exact_model {loopback key : Bool} {name : String} {route : Route}
    (started : start .omlx loopback (some name) key = some route) :
    loopback = true ∧ route.provider = .omlx ∧ route.model = name := by
  cases loopback
  · simp [start] at started
  · simp [start] at started
    cases started
    exact ⟨rfl, rfl, rfl⟩

-- P-OMLX-02
theorem ollama_ignores_omlx_key (loopback key : Bool) (model : Option String) :
    start .ollama loopback model key = start .ollama loopback model false := by
  cases model <;> rfl

def selectModel (saved : Provider → Option String) (source : Provider) (name : String) :
    Provider → Option String :=
  fun provider => if provider = source then some name else saved provider

-- P-OMLX-02
theorem preserves_other_model {source other : Provider} (different : other ≠ source)
    (saved : Provider → Option String) (name : String) :
    selectModel saved source name other = saved other := by
  simp [selectModel, different]

def receive (current origin : Nat) (visible received : List String) : List String :=
  if current = origin then received else visible

-- P-OMLX-03
theorem stale_response_keeps_catalog {current origin : Nat} (stale : current ≠ origin)
    (visible received : List String) :
    receive current origin visible received = visible := by
  simp [receive, stale]

def choose (names : List String) (name : String) : Option String :=
  if name ∈ names then some name else none

-- P-OMLX-03
theorem chosen_is_listed {names : List String} {name : String}
    (selected : choose names name = some name) : name ∈ names := by
  by_cases listed : name ∈ names
  · exact listed
  · simp [choose, listed] at selected

#print axioms omlx_exact_model
#print axioms ollama_ignores_omlx_key
#print axioms preserves_other_model
#print axioms stale_response_keeps_catalog
#print axioms chosen_is_listed

end OMLX
