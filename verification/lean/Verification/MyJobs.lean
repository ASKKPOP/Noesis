/-
Model of how a Nous learns its own build jobs (2026-12-08, the Sophia loop).

  grid/src/economy/procurement-store.ts   `listMine` (the rows of `GET /api/v1/procurement/contracts/mine`),
                                          `takeAtBudget` (the `already_has_job` refusal, `AlreadyHasJobError`)

A contract is its id, its notice, the Nous that won it (`winnerDid`) and its status. `listMine`
keeps the caller's rows (`WHERE c.winner_did = ?`), puts the live ones (active or built) first
(`ORDER BY (c.status IN ('active','built')) DESC`) and returns at most `limit` (`LIMIT 200`). The
order inside each group (newest first) is not modelled: no property here depends on it. The
refusal names the first live row of the caller (`mine[0]`). Nothing here is bounded.
-/

namespace MyJobs

inductive Status where
  | active | built | settled | fired | cancelled
  deriving DecidableEq, Repr

/-- `status IN ('active','built')`. -/
def Status.live : Status → Bool
  | .active => true
  | .built => true
  | _ => false

structure Contract where
  contractId : Nat
  noticeId : Nat
  winnerDid : Nat
  status : Status
  deriving DecidableEq, Repr

/-- `listMine`: the caller's rows, live first, then the rest, at most `limit`. -/
def listMine (limit : Nat) (cs : List Contract) (n : Nat) : List Contract :=
  let own := cs.filter (fun c => c.winnerDid == n)
  (own.filter (fun c => c.status.live) ++ own.filter (fun c => !c.status.live)).take limit

/-- `takeAtBudget`'s refusal: the caller's first live row, as (contract id, notice id); none when it
holds no live job (then the take is not refused for this reason). -/
def heldJob (cs : List Contract) (n : Nat) : Option (Nat × Nat) :=
  ((cs.filter (fun c => c.winnerDid == n && c.status.live)).head?).map (fun c => (c.contractId, c.noticeId))

theorem len_partition {α : Type} (p : α → Bool) :
    ∀ l : List α, (l.filter p).length + (l.filter (fun x => !p x)).length = l.length
  | [] => rfl
  | x :: xs => by
    have ih := len_partition p xs
    cases h : p x <;> simp [List.filter_cons, h] <;> omega

/-- P-MYJOB-02: mine never returns another Nous's contract. -/
theorem listMine_only_own (limit : Nat) (cs : List Contract) (n : Nat) (c : Contract)
    (h : c ∈ listMine limit cs n) : c.winnerDid = n := by
  unfold listMine at h
  have h' := List.mem_of_mem_take h
  simp only [List.mem_append, List.mem_filter, beq_iff_eq] at h'
  rcases h' with ⟨⟨_, hw⟩, _⟩ | ⟨⟨_, hw⟩, _⟩ <;> exact hw

/-- P-MYJOB-02: every row mine returns is one of the Grid's contracts (it invents none). -/
theorem listMine_from_rows (limit : Nat) (cs : List Contract) (n : Nat) (c : Contract)
    (h : c ∈ listMine limit cs n) : c ∈ cs := by
  unfold listMine at h
  have h' := List.mem_of_mem_take h
  simp only [List.mem_append, List.mem_filter] at h'
  rcases h' with ⟨⟨hc, _⟩, _⟩ | ⟨⟨hc, _⟩, _⟩ <;> exact hc

/-- P-MYJOB-02: under the cap, mine returns every contract the caller won. -/
theorem listMine_complete (limit : Nat) (cs : List Contract) (n : Nat) (c : Contract)
    (hcap : cs.length ≤ limit) (hc : c ∈ cs) (hw : c.winnerDid = n) : c ∈ listMine limit cs n := by
  unfold listMine
  have hlen := len_partition (fun c : Contract => c.status.live) (cs.filter (fun c => c.winnerDid == n))
  have hown := List.length_filter_le (fun c : Contract => c.winnerDid == n) cs
  rw [List.take_of_length_le (by simp only [List.length_append]; omega)]
  simp only [List.mem_append, List.mem_filter, beq_iff_eq]
  cases hl : c.status.live
  · exact Or.inr ⟨⟨hc, hw⟩, by simp⟩
  · exact Or.inl ⟨⟨hc, hw⟩, rfl⟩

/-- P-MYJOB-01: the caller's live jobs always come back, whatever else it has, as long as they fit
under the cap (a Nous holds at most one, and the cap is 200). -/
theorem listMine_has_live (limit : Nat) (cs : List Contract) (n : Nat) (c : Contract)
    (hfit : ((cs.filter (fun c => c.winnerDid == n)).filter (fun c => c.status.live)).length ≤ limit)
    (hc : c ∈ cs) (hw : c.winnerDid = n) (hl : c.status.live = true) : c ∈ listMine limit cs n := by
  unfold listMine
  rw [List.take_append_eq_append_take, List.take_of_length_le hfit]
  apply List.mem_append_left
  simp only [List.mem_append, List.mem_filter, beq_iff_eq]
  exact ⟨⟨hc, hw⟩, hl⟩

/-- P-MYJOB-01: when the caller holds a live job, the first row mine returns is a live job of its own. -/
theorem listMine_live_first (limit : Nat) (cs : List Contract) (n : Nat) (c : Contract)
    (hpos : 0 < limit) (hc : c ∈ cs) (hw : c.winnerDid = n) (hl : c.status.live = true) :
    ∃ d, (listMine limit cs n).head? = some d ∧ d.winnerDid = n ∧ d.status.live = true := by
  simp only [listMine]
  generalize hA : (cs.filter (fun c => c.winnerDid == n)).filter (fun c => c.status.live) = A
  have hmem : c ∈ A := by
    rw [← hA]; simp only [List.mem_filter, beq_iff_eq]; exact ⟨⟨hc, hw⟩, hl⟩
  cases A with
  | nil => simp at hmem
  | cons d rest =>
    have hd : d ∈ (cs.filter (fun c => c.winnerDid == n)).filter (fun c => c.status.live) := by
      rw [hA]; exact List.mem_cons_self d rest
    simp only [List.mem_filter, beq_iff_eq] at hd
    obtain ⟨k, rfl⟩ : ∃ k, limit = k + 1 := ⟨limit - 1, by omega⟩
    exact ⟨d, by simp only [List.cons_append, List.take_succ_cons, List.head?_cons], hd.1.2, hd.2⟩

/-- P-MYJOB-03: an already_has_job answer names a live job the caller holds, with its notice. -/
theorem heldJob_names_live (cs : List Contract) (n i t : Nat) (h : heldJob cs n = some (i, t)) :
    ∃ c ∈ cs, c.contractId = i ∧ c.noticeId = t ∧ c.winnerDid = n ∧ c.status.live = true := by
  unfold heldJob at h
  cases hh : (cs.filter (fun c => c.winnerDid == n && c.status.live)) with
  | nil => simp [hh] at h
  | cons d rest =>
    simp only [hh, List.head?_cons, Option.map_some', Option.some.injEq, Prod.mk.injEq] at h
    have hd : d ∈ cs.filter (fun c => c.winnerDid == n && c.status.live) := by
      rw [hh]; exact List.mem_cons_self d rest
    simp only [List.mem_filter, Bool.and_eq_true, beq_iff_eq] at hd
    exact ⟨d, hd.1, h.1, h.2, hd.2.1, hd.2.2⟩

/-- P-MYJOB-03: the refusal names nothing exactly when the caller holds no live job. -/
theorem heldJob_none_iff (cs : List Contract) (n : Nat) :
    heldJob cs n = none ↔ ∀ c ∈ cs, c.winnerDid = n → c.status.live = false := by
  unfold heldJob
  constructor
  · intro h c hc hw
    cases hl : c.status.live
    · rfl
    · have hm : c ∈ cs.filter (fun c => c.winnerDid == n && c.status.live) := by
        simp only [List.mem_filter, Bool.and_eq_true, beq_iff_eq]; exact ⟨hc, hw, hl⟩
      cases hh : cs.filter (fun c => c.winnerDid == n && c.status.live) with
      | nil => rw [hh] at hm; simp at hm
      | cons d rest => simp [hh] at h
  · intro h
    cases hh : cs.filter (fun c => c.winnerDid == n && c.status.live) with
    | nil => rfl
    | cons d rest =>
      have hd : d ∈ cs.filter (fun c => c.winnerDid == n && c.status.live) := by
        rw [hh]; exact List.mem_cons_self d rest
      simp only [List.mem_filter, Bool.and_eq_true, beq_iff_eq] at hd
      have := h d hd.1 hd.2.1
      rw [hd.2.2] at this; contradiction

/-- P-MYJOB-03: when the caller holds exactly one live job (the one-live-job rule), the refusal names
exactly that job and its notice. -/
theorem heldJob_exact (cs : List Contract) (n : Nat) (c : Contract)
    (hc : c ∈ cs) (hw : c.winnerDid = n) (hl : c.status.live = true)
    (hone : ∀ d ∈ cs, d.winnerDid = n → d.status.live = true → d = c) :
    heldJob cs n = some (c.contractId, c.noticeId) := by
  cases h : heldJob cs n with
  | none =>
    have := (heldJob_none_iff cs n).mp h c hc hw
    rw [hl] at this; contradiction
  | some p =>
    obtain ⟨i, t⟩ := p
    obtain ⟨d, hd, hi, ht, hdw, hdl⟩ := heldJob_names_live cs n i t h
    have := hone d hd hdw hdl
    subst this
    rw [hi, ht]

end MyJobs

#print axioms MyJobs.listMine_only_own
#print axioms MyJobs.listMine_from_rows
#print axioms MyJobs.listMine_complete
#print axioms MyJobs.listMine_has_live
#print axioms MyJobs.listMine_live_first
#print axioms MyJobs.heldJob_names_live
#print axioms MyJobs.heldJob_none_iff
#print axioms MyJobs.heldJob_exact
