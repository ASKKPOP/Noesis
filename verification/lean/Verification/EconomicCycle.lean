/-
The economic cycle of a Brain on a Grid (port piece P4 PR 8a, 2026-12-05). P-ECON-01, P-ECON-02, P-ECON-03, P-ECON-04, P-ECON-05,
P-ECON-06 (2026-12-08: a build job is never put to the model), P-ECON-07 (2026-12-08: a reply the cycle
cannot read is logged once; nothing is sent or remembered), P-ECON-08 and P-ECON-09 (2026-12-08: a
build job is taken, one at a time, and the job held is worked on).

  brain/src/noesis_brain/rpc/handler.py   `_run_economic_cycle`, `_payable`,
                                          `_economic_action_from_decision`
  brain-rs/src/economic_logic.rs          `offered_debts`, `choose`, `live_job`, `active_build_job`
  brain-rs/server/src/economic.rs         `Brain::economic`

Amounts are `Nat` (wei, no bound), ticks `Int` (a restarted Grid clock goes back). A due, a debt
and a notice are named by numbers. Whether a price is written in ASCII digits is about its text:
here a price that is not is `none`, and the property tests check the text itself. The property
tests run the real code; these are statements about this model. One cycle at a time with slow
answers is verification/tla/EconomicCycle.tla.
-/

namespace EconomicCycle

/-- How long a debt whose payment was refused is left alone. -/
def retry : Int := 500

structure Debt where
  id : Nat
  amount : Nat

structure Notice where
  id : Nat
  budget : Nat
  /-- The parcel a build job names; `none` for a request for proposals (`parcel_id` absent or null). -/
  parcel : Option Nat

/-- A refusal the Brain holds: the debt and the tick it was refused at. -/
abbrev Refusals := List (Nat × Int)

def payable (balance : Nat) (d : Debt) : Bool := decide (0 < d.amount ∧ d.amount ≤ balance)

def inWindow (tick at_ : Int) : Bool := decide (0 ≤ tick - at_ ∧ tick - at_ < retry)

/-- The refusals still held at a cycle: the debt is payable and the wait is not over. -/
def forget (owed : List Debt) (balance : Nat) (tick : Int) (refused : Refusals) : Refusals :=
  refused.filter (fun r =>
    (owed.filter (payable balance)).any (fun d => d.id == r.1) && inWindow tick r.2)

/-- The debts put to the model. -/
def offeredDebts (owed : List Debt) (balance : Nat) (tick : Int) (refused : Refusals) : List Debt :=
  ((owed.filter (payable balance)).filter
    (fun d => !(forget owed balance tick refused).any (fun r => r.1 == d.id))).take 20

/-- The notices put to the model: the open ones not yet bid on that are not build jobs. -/
def offeredNotices (opened : List Notice) (bid : List Nat) : List Notice :=
  opened.filter (fun n => decide (n.id ∉ bid) && n.parcel.isNone)

structure Offer where
  /-- The amount of the assessed due, if one is listed. -/
  due : Option Nat
  notices : List Notice
  debts : List Debt
  balance : Nat

/-- Whether the model is asked at all. -/
def asks (o : Offer) : Bool := o.due.isSome || !o.notices.isEmpty || !o.debts.isEmpty

inductive Answer where
  | payDue (inWei : Bool)
  | payDebt (id : Nat)
  | bid (notice : Nat) (price : Option Nat)
  | nothing

inductive Act where
  | due (inWei : Bool)
  | debt (id : Nat)
  | bid (notice : Nat) (price : Nat)

/-- What is sent for an answer: one thing or nothing. -/
def choose (o : Offer) : Answer → Option Act
  | .payDue inWei =>
    match o.due with
    | none => none
    | some amount => if inWei = true ∧ o.balance < amount then none else some (.due inWei)
  | .payDebt id => if o.debts.any (fun d => d.id == id) then some (.debt id) else none
  | .bid notice price =>
    match o.notices.find? (fun n => n.id == notice), price with
    | some n, some p => if p ≤ n.budget then some (.bid n.id p) else none
    | _, _ => none
  | .nothing => none

/-- P-ECON-01: with no due, no new notice and no payable debt, the model is not asked. -/
theorem nothing_to_decide (balance : Nat) : asks ⟨none, [], [], balance⟩ = false := rfl

/-- P-ECON-01: and when it is asked, there is something to decide. -/
theorem asked_for_something (o : Offer) (h : asks o = true) :
    o.due ≠ none ∨ o.notices ≠ [] ∨ o.debts ≠ [] := by
  obtain ⟨due, notices, debts, balance⟩ := o
  cases due <;> cases notices <;> cases debts <;> simp [asks] at h ⊢

/-- P-ECON-02: a due is paid only when one is listed, and in wei only when the balance covers it. -/
theorem due_paid_only_if_listed_and_covered (o : Offer) (a : Answer) (inWei : Bool)
    (h : choose o a = some (.due inWei)) :
    ∃ amount, o.due = some amount ∧ (inWei = true → amount ≤ o.balance) := by
  cases a with
  | payDue w =>
    simp only [choose] at h
    split at h
    · cases h
    · next amount listed =>
      split at h
      · cases h
      · next ok =>
        cases h
        exact ⟨amount, listed, fun wei => Nat.le_of_not_lt (fun short => ok ⟨wei, short⟩)⟩
  | payDebt id => simp only [choose] at h; split at h <;> cases h
  | bid n p =>
    simp only [choose] at h
    split at h
    · split at h <;> cases h
    · cases h
  | nothing => cases h

/-- P-ECON-02: a debt is paid only when it was put to the model. -/
theorem debt_paid_only_if_offered (o : Offer) (a : Answer) (id : Nat)
    (h : choose o a = some (.debt id)) : ∃ d ∈ o.debts, d.id = id := by
  cases a with
  | payDue w =>
    simp only [choose] at h
    split at h
    · cases h
    · split at h <;> cases h
  | payDebt i =>
    simp only [choose] at h
    split at h
    · next listed =>
      cases h
      obtain ⟨d, member, same⟩ := List.any_eq_true.mp listed
      exact ⟨d, member, by simpa using same⟩
    · cases h
  | bid n p =>
    simp only [choose] at h
    split at h
    · split at h <;> cases h
    · cases h
  | nothing => cases h

/-- P-ECON-02: every debt put to the model is listed, positive and within the balance. -/
theorem offered_debt_is_payable (owed : List Debt) (balance : Nat) (tick : Int)
    (refused : Refusals) (d : Debt) (h : d ∈ offeredDebts owed balance tick refused) :
    d ∈ owed ∧ 0 < d.amount ∧ d.amount ≤ balance := by
  have inFiltered := (List.mem_filter.mp (List.mem_of_mem_take h)).1
  have both := List.mem_filter.mp inFiltered
  exact ⟨both.1, by simpa [payable] using both.2⟩

/-- P-ECON-03: a bid names an offered notice and is at most its budget. -/
theorem bid_only_listed_within_budget (o : Offer) (a : Answer) (notice price : Nat)
    (h : choose o a = some (.bid notice price)) :
    ∃ n ∈ o.notices, n.id = notice ∧ price ≤ n.budget := by
  cases a with
  | payDue w =>
    simp only [choose] at h
    split at h
    · cases h
    · split at h <;> cases h
  | payDebt i => simp only [choose] at h; split at h <;> cases h
  | bid n p =>
    simp only [choose] at h
    cases foundEq : o.notices.find? (fun x => x.id == n) with
    | none => simp [foundEq] at h
    | some found =>
      cases p with
      | none => simp [foundEq] at h
      | some given =>
        simp only [foundEq] at h
        split at h
        · next within =>
          cases h
          exact ⟨found, List.mem_of_find?_eq_some foundEq, rfl, within⟩
        · cases h
  | nothing => cases h

/-- P-ECON-03: a notice already bid on is not put to the model while it stays open. -/
theorem bid_notice_not_offered (opened : List Notice) (bid : List Nat) (n : Notice)
    (h : n.id ∈ bid) : n ∉ offeredNotices opened bid := by
  intro member
  have kept := (List.mem_filter.mp member).2
  simp only [Bool.and_eq_true, decide_eq_true_eq] at kept
  exact kept.1 h

/-- P-ECON-06: a build job (a notice naming a parcel) is never put to the model. -/
theorem build_job_not_offered (opened : List Notice) (bid : List Nat) (n : Notice)
    (h : n.parcel.isSome = true) : n ∉ offeredNotices opened bid := by
  intro member
  have kept := (List.mem_filter.mp member).2
  simp only [Bool.and_eq_true] at kept
  cases hp : n.parcel with
  | none => simp [hp] at h
  | some _ => simp [hp] at kept

/-- P-ECON-06: so a bid, whatever the model answers, names a listed notice that is not a build job. -/
theorem bid_never_on_build_job (opened : List Notice) (bid : List Nat) (due : Option Nat)
    (debts : List Debt) (balance : Nat) (a : Answer) (notice price : Nat)
    (h : choose ⟨due, offeredNotices opened bid, debts, balance⟩ a = some (.bid notice price)) :
    ∃ n ∈ opened, n.id = notice ∧ n.parcel = none := by
  obtain ⟨n, member, same, _⟩ := bid_only_listed_within_budget _ a notice price h
  have both := List.mem_filter.mp member
  have kept := both.2
  simp only [Bool.and_eq_true, Option.isNone_iff_eq_none] at kept
  exact ⟨n, both.1, same, kept.2⟩

/-- What one model reply leaves: whether something was sent, whether a memory was kept, how many
"reply not understood" log lines were written. `none` is a reply with no JSON object holding a
known action; what that text is, the property tests check. -/
structure Outcome where
  sent : Bool
  remembered : Bool
  logs : Nat

/-- The end of a cycle, given the parsed reply: an unread reply logs once and stops; a read one
sends what `choose` allows and is remembered either way (a payment or a bid, or "chose to wait"). -/
def finish (o : Offer) : Option Answer → Outcome
  | none => ⟨false, false, 1⟩
  | some a => ⟨(choose o a).isSome, true, 0⟩

/-- P-ECON-07: a reply the cycle cannot read is logged exactly once, and nothing is sent or kept. -/
theorem unread_reply_logged_once (o : Offer) :
    finish o none = ⟨false, false, 1⟩ := rfl

/-- P-ECON-07: a reply that was read writes no such line. -/
theorem read_reply_not_logged (o : Offer) (a : Answer) : (finish o (some a)).logs = 0 := rfl

/-- P-ECON-07: whatever the reply, a send happens only for a reply that was read. -/
theorem sent_only_when_read (o : Offer) (r : Option Answer) (h : (finish o r).sent = true) :
    ∃ a, r = some a ∧ (choose o a).isSome = true := by
  cases r with
  | none => simp [finish] at h
  | some a => exact ⟨a, rfl, h⟩

/-- A tick starts a cycle only when none runs. -/
def start (running : Nat) (due : Bool) : Nat :=
  if running = 0 ∧ due = true then running + 1 else running

/-- P-ECON-04: never two cycles. (One answer gives one `Option Act`, so one send at most.) -/
theorem never_two (running : Nat) (due : Bool) (h : running ≤ 1) : start running due ≤ 1 := by
  unfold start
  split
  · omega
  · exact h

/-- A refusal inside its window of a payable debt is still held after the cycle. -/
theorem refusal_kept (owed : List Debt) (balance : Nat) (tick at_ : Int) (refused : Refusals)
    (d : Debt) (held : (d.id, at_) ∈ refused) (listed : d ∈ owed)
    (can : payable balance d = true) (early : inWindow tick at_ = true) :
    (d.id, at_) ∈ forget owed balance tick refused := by
  refine List.mem_filter.mpr ⟨held, ?_⟩
  simp only [Bool.and_eq_true]
  exact ⟨List.any_eq_true.mpr ⟨d, List.mem_filter.mpr ⟨listed, can⟩, by simp⟩, early⟩

/-- A held refusal keeps its debt (any entry with that id) out of the offer. -/
theorem held_refusal_not_offered (owed : List Debt) (balance : Nat) (tick : Int)
    (refused : Refusals) (id : Nat) (at_ : Int)
    (held : (id, at_) ∈ forget owed balance tick refused) :
    ∀ d ∈ offeredDebts owed balance tick refused, d.id ≠ id := by
  intro d member same
  have notHeld := (List.mem_filter.mp (List.mem_of_mem_take member)).2
  have yes : (forget owed balance tick refused).any (fun r => r.1 == d.id) = true :=
    List.any_eq_true.mpr ⟨(id, at_), held, by simp [same]⟩
  simp [yes] at notHeld

/-- What the Grid lists at one cycle. -/
structure Seen where
  owed : List Debt
  balance : Nat
  tick : Int

/-- The refusals after a run of cycles. -/
def run (refused : Refusals) : List Seen → Refusals
  | [] => refused
  | s :: rest => run (forget s.owed s.balance s.tick refused) rest

/-- `d` is listed and payable, and the wait since `at_` is not over. -/
def StillWaiting (d : Debt) (at_ : Int) (s : Seen) : Prop :=
  d ∈ s.owed ∧ payable s.balance d = true ∧ inWindow s.tick at_ = true

/-- P-ECON-05: through any number of cycles in which the debt stays payable and 500 ticks have not
passed, the refusal is still held, so the next such cycle does not offer the debt. -/
theorem refused_debt_waits (d : Debt) (at_ : Int) (before : List Seen) (next : Seen)
    (refused : Refusals) (held : (d.id, at_) ∈ refused)
    (all : ∀ s ∈ before, StillWaiting d at_ s) (now : StillWaiting d at_ next) :
    ∀ x ∈ offeredDebts next.owed next.balance next.tick (run refused before), x.id ≠ d.id := by
  induction before generalizing refused with
  | nil =>
    exact held_refusal_not_offered _ _ _ _ _ at_
      (refusal_kept _ _ _ _ _ _ held now.1 now.2.1 now.2.2)
  | cons s rest ih =>
    have first := all s (List.Mem.head _)
    exact ih _ (refusal_kept _ _ _ _ _ _ held first.1 first.2.1 first.2.2)
      (fun x member => all x (List.mem_cons_of_mem _ member))

/-- P-ECON-05: the wait ends when the Grid's clock starts again. -/
theorem restart_ends_the_wait (tick at_ : Int) (h : tick < at_) : inWindow tick at_ = false := by
  unfold inWindow
  exact decide_eq_false (fun both => by omega)

/-! ### Build jobs (P-ECON-08, P-ECON-09) -/

inductive Status where
  | active | built | settled | fired | other

/-- One of the Nous's own contracts, as `GET /api/v1/procurement/contracts/mine` lists it. -/
structure Contract where
  status : Status
  /-- The parcel the job builds on; `none` for a contract won by a bid. -/
  parcel : Option Nat

/-- `_live_job`: a contract that still holds the Nous's one job. -/
def live (c : Contract) : Bool :=
  match c.status with
  | .active | .built => true
  | _ => false

/-- `_active_build_job`: a build job not yet said built. -/
def activeBuild (c : Contract) : Bool :=
  match c.status with
  | .active => c.parcel.isSome
  | _ => false

/-- `_JOBS_OFFERED`. -/
def jobsOffered : Nat := 3

/-- The build jobs put to the model: none when its contracts could not be read (`none`) or show a
live job; else the open build jobs not yet tried, the first three. -/
def offeredJobs (mine : Option (List Contract)) (opened : List Notice) (tried : List Nat) : List Notice :=
  match mine with
  | none => []
  | some cs => if cs.any live then [] else (opened.filter (fun n => n.parcel.isSome && decide (n.id ∉ tried))).take jobsOffered

/-- `take_job`: only a job that was put to the model; its id is what is sent. -/
def chooseTake (jobs : List Notice) (id : Nat) : Option Nat := (jobs.find? (fun n => n.id == id)).map (·.id)

/-- A take sent, taken or refused, is tried. -/
def afterTake (tried : List Nat) (id : Nat) : List Nat := id :: tried

/-- Whether the cycle works on a job before it decides (P-ECON-09). -/
def works (mine : Option (List Contract)) : Bool :=
  match mine with
  | none => false
  | some cs => cs.any activeBuild

/-- P-ECON-08: when the contracts could not be read, no job is offered. -/
theorem no_job_offered_unread (opened : List Notice) (tried : List Nat) : offeredJobs none opened tried = [] := rfl

/-- P-ECON-08: while a live job is held, no job is offered. -/
theorem no_job_offered_while_live (cs : List Contract) (c : Contract) (opened : List Notice) (tried : List Nat)
    (member : c ∈ cs) (h : live c = true) : offeredJobs (some cs) opened tried = [] := by
  have : cs.any live = true := List.any_eq_true.mpr ⟨c, member, h⟩
  simp [offeredJobs, this]

/-- P-ECON-08: at most three jobs are offered at once. -/
theorem few_jobs_offered (mine : Option (List Contract)) (opened : List Notice) (tried : List Nat) :
    (offeredJobs mine opened tried).length ≤ jobsOffered := by
  unfold offeredJobs
  split
  · simp
  · split
    · simp
    · exact List.length_take_le _ _

/-- P-ECON-08: every job offered is an open build job not yet tried. -/
theorem offered_job_is_untried_build_job (mine : Option (List Contract)) (opened : List Notice) (tried : List Nat)
    (n : Notice) (h : n ∈ offeredJobs mine opened tried) : n ∈ opened ∧ n.parcel.isSome ∧ n.id ∉ tried := by
  unfold offeredJobs at h
  split at h
  · simp at h
  · split at h
    · simp at h
    · have both := List.mem_filter.mp (List.mem_of_mem_take h)
      simp only [Bool.and_eq_true, decide_eq_true_eq] at both
      exact ⟨both.1, both.2.1, both.2.2⟩

/-- P-ECON-08: a take names a job that was offered. -/
theorem take_only_offered (jobs : List Notice) (id sent : Nat) (h : chooseTake jobs id = some sent) :
    ∃ n ∈ jobs, n.id = sent ∧ sent = id := by
  unfold chooseTake at h
  cases found : jobs.find? (fun n => n.id == id) with
  | none => simp [found] at h
  | some n =>
    simp only [found, Option.map_some] at h
    cases h
    have same := List.find?_some found
    exact ⟨n, List.mem_of_find?_eq_some found, rfl, by simpa using same⟩

/-- P-ECON-08: once a take was sent for a job, taken or refused, it is not offered again. -/
theorem take_not_offered_again (mine : Option (List Contract)) (opened : List Notice) (tried : List Nat)
    (n : Notice) : n ∉ offeredJobs mine opened (afterTake tried n.id) := by
  intro member
  have := (offered_job_is_untried_build_job mine opened _ n member).2.2
  exact this (List.mem_cons_self ..)

/-- P-ECON-09: holding an active build job, the cycle works on it. -/
theorem works_when_active (cs : List Contract) (c : Contract) (member : c ∈ cs)
    (status : c.status = .active) (parcel : c.parcel.isSome = true) : works (some cs) = true := by
  have : activeBuild c = true := by simp [activeBuild, status, parcel]
  exact List.any_eq_true.mpr ⟨c, member, this⟩

/-- P-ECON-09: and it works only then. -/
theorem works_only_when_active (mine : Option (List Contract)) (h : works mine = true) :
    ∃ cs, mine = some cs ∧ ∃ c ∈ cs, c.status = .active ∧ c.parcel.isSome = true := by
  cases mine with
  | none => simp [works] at h
  | some cs =>
    obtain ⟨c, member, active⟩ := List.any_eq_true.mp h
    refine ⟨cs, rfl, c, member, ?_⟩
    unfold activeBuild at active
    split at active
    · next st => exact ⟨st, active⟩
    · cases active

end EconomicCycle

#print axioms EconomicCycle.nothing_to_decide
#print axioms EconomicCycle.asked_for_something
#print axioms EconomicCycle.due_paid_only_if_listed_and_covered
#print axioms EconomicCycle.debt_paid_only_if_offered
#print axioms EconomicCycle.offered_debt_is_payable
#print axioms EconomicCycle.bid_only_listed_within_budget
#print axioms EconomicCycle.bid_notice_not_offered
#print axioms EconomicCycle.build_job_not_offered
#print axioms EconomicCycle.bid_never_on_build_job
#print axioms EconomicCycle.unread_reply_logged_once
#print axioms EconomicCycle.read_reply_not_logged
#print axioms EconomicCycle.sent_only_when_read
#print axioms EconomicCycle.never_two
#print axioms EconomicCycle.refused_debt_waits
#print axioms EconomicCycle.restart_ends_the_wait
#print axioms EconomicCycle.no_job_offered_unread
#print axioms EconomicCycle.no_job_offered_while_live
#print axioms EconomicCycle.few_jobs_offered
#print axioms EconomicCycle.offered_job_is_untried_build_job
#print axioms EconomicCycle.take_only_offered
#print axioms EconomicCycle.take_not_offered_again
#print axioms EconomicCycle.works_when_active
#print axioms EconomicCycle.works_only_when_active
