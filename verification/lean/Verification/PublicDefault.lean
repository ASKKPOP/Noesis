namespace PublicDefault

-- P-PUBDEFAULT-01. A missing policy value differs from an explicit opt-out.
def permission (saved : Option Bool) (env : Option String) : Bool :=
  saved.getD (env.getD "on" == "on")

theorem saved_wins (choice : Bool) (env : Option String) :
    permission (some choice) env = choice := by
  rfl

theorem absent_or_exact (env : Option String) :
    permission none env = true ↔ env = none ∨ env = some "on" := by
  cases env <;> simp [permission]

def eligible (saved : Option Bool) (env : Option String)
    (configured automatic paused connector : Bool) : Bool :=
  permission saved env && configured && automatic && !paused && connector

theorem scheduled_only (saved : Option Bool) (env : Option String)
    (c a p k : Bool) :
    eligible saved env c a p k = true ↔
      permission saved env = true ∧ c = true ∧ a = true ∧ p = false ∧ k = true := by
  simp [eligible, and_assoc]

theorem opt_out_blocks (newEnv : Option String) (c a p k : Bool) :
    eligible (some false) newEnv c a p k = false := by
  simp [eligible, saved_wins]

#print axioms saved_wins
#print axioms absent_or_exact
#print axioms scheduled_only
#print axioms opt_out_blocks
-- P-PUBLICREAD-01. Distinct from the general search connector.
def readerReady (authorized configured automatic paused current genesis free restricted terminal : Bool) : Bool :=
  authorized && configured && automatic && !paused && current && genesis && free && restricted && !terminal

theorem reader_only (auth cfg auto paused current genesis free restricted terminal : Bool) :
    readerReady auth cfg auto paused current genesis free restricted terminal = true ↔
      auth = true ∧ cfg = true ∧ auto = true ∧ paused = false ∧ current = true ∧
      genesis = true ∧ free = true ∧ restricted = true ∧ terminal = false := by
  simp [readerReady, and_assoc]

-- Model the result of hashing bytes, with arbitrary digests, not the hash algorithm.
def saveSource (rechecked : Bool) (status : Nat) (received pinned : String) : Bool :=
  rechecked && decide (status = 200) && decide (received = pinned)

theorem verified_source (rechecked : Bool) (status : Nat) (received pinned : String) :
    saveSource rechecked status received pinned = true ↔
      rechecked = true ∧ status = 200 ∧ received = pinned := by
  simp [saveSource, and_assoc]

-- Only the initial request has a destination. Responses cannot enqueue a next hop.
def destination (hop : Nat) : Option String :=
  if hop = 0 then some "https://www.rfc-editor.org/rfc/rfc9309.txt" else none

theorem fixed_source : destination 0 = some "https://www.rfc-editor.org/rfc/rfc9309.txt" := by
  rfl

theorem no_redirect (hop : Nat) : destination (hop + 1) = none := by
  simp [destination]

#print axioms reader_only
#print axioms verified_source
#print axioms fixed_source
#print axioms no_redirect
end PublicDefault
