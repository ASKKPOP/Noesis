/-
Model of the deck rule in grid/src/civic/founding-law.ts (crewParcelOf / registryParcelOf /
deckParcels). A zone has `n` rooms on deck 1; registry seq (1-based) maps to (deck, k), k < n, with
seq = (deck − 1)·n + k + 1, for decks 1 … 3 (GENESIS_DECKS_OPEN).
P-DECK-01: the map is one-to-one both ways, and nothing past deck 3 is a room.
P-DECK-02: every room above deck 1 is built as its room on deck 1; every Genesis home is built
(D-NH-16, registry since 2026-12-07; homes above deck 1 were sold empty before).
P-DECK-03: opening skips land that exists, so opening again opens nothing.
Nothing is bounded.
-/
namespace OpenDeck

def decksOpen : Nat := 3

def seqOf (n deck k : Nat) : Nat := (deck - 1) * n + k + 1

def roomOf (n seq : Nat) : Option (Nat × Nat) :=
  if seq < 1 ∨ n = 0 then none
  else if (seq - 1) / n + 1 > decksOpen then none
  else some ((seq - 1) / n + 1, (seq - 1) % n)

theorem room_of_seq (n deck k : Nat) (hk : k < n) (hd1 : 1 ≤ deck) (hd2 : deck ≤ decksOpen) :
    roomOf n (seqOf n deck k) = some (deck, k) := by
  have hn : 0 < n := by omega
  unfold roomOf seqOf decksOpen at *
  have h1 : ((deck - 1) * n + k + 1 - 1) / n = deck - 1 := by
    rw [show (deck - 1) * n + k + 1 - 1 = k + n * (deck - 1) by rw [Nat.mul_comm]; omega]
    rw [Nat.add_mul_div_left _ _ hn, Nat.div_eq_of_lt hk]; omega
  have h2 : ((deck - 1) * n + k + 1 - 1) % n = k := by
    rw [show (deck - 1) * n + k + 1 - 1 = k + n * (deck - 1) by rw [Nat.mul_comm]; omega]
    rw [Nat.add_mul_mod_self_left, Nat.mod_eq_of_lt hk]
  simp only [h1, h2]
  split <;> (try split) <;> simp_all <;> omega

theorem seq_of_room (n seq deck k : Nat) (h : roomOf n seq = some (deck, k)) : seqOf n deck k = seq ∧ deck ≤ decksOpen ∧ 1 ≤ deck := by
  unfold roomOf at h
  split at h
  · simp at h
  · split at h
    · simp at h
    · rename_i h1 h2
      simp only [Option.some.injEq, Prod.mk.injEq] at h
      obtain ⟨rfl, rfl⟩ := h
      have hdm := Nat.div_add_mod (seq - 1) n
      unfold decksOpen at h2 ⊢
      unfold seqOf
      generalize (seq - 1) / n = q at *
      generalize (seq - 1) % n = r at *
      have hd : q + 1 - 1 = q := by omega
      rw [hd, Nat.mul_comm]
      refine ⟨by omega, by omega, by omega⟩

/-- Past deck 3 nothing is a room. -/
theorem past_decks (n seq : Nat) (hn : 0 < n) (h : decksOpen * n < seq) : roomOf n seq = none := by
  unfold roomOf decksOpen at *
  have : 3 ≤ (seq - 1) / n := (Nat.le_div_iff_mul_le hn).mpr (by omega)
  split <;> (try split) <;> simp_all <;> omega

/-- P-DECK-03: opening adds only what is not land; opening again adds nothing. -/
def openMissing (rooms existing : List Nat) : List Nat := rooms.filter (fun r => !existing.contains r)

theorem open_skips (rooms existing : List Nat) (r : Nat) (h : r ∈ openMissing rooms existing) : r ∉ existing := by
  simp [openMissing] at h; exact h.2

theorem open_twice (rooms existing : List Nat) : openMissing rooms (existing ++ openMissing rooms existing) = [] := by
  unfold openMissing
  rw [List.filter_eq_nil_iff]
  intro r hr
  by_cases h : r ∈ existing
  · simp [h]
  · simp [h, hr]

/-- Whether the crew built a room in each wing (CREW_WING_STRUCTURE in founding-law.ts: a wing
with a structure). Wing F holds only empty shells since crew plan C; any other name is no wing. -/
def wingBuilt (wing : String) : Bool :=
  wing = "hub" ∨ wing = "A" ∨ wing = "B" ∨ wing = "C" ∨ wing = "D" ∨ wing = "E" ∨ wing = "P"

/-- P-DECK-02: what a room is built as on a deck (crewBuiltStructureOf): as its wing, on every deck. -/
def builtOn (wing : String) (_deck : Nat) : Bool := wingBuilt wing

/-- Every home (Wings A and D) is built, on every deck (D-NH-16). -/
theorem homes_built (wing : String) (deck : Nat) (hw : wing = "A" ∨ wing = "D") :
    builtOn wing deck = true := by
  rcases hw with h | h <;> simp [builtOn, wingBuilt, h]

/-- A room above deck 1 is built exactly as its room on deck 1. -/
theorem as_below (wing : String) (deck : Nat) : builtOn wing deck = builtOn wing 1 := by
  simp [builtOn]

end OpenDeck

#print axioms OpenDeck.room_of_seq
#print axioms OpenDeck.seq_of_room
#print axioms OpenDeck.past_decks
#print axioms OpenDeck.open_skips
#print axioms OpenDeck.open_twice
#print axioms OpenDeck.homes_built
#print axioms OpenDeck.as_below
