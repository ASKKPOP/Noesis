namespace Doing

-- Each category tracks the number of live guards and the number dropped.
def update (active finished : Nat) (start : Bool) :=
  if start then (active + 1, finished) else (active - 1, finished + 1)

-- P-DOING-01. Only a live guard can finish.
theorem exact_counts (active finished starts : Nat) (start : Bool)
    (counts : active + finished = starts) (guard : start = false → active > 0) :
    let next := update active finished start
    next.1 + next.2 = starts + (if start then 1 else 0) ∧
    next.2 = finished + (if start then 0 else 1) := by
  cases start <;> simp_all [update] <;> omega

-- Fractions before floating point conversion. Missing and invalid usage map to none.
def rate (tokens : Option Int) (ms : Nat) : Option (Int × Nat) :=
  match tokens with
  | none => none
  | some n => if n < 0 ∨ ms = 0 then none else some (1000*n, ms)

-- P-DOING-02. Zero reported tokens are valid.
theorem latest_rate (tokens : Option Int) (ms : Nat) (n : Int) (d : Nat) :
    rate tokens ms = some (n,d) ↔
    ∃ t, tokens = some t ∧ 0 ≤ t ∧ 0 < ms ∧ n = 1000*t ∧ d = ms := by
  cases tokens with
  | none => simp [rate]
  | some t =>
    unfold rate
    simp only [Option.some.injEq, exists_eq_left]
    split <;> simp <;> omega

-- Signals in display order, with the unavailable fallback after the last index.
def pick : List Bool → Nat
  | [] => 0
  | true :: _ => 0
  | false :: rest => 1 + pick rest

-- P-DOING-03. All earlier conditions are false.
theorem first_live (signals : List Bool) :
    (signals.take (pick signals)).all (· == false) = true ∧
    (pick signals = signals.length ∨ signals[pick signals]? = some true) := by
  induction signals with
  | nil => simp [pick]
  | cons flag rest ih =>
    simp at ih
    cases flag <;> simp [pick, Nat.one_add, ih.1, ih.2]

def charge (live elapsed : Nat) := if live = 0 then 0 else elapsed

-- P-DOING-04. Any positive number of simultaneous guards charges the same interval.
theorem busy_once (live more elapsed : Nat) (active : live > 0) :
    charge (live + more) elapsed = elapsed ∧ charge live elapsed = elapsed := by
  simp [charge, Nat.ne_of_gt active, show live + more ≠ 0 by omega]

def point (a b x y : Int) : Option (Int × Int) :=
  if b-a ≤ 0 ∨ b-a > 3000 ∨ y < x ∨ y-x > b-a then none
  else some (100*(y-x), b-a)

-- P-DOING-04. Adjacent uptime and busy readings determine a bounded percentage.
theorem valid_point (a b x y n d : Int) :
    point a b x y = some (n,d) ↔
    a < b ∧ b ≤ a+3000 ∧ x ≤ y ∧ n = 100*(y-x) ∧ d = b-a ∧ n ≤ 100*d := by
  unfold point
  split <;> simp <;> omega

#print axioms exact_counts
#print axioms latest_rate
#print axioms first_live
#print axioms busy_once
#print axioms valid_point
end Doing
