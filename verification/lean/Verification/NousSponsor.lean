/-
Join-a-Grid S2 — Type A Nous Sponsorship Ownership Integrity (P-SPONSOR-01..04).

  grid/src/economy/nous-sponsor-store.ts
  grid/src/api/routes/portal-join-grid.ts
  grid/src/db/schema.ts (migration v113: UNIQUE KEY uq_nous_sponsors_grid_nous)

Proves:
  P-SPONSOR-01: At most one human sponsors any (grid, nous) pair (`claim_preserves_valid`,
                `owns_unique_owner`).
  P-SPONSOR-02: Cross-human hijack attempt is rejected with `.alreadyClaimed` and leaves
                ownership unchanged (`hijack_rejected_preserves_owner`).
  P-SPONSOR-03: Re-claiming by the current owner is idempotent (`self_claim_idempotent`).
  P-SPONSOR-04: Non-owner release is a no-op; owner release clears ownership so a new
                human can claim cleanly (`non_owner_release_noop`,
                `owner_release_clears_and_allows_reclaim`).
-/

namespace NousSponsor

structure SponsorRow where
  grid : String
  human : String
  nous : String
  deriving DecidableEq, Repr

abbrev SponsorTable := List SponsorRow

/-- A table satisfies the single-owner invariant when any two rows for the same
    `(grid, nous)` pair name the exact same human sponsor. -/
def ValidTable (t : SponsorTable) : Prop :=
  ∀ r1 r2 : SponsorRow, r1 ∈ t → r2 ∈ t → r1.grid = r2.grid → r1.nous = r2.nous → r1.human = r2.human

/-- Look up the current human sponsor of `(g, n)`, if any. -/
def sponsorOf (t : SponsorTable) (g n : String) : Option String :=
  (t.find? (fun r => r.grid == g && r.nous == n)).map (fun r => r.human)

/-- Ownership predicate mirroring `NousSponsorStore.owns(grid, human, nous)`. -/
def owns (t : SponsorTable) (g h n : String) : Bool :=
  t.any (fun r => r.grid == g && r.human == h && r.nous == n)

inductive ClaimResult where
  | claimed
  | idempotent
  | alreadyClaimed
  deriving DecidableEq, Repr

/-- Transactional `NousSponsorStore.claim` semantics. -/
def claim (t : SponsorTable) (g h n : String) : SponsorTable × ClaimResult :=
  match sponsorOf t g n with
  | none => (⟨g, h, n⟩ :: t, .claimed)
  | some owner =>
      if owner == h then (t, .idempotent)
      else (t, .alreadyClaimed)

/-- Owner-checked `NousSponsorStore.release` semantics (`DELETE WHERE grid=? AND human=? AND nous=?`). -/
def release (t : SponsorTable) (g h n : String) : SponsorTable × Bool :=
  let kept := t.filter (fun r => !(r.grid == g && r.human == h && r.nous == n))
  (kept, kept.length < t.length)

private theorem sponsorOf_none_implies_absent (t : SponsorTable) (g n : String)
    (hNone : sponsorOf t g n = none) :
    ∀ r ∈ t, ¬(r.grid = g ∧ r.nous = n) := by
  intro r hr hgn
  unfold sponsorOf at hNone
  have hFind : t.find? (fun x => x.grid == g && x.nous == n) = none := by
    cases hf : t.find? (fun x => x.grid == g && x.nous == n) with
    | none => rfl
    | some v => simp [hf] at hNone
  have hFalse := List.find?_eq_none.mp hFind r hr
  simp [hgn.1, hgn.2] at hFalse

private theorem sponsorOf_some_implies_mem (t : SponsorTable) (g n owner : String)
    (hSome : sponsorOf t g n = some owner) :
    ⟨g, owner, n⟩ ∈ t := by
  unfold sponsorOf at hSome
  cases hf : t.find? (fun x => x.grid == g && x.nous == n) with
  | none => simp [hf] at hSome
  | some r =>
      simp [hf] at hSome
      have hMem : r ∈ t := List.mem_of_find?_eq_some hf
      have hPred : (r.grid == g && r.nous == n) = true :=
        List.find?_some (p := fun (x : SponsorRow) => x.grid == g && x.nous == n) hf
      simp only [Bool.and_eq_true, beq_iff_eq] at hPred
      cases r with
      | mk rg rh rn =>
          simp only at hPred hSome
          rcases hPred with ⟨hG, hN⟩
          subst hG
          subst hN
          subst hSome
          exact hMem

/-- P-SPONSOR-01: `claim` always preserves the single-owner invariant `ValidTable`. -/
theorem claim_preserves_valid (t : SponsorTable) (g h n : String) (hValid : ValidTable t) :
    ValidTable (claim t g h n).1 := by
  unfold claim
  cases hSp : sponsorOf t g n with
  | none =>
      dsimp only
      intro r1 r2 h1 h2 hG hN
      simp only [List.mem_cons] at h1 h2
      rcases h1 with rfl | h1
      · rcases h2 with rfl | h2
        · rfl
        · exfalso
          exact sponsorOf_none_implies_absent t g n hSp r2 h2 ⟨hG.symm, hN.symm⟩
      · rcases h2 with rfl | h2
        · exfalso
          exact sponsorOf_none_implies_absent t g n hSp r1 h1 ⟨hG, hN⟩
        · exact hValid r1 r2 h1 h2 hG hN
  | some owner =>
      dsimp only
      by_cases hEq : (owner == h) = true
      · simp [hEq, hValid]
      · simp [hEq, hValid]

/-- P-SPONSOR-01: In any valid table, at most one human satisfies `owns(g, h, n)`. -/
theorem owns_unique_owner (t : SponsorTable) (g h1 h2 n : String)
    (hValid : ValidTable t)
    (hOwns1 : owns t g h1 n = true)
    (hOwns2 : owns t g h2 n = true) :
    h1 = h2 := by
  unfold owns at hOwns1 hOwns2
  rw [List.any_eq_true] at hOwns1 hOwns2
  rcases hOwns1 with ⟨r1, hr1, hp1⟩
  rcases hOwns2 with ⟨r2, hr2, hp2⟩
  simp only [Bool.and_eq_true, beq_iff_eq] at hp1 hp2
  have hEq := hValid r1 r2 hr1 hr2 (hp1.1.1.trans hp2.1.1.symm) (hp1.2.trans hp2.2.symm)
  exact hp1.1.2.symm.trans (hEq.trans hp2.1.2)

/-- P-SPONSOR-02: A cross-human claim on an already-owned `(g, n)` is rejected with
    `.alreadyClaimed`, leaves the table unchanged, keeps `owner` owning, and keeps `h` not owning. -/
theorem hijack_rejected_preserves_owner (t : SponsorTable) (g owner h n : String)
    (hValid : ValidTable t)
    (hSponsor : sponsorOf t g n = some owner)
    (hDiff : owner ≠ h) :
    claim t g h n = (t, .alreadyClaimed) ∧
      owns t g owner n = true ∧
      owns t g h n = false := by
  have hBeqFalse : (owner == h) = false := beq_false_of_ne hDiff
  have hClaim : claim t g h n = (t, .alreadyClaimed) := by
    simp [claim, hSponsor, hBeqFalse]
  have hOwnerMem : ⟨g, owner, n⟩ ∈ t := sponsorOf_some_implies_mem t g n owner hSponsor
  have hOwnsOwner : owns t g owner n = true := by
    unfold owns
    rw [List.any_eq_true]
    exact ⟨⟨g, owner, n⟩, hOwnerMem, by simp⟩
  have hOwnsOther : owns t g h n = false := by
    cases hO : owns t g h n with
    | false => rfl
    | true =>
        exfalso
        exact hDiff (owns_unique_owner t g owner h n hValid hOwnsOwner hO)
  exact ⟨hClaim, hOwnsOwner, hOwnsOther⟩

/-- P-SPONSOR-03: Re-claiming by the current owner is idempotent (table unchanged, `.idempotent`). -/
theorem self_claim_idempotent (t : SponsorTable) (g h n : String)
    (hSponsor : sponsorOf t g n = some h) :
    claim t g h n = (t, .idempotent) ∧ owns t g h n = true := by
  have hClaim : claim t g h n = (t, .idempotent) := by
    simp [claim, hSponsor]
  have hMem : ⟨g, h, n⟩ ∈ t := sponsorOf_some_implies_mem t g n h hSponsor
  have hOwns : owns t g h n = true := by
    unfold owns
    rw [List.any_eq_true]
    exact ⟨⟨g, h, n⟩, hMem, by simp⟩
  exact ⟨hClaim, hOwns⟩

/-- P-SPONSOR-04a: A non-owner calling `release` leaves the table unchanged and returns `false`. -/
theorem non_owner_release_noop (t : SponsorTable) (g owner h n : String)
    (hValid : ValidTable t)
    (hSponsor : sponsorOf t g n = some owner)
    (hDiff : owner ≠ h) :
    release t g h n = (t, false) := by
  have hOwnerMem : ⟨g, owner, n⟩ ∈ t := sponsorOf_some_implies_mem t g n owner hSponsor
  have hFilterEq : t.filter (fun r => !(r.grid == g && r.human == h && r.nous == n)) = t := by
    apply List.filter_eq_self.mpr
    intro r hr
    simp only [Bool.not_eq_true', Bool.and_eq_false_iff, beq_eq_false_iff_ne]
    by_cases hG : r.grid = g
    · by_cases hN : r.nous = n
      · have hHuman : r.human = owner := hValid r ⟨g, owner, n⟩ hr hOwnerMem hG hN
        left; right
        rw [hHuman]
        exact hDiff
      · right; exact hN
    · left; left; exact hG
  unfold release
  rw [hFilterEq]
  simp

/-- P-SPONSOR-04b: `release` preserves `ValidTable`. -/
theorem release_preserves_valid (t : SponsorTable) (g h n : String) (hValid : ValidTable t) :
    ValidTable (release t g h n).1 := by
  intro r1 r2 h1 h2 hG hN
  simp only [release, List.mem_filter] at h1 h2
  exact hValid r1 r2 h1.1 h2.1 hG hN

/-- P-SPONSOR-04c: After the current owner releases `(g, n)`, no sponsor remains and a new
    human `h2` can claim `(g, n)` cleanly. -/
theorem owner_release_clears_and_allows_reclaim (t : SponsorTable) (g owner h2 n : String)
    (hValid : ValidTable t)
    (hSponsor : sponsorOf t g n = some owner) :
    let t1 := (release t g owner n).1
    sponsorOf t1 g n = none ∧
      (claim t1 g h2 n).2 = .claimed ∧
      sponsorOf (claim t1 g h2 n).1 g n = some h2 ∧
      ValidTable (claim t1 g h2 n).1 := by
  have hOwnerMem : ⟨g, owner, n⟩ ∈ t := sponsorOf_some_implies_mem t g n owner hSponsor
  have hReleasedNone : sponsorOf (release t g owner n).1 g n = none := by
    unfold sponsorOf
    have hFindNone :
        (release t g owner n).1.find? (fun r => r.grid == g && r.nous == n) = none := by
      rw [List.find?_eq_none]
      intro r hr
      simp only [release, List.mem_filter, Bool.not_eq_true', Bool.and_eq_false_iff,
        beq_eq_false_iff_ne] at hr
      simp only [Bool.and_eq_true, beq_iff_eq, not_and]
      intro hG hN
      have hH : r.human = owner := hValid r ⟨g, owner, n⟩ hr.1 hOwnerMem hG hN
      rcases hr.2 with (h1 | h2) | h3
      · exact h1 hG
      · exact h2 hH
      · exact h3 hN
    simp [hFindNone]
  have hValid1 : ValidTable (release t g owner n).1 := release_preserves_valid t g owner n hValid
  have hClaimEq : claim (release t g owner n).1 g h2 n = (⟨g, h2, n⟩ :: (release t g owner n).1, .claimed) := by
    simp [claim, hReleasedNone]
  have hSponsorAfter : sponsorOf (⟨g, h2, n⟩ :: (release t g owner n).1) g n = some h2 := by
    simp [sponsorOf]
  refine ⟨hReleasedNone, ?_, ?_, ?_⟩
  · simp [hClaimEq]
  · rw [hClaimEq]
    exact hSponsorAfter
  · exact claim_preserves_valid (release t g owner n).1 g h2 n hValid1

#print axioms claim_preserves_valid
#print axioms owns_unique_owner
#print axioms hijack_rejected_preserves_owner
#print axioms self_claim_idempotent
#print axioms non_owner_release_noop
#print axioms owner_release_clears_and_allows_reclaim

end NousSponsor
