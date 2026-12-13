namespace JoinedWorkEvidence

structure Slot where
  grid : Nat
  version : Nat
  deriving DecidableEq

def evidenceFor (joined : Option Nat) (read : Slot) (ok : Bool) : Option Slot :=
  if joined = some read.grid ∧ ok then some read else none

def canPost (joined : Option Nat) (work : Slot) (evidence : Option Slot) (active : Bool) : Bool :=
  decide (active = true ∧ joined = some work.grid ∧ evidence = some work)

-- P-JOINWORK-01
theorem post_requires_joined_read (joined : Option Nat) (work read : Slot) (ok active : Bool)
    (allowed : canPost joined work (evidenceFor joined read ok) active = true) :
    active = true ∧ joined = some work.grid ∧ read = work ∧ ok = true := by
  simp only [canPost, decide_eq_true_eq] at allowed
  obtain ⟨authority, same, proof⟩ := allowed
  unfold evidenceFor at proof
  split at proof <;> simp_all

def acceptsReceipt (sent : Slot) (receipt : Slot) (ok : Bool) : Bool :=
  decide (ok = true ∧ receipt.grid = sent.grid ∧ receipt.version = sent.version + 1)

-- P-JOINWORK-02
theorem receipt_requires_next_version (sent receipt : Slot) (ok : Bool)
    (accepted : acceptsReceipt sent receipt ok = true) :
    ok = true ∧ receipt.grid = sent.grid ∧ receipt.version = sent.version + 1 := by
  simpa [acceptsReceipt] using accepted

-- None is a refused launch. Some none is a launch on the local clock.
def destination (selected legacy : Option Nat) (enabled : Bool) : Option (Option Nat) :=
  if enabled then selected.map some else some legacy

-- P-JOINROUTE-01
theorem selected_grid_is_authoritative (selected legacy : Option Nat) (grid : Option Nat)
    (launched : destination selected legacy true = some grid) :
    ∃ id, selected = some id ∧ grid = some id := by
  cases selected with
  | none => simp [destination] at launched
  | some id =>
    simp [destination] at launched
    exact ⟨id, rfl, launched.symm⟩

-- P-JOINROUTE-01
theorem legacy_only_when_switch_off (selected legacy : Option Nat) :
    destination selected legacy false = some legacy := by
  simp [destination]

-- A progress payload carries the actual reads captured for its step.
def attachReferences (note : String) (read : List Slot) : Option (String × List Slot) :=
  if read.isEmpty then none else some (note, read)

-- P-JOINWORK-03
theorem progress_requires_captured_reads (note sentNote : String) (read refs : List Slot)
    (sent : attachReferences note read = some (sentNote, refs)) :
    refs = read ∧ refs ≠ [] := by
  cases read with
  | nil => simp [attachReferences] at sent
  | cons head tail =>
    simp [attachReferences] at sent
    refine ⟨sent.2.symm, ?_⟩
    rw [← sent.2]
    simp

#print axioms progress_requires_captured_reads
#print axioms post_requires_joined_read
#print axioms receipt_requires_next_version
#print axioms selected_grid_is_authoritative
#print axioms legacy_only_when_switch_off
end JoinedWorkEvidence
