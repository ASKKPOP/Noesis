/-
  Triple Verification (Class A) — Lean 4 proofs for:
    P-IRS-AUDIT-01    : Audit tick-range filter is invariant to wall-clock created_at
                        and returns exactly IRS rows with fromTick ≤ tick ≤ toTick.
    P-IRS-DISBURSE-01 : Decimal-string encoding/parsing of arbitrary Nat wei is
                        lossless (parseDecimal (toDecimal n) = some n) and injective.
-/

namespace Verification.IrsAuditPrecision

/-! ### Part 1: P-IRS-AUDIT-01 — Tick-range filter & wall-clock epoch invariance -/

structure AuditRow where
  id : Nat
  isIrs : Bool
  tick : Nat
  createdAt : Nat
  deriving DecidableEq

def filterAuditByTick (rows : List AuditRow) (fromTick toTick : Nat) : List AuditRow :=
  rows.filter (fun r => r.isIrs && decide (fromTick ≤ r.tick) && decide (r.tick ≤ toTick))

def shiftEpoch (f : Nat → Nat) (r : AuditRow) : AuditRow :=
  { r with createdAt := f r.createdAt }

def currentWindow (nowTick : Nat) : Nat × Nat :=
  (nowTick - 1000, nowTick)

theorem audit_tick_filter_iff (r : AuditRow) (rows : List AuditRow) (fromTick toTick : Nat) :
    r ∈ filterAuditByTick rows fromTick toTick ↔
      (r ∈ rows ∧ r.isIrs = true ∧ fromTick ≤ r.tick ∧ r.tick ≤ toTick) := by
  simp [filterAuditByTick, List.mem_filter, Bool.and_eq_true, and_assoc]

theorem audit_tick_filter_epoch_invariant
    (f : Nat → Nat) (rows : List AuditRow) (fromTick toTick : Nat) :
    filterAuditByTick (rows.map (shiftEpoch f)) fromTick toTick =
      (filterAuditByTick rows fromTick toTick).map (shiftEpoch f) := by
  induction rows with
  | nil => rfl
  | cons r rs ih =>
    simp only [filterAuditByTick, List.map_cons, List.filter_cons, shiftEpoch]
    by_cases h : (r.isIrs && decide (fromTick ≤ r.tick) && decide (r.tick ≤ toTick)) = true
    · simp only [h, ↓reduceIte, List.map_cons]
      exact congrArg (shiftEpoch f r :: ·) ih
    · simp only [h, ↓reduceIte]
      exact ih

theorem audit_current_window_includes_now
    (r : AuditRow) (rows : List AuditRow) (nowTick : Nat)
    (hMem : r ∈ rows) (hIrs : r.isIrs = true) (hTick : r.tick = nowTick) :
    r ∈ filterAuditByTick rows (currentWindow nowTick).1 (currentWindow nowTick).2 := by
  rw [audit_tick_filter_iff]
  refine ⟨hMem, hIrs, ?_, ?_⟩
  · simp [currentWindow, hTick]
  · simp [currentWindow, hTick]

/-! ### Part 2: P-IRS-DISBURSE-01 — Lossless arbitrary-precision decimal encoding -/

def digitToChar (d : Nat) : Char :=
  Char.ofNat (48 + d)

def charToDigit (c : Char) : Option Nat :=
  if 48 ≤ c.toNat ∧ c.toNat ≤ 57 then some (c.toNat - 48) else none

theorem charToDigit_digitToChar (d : Nat) (hd : d < 10) :
    charToDigit (digitToChar d) = some d := by
  have hlt : 48 + d < 0xd800 := by omega
  have hvalid : Nat.isValidChar (48 + d) := Or.inl hlt
  have htonat : (Char.ofNat (48 + d)).toNat = 48 + d := by
    simp [Char.ofNat, hvalid, Char.toNat, Char.ofNatAux]
  unfold charToDigit digitToChar
  rw [htonat]
  have h1 : 48 ≤ 48 + d := by omega
  have h2 : 48 + d ≤ 57 := by omega
  have hsub : 48 + d - 48 = d := by omega
  simp [h1, h2, hsub]

def toDigits (n : Nat) : List Nat :=
  if n < 10 then
    [n]
  else
    toDigits (n / 10) ++ [n % 10]
termination_by n
decreasing_by omega

theorem toDigits_nonempty (n : Nat) : toDigits n ≠ [] := by
  unfold toDigits
  split
  · simp
  · simp

theorem toDigits_lt_ten (n : Nat) : ∀ d ∈ toDigits n, d < 10 := by
  induction n using Nat.strongRecOn with
  | ind n ih =>
    intro d hd
    unfold toDigits at hd
    split at hd
    · simp only [List.mem_singleton] at hd
      omega
    · simp only [List.mem_append, List.mem_singleton] at hd
      cases hd with
      | inl hleft => exact ih (n / 10) (by omega) d hleft
      | inr hright => omega

def parseDigitsAcc (acc : Nat) : List Nat → Nat
  | [] => acc
  | d :: ds => parseDigitsAcc (acc * 10 + d) ds

theorem parseDigitsAcc_append (xs ys : List Nat) (acc : Nat) :
    parseDigitsAcc acc (xs ++ ys) = parseDigitsAcc (parseDigitsAcc acc xs) ys := by
  induction xs generalizing acc with
  | nil => rfl
  | cons x xs ih =>
    simp only [List.cons_append, parseDigitsAcc]
    exact ih (acc * 10 + x)

theorem parseDigitsAcc_toDigits (n : Nat) : parseDigitsAcc 0 (toDigits n) = n := by
  induction n using Nat.strongRecOn with
  | ind n ih =>
    unfold toDigits
    split
    · simp [parseDigitsAcc]
    · rw [parseDigitsAcc_append, ih (n / 10) (by omega)]
      simp only [parseDigitsAcc]
      omega

def toDecimal (n : Nat) : List Char :=
  (toDigits n).map digitToChar

def mapCharToDigit : List Char → Option (List Nat)
  | [] => some []
  | c :: cs =>
    match charToDigit c, mapCharToDigit cs with
    | some d, some ds => some (d :: ds)
    | _, _ => none

def parseDecimal (cs : List Char) : Option Nat :=
  match cs with
  | [] => none
  | _ =>
    match mapCharToDigit cs with
    | some ds => some (parseDigitsAcc 0 ds)
    | none => none

theorem mapCharToDigit_map_digitToChar (ds : List Nat) (h : ∀ d ∈ ds, d < 10) :
    mapCharToDigit (ds.map digitToChar) = some ds := by
  induction ds with
  | nil => rfl
  | cons d ds ih =>
    simp only [List.map_cons, mapCharToDigit]
    have hd : d < 10 := h d (List.mem_cons_self _ _)
    have hds : ∀ x ∈ ds, x < 10 := fun x hx => h x (List.mem_cons_of_mem _ hx)
    rw [charToDigit_digitToChar d hd, ih hds]

theorem parseDecimal_toDecimal (n : Nat) : parseDecimal (toDecimal n) = some n := by
  unfold parseDecimal toDecimal
  have hne : toDigits n ≠ [] := toDigits_nonempty n
  have hmap : mapCharToDigit ((toDigits n).map digitToChar) = some (toDigits n) :=
    mapCharToDigit_map_digitToChar (toDigits n) (toDigits_lt_ten n)
  cases hdigits : (toDigits n).map digitToChar with
  | nil =>
    have : toDigits n = [] := List.map_eq_nil_iff.mp hdigits
    exact absurd this hne
  | cons c cs =>
    dsimp only
    rw [← hdigits, hmap]
    dsimp only
    rw [parseDigitsAcc_toDigits]

theorem toDecimal_injective (a b : Nat) (h : toDecimal a = toDecimal b) : a = b := by
  have ha := parseDecimal_toDecimal a
  have hb := parseDecimal_toDecimal b
  rw [h] at ha
  rw [ha] at hb
  exact Option.some.inj hb

/-- Concrete witness above IEEE-754 MAX_SAFE_INTEGER (10^18 + 1 wei). -/
theorem parseDecimal_one_eth_plus_one :
    parseDecimal (toDecimal 1000000000000000001) = some 1000000000000000001 :=
  parseDecimal_toDecimal 1000000000000000001

#print axioms audit_tick_filter_iff
#print axioms audit_tick_filter_epoch_invariant
#print axioms audit_current_window_includes_now
#print axioms parseDecimal_toDecimal
#print axioms toDecimal_injective
#print axioms parseDecimal_one_eth_plus_one

end Verification.IrsAuditPrecision
