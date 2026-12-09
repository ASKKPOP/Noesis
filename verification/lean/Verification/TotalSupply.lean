/-
The whole-Grid total supply (D-MONEY-01, 2026-12-08). P-SUPPLY-01, -02, -03, -04.

Every money flow of the Grid, written as the list of writes its transaction makes, in code order:
  grid/src/economy/wei-ops.ts              the four rails (credit/debit an account or the treasury)
  grid/src/economy/endowment-store.ts      `endow`                       issues its amount
  grid/src/economy/procurement-store.ts    `foundBase`                   issues the grant
                                           `takeAtBudget`, `award`, `settleContract`, `inspect`
  grid/src/economy/nous-account-store.ts   `transfer`, `chargeToTreasury`, `refundFromTreasury`
  grid/src/economy/civic-due-store.ts      `payWithWei`
  grid/src/economy/labor-escrow-store.ts   `fund`, `release`, `reclaim`
  grid/src/civic/parcel-store.ts           `payIou`, `settleCowork`
  grid/src/irs/irs-store.ts                `disburse` (and each curator's pay)
  grid/src/marketplace/marketplace-store.ts `acceptBid`, `settle`, `dispute`
  grid/src/typeb/type-b-treasury-store.ts  `endow`, `donate`, `payStipend`, `applyTypeBEarning`

A holder is the civic treasury, a Nous account, a Type B treasury, a marketplace escrow (while
held or frozen) or a labor escrow (while funded). A write adds `d` (an integer: a debit is
negative) to one holder; an escrow's status change that ends it is the write that takes its
amount out. A transaction either commits all its writes or none (a refusal, a failed write, a
rollback). Wei amounts are natural numbers; nothing is bounded.

No flow is left out: the one-sided account and treasury rails are deleted. P-SUPPLY-04, at the
end, puts several Grids in one database and shows a marketplace settle can reach only the escrow
of the Grid it is told.
-/

namespace TotalSupply

inductive Holder where
  | treasury
  | account (n : Nat)
  | typeB (n : Nat)
  | market (n : Nat)
  | labor (n : Nat)
  deriving DecidableEq

structure Op where
  h : Holder
  d : Int

/-- A write of 0 that the code skips behind an `if (x > 0n)`. -/
def opt (h : Holder) (d : Int) : List Op := if d = 0 then [] else [⟨h, d⟩]

def applyOp (b : Holder → Int) (o : Op) : Holder → Int :=
  fun x => if x = o.h then b x + o.d else b x

def applyOps (b : Holder → Int) : List Op → Holder → Int
  | [] => b
  | o :: os => applyOps (applyOp b o) os

def net : List Op → Int
  | [] => 0
  | o :: os => o.d + net os

def sumOver : List Holder → (Holder → Int) → Int
  | [], _ => 0
  | h :: hs, f => f h + sumOver hs f

/-- The flows that run today, with the writes each one's transaction makes, in code order. -/
inductive Flow where
  /-- EndowmentStore.endow: credit the account; its ledger row records the issue. -/
  | endow (a x : Nat)
  /-- ProcurementStore.foundBase: the treasury receives the jobs' total wage. -/
  | foundBase (wages : List Nat)
  /-- NousAccountStore.transfer; ParcelStore.payIou and settleCowork write the same. -/
  | transfer (a b x : Nat)
  /-- NousAccountStore.chargeToTreasury; CivicDueStore.payWithWei writes the same. -/
  | chargeToTreasury (a x : Nat)
  /-- IrsStore.disburse; NousAccountStore.refundFromTreasury writes the same. -/
  | disburse (a x : Nat)
  | acceptBid (buyer m x : Nat)
  | dispute (m : Nat)
  /-- MarketplaceStore.settle: fee = amount × bps / 10000. -/
  | settle (seller m amount bps : Nat)
  | laborFund (payer l x : Nat)
  | laborRelease (worker l amount fee : Nat)
  | laborReclaim (payer l amount : Nat)
  /-- ProcurementStore.takeAtBudget / award: the treasury funds the job's escrow. -/
  | take (l x : Nat)
  | settleContract (worker l award : Nat)
  /-- ProcurementStore.inspect: `payments` are the debts paid (splitWage), the rest of `pay`
      goes to the worker, the unearned award back to the treasury. -/
  | inspect (worker l award pay : Nat) (payments : List (Nat × Nat))
  | typeBEndow (t x : Nat)
  | donate (a t x : Nat)
  /-- TypeBTreasuryStore.payStipend: moves min(stipend, balance) of Type B `t`. -/
  | payStipend (t moved : Nat)
  /-- TypeBTreasuryStore.applyTypeBEarning: Nous `a` pays `gross`; the Type B keeps
      gross × 7000 / 10000, the rest is the IRS cut to the treasury. -/
  | typeBEarning (a t gross : Nat)

def listSum : List Nat → Nat
  | [] => 0
  | x :: xs => x + listSum xs

def paySum : List (Nat × Nat) → Nat
  | [] => 0
  | p :: ps => p.2 + paySum ps

def credits : List (Nat × Nat) → List Op
  | [] => []
  | p :: ps => ⟨.account p.1, p.2⟩ :: credits ps

def ops : Flow → List Op
  | .endow a x => [⟨.account a, x⟩]
  | .foundBase ws => [⟨.treasury, listSum ws⟩]
  | .transfer a b x => [⟨.account a, -x⟩, ⟨.account b, x⟩]
  | .chargeToTreasury a x => [⟨.account a, -x⟩, ⟨.treasury, x⟩]
  | .disburse a x => [⟨.treasury, -x⟩, ⟨.account a, x⟩]
  | .acceptBid buyer m x => [⟨.account buyer, -x⟩, ⟨.market m, x⟩]
  | .dispute _ => []
  | .settle seller m amount bps =>
      let fee := amount * bps / 10000
      [⟨.account seller, (amount : Int) - fee⟩, ⟨.treasury, fee⟩, ⟨.market m, -amount⟩]
  | .laborFund payer l x => [⟨.account payer, -x⟩, ⟨.labor l, x⟩]
  | .laborRelease worker l amount fee =>
      opt (.account worker) ((amount : Int) - fee) ++ opt .treasury fee ++ [⟨.labor l, -amount⟩]
  | .laborReclaim payer l amount => [⟨.account payer, amount⟩, ⟨.labor l, -amount⟩]
  | .take l x => opt .treasury (-x) ++ [⟨.labor l, x⟩]
  | .settleContract worker l award => opt (.account worker) award ++ [⟨.labor l, -award⟩]
  | .inspect worker l award pay payments =>
      credits payments ++ opt (.account worker) ((pay : Int) - paySum payments)
        ++ opt .treasury ((award : Int) - pay) ++ [⟨.labor l, -award⟩]
  | .typeBEndow t x => [⟨.treasury, -x⟩, ⟨.typeB t, x⟩]
  | .donate a t x => [⟨.account a, -x⟩, ⟨.typeB t, x⟩]
  | .payStipend t moved => ⟨.typeB t, -moved⟩ :: opt .treasury moved
  | .typeBEarning a t gross =>
      let share := gross * 7000 / 10000
      ⟨.account a, -(gross : Int)⟩ :: (opt (.typeB t) share ++ opt .treasury ((gross : Int) - share))

/-- The wei a flow brings into the Grid. -/
def issue : Flow → Int
  | .endow _ x => x
  | .foundBase ws => listSum ws
  | _ => 0

-- ── Lemmas ──────────────────────────────────────────────────────────────────────────────

theorem net_append (xs ys : List Op) : net (xs ++ ys) = net xs + net ys := by
  induction xs with
  | nil => simp [net]
  | cons o os ih => simp [net, ih]; omega

theorem net_opt (h : Holder) (d : Int) : net (opt h d) = d := by
  unfold opt; by_cases hd : d = 0 <;> simp [hd, net]

theorem net_credits (ps : List (Nat × Nat)) : net (credits ps) = paySum ps := by
  induction ps with
  | nil => simp [net, credits, paySum]
  | cons p ps ih => simp [net, credits, paySum, ih]

theorem sumOver_applyOp_not_mem (o : Op) (b : Holder → Int) :
    ∀ hs : List Holder, o.h ∉ hs → sumOver hs (applyOp b o) = sumOver hs b
  | [], _ => rfl
  | x :: xs, hm => by
    have hne : x ≠ o.h := fun e => hm (e ▸ List.mem_cons_self x xs)
    have hr : o.h ∉ xs := fun e => hm (List.mem_cons_of_mem x e)
    have ih := sumOver_applyOp_not_mem o b xs hr
    have hc : applyOp b o x = b x := by simp [applyOp, hne]
    show applyOp b o x + sumOver xs (applyOp b o) = b x + sumOver xs b
    rw [ih, hc]

theorem sumOver_applyOp (o : Op) (b : Holder → Int) :
    ∀ hs : List Holder, hs.Nodup → o.h ∈ hs → sumOver hs (applyOp b o) = sumOver hs b + o.d
  | [], _, h => absurd h (List.not_mem_nil _)
  | x :: xs, hnd, hm => by
    have hx : x ∉ xs := (List.nodup_cons.mp hnd).1
    have hnd' : xs.Nodup := (List.nodup_cons.mp hnd).2
    by_cases e : x = o.h
    · subst e
      have hnot := sumOver_applyOp_not_mem o b xs hx
      have hc : applyOp b o o.h = b o.h + o.d := by simp [applyOp]
      show applyOp b o o.h + sumOver xs (applyOp b o) = b o.h + sumOver xs b + o.d
      rw [hnot, hc]; omega
    · have hr : o.h ∈ xs := by
        cases List.mem_cons.mp hm with
        | inl q => exact absurd q.symm e
        | inr q => exact q
      have ih := sumOver_applyOp o b xs hnd' hr
      have hc : applyOp b o x = b x := by simp [applyOp, e]
      show applyOp b o x + sumOver xs (applyOp b o) = b x + sumOver xs b + o.d
      rw [ih, hc]; omega

/-- Writes applied one by one change the total by exactly their net, when every holder they
touch is on the ledger. -/
theorem sumOver_applyOps (hs : List Holder) (hnd : hs.Nodup) :
    ∀ (os : List Op) (b : Holder → Int), (∀ o ∈ os, o.h ∈ hs) →
      sumOver hs (applyOps b os) = sumOver hs b + net os
  | [], _, _ => by simp [applyOps, net]
  | o :: os, b, hall => by
    have ho : o.h ∈ hs := hall o (List.mem_cons_self o os)
    have hos : ∀ x ∈ os, x.h ∈ hs := fun x hx => hall x (List.mem_cons_of_mem o hx)
    simp only [applyOps, net]
    rw [sumOver_applyOps hs hnd os (applyOp b o) hos, sumOver_applyOp o b hs hnd ho]
    omega

-- ── Headline theorems ───────────────────────────────────────────────────────────────────

/-- P-SUPPLY-02: every flow's writes net to exactly the wei it issues — the founding grant and an
endowment their amount, every other flow 0. -/
theorem flow_net (f : Flow) : net (ops f) = issue f := by
  cases f <;> simp only [ops, issue, net_append, net_opt, net_credits, net, List.nil_append,
    List.cons_append] <;> omega

/-- P-SUPPLY-02: only the founding grant and an endowment issue wei. -/
theorem only_sources_issue (f : Flow) (h : issue f ≠ 0) :
    (∃ a x, f = .endow a x) ∨ (∃ ws, f = .foundBase ws) := by
  cases f <;> simp_all [issue]

/-- P-SUPPLY-03: a dispute (and the settlement timeout's auto-dispute) moves no wei: the frozen
escrow keeps its amount. -/
theorem dispute_moves_nothing (m : Nat) (b : Holder → Int) : applyOps b (ops (.dispute m)) = b := by
  simp [ops, applyOps]

structure Grid where
  bal : Holder → Int
  issued : Int

/-- One transaction: all its writes and its issue when it commits, nothing when it is refused
or fails part-way (rollback). -/
def step (g : Grid) (f : Flow) (commits : Bool) : Grid :=
  if commits then { bal := applyOps g.bal (ops f), issued := g.issued + issue f } else g

def run (g : Grid) : List (Flow × Bool) → Grid
  | [] => g
  | (f, c) :: rest => run (step g f c) rest

/-- P-SUPPLY-01: one transaction keeps "held = issued", committed or not. -/
theorem step_conserves (hs : List Holder) (hnd : hs.Nodup) (g : Grid) (f : Flow) (c : Bool)
    (hcov : ∀ o ∈ ops f, o.h ∈ hs) (hinv : sumOver hs g.bal = g.issued) :
    sumOver hs (step g f c).bal = (step g f c).issued := by
  unfold step
  cases c
  · simpa using hinv
  · simp only [if_true]
    rw [sumOver_applyOps hs hnd (ops f) g.bal hcov, flow_net, hinv]

/-- P-SUPPLY-01: any sequence of flows, each committed, refused or failed, keeps the wei held by
every holder equal to the wei ever issued. -/
theorem run_conserves (hs : List Holder) (hnd : hs.Nodup) :
    ∀ (fs : List (Flow × Bool)) (g : Grid), (∀ p ∈ fs, ∀ o ∈ ops p.1, o.h ∈ hs) →
      sumOver hs g.bal = g.issued → sumOver hs (run g fs).bal = (run g fs).issued
  | [], _, _, hinv => hinv
  | (f, c) :: rest, g, hcov, hinv => by
    have hf : ∀ o ∈ ops f, o.h ∈ hs := hcov (f, c) (List.mem_cons_self _ _)
    have hrest : ∀ p ∈ rest, ∀ o ∈ ops p.1, o.h ∈ hs := fun p hp => hcov p (List.mem_cons_of_mem _ hp)
    exact run_conserves hs hnd rest (step g f c) hrest (step_conserves hs hnd g f c hf hinv)

#print axioms flow_net
#print axioms only_sources_issue
#print axioms run_conserves

-- ── P-SUPPLY-04: several Grids in one database ─────────────────────────────────────────────

/-- A marketplace escrow row: the Grid that accepted the bid, its listing, whether it is held. -/
structure Esc where
  grid : Nat
  listing : Nat
  held : Bool

/-- The escrow confirmSettlement / settle / dispute find: `grid_name = ? AND listing_id = ?` and
held. -/
def lookup (es : List Esc) (g l : Nat) : Option Esc :=
  es.find? (fun e => e.grid == g && e.listing == l && e.held)

theorem lookup_grid (es : List Esc) (g l : Nat) (e : Esc) (h : lookup es g l = some e) :
    e.grid = g := by
  have hp := List.find?_some h
  simp only [Bool.and_eq_true, beq_iff_eq] at hp
  exact hp.1.1

/-- P-SUPPLY-04: a call told a Grid that holds no escrow for the listing finds nothing (and so is
refused with escrow_not_found and writes nothing). -/
theorem wrong_grid_changes_nothing (es : List Esc) (g l : Nat)
    (h : ∀ e ∈ es, e.listing = l → e.grid ≠ g) : lookup es g l = none := by
  unfold lookup
  rw [List.find?_eq_none]
  intro e he hp
  simp only [Bool.and_eq_true, beq_iff_eq] at hp
  exact h e he hp.1.2 hp.1.1

/-- settle told Grid `g` on listing `l`, as the code writes it: the seller's payout and the fee go
to Grid `g` (the gridName passed in), the escrow's amount leaves the Grid of the escrow found.
Nothing found: nothing written. -/
def settleIn (b : Nat → Holder → Int) (es : List Esc) (g l seller m amount bps : Nat) :
    Nat → Holder → Int :=
  match lookup es g l with
  | none => b
  | some e => fun g' =>
      let fee := amount * bps / 10000
      applyOps (applyOps (b g')
        (if g' = g then [⟨.account seller, (amount : Int) - fee⟩, ⟨.treasury, fee⟩] else []))
        (if g' = e.grid then [⟨.market m, -(amount : Int)⟩] else [])

/-- P-SUPPLY-04: a settle keeps every Grid's total, whatever Grid it is told, because it can find
only an escrow of that Grid. -/
theorem settle_scoped_keeps_each_grid (hs : List Holder) (hnd : hs.Nodup)
    (b : Nat → Holder → Int) (es : List Esc) (g l seller m amount bps : Nat)
    (hcov : .account seller ∈ hs ∧ .treasury ∈ hs ∧ .market m ∈ hs) (g' : Nat) :
    sumOver hs (settleIn b es g l seller m amount bps g') = sumOver hs (b g') := by
  unfold settleIn
  cases hl : lookup es g l with
  | none => rfl
  | some e =>
    have hg : e.grid = g := lookup_grid es g l e hl
    obtain ⟨ha, ht, hm⟩ := hcov
    dsimp only
    by_cases h : g' = g
    · subst h
      simp only [hg, if_true]
      rw [sumOver_applyOps hs hnd _ _ (by
            intro o ho
            simp only [List.mem_singleton] at ho
            subst ho; exact hm),
        sumOver_applyOps hs hnd _ _ (by
            intro o ho
            simp only [List.mem_cons, List.mem_singleton, List.not_mem_nil, or_false] at ho
            rcases ho with rfl | rfl
            · exact ha
            · exact ht)]
      simp only [net]; omega
    · have he' : ¬ g' = e.grid := by rw [hg]; exact h
      simp only [h, he', if_false, applyOps]

#print axioms wrong_grid_changes_nothing
#print axioms settle_scoped_keeps_each_grid

end TotalSupply
