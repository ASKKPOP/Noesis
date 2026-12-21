import Lean

namespace AdaptiveBrainWeighting

-- P-BRAINWEIGHT-01: validate raw evidence before introducing the experience prior.
def priorWeight (count : Nat) : Nat := 1 + min count 4
def observationWeight (precision method : Nat) : Nat := min (precision * (1 + method / 2500)) 4294967295
def calibrated (conflict : Bool) (precision value method association count : Nat) : Option Nat :=
  if conflict || precision == 0 then none
  else
    let op := observationWeight precision method
    let pp := priorWeight count
    some ((value * op + association * pp) / (op + pp))

theorem unknown_stays_unknown (conflict : Bool) (p x m a n : Nat)
    (h : conflict = true ∨ p = 0) : calibrated conflict p x m a n = none := by
  rcases h with h | h <;> simp [calibrated, h]

theorem observation_precision_saturates (p m : Nat) : observationWeight p m ≤ 4294967295 := by
  exact Nat.min_le_right _ _

theorem prior_precision_bounds (count : Nat) : 1 ≤ priorWeight count ∧ priorWeight count ≤ 5 := by
  have h := Nat.min_le_right count 4
  unfold priorWeight
  omega

theorem weighted_mean_bounds (x a op pp lower upper : Nat)
    (hlx : lower ≤ x) (hla : lower ≤ a) (hxu : x ≤ upper) (hau : a ≤ upper)
    (hpos : 0 < op + pp) :
    lower ≤ (x * op + a * pp) / (op + pp) ∧ (x * op + a * pp) / (op + pp) ≤ upper := by
  constructor
  · apply (Nat.le_div_iff_mul_le hpos).mpr
    rw [Nat.mul_add]
    exact Nat.add_le_add (Nat.mul_le_mul_right op hlx) (Nat.mul_le_mul_right pp hla)
  · apply Nat.div_le_of_le_mul
    rw [Nat.add_mul]
    simpa [Nat.mul_comm] using Nat.add_le_add (Nat.mul_le_mul_right op hxu) (Nat.mul_le_mul_right pp hau)

theorem calibrated_bounded (p x m a n : Nat) (hp : p > 0) (hx : x ≤ 10000) (ha : a ≤ 10000) :
    ∃ value, calibrated false p x m a n = some value ∧ value ≤ 10000 := by
  have hpos : 0 < observationWeight p m + priorWeight n := by unfold priorWeight; omega
  have h := weighted_mean_bounds x a (observationWeight p m) (priorWeight n) 0 10000
    (Nat.zero_le _) (Nat.zero_le _) hx ha hpos
  exact ⟨_, by simp [calibrated, Nat.ne_of_gt hp], h.2⟩

-- P-BRAINWEIGHT-02: equal base weights respond oppositely to uncertainty.
def base (m a s : Nat) : Nat := (m + a + s) / 3
def habitual (b x : Nat) : Nat := b * x / 10000
def deliberate (b x : Nat) : Nat := b + (10000 - b) * (10000 - x) / 20000

def guardedScore (allowed : Bool) (score : Nat) : Nat := if allowed then score else 0

theorem base_bounded (m a s : Nat) (hm : m ≤ 10000) (ha : a ≤ 10000) (hs : s ≤ 10000) :
    base m a s ≤ 10000 := by unfold base; omega

private theorem floor_mono {a b : Nat} (k : Nat) (h : a ≤ b) : a / k ≤ b / k := by
  by_cases hk : k = 0
  · subst k; simp
  · apply (Nat.le_div_iff_mul_le (Nat.pos_of_ne_zero hk)).mpr
    exact Nat.le_trans (Nat.div_mul_le_self a k) h

theorem uncertainty_arbitration (b x y : Nat) (h : x ≤ y) :
    habitual b x ≤ habitual b y ∧ deliberate b y ≤ deliberate b x := by
  constructor
  · exact floor_mono 10000 (Nat.mul_le_mul_left b h)
  · unfold deliberate
    exact Nat.add_le_add_left (floor_mono 20000 (Nat.mul_le_mul_left _ (Nat.sub_le_sub_left h _))) b

theorem strategy_bounded (b x : Nat) (hb : b ≤ 10000) (hx : x ≤ 10000) :
    habitual b x ≤ 10000 ∧ deliberate b x ≤ 10000 := by
  constructor
  · unfold habitual
    apply Nat.div_le_of_le_mul
    exact Nat.mul_le_mul hb hx
  · unfold deliberate
    have hProd : (10000 - b) * (10000 - x) ≤ 20000 * (10000 - b) := by
      rw [Nat.mul_comm 20000]
      exact Nat.mul_le_mul_left _ (by omega)
    have hDiv := Nat.div_le_of_le_mul hProd
    omega

theorem weighting_cannot_override_guard (score : Nat) : guardedScore false score = 0 := rfl

-- P-BRAINWEIGHT-03: a receipt is accepted once; its exact learned values are the
-- method estimate, goal-specific association, and strategy estimate.
inductive Strategy where | habitual | deliberate deriving DecidableEq, BEq
inductive Method where | move | parcel | review deriving DecidableEq, BEq

def strategy : Method → Strategy
  | .review => .deliberate
  | _ => .habitual

def toward (old target : Nat) : Nat :=
  if old ≤ target then old + (target - old + 9) / 10 else old - (old - target + 9) / 10

theorem toward_target (old target : Nat) :
    (old ≤ target → old ≤ toward old target ∧ toward old target ≤ target) ∧
    (target ≤ old → target ≤ toward old target ∧ toward old target ≤ old) := by
  unfold toward
  split <;> omega

structure Receipt where
  id : Nat
  goal : Nat
  method : Method
  success : Bool

inductive Node where
  | goal (id : Nat)
  | strategy (kind : Strategy)
  | method (kind : Method)
  | outcome (success : Bool)
  deriving DecidableEq, BEq

abbrev Edge := Node × Node

def path (r : Receipt) : List Edge := [(.goal r.goal, .strategy (strategy r.method)),
  (.strategy (strategy r.method), .method r.method), (.method r.method, .outcome r.success)]

structure Learned where
  receipts : List Receipt
  methods : Method → Nat
  strategies : Strategy → Nat
  associations : Nat → Method → Nat
  active : Nat → Method → Bool
  edges : Edge → Nat

def seen (s : Learned) (r : Receipt) : Bool := s.receipts.any (fun prior => prior.id == r.id)
def target (r : Receipt) : Nat := if r.success then 10000 else 0

def learn (s : Learned) (r : Receipt) (verified : Bool) : Learned :=
  if !verified || seen s r then s
  else
    { receipts := s.receipts ++ [r]
      methods := fun m => if m = r.method then toward (s.methods m) (target r) else s.methods m
      strategies := fun t => if t = strategy r.method then toward (s.strategies t) (target r) else s.strategies t
      associations := fun g m =>
        if g = r.goal then
          if m = r.method then toward (s.associations g m) (target r)
          else if s.active g m then toward (s.associations g m) 5000 else s.associations g m
        else s.associations g m
      active := fun g m => if g = r.goal ∧ m = r.method then true else s.active g m
      edges := fun e => if (path r).contains e then s.edges e + 1 else s.edges e }

theorem pending_no_learning (s : Learned) (r : Receipt) : learn s r false = s := by simp [learn]

theorem repeated_no_learning (s : Learned) (r : Receipt) (h : seen s r = true) : learn s r true = s := by
  simp [learn, h]

theorem accepted_learning (s : Learned) (r : Receipt) (h : seen s r = false) :
    (learn s r true).associations r.goal r.method = toward (s.associations r.goal r.method) (target r) ∧
    (learn s r true).strategies (strategy r.method) = toward (s.strategies (strategy r.method)) (target r) ∧
    (learn s r true).methods r.method = toward (s.methods r.method) (target r) ∧
    (learn s r true).receipts = s.receipts ++ [r] := by
  simp [learn, h]

theorem new_receipt_is_seen (s : Learned) (r : Receipt) (h : seen s r = false) :
    seen (learn s r true) r = true := by
  unfold seen
  rw [(accepted_learning s r h).2.2.2]
  simp [List.any_append]

theorem replay_same_id_no_learning (s : Learned) (r conflicting : Receipt)
    (fresh : seen s r = false) (sameId : conflicting.id = r.id) :
    learn (learn s r true) conflicting true = learn s r true := by
  apply repeated_no_learning
  simpa [seen, sameId] using new_receipt_is_seen s r fresh

theorem other_connection_decays (s : Learned) (r : Receipt) (m : Method)
    (h : seen s r = false) (different : m ≠ r.method) (active : s.active r.goal m = true) :
    (learn s r true).associations r.goal m = toward (s.associations r.goal m) 5000 := by
  simp [learn, h, different, active]

theorem other_goal_unchanged (s : Learned) (r : Receipt) (g : Nat) (m : Method)
    (h : seen s r = false) (different : g ≠ r.goal) :
    (learn s r true).associations g m = s.associations g m := by
  simp [learn, h, different]

-- P-BRAINWEIGHT-04: the three typed edges are distinct and receive exactly one
-- increment on a verified receipt, and every off-path edge stays unchanged.
theorem path_length (r : Receipt) : (path r).length = 3 := rfl

theorem path_distinct (r : Receipt) : (path r).Nodup := by simp [path]

theorem accepted_edges (s : Learned) (r : Receipt) (e : Edge) (h : seen s r = false) :
    (learn s r true).edges e = if (path r).contains e then s.edges e + 1 else s.edges e := by
  simp [learn, h]

def edgeWeight (count total : Nat) : Nat := if total = 0 then 0 else 10000 * count / total

theorem edge_weight_bounded (count total : Nat) (h : count ≤ total) : edgeWeight count total ≤ 10000 := by
  unfold edgeWeight
  split
  · decide
  · apply Nat.div_le_of_le_mul
    rw [Nat.mul_comm total 10000]
    exact Nat.mul_le_mul_left 10000 h

def graphEdges (receipts : List Receipt) : List Edge := receipts.flatMap path

theorem journal_edge_weight_bounded (receipts : List Receipt) (e : Edge) :
    edgeWeight ((graphEdges receipts).countP (fun row => decide (row = e)))
      ((graphEdges receipts).countP (fun row => decide (row.1 = e.1))) ≤ 10000 := by
  apply edge_weight_bounded
  apply List.countP_mono_left
  intro row _ h
  have equal : row = e := of_decide_eq_true h
  subst row
  simp

#print axioms unknown_stays_unknown
#print axioms observation_precision_saturates
#print axioms prior_precision_bounds
#print axioms weighted_mean_bounds
#print axioms calibrated_bounded
#print axioms base_bounded
#print axioms uncertainty_arbitration
#print axioms strategy_bounded
#print axioms weighting_cannot_override_guard
#print axioms toward_target
#print axioms pending_no_learning
#print axioms repeated_no_learning
#print axioms accepted_learning
#print axioms new_receipt_is_seen
#print axioms replay_same_id_no_learning
#print axioms other_connection_decays
#print axioms other_goal_unchanged
#print axioms path_length
#print axioms path_distinct
#print axioms accepted_edges
#print axioms edge_weight_bounded
#print axioms journal_edge_weight_bounded

end AdaptiveBrainWeighting
