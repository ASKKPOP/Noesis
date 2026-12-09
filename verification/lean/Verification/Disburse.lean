/-
A Government disbursement from the civic treasury, and curator pay, credit a named recipient in
the same transaction (2026-12-08, D-MONEY-01: no wei destroyed). P-DISBURSE-01, -02, -03, -05,
-06, -07.

  grid/src/irs/irs-store.ts         `disburse`, `disburseBatch`, `isPayeeInForce`
  grid/src/economy/wei-ops.ts       `debitTreasuryWeiOnConn`, `creditAccountOnConn`
  grid/src/api/routes/library.ts    curator pay: every curator checked against the registry,
                                    then one `disburseBatch`: all curators paid or none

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

/-- Curator pay's credits: each curator in order receives `rate` (`creditAccountOnConn` once each). -/
def creditAll (f : Nat → Nat) (rate : Nat) : List Nat → (Nat → Nat)
  | [] => f
  | c :: cs => creditAll (credit f c rate) rate cs

/-- How many times account `d` is in the list. -/
def occ (d : Nat) : List Nat → Nat
  | [] => 0
  | c :: cs => (if c = d then 1 else 0) + occ d cs

/-- Curator pay, `IrsStore.disburseBatch`: ONE transaction. The treasury pays `rate × n` once and
every curator is credited, or (`none`, the 402) nothing happens. -/
def payBatch (l : Ledger) (rate : Nat) (cs : List Nat) : Option Ledger :=
  if l.treasury < rate * cs.length then none
  else some { treasury := l.treasury - rate * cs.length, account := creditAll l.account rate cs }

/-- The route: every curator is asked of the registry first (`isPayeeInForce`); one not in force
refuses the whole pay (`none`, the 404) before anything moves. -/
def payChecked (inForce : Nat → Bool) (l : Ledger) (rate : Nat) (cs : List Nat) : Option Ledger :=
  if cs.all inForce then payBatch l rate cs else none

theorem creditAll_apply (rate d : Nat) :
    ∀ (cs : List Nat) (f : Nat → Nat), creditAll f rate cs d = f d + rate * occ d cs
  | [], f => by simp [creditAll, occ]
  | c :: cs, f => by
    simp only [creditAll, occ]
    rw [creditAll_apply rate d cs (credit f c rate)]
    by_cases h : c = d
    · subst h
      have hc : credit f c rate c = f c + rate := by simp [credit]
      rw [hc, if_pos rfl, Nat.mul_add, Nat.mul_one]
      omega
    · have hc : credit f c rate d = f d := by simp [credit, Ne.symm h]
      rw [hc]
      simp only [h, if_false, Nat.zero_add]

theorem sumOver_creditAll (ds : List Nat) (hnd : ds.Nodup) (rate : Nat) :
    ∀ (cs : List Nat) (f : Nat → Nat), (∀ c ∈ cs, c ∈ ds) →
      sumOver ds (creditAll f rate cs) = sumOver ds f + rate * cs.length
  | [], f, _ => by simp [creditAll]
  | c :: cs, f, hall => by
    have hc : c ∈ ds := hall c (List.mem_cons_self c cs)
    have hcs : ∀ x ∈ cs, x ∈ ds := fun x hx => hall x (List.mem_cons_of_mem c hx)
    simp only [creditAll, List.length_cons]
    rw [sumOver_creditAll ds hnd rate cs (credit f c rate) hcs, sumOver_credit_mem c rate f ds hnd hc,
      Nat.mul_succ]
    omega

theorem occ_not_mem (d : Nat) : ∀ cs : List Nat, d ∉ cs → occ d cs = 0
  | [], _ => rfl
  | c :: cs, hm => by
    have hne : c ≠ d := fun e => hm (e ▸ List.mem_cons_self c cs)
    have hr : d ∉ cs := fun e => hm (List.mem_cons_of_mem c e)
    simp only [occ, hne, if_false, Nat.zero_add]
    exact occ_not_mem d cs hr

/-- P-DISBURSE-01, -06: curator pay creates and destroys no wei, whether it pays everyone or is
refused, when every curator is an account on the ledger. -/
theorem payBatch_conserves (ds : List Nat) (hnd : ds.Nodup) (l : Ledger) (rate : Nat) (cs : List Nat)
    (hall : ∀ c ∈ cs, c ∈ ds) : total ds ((payBatch l rate cs).getD l) = total ds l := by
  unfold payBatch
  by_cases h : l.treasury < rate * cs.length
  · simp [h]
  · simp only [h, if_false, Option.getD_some, total]
    rw [sumOver_creditAll ds hnd rate cs l.account hall]
    omega

/-- P-DISBURSE-06: curator pay is refused exactly when the treasury cannot pay every curator, and
a refusal pays nobody. -/
theorem payBatch_refused_iff (l : Ledger) (rate : Nat) (cs : List Nat) :
    payBatch l rate cs = none ↔ l.treasury < rate * cs.length := by
  unfold payBatch
  split <;> simp_all

/-- P-DISBURSE-05, -06: a curator pay that goes through pays every curator: the treasury loses
exactly `rate × n`, and each account gains `rate` for each time it is a curator, no more, no less. -/
theorem payBatch_all (l l' : Ledger) (rate : Nat) (cs : List Nat) (h : payBatch l rate cs = some l') :
    l'.treasury + rate * cs.length = l.treasury ∧ ∀ d, l'.account d = l.account d + rate * occ d cs := by
  unfold payBatch at h
  split at h
  · cases h
  · rename_i hlt
    cases h
    refine ⟨?_, ?_⟩
    · simp only; omega
    · intro d; exact creditAll_apply rate d cs l.account

/-- P-DISBURSE-07: one curator not in force refuses the whole pay. -/
theorem payChecked_refuses (inForce : Nat → Bool) (l : Ledger) (rate : Nat) (cs : List Nat)
    (h : ∃ c ∈ cs, inForce c = false) : payChecked inForce l rate cs = none := by
  unfold payChecked
  have hn : cs.all inForce = false := by
    obtain ⟨c, hc, hf⟩ := h
    cases ha : cs.all inForce with
    | false => rfl
    | true =>
      have := (List.all_eq_true.mp ha) c hc
      rw [hf] at this
      cases this
  simp [hn]

/-- P-DISBURSE-07: no wei reaches an account that is not in force: when curator pay goes
through, such an account holds exactly what it held. -/
theorem payChecked_untouched (inForce : Nat → Bool) (l l' : Ledger) (rate : Nat) (cs : List Nat)
    (h : payChecked inForce l rate cs = some l') (d : Nat) (hd : inForce d = false) :
    l'.account d = l.account d := by
  unfold payChecked at h
  split at h
  · rename_i hall
    have hnm : d ∉ cs := fun hm => by
      have := (List.all_eq_true.mp hall) d hm
      rw [hd] at this
      cases this
    rw [(payBatch_all l l' rate cs h).2 d, occ_not_mem d cs hnm]
    simp
  · cases h

end Disburse

#print axioms Disburse.conserves
#print axioms Disburse.refused_iff
#print axioms Disburse.refused_unchanged
#print axioms Disburse.covered
#print axioms Disburse.exact
#print axioms Disburse.payBatch_conserves
#print axioms Disburse.payBatch_refused_iff
#print axioms Disburse.payBatch_all
#print axioms Disburse.payChecked_refuses
#print axioms Disburse.payChecked_untouched
