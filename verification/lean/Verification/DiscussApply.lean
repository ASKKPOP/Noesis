namespace DiscussApply

-- The UI exposes a proposal ID only for a valid reply. Send and reset clear it.
def consume (ready : Option Nat) (id : Nat) (explicit : Bool) : Option Nat × Bool :=
  if explicit && ready == some id then (none, true) else (ready, false)

-- P-DISCAPPLY-01 A successful Apply requires the current proposal and blocks every replay.
theorem currentOnce (ready : Option Nat) (id other : Nat) (explicit : Bool) :
    ((consume ready id explicit).2 = true ↔ explicit = true ∧ ready = some id) ∧
    ((consume ready id explicit).2 = true →
      (consume (consume ready id explicit).1 other true).2 = false) ∧
    (consume none id explicit).2 = false := by
  by_cases h : ready = some id <;> cases explicit <;> simp [consume, h]

-- Each string is a normalized title. valid covers field and size checks.
def create (pages batch : List String) (valid : Bool) : List String :=
  if valid ∧ batch.Nodup ∧ batch.all (fun title => !pages.contains title) then
    pages ++ batch
  else pages

-- P-DISCAPPLY-02 A batch is appended in full exactly when valid, distinct and fresh.
theorem atomicCreate (pages batch : List String) (valid : Bool) :
    (create pages batch valid = pages ++ batch ∧ valid = true ∧ batch.Nodup ∧
      ∀ t ∈ batch, t ∉ pages) ∨
    (create pages batch valid = pages ∧
      (valid = false ∨ ¬batch.Nodup ∨ ∃ t ∈ batch, t ∈ pages)) := by
  unfold create
  split
  · rename_i h
    exact Or.inl ⟨rfl, by simpa using h⟩
  · exact Or.inr ⟨rfl, by cases valid <;> by_cases hd : batch.Nodup <;> simp_all⟩

#print axioms currentOnce
#print axioms atomicCreate
end DiscussApply
