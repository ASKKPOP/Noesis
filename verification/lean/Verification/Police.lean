/-
D-POL-01 (operator 2026-12-04, "build police role with crew"; overturns D-SEC-07).
Model of grid/src/api/routes/police.ts (requireOfficer, the charge checks, the officer routes) and
grid/src/police/police-store.ts (disputeAccused, recordSanction's claim, appointOfficer/removeOfficer).
P-POLICE-01: a Police act passes requireOfficer only for a Civic-DID bearer who is an active officer.
P-POLICE-02: only the Polis, citing an active law, changes the officers; every officer is eligible.
P-POLICE-03: a charge passes only on an open investigation whose source names the same accused;
             a dispute names the escrow party who did not raise it.
P-POLICE-04: over any sequence of convictions and executions, each charge has at most one sanction,
             and only an executed charge has one.
P-POLICE-05: filing a complaint asks only for a Civic-DID bearer (no officer check).
Nothing is bounded.
-/
namespace Police

/-! ### P-POLICE-01 / P-POLICE-05 — who may act -/

/-- requireOfficer: the caller is a Civic-DID bearer (`civic`) and an active officer. -/
def mayAct (officers : List Nat) (civic : Bool) (caller : Nat) : Bool :=
  civic && officers.contains caller

theorem mayAct_needs_officer (o : List Nat) (civic : Bool) (c : Nat) (h : mayAct o civic c = true) :
    civic = true ∧ c ∈ o := by
  simp [mayAct] at h
  exact ⟨h.1, h.2⟩

theorem nonOfficer_refused (o : List Nat) (civic : Bool) (c : Nat) (h : c ∉ o) : mayAct o civic c = false := by
  simp [mayAct, h]

/-- POST /police/complaint: any Civic-DID bearer, whatever the officer list. -/
def mayComplain (_officers : List Nat) (civic : Bool) (caller accused : Nat) : Bool :=
  civic && caller != accused

theorem complaint_needs_no_officer (o o' : List Nat) (civic : Bool) (c a : Nat) :
    mayComplain o civic c a = mayComplain o' civic c a := rfl

theorem citizen_may_complain (o : List Nat) (c a : Nat) (h : c ≠ a) : mayComplain o true c a = true := by
  simp [mayComplain, h]

/-! ### P-POLICE-03 — what a charge must cite -/

structure Inv where
  isOpen : Bool
  srcAccused : Option Nat    -- the complaint's accused, or the dispute's accused party

inductive Refusal where
  | unknownInvestigation | investigationNotOpen | accusedNotInInvestigation
  deriving DecidableEq

/-- The charge checks, in the route's order. -/
def chargeCheck (inv : Option Inv) (accused : Nat) : Except Refusal Unit :=
  match inv with
  | none => .error .unknownInvestigation
  | some i =>
    if i.isOpen = false then .error .investigationNotOpen
    else if i.srcAccused ≠ some accused then .error .accusedNotInInvestigation
    else .ok ()

theorem charge_founded (inv : Option Inv) (a : Nat) (h : chargeCheck inv a = .ok ()) :
    ∃ i, inv = some i ∧ i.isOpen = true ∧ i.srcAccused = some a := by
  unfold chargeCheck at h
  cases inv with
  | none => simp at h
  | some i =>
    by_cases ho : i.isOpen = false
    · simp [ho] at h
    · by_cases hs : i.srcAccused = some a
      · exact ⟨i, rfl, by simpa using ho, hs⟩
      · simp [ho, hs] at h

/-- disputeAccused: the escrow party who did NOT raise the dispute (hash `h`), none if neither or both. -/
def disputeAccused (h : Nat → Nat) (raised buyer seller : Nat) : Option Nat :=
  let b := decide (h buyer = raised)
  let s := decide (h seller = raised)
  if b = s then none else if b then some seller else some buyer

theorem dispute_accuses_other_party (h : Nat → Nat) (r b s a : Nat) (hd : disputeAccused h r b s = some a) :
    (a = s ∧ h b = r ∧ h s ≠ r) ∨ (a = b ∧ h s = r ∧ h b ≠ r) := by
  unfold disputeAccused at hd
  by_cases hb : h b = r <;> by_cases hs : h s = r <;> simp [hb, hs] at hd
  · exact Or.inl ⟨hd.symm, hb, hs⟩
  · exact Or.inr ⟨hd.symm, hs, hb⟩

theorem dispute_never_accuses_raiser (h : Nat → Nat) (r b s a : Nat) (hd : disputeAccused h r b s = some a) :
    h a ≠ r := by
  rcases dispute_accuses_other_party h r b s a hd with ⟨ha, _, hs⟩ | ⟨ha, _, hb⟩
  · subst ha; exact hs
  · subst ha; exact hb

/-! ### P-POLICE-04 — a charge is executed at most once -/

inductive Status where
  | filed | convicted | acquitted | executed
  deriving DecidableEq

structure St where
  status : Nat → Status
  sanctions : List Nat          -- one entry (the charge id) per sanction row

def countOf (c : Nat) : List Nat → Nat
  | [] => 0
  | x :: xs => (if x = c then 1 else 0) + countOf c xs

inductive Op where
  | convict (c : Nat) (guilty : Bool)    -- government_only: filed → convicted | acquitted
  | execute (c : Nat)                    -- recordSanction: claims 'convicted' → 'executed'

def step (st : St) : Op → St
  | .convict c g =>
    if st.status c = .filed then
      { st with status := fun x => if x = c then (if g then .convicted else .acquitted) else st.status x }
    else st
  | .execute c =>
    if st.status c = .convicted then
      { status := fun x => if x = c then .executed else st.status x, sanctions := c :: st.sanctions }
    else st

def run (st : St) : List Op → St
  | [] => st
  | op :: ops => run (step st op) ops

/-- Each charge has exactly one sanction if executed, none otherwise. -/
def Good (st : St) : Prop :=
  ∀ c, countOf c st.sanctions = if st.status c = .executed then 1 else 0

theorem step_good (st : St) (op : Op) (h : Good st) : Good (step st op) := by
  intro x
  cases op with
  | convict c g =>
    unfold step
    by_cases hf : st.status c = .filed
    · simp only [hf, if_true]
      have hx := h x
      by_cases hxc : x = c
      · subst hxc
        rw [hf] at hx
        cases g <;> simpa using hx
      · simpa [hxc] using hx
    · simp only [hf, if_false]; exact h x
  | execute c =>
    unfold step
    by_cases hc : st.status c = .convicted
    · simp only [hc, if_true]
      have hx := h x
      by_cases hxc : x = c
      · subst hxc
        rw [hc] at hx
        simp [countOf, hx]
      · have hcx : (c = x) = False := propext ⟨fun e => hxc e.symm, False.elim⟩
        simp [countOf, hxc, hcx, hx]
    · simp only [hc, if_false]; exact h x

theorem run_good (st : St) (ops : List Op) (h : Good st) : Good (run st ops) := by
  induction ops generalizing st with
  | nil => exact h
  | cons op ops ih => exact ih (step st op) (step_good st op h)

/-- From a store with no sanctions and no executed charge, any sequence of convictions and
    executions (in any order, repeated, racing on the same charge) leaves at most one sanction per charge. -/
theorem at_most_one_sanction (st : St) (ops : List Op)
    (h0 : st.sanctions = []) (hx : ∀ c, st.status c ≠ .executed) (c : Nat) :
    countOf c (run st ops).sanctions ≤ 1 := by
  have g0 : Good st := by
    intro x; simp [h0, countOf, hx x]
  have g := run_good st ops g0 c
  rw [g]; split <;> decide

theorem sanction_only_if_executed (st : St) (ops : List Op)
    (h0 : st.sanctions = []) (hx : ∀ c, st.status c ≠ .executed) (c : Nat)
    (hs : 0 < countOf c (run st ops).sanctions) : (run st ops).status c = .executed := by
  have g0 : Good st := by
    intro x; simp [h0, countOf, hx x]
  have g := run_good st ops g0 c
  by_cases he : (run st ops).status c = .executed
  · exact he
  · rw [g, if_neg he] at hs; exact absurd hs (Nat.lt_irrefl 0)

/-! ### P-POLICE-02 — only the Polis, by law, changes the officers; officers are eligible -/

inductive OfficerOp where
  | appoint (gov lawActive : Bool) (n : Nat)
  | remove (gov lawActive : Bool) (n : Nat)

/-- appointOfficer / removeOfficer behind the government_only hook, the active-law check and
    (for an appointment) the eligibility check `E` (active, unfrozen Civic-DID; not a person). -/
def ostep (E : Nat → Bool) (o : List Nat) : OfficerOp → List Nat
  | .appoint g l n => if g && l && E n && !o.contains n then n :: o else o
  | .remove g l n => if g && l then o.filter (· != n) else o

def orun (E : Nat → Bool) (o : List Nat) : List OfficerOp → List Nat
  | [] => o
  | op :: ops => orun E (ostep E o op) ops

theorem officers_eligible (E : Nat → Bool) (o : List Nat) (ops : List OfficerOp)
    (h : ∀ x ∈ o, E x = true) : ∀ x ∈ orun E o ops, E x = true := by
  induction ops generalizing o with
  | nil => exact h
  | cons op ops ih =>
    apply ih
    intro x hx
    cases op with
    | appoint g l n =>
      simp only [ostep] at hx
      split at hx
      · rename_i hc
        rcases List.mem_cons.mp hx with rfl | hx'
        · simp at hc; exact hc.1.2
        · exact h x hx'
      · exact h x hx
    | remove g l n =>
      simp only [ostep] at hx
      split at hx
      · exact h x (List.mem_filter.mp hx).1
      · exact h x hx

def isPolisByLaw : OfficerOp → Bool
  | .appoint g l _ => g && l
  | .remove g l _ => g && l

theorem only_polis_by_law_changes (E : Nat → Bool) (o : List Nat) (op : OfficerOp)
    (h : isPolisByLaw op = false) : ostep E o op = o := by
  cases op with
  | appoint g l n =>
    simp only [isPolisByLaw] at h
    simp [ostep, h]
  | remove g l n =>
    simp only [isPolisByLaw] at h
    simp [ostep, h]

end Police

#print axioms Police.mayAct_needs_officer
#print axioms Police.complaint_needs_no_officer
#print axioms Police.charge_founded
#print axioms Police.dispute_never_accuses_raiser
#print axioms Police.at_most_one_sanction
#print axioms Police.sanction_only_if_executed
#print axioms Police.officers_eligible
#print axioms Police.only_polis_by_law_changes
