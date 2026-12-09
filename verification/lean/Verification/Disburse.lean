/-
A Government disbursement from the civic treasury, and curator pay, credit a named recipient in
the same transaction (2026-12-08, D-MONEY-01: no wei destroyed). P-DISBURSE-01, -02, -03, -05.

  grid/src/irs/irs-store.ts         `disburse`
  grid/src/economy/wei-ops.ts       `debitTreasuryWeiOnConn`, `creditAccountOnConn`
  grid/src/api/routes/library.ts    curator pay: one `disburse` per curator, in order,
                                    stopping at the first refusal

Same branch order as the code: refuse when the treasury holds less than the amount (402, the
transaction rolls back, nothing changes); otherwise the treasury pays the amount and the
recipient's account receives it (0 when it had no row). An account is named by a number (its
Civic-DID). A ledger total is taken over a list of distinct accounts. Wei is a natural number.
Nothing is bounded.
-/

namespace Disburse

structure Ledger where
  treasury : Nat
  account : Nat → Nat

/-- `creditAccountOnConn`: only the named account changes. -/
def credit (f : Nat → Nat) (recipient amount : Nat) : Nat → Nat :=
  fun d => if d = recipient then f d + amount else f d

/-- `IrsStore.disburse`: `none` is the 402 `insufficient_treasury_balance` refusal. -/
def disburse (l : Ledger) (recipient amount : Nat) : Option Ledger :=
  if l.treasury < amount then none
  else some { treasury := l.treasury - amount, account := credit l.account recipient amount }

/-- The ledger after a request: the new ledger, or the old one when it was refused. -/
def after (l : Ledger) (recipient amount : Nat) : Ledger :=
  (disburse l recipient amount).getD l

def sumOver : List Nat → (Nat → Nat) → Nat
  | [], _ => 0
  | d :: ds, f => f d + sumOver ds f

/-- The treasury plus every account in `ds`. -/
def total (ds : List Nat) (l : Ledger) : Nat := l.treasury + sumOver ds l.account

theorem sumOver_credit_mem (r a : Nat) (f : Nat → Nat) :
    ∀ ds : List Nat, ds.Nodup → r ∈ ds → sumOver ds (credit f r a) = sumOver ds f + a
  | [], _, h => absurd h (List.not_mem_nil r)
  | d :: ds, hnd, hm => by
    have hd : d ∉ ds := (List.nodup_cons.mp hnd).1
    have hnd' : ds.Nodup := (List.nodup_cons.mp hnd).2
    by_cases h : d = r
    · subst h
      have hnot := sumOver_credit_not_mem d a f ds hd
      have hc : credit f d a d = f d + a := by simp [credit]
      show credit f d a d + sumOver ds (credit f d a) = f d + sumOver ds f + a
      rw [hnot, hc]; omega
    · have hr : r ∈ ds := by
        cases List.mem_cons.mp hm with
        | inl e => exact absurd e.symm h
        | inr e => exact e
      have ih := sumOver_credit_mem r a f ds hnd' hr
      have hc : credit f r a d = f d := by simp [credit, h]
      show credit f r a d + sumOver ds (credit f r a) = f d + sumOver ds f + a
      rw [ih, hc]; omega
where
  sumOver_credit_not_mem (r a : Nat) (f : Nat → Nat) :
      ∀ ds : List Nat, r ∉ ds → sumOver ds (credit f r a) = sumOver ds f
    | [], _ => rfl
    | d :: ds, hm => by
      have hne : d ≠ r := fun e => hm (e ▸ List.mem_cons_self d ds)
      have hr : r ∉ ds := fun e => hm (List.mem_cons_of_mem d e)
      have ih := sumOver_credit_not_mem r a f ds hr
      have hc : credit f r a d = f d := by simp [credit, hne]
      show credit f r a d + sumOver ds (credit f r a) = f d + sumOver ds f
      rw [ih, hc]

/-- P-DISBURSE-01: a disbursement to an account on the ledger creates and destroys no wei,
whether it commits or is refused. -/
theorem conserves (ds : List Nat) (l : Ledger) (r a : Nat) (hnd : ds.Nodup) (hr : r ∈ ds) :
    total ds (after l r a) = total ds l := by
  unfold after disburse
  by_cases h : l.treasury < a
  · simp [h]
  · simp only [h, if_false, Option.getD_some, total]
    rw [sumOver_credit_mem r a l.account ds hnd hr]
    omega

/-- P-DISBURSE-02: refused exactly when the treasury holds less than the amount, and a refusal
changes nothing. -/
theorem refused_iff (l : Ledger) (r a : Nat) :
    disburse l r a = none ↔ l.treasury < a := by
  unfold disburse
  split <;> simp_all

theorem refused_unchanged (l : Ledger) (r a : Nat) (h : disburse l r a = none) :
    after l r a = l := by
  simp [after, h]

/-- P-DISBURSE-02: a committed disbursement never takes more than the treasury holds. -/
theorem covered (l l' : Ledger) (r a : Nat) (h : disburse l r a = some l') :
    a ≤ l.treasury ∧ l'.treasury + a = l.treasury := by
  unfold disburse at h
  split at h
  · cases h
  · rename_i hlt
    cases h
    simp only
    omega

/-- P-DISBURSE-03: the named recipient receives exactly the amount and no other account changes. -/
theorem exact (l l' : Ledger) (r a : Nat) (h : disburse l r a = some l') :
    l'.account r = l.account r + a ∧ ∀ d, d ≠ r → l'.account d = l.account d := by
  unfold disburse at h
  split at h
  · cases h
  · cases h
    refine ⟨?_, ?_⟩
    · simp [credit]
    · intro d hd; simp [credit, hd]

/-- Curator pay: one disbursement per curator, in order, stopping at the first refusal.
Returns the ledger and how many curators were paid (`paid` in the response). -/
def payAll (l : Ledger) (rate : Nat) : List Nat → Ledger × Nat
  | [] => (l, 0)
  | c :: cs =>
    match disburse l c rate with
    | none => (l, 0)
    | some l' => ((payAll l' rate cs).1, (payAll l' rate cs).2 + 1)

/-- P-DISBURSE-05: curator pay creates and destroys no wei, however far it gets, when every
curator is an account on the ledger. -/
theorem payAll_conserves (ds : List Nat) (rate : Nat) (hnd : ds.Nodup) :
    ∀ (cs : List Nat) (l : Ledger), (∀ c ∈ cs, c ∈ ds) →
      total ds (payAll l rate cs).1 = total ds l
  | [], _, _ => rfl
  | c :: cs, l, hall => by
    have hc : c ∈ ds := hall c (List.mem_cons_self c cs)
    have hcs : ∀ x ∈ cs, x ∈ ds := fun x hx => hall x (List.mem_cons_of_mem c hx)
    unfold payAll
    cases hd : disburse l c rate with
    | none => rfl
    | some l' =>
      simp only
      rw [payAll_conserves ds rate hnd cs l' hcs]
      have e := conserves ds l c rate hnd hc
      simp [after, hd] at e
      exact e

/-- P-DISBURSE-05: the treasury loses exactly the rate for each curator paid, never more. -/
theorem payAll_treasury (rate : Nat) :
    ∀ (cs : List Nat) (l : Ledger),
      (payAll l rate cs).1.treasury + (payAll l rate cs).2 * rate = l.treasury
  | [], _ => by simp [payAll]
  | c :: cs, l => by
    unfold payAll
    cases hd : disburse l c rate with
    | none => simp
    | some l' =>
      simp only
      have ih := payAll_treasury rate cs l'
      have hcov := (covered l l' c rate hd).2
      rw [Nat.succ_mul]
      omega

/-- P-DISBURSE-05: curator pay never reports more curators paid than there are. -/
theorem payAll_paid_le (rate : Nat) :
    ∀ (cs : List Nat) (l : Ledger), (payAll l rate cs).2 ≤ cs.length
  | [], _ => by simp [payAll]
  | c :: cs, l => by
    unfold payAll
    cases hd : disburse l c rate with
    | none => simp
    | some l' =>
      simp only [List.length_cons]
      have ih := payAll_paid_le rate cs l'
      omega

end Disburse

#print axioms Disburse.conserves
#print axioms Disburse.refused_iff
#print axioms Disburse.refused_unchanged
#print axioms Disburse.covered
#print axioms Disburse.exact
#print axioms Disburse.payAll_conserves
#print axioms Disburse.payAll_treasury
#print axioms Disburse.payAll_paid_le
