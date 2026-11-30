/-
Model of `judgeGoogleClaims` in `grid/src/api/portal/google-signin.ts` (P-GOOGLE-01): a Google ID
token yields a Portal session only when every check holds — Google's issuer, our client ID among the
audiences, not expired, the email marked verified, and a well-formed email. Each check is a Bool the
TypeScript computes from the claims; the model proves the verdict is exactly their conjunction, so
no single failed check can be outweighed by the others. Nothing is bounded.
-/

namespace GoogleSignin

structure Checks where
  issuerOk   : Bool
  audienceOk : Bool
  unexpired  : Bool
  verified   : Bool
  emailOk    : Bool

/-- The verdict: a session only when all five checks hold. -/
def judge (c : Checks) : Bool :=
  c.issuerOk && c.audienceOk && c.unexpired && c.verified && c.emailOk

theorem ok_imp_verified (c : Checks) (h : judge c = true) : c.verified = true := by
  cases hx : c.verified
  · simp [judge, hx] at h
  · rfl

theorem ok_imp_aud (c : Checks) (h : judge c = true) : c.audienceOk = true := by
  cases hx : c.audienceOk
  · simp [judge, hx] at h
  · rfl

theorem ok_imp_unexpired (c : Checks) (h : judge c = true) : c.unexpired = true := by
  cases hx : c.unexpired
  · simp [judge, hx] at h
  · rfl

theorem ok_imp_issuer (c : Checks) (h : judge c = true) : c.issuerOk = true := by
  cases hx : c.issuerOk
  · simp [judge, hx] at h
  · rfl

/-- Any one failed check refuses, whatever the others say. -/
theorem any_fail_refuses (c : Checks)
    (h : c.issuerOk = false ∨ c.audienceOk = false ∨ c.unexpired = false ∨ c.verified = false ∨ c.emailOk = false) :
    judge c = false := by
  unfold judge
  rcases h with h | h | h | h | h <;> simp [h]

/-- All checks holding is enough. -/
theorem all_ok (c : Checks) (h1 : c.issuerOk = true) (h2 : c.audienceOk = true) (h3 : c.unexpired = true)
    (h4 : c.verified = true) (h5 : c.emailOk = true) : judge c = true := by
  unfold judge; simp [h1, h2, h3, h4, h5]

/-! ## Accounts over a sequence of sign-ins (P-GOOGLE-02…04)

Accounts map an email to a DID. A DID is always a person's (`Did.human n`) — there is no other
constructor here, mirroring the route, which only ever creates `did:noesis:human:email:<uuid>`. A good
token for email `e` links e's account or creates one with a fresh number; a bad token changes nothing. -/

inductive Did where
  | human (n : Nat)
  deriving DecidableEq

def Did.num : Did → Nat
  | .human n => n

variable {E : Type} [DecidableEq E]

structure S (E : Type) where
  acct : E → Option Did
  next : Nat

/-- Every DID is below `next`, and no two emails share a DID. -/
def Inv (s : S E) : Prop :=
  (∀ e d, s.acct e = some d → d.num < s.next) ∧
  (∀ e₁ e₂ d, s.acct e₁ = some d → s.acct e₂ = some d → e₁ = e₂)

def good (s : S E) (e : E) : S E :=
  match s.acct e with
  | some _ => s
  | none => { acct := fun x => if x = e then some (.human s.next) else s.acct x, next := s.next + 1 }

/-- P-GOOGLE-04: a refused token is not a step at all. -/
def bad (s : S E) : S E := s

theorem bad_changes_nothing (s : S E) : bad s = s := rfl

/-- P-GOOGLE-02: an email that has an account keeps the same DID through any sign-in. -/
theorem good_stable (s : S E) (e e' : E) (d : Did) (h : s.acct e' = some d) :
    (good s e).acct e' = some d := by
  unfold good
  split
  · exact h
  · rename_i hn
    simp only
    by_cases he : e' = e
    · subst he; simp [hn] at h
    · simp [he, h]

/-- P-GOOGLE-02: one account per email is kept by every sign-in. -/
theorem good_inv (s : S E) (e : E) (hi : Inv s) : Inv (good s e) := by
  obtain ⟨hlt, hinj⟩ := hi
  unfold good
  split
  · exact ⟨hlt, hinj⟩
  · rename_i hn
    refine ⟨?_, ?_⟩
    · intro x d hx
      simp only at hx
      by_cases h : x = e
      · simp [h] at hx; subst hx; simp [Did.num]
      · simp [h] at hx; exact Nat.lt_succ_of_lt (hlt x d hx)
    · intro x y d hx hy
      simp only at hx hy
      by_cases h1 : x = e <;> by_cases h2 : y = e
      · rw [h1, h2]
      · simp [h1] at hx; simp [h2] at hy; subst hx
        have := hlt y _ hy; simp [Did.num] at this
      · simp [h2] at hy; simp [h1] at hx; subst hy
        have := hlt x _ hx; simp [Did.num] at this
      · simp [h1] at hx; simp [h2] at hy; exact hinj x y d hx hy

/-- After a good sign-in the email has an account (the session is that account). -/
theorem good_has_account (s : S E) (e : E) : ∃ d, (good s e).acct e = some d := by
  unfold good
  split
  · rename_i d hd; exact ⟨d, hd⟩
  · exact ⟨.human s.next, by simp⟩

/-- P-GOOGLE-03: every account is a person's DID. -/
theorem only_persons (d : Did) : ∃ n, d = .human n := by
  cases d with
  | human n => exact ⟨n, rfl⟩

end GoogleSignin

#print axioms GoogleSignin.ok_imp_verified
#print axioms GoogleSignin.ok_imp_aud
#print axioms GoogleSignin.ok_imp_unexpired
#print axioms GoogleSignin.ok_imp_issuer
#print axioms GoogleSignin.any_fail_refuses
#print axioms GoogleSignin.all_ok
#print axioms GoogleSignin.bad_changes_nothing
#print axioms GoogleSignin.good_stable
#print axioms GoogleSignin.good_inv
#print axioms GoogleSignin.good_has_account
#print axioms GoogleSignin.only_persons
