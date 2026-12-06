/-
Model of the decision in `scripts/smoke/ecosystem-signin.mjs` (D-PQC-10, post-quantum plan P4): the
check that proves on a live host that the sign-in verifiers refuse forged proofs.

`judge` is `judgeRefusal`: an answer is accepted when it is a 2xx or sets a session cookie (a fail);
exactly the route's refusal (status and error) with no session cookie is a pass; anything else is
inconclusive. `verdict` is the exit code: 1 when any check failed, else 2 when any was not a pass (or
none ran), else 0. `judgeProviders` is the dashboard's provider list. The error text is a String, the
status any natural number: nothing is bounded.

P-SIGNINCHECK-01: the run passes only when every forged proof got the refusal, and any acceptance fails it.
P-SIGNINCHECK-02: an answer that is not the refusal (503, 429, no answer, another error) never passes.
P-SIGNINCHECK-03: the provider list passes only when it names both google and apple.
-/

namespace SigninCheck

inductive Outcome where
  | pass
  | fail
  | inconclusive
  deriving DecidableEq, Repr

/-- One answer: its status (`none`: no answer), its `error` field, whether it set a session cookie. -/
structure Obs where
  status : Option Nat
  error : Option String
  sessionCookie : Bool

/-- The refusal a route answers when its verifier says no. -/
structure Expect where
  status : Nat
  error : String

def accepted (o : Obs) : Bool :=
  (match o.status with
   | some s => decide (200 ≤ s) && decide (s < 300)
   | none => false) || o.sessionCookie

def isRefusal (o : Obs) (e : Expect) : Bool :=
  decide (o.status = some e.status) && decide (o.error = some e.error)

/-- `judgeRefusal`. -/
def judge (o : Obs) (e : Expect) : Outcome :=
  if accepted o then .fail else if isRefusal o e then .pass else .inconclusive

/-- `verdict`: the exit code. -/
def verdict (l : List Outcome) : Nat :=
  if l.any (· == .fail) then 1 else if l.isEmpty || l.any (· != .pass) then 2 else 0

/-- P-SIGNINCHECK-01: a pass is exactly the refusal, not accepted. -/
theorem judge_pass_iff (o : Obs) (e : Expect) :
    judge o e = .pass ↔ accepted o = false ∧ isRefusal o e = true := by
  unfold judge
  cases ha : accepted o <;> cases hr : isRefusal o e <;> simp

/-- P-SIGNINCHECK-01: an accepted answer (2xx or a session cookie) is a fail, whatever else it says. -/
theorem accepted_fails (o : Obs) (e : Expect) (h : accepted o = true) : judge o e = .fail := by
  simp [judge, h]

/-- P-SIGNINCHECK-01: a session cookie alone fails the check, even on the refusal's own status and error. -/
theorem cookie_fails (o : Obs) (e : Expect) (h : o.sessionCookie = true) : judge o e = .fail := by
  apply accepted_fails
  simp [accepted, h]

/-- P-SIGNINCHECK-02: an answer that is not the refusal never passes. -/
theorem not_refusal_not_pass (o : Obs) (e : Expect) (h : isRefusal o e = false) : judge o e ≠ .pass := by
  unfold judge
  cases ha : accepted o <;> simp [h]

/-- P-SIGNINCHECK-02: no answer at all never passes. -/
theorem no_answer_not_pass (o : Obs) (e : Expect) (h : o.status = none) : judge o e ≠ .pass := by
  apply not_refusal_not_pass
  simp [isRefusal, h]

/-- P-SIGNINCHECK-01: one failed check fails the run. -/
theorem fail_fails_run (l : List Outcome) (h : Outcome.fail ∈ l) : verdict l = 1 := by
  have : l.any (· == .fail) = true := List.any_eq_true.mpr ⟨_, h, by decide⟩
  simp [verdict, this]

/-- P-SIGNINCHECK-01: the run exits 0 exactly when there was a check and every check passed. -/
theorem verdict_zero_iff (l : List Outcome) : verdict l = 0 ↔ l ≠ [] ∧ ∀ x ∈ l, x = .pass := by
  unfold verdict
  constructor
  · intro h
    by_cases hf : l.any (· == .fail) = true
    · simp [hf] at h
    · by_cases hn : (l.isEmpty || l.any (· != .pass)) = true
      · simp [hf, hn] at h
      · simp only [Bool.or_eq_true, not_or, List.isEmpty_iff, List.any_eq_true, not_exists, not_and] at hn
        refine ⟨hn.1, fun x hx => ?_⟩
        have := hn.2 x hx
        cases x <;> simp_all
  · rintro ⟨hne, hall⟩
    have hf : l.any (· == .fail) = false := by
      rw [List.any_eq_false]; intro x hx; simp [hall x hx]
    have hp : l.any (· != .pass) = false := by
      rw [List.any_eq_false]; intro x hx; simp [hall x hx]
    have he : l.isEmpty = false := by
      cases l with
      | nil => exact absurd rfl hne
      | cons _ _ => rfl
    simp [hf, hp, he]

/-- P-SIGNINCHECK-02: a check not judged, with none failed, makes the run inconclusive (exit 2). -/
theorem inconclusive_run (l : List Outcome) (hi : Outcome.inconclusive ∈ l) (hf : Outcome.fail ∉ l) :
    verdict l = 2 := by
  have h1 : l.any (· == .fail) = false := by
    rw [List.any_eq_false]; intro x hx hxf
    have : x = .fail := by simpa using hxf
    exact hf (this ▸ hx)
  have h2 : l.any (· != .pass) = true := List.any_eq_true.mpr ⟨_, hi, by decide⟩
  simp [verdict, h1, h2]

/-- P-SIGNINCHECK-01, the whole run: exit 0 means every forged proof got the refusal and none was accepted. -/
theorem run_zero_all_refused (obs : List Obs) (e : Expect) (h : verdict (obs.map (judge · e)) = 0) :
    ∀ o ∈ obs, accepted o = false ∧ isRefusal o e = true := by
  intro o ho
  have := ((verdict_zero_iff _).mp h).2 (judge o e) (List.mem_map_of_mem _ ho)
  exact (judge_pass_iff o e).mp this

/-- The dashboard's provider list: HTTP 200 with a list, and which of the two it names. -/
structure Providers where
  ok200 : Bool
  listed : Bool
  google : Bool
  apple : Bool

def judgeProviders (p : Providers) : Outcome :=
  if !(p.ok200 && p.listed) then .inconclusive else if p.google && p.apple then .pass else .fail

/-- P-SIGNINCHECK-03: the list passes exactly when it came and names both google and apple. -/
theorem providers_pass_iff (p : Providers) :
    judgeProviders p = .pass ↔ p.ok200 = true ∧ p.listed = true ∧ p.google = true ∧ p.apple = true := by
  unfold judgeProviders
  cases p.ok200 <;> cases p.listed <;> cases p.google <;> cases p.apple <;> simp

/-- P-SIGNINCHECK-03: a list that came but misses one of them fails. -/
theorem providers_missing_fails (p : Providers) (h : p.ok200 = true ∧ p.listed = true) (hm : p.google = false ∨ p.apple = false) :
    judgeProviders p = .fail := by
  unfold judgeProviders
  rcases hm with hm | hm <;> simp [h.1, h.2, hm]

end SigninCheck

#print axioms SigninCheck.judge_pass_iff
#print axioms SigninCheck.cookie_fails
#print axioms SigninCheck.not_refusal_not_pass
#print axioms SigninCheck.verdict_zero_iff
#print axioms SigninCheck.inconclusive_run
#print axioms SigninCheck.run_zero_all_refused
#print axioms SigninCheck.providers_pass_iff
