/-
Model of splitWage (grid/src/economy/wage-split.ts) and revoke (parcel-registry.ts revokeRole),
operator 2026-12-01: a debt is paid by paid Grid work, never erased by a revoke.
Debts are given oldest first (the code sorts by created tick, then id). A debt the wage no
longer reaches gets a payment of 0 here; the code leaves it out. Nothing is bounded.
P-DEBTWORK-01, -02, -03, -05.
-/
namespace DebtWork

/-- (payments, to the worker): each debt in order gets `min debt left`. -/
def split : Nat → List Nat → List Nat × Nat
  | w, [] => ([], w)
  | w, d :: ds =>
    let p := min d w
    let r := split (w - p) ds
    (p :: r.1, r.2)

/-- P-DEBTWORK-02: nothing is created or lost. -/
theorem conserves (w : Nat) (ds : List Nat) : (split w ds).1.sum + (split w ds).2 = w := by
  induction ds generalizing w with
  | nil => simp [split]
  | cons d ds ih =>
    simp only [split, List.sum_cons]
    have h := ih (w - min d w)
    have hm : min d w ≤ w := Nat.min_le_right d w
    omega

/-- P-DEBTWORK-05: no payment is more than its debt (payments and debts paired in order). -/
theorem pay_le_debt (w : Nat) (ds : List Nat) :
    ∀ pr ∈ (split w ds).1.zip ds, pr.1 ≤ pr.2 := by
  induction ds generalizing w with
  | nil => simp [split]
  | cons d ds ih =>
    intro pr hpr
    simp only [split, List.zip_cons_cons, List.mem_cons] at hpr
    rcases hpr with h | h
    · subst h; exact Nat.min_le_left d w
    · exact ih (w - min d w) pr h

/-- P-DEBTWORK-03: the worker gets anything only when every debt is paid in full. -/
theorem worker_after_debts (w : Nat) (ds : List Nat) (h : 0 < (split w ds).2) :
    (split w ds).1 = ds := by
  induction ds generalizing w with
  | nil => simp [split]
  | cons d ds ih =>
    simp only [split] at h ⊢
    rcases Nat.lt_or_ge w d with hw | hw
    · exfalso
      have hm : min d w = w := Nat.min_eq_right (Nat.le_of_lt hw)
      rw [hm, Nat.sub_self] at h
      have := conserves 0 ds
      omega
    · have hm : min d w = d := Nat.min_eq_left hw
      rw [hm] at h ⊢
      rw [ih (w - d) h]

/-- P-DEBTWORK-03: while the wage lasts, debts are paid in order — once a debt is cut short,
    everything after it gets nothing. -/
theorem cut_short_rest_zero (w d : Nat) (ds : List Nat) (h : min d w < d) :
    ∀ p ∈ (split w (d :: ds)).1.tail, p = 0 := by
  have hz : w - min d w = 0 := by omega
  simp only [split, List.tail_cons, hz]
  intro p hp
  have zero_split : ∀ (xs : List Nat), ∀ q ∈ (split 0 xs).1, q = 0 := by
    intro xs
    induction xs with
    | nil => simp [split]
    | cons x xs ih =>
      intro q hq
      simp only [split, Nat.min_zero, Nat.sub_zero, List.mem_cons] at hq
      rcases hq with hq | hq
      · exact hq
      · exact ih q hq
  exact zero_split ds p hp

/-- P-DEBTWORK-01: a revoke takes the role away and leaves the ledger exactly as it was. -/
structure State where
  ledger : List (Nat × Nat × Nat)   -- (debtor, creditor, amount)
  role : Bool

def revoke (s : State) : State := { s with role := false }

theorem revoke_keeps_debts (s : State) : (revoke s).ledger = s.ledger ∧ (revoke s).role = false := by
  simp [revoke]

/-- P-DEBTWORK-06 (boundary): Ed25519 is third-party, so a verdict is modelled as signed by the
    configured crew key or not. Only a signed verdict on a built job changes it, and only a signed
    pass settles (pays) it. -/
inductive Status | active | built | settled | fired
  deriving DecidableEq

def inspect (keyConfigured signedByCrew pass : Bool) : Status → Status
  | .built => if keyConfigured && signedByCrew then (if pass then .settled else .fired) else .built
  | s => s

theorem settles_only_signed_pass (k g p : Bool) (s : Status) (h : inspect k g p s = .settled) (hs : s ≠ .settled) :
    k = true ∧ g = true ∧ p = true ∧ s = .built := by
  cases s <;> cases k <;> cases g <;> cases p <;> simp_all [inspect]

/-- P-DEBTWORK-04: a settled (paid) job stays settled whatever arrives, so it is paid at most
    once; and a job that is not built is never moved by a verdict. -/
theorem paid_at_most_once (k g p : Bool) : inspect k g p .settled = .settled := by
  simp [inspect]

theorem only_built_moves (k g p : Bool) : inspect k g p .active = .active := by
  simp [inspect]

/-- P-DEBTWORK-04 (2026-12-01): a signed fail fires the taker from the job, never back to work. -/
theorem fail_fires : inspect true true false .built = .fired := by simp [inspect]

/-- P-DEBTWORK-08: working time is paid — rate × seconds / 3600, at most the cap, and more time
    never pays less. -/
def workPay (rate cap secs : Nat) : Nat := min (rate * secs / 3600) cap

theorem work_pay_le_cap (rate cap secs : Nat) : workPay rate cap secs ≤ cap := Nat.min_le_right _ _

theorem work_pay_mono (rate cap a b : Nat) (h : a ≤ b) : workPay rate cap a ≤ workPay rate cap b := by
  unfold workPay
  have h1 : rate * a ≤ rate * b := Nat.mul_le_mul_left rate h
  have : rate * a / 3600 ≤ rate * b / 3600 :=
    (Nat.le_div_iff_mul_le (by decide)).2 (Nat.le_trans (Nat.div_mul_le_self _ _) h1)
  omega

theorem genesis_three_hours : workPay 20 200 (3 * 3600) = 60 := by decide

/-- P-DEBTWORK-08 (owner 2026-12-09, "pay per hall"): a pass pays the whole wage, a fail the
    working time; never above the cap, and a pass never pays less than a fail. -/
def jobPay (passed : Bool) (rate cap secs : Nat) : Nat := if passed then cap else workPay rate cap secs

theorem job_pay_pass (rate cap secs : Nat) : jobPay true rate cap secs = cap := rfl

theorem job_pay_fail (rate cap secs : Nat) : jobPay false rate cap secs = workPay rate cap secs := rfl

theorem job_pay_le_cap (passed : Bool) (rate cap secs : Nat) : jobPay passed rate cap secs ≤ cap := by
  cases passed
  · exact work_pay_le_cap rate cap secs
  · exact Nat.le_refl cap

theorem job_pay_fail_le_pass (rate cap secs : Nat) : jobPay false rate cap secs ≤ jobPay true rate cap secs :=
  work_pay_le_cap rate cap secs

theorem base_hall_two_nine_seconds : jobPay true 20 200 9 = 200 ∧ jobPay false 20 200 9 = 0 := by decide

/-- P-DEBTWORK-04 (2026-12-01): a Nous fired from any build job may take no build job again,
    so an idle Nous collects at most one job's pay. Fired Nous are a list; taking checks it. -/
def mayTake (firedAnywhere : List Nat) (n : Nat) : Prop := n ∉ firedAnywhere

theorem fired_never_takes (fs : List Nat) (n : Nat) (h : n ∈ fs) : ¬ mayTake fs n := by
  intro hm; exact hm h

/-- Being fired later from one job bars every job: adding n anywhere in the list bars n. -/
theorem fired_bars_everywhere (fs gs : List Nat) (n : Nat) : ¬ mayTake (fs ++ n :: gs) n := by
  intro hm; exact hm (List.mem_append_right fs (List.mem_cons_self n gs))

/-- P-DEBTWORK-09 (D-MONEY-12): a job is important when it is energy/safety work, a government
    hall, or its budget is above a threshold a Polis law set (`none` = no law, no budget rule). -/
inductive Kind | energySafety | governmentHall | other
  deriving DecidableEq

def important (k : Kind) (budget : Nat) (threshold : Option Nat) : Bool :=
  match k with
  | .energySafety => true
  | .governmentHall => true
  | .other => match threshold with
    | none => false
    | some t => decide (budget > t)

theorem no_law_no_budget_rule (budget : Nat) : important .other budget none = false := rfl

theorem budget_rule (budget t : Nat) (h : budget > t) : important .other budget (some t) = true := by
  simp [important, h]

theorem energy_always_important (b : Nat) (t : Option Nat) : important .energySafety b t = true := rfl

/-- P-DEBTWORK-10: only the required inspector's verdict moves a built job. -/
inductive Signer | crew | portal
  deriving DecidableEq

def judge (isImportant : Bool) (signer : Signer) (s : Status) (pass : Bool) : Status :=
  let required := if isImportant then Signer.portal else Signer.crew
  if s = .built ∧ signer = required then (if pass then .settled else .fired) else s

theorem crew_cannot_judge_important (s : Status) (p : Bool) : judge true .crew s p = s := by
  simp [judge]

theorem portal_cannot_judge_routine (s : Status) (p : Bool) : judge false .portal s p = s := by
  simp [judge]

/-- P-DEBTWORK-11 ("Portal holds the key"): the Portal signs a verdict only for a signed-in
    operator of tier 5 or more; anyone else gets nothing signed. -/
def portalSigns (isOperator : Bool) (tier : Nat) : Bool := isOperator && decide (tier ≥ 5)

theorem only_tier5_admin (op : Bool) (t : Nat) (h : portalSigns op t = true) : op = true ∧ t ≥ 5 := by
  simp [portalSigns] at h
  exact h

theorem non_operator_never (t : Nat) : portalSigns false t = false := rfl

theorem tier3_never : portalSigns true 3 = false := by decide

theorem no_key_no_pay (g p : Bool) (s : Status) : inspect false g p s = s := by
  cases s <;> simp [inspect]

/-- P-DEBTWORK-07: the founding base. `found` funds the treasury with exactly the sum of the base
    wages, and only when the Grid has not been founded; founding again changes nothing. -/
structure Treasury where
  balance : Nat
  founded : Bool

def found (wages : List Nat) (t : Treasury) : Treasury :=
  if t.founded then t else { balance := t.balance + wages.sum, founded := true }

theorem grant_is_jobs_total (wages : List Nat) (b : Nat) :
    (found wages { balance := b, founded := false }).balance = b + wages.sum := by
  simp [found]

theorem found_once (wages : List Nat) (t : Treasury) : found wages (found wages t) = found wages t := by
  cases t with
  | mk b f => cases f <;> simp [found]

/-- The Genesis base: 8 jobs of 200 wei, a grant of 1,600 wei. -/
theorem genesis_grant : (List.replicate 8 200).sum = 1600 := by decide

end DebtWork

#print axioms DebtWork.conserves
#print axioms DebtWork.pay_le_debt
#print axioms DebtWork.worker_after_debts
#print axioms DebtWork.cut_short_rest_zero
#print axioms DebtWork.revoke_keeps_debts
#print axioms DebtWork.settles_only_signed_pass
#print axioms DebtWork.no_key_no_pay
#print axioms DebtWork.only_tier5_admin
#print axioms DebtWork.non_operator_never
#print axioms DebtWork.tier3_never
#print axioms DebtWork.no_law_no_budget_rule
#print axioms DebtWork.budget_rule
#print axioms DebtWork.energy_always_important
#print axioms DebtWork.crew_cannot_judge_important
#print axioms DebtWork.portal_cannot_judge_routine
#print axioms DebtWork.fired_never_takes
#print axioms DebtWork.fired_bars_everywhere
#print axioms DebtWork.fail_fires
#print axioms DebtWork.work_pay_le_cap
#print axioms DebtWork.work_pay_mono
#print axioms DebtWork.genesis_three_hours
#print axioms DebtWork.paid_at_most_once
#print axioms DebtWork.only_built_moves
#print axioms DebtWork.grant_is_jobs_total
#print axioms DebtWork.found_once
#print axioms DebtWork.genesis_grant
