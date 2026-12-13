namespace GenesisBoard

inductive Actor
  | creator | sponsored | otherNous | anonymous | reader (did : Nat)
  deriving DecidableEq

abbrev Grants := Nat → Bool

def read (grants : Grants) : Actor → Bool
  | .creator | .sponsored => true
  | .reader did => grants did
  | _ => false

def setReader (grants : Grants) (who : Actor) (did : Nat) (grant : Bool) : Grants :=
  if who = .creator then fun r => if r = did then grant else grants r else grants

-- P-GBRD-01
theorem private_reads (g : Grants) (a : Actor) :
    read g a = true ↔ a = .creator ∨ a = .sponsored ∨
      ∃ did, a = .reader did ∧ g did = true := by
  cases a <;> simp [read]

theorem revoke_next_read (g : Grants) (did : Nat) :
    read (setReader g .creator did false) (.reader did) = false := by
  simp [read, setReader]

theorem creator_controls_grants (g : Grants) (a : Actor) (did : Nat) (b : Bool)
    (h : a ≠ .creator) : setReader g a did b = g := by
  simp [setReader, h]

-- P-GBRD-02. The revision ordinal stands for its unique ID.
def save (history : List Nat) (a : Actor) (parent value : Nat) : List Nat :=
  if a = .creator ∧ parent = history.length then history ++ [value] else history

theorem append_only (history : List Nat) (a : Actor) (parent value : Nat) :
    let result := save history a parent value
    result.take history.length = history ∧
    (result ≠ history ↔ a = .creator ∧ parent = history.length) := by
  simp only [save]
  split <;> simp_all

theorem stale_retry (history : List Nat) (v w : Nat) :
    let first := save history .creator history.length v
    save first .creator history.length w = first := by
  simp [save]

-- P-GBRD-03. Each slot holds a reading or a gap. The weeks are adjacent UTC slices.
abbrev Week := List (Option Nat)
def count (week : Week) := (week.filter Option.isSome).length

theorem no_inferred_hours (week : Week) :
    count week = week.length ↔ none ∉ week := by
  unfold count
  induction week with
  | nil => simp
  | cons x xs ih =>
    cases x with
    | none =>
      have h := List.length_filter_le Option.isSome xs
      simp
      omega
    | some v => simp [ih]

def analyze (a b : Week) (sim : Bool) :=
  (decide (count a = 168 ∧ count b = 168), a ++ b, if sim then "simulation" else "observed")

theorem complete_weeks (a b : Week) (sim : Bool) (ha : a.length = 168) (hb : b.length = 168) :
    ((analyze a b sim).1 = true ↔ none ∉ a ++ b) ∧
    (analyze a b sim).2.1 = a ++ b ∧ ((analyze a b sim).2.2 = "simulation" ↔ sim = true) := by
  have left := no_inferred_hours a
  have right := no_inferred_hours b
  rw [ha] at left
  rw [hb] at right
  cases sim <;> simp [analyze, left, right]

-- P-GBRD-04. The viewer boundary carries only a route decision.
inductive Route | ignore | authenticatedView
  deriving DecidableEq

def intent (origin trusted : String) (source frame : Option Nat) (anchor admitted : Bool) (extraFields : List String) : Route :=
  if origin = trusted ∧ frame.isSome ∧ source = frame ∧ anchor ∧ admitted ∧ extraFields.isEmpty then .authenticatedView else .ignore

theorem trusted_intent (origin trusted : String) (source frame : Option Nat) (anchor admitted : Bool) (extraFields : List String) :
    intent origin trusted source frame anchor admitted extraFields = .authenticatedView ↔
      origin = trusted ∧ (∃ w, source = some w ∧ frame = some w) ∧
      anchor = true ∧ admitted = true ∧ extraFields = [] := by
  cases frame <;> cases extraFields <;> simp [intent, and_assoc]

#print axioms private_reads
#print axioms revoke_next_read
#print axioms creator_controls_grants
#print axioms append_only
#print axioms stale_retry
#print axioms no_inferred_hours
#print axioms complete_weeks
#print axioms trusted_intent

end GenesisBoard
