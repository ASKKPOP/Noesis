/-
Model of the deck rule in grid/src/civic/founding-law.ts (crewParcelOf / registryParcelOf /
deckParcels). A zone has `n` rooms on deck 1; registry seq (1-based) maps to (deck, k), k < n, with
seq = (deck − 1)·n + k + 1, for decks 1 … 3 (GENESIS_DECKS_OPEN).
P-DECK-01: the map is one-to-one both ways, and nothing past deck 3 is a room.
P-DECK-02: homes above deck 1 are sold empty; other rooms are built as the room below.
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

/-- P-DECK-02: what a room is built as on a deck. Above deck 1 every home (Wings A and D) is sold
empty; every other room is built exactly as its deck-1 room (crewBuiltStructureOf). -/
def builtOn (wing : String) (deck : Nat) (d1Built : Bool) : Bool :=
  if 1 < deck ∧ (wing = "A" ∨ wing = "D") then false else d1Built

theorem homes_empty_above (wing : String) (deck : Nat) (b : Bool) (hd : 1 < deck) (hw : wing = "A" ∨ wing = "D") :
    builtOn wing deck b = false := by
  simp [builtOn, hd, hw]

theorem others_as_below (wing : String) (deck : Nat) (b : Bool) (hw : wing ≠ "A" ∧ wing ≠ "D") :
    builtOn wing deck b = b := by
  simp [builtOn, hw.1, hw.2]

theorem deck1_unchanged (wing : String) (b : Bool) : builtOn wing 1 b = b := by
  simp [builtOn]

end OpenDeck

#print axioms OpenDeck.room_of_seq
#print axioms OpenDeck.seq_of_room
#print axioms OpenDeck.past_decks
#print axioms OpenDeck.open_skips
#print axioms OpenDeck.open_twice
#print axioms OpenDeck.homes_empty_above
#print axioms OpenDeck.others_as_below
#print axioms OpenDeck.deck1_unchanged
