/-
  Formal proofs for three correctness/security guards:
    - P-PARCELBUY-01: Atomic/compensated parcel purchase conserves wei and preserves
      `debited <-> owned` on both success and persist failure.
    - P-TALLYBILL-01: Passed-bill JSON parser returns `none` on `null`, primitives,
      arrays, and invalid JSON, and `some fields` only on JSON objects.
    - P-CLIPATH-01: Valid CLI agent names are non-empty, bounded (≤ 64 chars), and
      never contain `/`, `\`, NUL, or `..`.
-/

namespace Verification.ParcelTallyCliGuards

-- ============================================================================
-- P-PARCELBUY-01: Atomic Parcel Purchase
-- ============================================================================

structure BuyState where
  buyer : Nat
  treasury : Nat
  owned : Bool
deriving DecidableEq, Repr

inductive PersistOutcome where
  | ok
  | dbFail
deriving DecidableEq, Repr

/-- Atomic parcel purchase: either debit + credit + persist commit together (`ok`),
    or on DB persist failure (`dbFail`) the transaction rolls back completely. -/
def buyParcel (s : BuyState) (price : Nat) (outcome : PersistOutcome) : BuyState :=
  if !s.owned && price > 0 && s.buyer >= price then
    match outcome with
    | .ok => { buyer := s.buyer - price, treasury := s.treasury + price, owned := true }
    | .dbFail => s
  else
    s

theorem buyParcel_wei_conserved (s : BuyState) (price : Nat) (outcome : PersistOutcome) :
    (buyParcel s price outcome).buyer + (buyParcel s price outcome).treasury =
      s.buyer + s.treasury := by
  unfold buyParcel
  split
  · rename_i h
    cases outcome with
    | ok =>
      simp only [Bool.and_eq_true, decide_eq_true_eq] at h
      have hge : s.buyer ≥ price := h.2
      dsimp only
      omega
    | dbFail => rfl
  · rfl

theorem buyParcel_fail_unchanged (s : BuyState) (price : Nat) :
    buyParcel s price .dbFail = s := by
  unfold buyParcel
  split <;> rfl

theorem buyParcel_debited_iff_owned
    (s : BuyState) (price : Nat) (outcome : PersistOutcome)
    (hunowned : s.owned = false) (hpos : price > 0) :
    (buyParcel s price outcome).buyer < s.buyer ↔
      (buyParcel s price outcome).owned = true := by
  unfold buyParcel
  split
  · rename_i h
    simp only [Bool.and_eq_true, decide_eq_true_eq] at h
    have hge : s.buyer ≥ price := h.2
    cases outcome with
    | ok =>
      dsimp only
      constructor
      · intro _; rfl
      · intro _; omega
    | dbFail =>
      simp [hunowned]
  · simp [hunowned]

-- ============================================================================
-- P-TALLYBILL-01: Passed-Bill JSON Object Parser
-- ============================================================================

inductive JsonVal where
  | jNull
  | jBool (b : Bool)
  | jNum (n : Int)
  | jStr (s : String)
  | jArr (xs : List JsonVal)
  | jObj (fields : List (String × JsonVal))

/-- Models `parsePassedBill`: `none` represents JSON parse failure; only `some (.jObj fields)`
    produces a usable bill object. -/
def parsePassedBill : Option JsonVal → Option (List (String × JsonVal))
  | some (.jObj fields) => some fields
  | _ => none

theorem parsePassedBill_rejects_null :
    parsePassedBill (some .jNull) = none := rfl

theorem parsePassedBill_rejects_invalid_json :
    parsePassedBill none = none := rfl

theorem parsePassedBill_rejects_bool (b : Bool) :
    parsePassedBill (some (.jBool b)) = none := rfl

theorem parsePassedBill_rejects_num (n : Int) :
    parsePassedBill (some (.jNum n)) = none := rfl

theorem parsePassedBill_rejects_str (s : String) :
    parsePassedBill (some (.jStr s)) = none := rfl

theorem parsePassedBill_rejects_arr (xs : List JsonVal) :
    parsePassedBill (some (.jArr xs)) = none := rfl

theorem parsePassedBill_accepts_object (fields : List (String × JsonVal)) :
    parsePassedBill (some (.jObj fields)) = some fields := rfl

-- ============================================================================
-- P-CLIPATH-01: Safe CLI Agent Name Validator
-- ============================================================================

def isAlphaNum (c : Char) : Bool :=
  ('a' ≤ c && c ≤ 'z') || ('A' ≤ c && c ≤ 'Z') || ('0' ≤ c && c ≤ '9')

def isAllowedBodyChar (c : Char) : Bool :=
  isAlphaNum c || c == '.' || c == '_' || c == '-'

def hasDotDot : List Char → Bool
  | '.' :: '.' :: _ => true
  | _ :: rest => hasDotDot rest
  | [] => false

def isValidAgentNameChars (cs : List Char) : Bool :=
  match cs with
  | [] => false
  | c :: rest =>
    isAlphaNum c &&
    cs.length ≤ 64 &&
    rest.all isAllowedBodyChar &&
    !hasDotDot cs

private theorem not_allowed_slash : isAllowedBodyChar '/' = false := by decide
private theorem not_allowed_backslash : isAllowedBodyChar '\\' = false := by decide
private theorem not_allowed_nul : isAllowedBodyChar (Char.ofNat 0) = false := by decide
private theorem not_alphanum_slash : isAlphaNum '/' = false := by decide
private theorem not_alphanum_backslash : isAlphaNum '\\' = false := by decide
private theorem not_alphanum_nul : isAlphaNum (Char.ofNat 0) = false := by decide

theorem valid_agent_name_nonempty (cs : List Char) (h : isValidAgentNameChars cs = true) :
    cs ≠ [] := by
  intro hempty
  subst hempty
  simp [isValidAgentNameChars] at h

theorem valid_agent_name_bounded (cs : List Char) (h : isValidAgentNameChars cs = true) :
    cs.length ≤ 64 := by
  cases cs with
  | nil => simp [isValidAgentNameChars] at h
  | cons c rest =>
    simp only [isValidAgentNameChars, Bool.and_eq_true, decide_eq_true_eq] at h
    exact h.1.1.2

theorem valid_agent_name_no_dotdot (cs : List Char) (h : isValidAgentNameChars cs = true) :
    hasDotDot cs = false := by
  cases cs with
  | nil => simp [isValidAgentNameChars] at h
  | cons c rest =>
    simp only [isValidAgentNameChars, Bool.and_eq_true, Bool.not_eq_true'] at h
    exact h.2

private theorem valid_excludes_forbidden_char
    (cs : List Char) (x : Char)
    (h : isValidAgentNameChars cs = true)
    (hhead : isAlphaNum x = false)
    (hbody : isAllowedBodyChar x = false) :
    x ∉ cs := by
  cases cs with
  | nil => simp
  | cons c rest =>
    simp only [isValidAgentNameChars, Bool.and_eq_true, List.all_eq_true] at h
    intro hmem
    rcases List.mem_cons.mp hmem with rfl | hrest
    · rw [hhead] at h
      exact Bool.false_ne_true h.1.1.1
    · have ha := h.1.2 x hrest
      rw [hbody] at ha
      exact Bool.false_ne_true ha

theorem valid_agent_name_no_slash (cs : List Char) (h : isValidAgentNameChars cs = true) :
    '/' ∉ cs :=
  valid_excludes_forbidden_char cs '/' h not_alphanum_slash not_allowed_slash

theorem valid_agent_name_no_backslash (cs : List Char) (h : isValidAgentNameChars cs = true) :
    '\\' ∉ cs :=
  valid_excludes_forbidden_char cs '\\' h not_alphanum_backslash not_allowed_backslash

theorem valid_agent_name_no_nul (cs : List Char) (h : isValidAgentNameChars cs = true) :
    Char.ofNat 0 ∉ cs :=
  valid_excludes_forbidden_char cs (Char.ofNat 0) h not_alphanum_nul not_allowed_nul

end Verification.ParcelTallyCliGuards
