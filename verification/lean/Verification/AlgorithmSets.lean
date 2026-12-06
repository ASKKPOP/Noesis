/-
Verifiers accept a set of algorithms, never one (D-PQC-10, 2026-12-06): post-quantum plan P4, the
ecosystem watch. P-ALGSET-01, P-ALGSET-02, P-ALGSET-03, P-ALGSET-04.

  grid/src/crypto/ecosystem.ts   `ECOSYSTEM_ALGS`, `checkEcosystemSet`, `ecosystemAccepts`, `ethereumSchemeOf`
  dashboard/src/lib/ecosystem-algorithms.ts   `ID_TOKEN_ALGS`, `idTokenClient` (oauth4webapi's
                                 `checkSigningAlgorithm` with a list: accepted iff the list contains alg)

The signature check itself (jose, ethers, oauth4webapi) is a library's; here it is not modelled.
What is modelled is the decision every verifier makes first: is this algorithm one we accept? An
algorithm that is not a string is `none` in `Option String`. An Ethereum signature is modelled by
its hex digit count after `0x` (`none`: not `0x` + hex). Behaviour over time (the ecosystem moving
to ML-DSA) is verification/tla/AlgorithmSets.tla; the property tests run the real code.
-/

namespace AlgorithmSets

inductive Role where
  | googleIdToken
  | ethereumMessage
  deriving DecidableEq, Repr

inductive Provider where
  | google
  | apple
  deriving DecidableEq, Repr

/-- `FORBIDDEN_ALGS`. -/
def forbidden : List String := ["none", "HS256", "HS384", "HS512"]

/-- `JOSE_ECOSYSTEM_ALGS`. -/
def joseFamily : List String :=
  ["RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384", "ES512", "EdDSA", "Ed25519",
   "ML-DSA-44", "ML-DSA-65", "ML-DSA-87"]

/-- `ETHEREUM_SCHEMES`. -/
def ethereumSchemes : List String := ["eip191-secp256k1", "eip191-secp256k1-eip2098"]

/-- `ECOSYSTEM_FAMILY`. -/
def family : Role → List String
  | .googleIdToken => joseFamily
  | .ethereumMessage => ethereumSchemes

/-- `ECOSYSTEM_ALGS`. -/
def algs : Role → List String
  | .googleIdToken => ["RS256", "ML-DSA-44", "ML-DSA-65", "ML-DSA-87"]
  | .ethereumMessage => ["eip191-secp256k1", "eip191-secp256k1-eip2098"]

/-- `ID_TOKEN_ALGS` (dashboard). -/
def dashAlgs : Provider → List String
  | .google => ["RS256", "ML-DSA-44", "ML-DSA-65", "ML-DSA-87"]
  | .apple => ["RS256", "ML-DSA-44", "ML-DSA-65", "ML-DSA-87"]

/-- `ecosystemAccepts(role, alg)`. -/
def accepts (r : Role) (alg : Option String) : Bool :=
  match alg with
  | none => false
  | some a => !(forbidden.contains a) && (algs r).contains a

/-- `checkEcosystemSet(role, set)` as a test: at least two, none forbidden, each in the family, no
repeats. -/
def setOk (fam : List String) (s : List String) : Bool :=
  decide (2 ≤ s.length) && s.all (fun a => !(forbidden.contains a) && fam.contains a) && decide s.Nodup

/-- `ethereumSchemeOf`, by the number of hex digits after `0x`. -/
def schemeOf : Option Nat → Option String
  | some 130 => some "eip191-secp256k1"
  | some 128 => some "eip191-secp256k1-eip2098"
  | _ => none

/-- oauth4webapi `checkSigningAlgorithm` given the client's list (`idTokenClient`). -/
def dashAccepts (p : Provider) (alg : String) : Bool := (dashAlgs p).contains alg

/-- P-ALGSET-01 (soundness): an accepted algorithm is a string in the role's set and is not
forbidden. -/
theorem accepts_sound {r : Role} {a : String} (h : accepts r (some a) = true) :
    a ∈ algs r ∧ a ∉ forbidden := by
  simp [accepts] at h
  exact ⟨h.2, h.1⟩

/-- P-ALGSET-01: an algorithm that is not a string (missing, a number, an object) is refused. -/
theorem accepts_no_alg (r : Role) : accepts r none = false := rfl

/-- P-ALGSET-01: `none` and the HMAC algorithms are refused for every role, whatever a set says. -/
theorem forbidden_refused (r : Role) {a : String} (h : a ∈ forbidden) : accepts r (some a) = false := by
  simp [accepts, List.contains_iff_mem, h]

/-- Every set is drawn from its family. -/
theorem algs_in_family (r : Role) : ∀ a ∈ algs r, a ∈ family r := by
  cases r <;> decide

/-- P-ALGSET-01: an algorithm the role's family does not know is refused. -/
theorem unknown_refused {r : Role} {a : String} (h : a ∉ family r) : accepts r (some a) = false := by
  cases hr : accepts r (some a)
  · rfl
  · exact absurd (algs_in_family r a (accepts_sound hr).1) h

/-- P-ALGSET-01: what a verifier that lets the token name its algorithm would accept — `none` —
the set refuses. (The property tells the two apart.) -/
def anyAccepts (_a : String) : Bool := true
theorem any_verifier_takes_none : anyAccepts "none" = true ∧ accepts .googleIdToken (some "none") = false := by
  decide

/-- P-ALGSET-02: every configured set is well formed (the check the Grid runs at start). -/
theorem sets_ok (r : Role) : setOk (family r) (algs r) = true := by
  cases r <;> decide

/-- P-ALGSET-02: one pinned algorithm is never a well-formed set. -/
theorem never_one (fam : List String) (a : String) : setOk fam [a] = false := by
  simp [setOk]

/-- P-ALGSET-02: a well-formed set holds nothing forbidden and nothing outside its family. -/
theorem setOk_bounded {fam s : List String} (h : setOk fam s = true) :
    ∀ a ∈ s, a ∉ forbidden ∧ a ∈ fam := by
  intro a ha
  simp [setOk, List.all_eq_true] at h
  have := h.1.2 a ha
  exact ⟨this.1, this.2⟩

/-- P-ALGSET-03: today's algorithms stay accepted — Google's RS256, both Ethereum signature forms. -/
theorem today_kept :
    accepts .googleIdToken (some "RS256") = true ∧
    accepts .ethereumMessage (schemeOf (some 130)) = true ∧
    accepts .ethereumMessage (schemeOf (some 128)) = true := by
  decide

/-- P-ALGSET-03: Google's post-quantum move needs no code change: every ML-DSA parameter set is
already accepted. -/
theorem pq_foreseen :
    accepts .googleIdToken (some "ML-DSA-44") = true ∧
    accepts .googleIdToken (some "ML-DSA-65") = true ∧
    accepts .googleIdToken (some "ML-DSA-87") = true := by
  decide

/-- P-ALGSET-01/03: an Ethereum signature is accepted exactly in the two forms ethers recovers from
(65 bytes, 64 bytes); every other length, and anything that is not `0x` + hex, is refused. -/
theorem ethereum_forms (n : Option Nat) :
    accepts .ethereumMessage (schemeOf n) = true ↔ n = some 130 ∨ n = some 128 := by
  constructor
  · intro h
    match n, h with
    | some 130, _ => exact Or.inl rfl
    | some 128, _ => exact Or.inr rfl
    | none, h => simp [schemeOf, accepts] at h
    | some (k + 0), h =>
      by_cases h1 : k = 130
      · exact Or.inl (by rw [h1])
      · by_cases h2 : k = 128
        · exact Or.inr (by rw [h2])
        · simp [schemeOf, h1, h2, accepts] at h
  · rintro (h | h) <;> subst h <;> decide

/-- P-ALGSET-04: both dashboard sets are well formed (two or more, asymmetric JOSE, today's RS256). -/
theorem dash_sets_ok (p : Provider) :
    setOk joseFamily (dashAlgs p) = true ∧ dashAccepts p "RS256" = true := by
  cases p <;> decide

/-- P-ALGSET-04: the dashboard accepts an ID token only with an algorithm of its provider's set,
and never `none` or HMAC. -/
theorem dash_sound {p : Provider} {a : String} (h : dashAccepts p a = true) :
    a ∈ dashAlgs p ∧ a ∉ forbidden := by
  simp [dashAccepts] at h
  refine ⟨h, ?_⟩
  have := setOk_bounded (dash_sets_ok p).1 a h
  exact this.1

end AlgorithmSets

#print axioms AlgorithmSets.accepts_sound
#print axioms AlgorithmSets.unknown_refused
#print axioms AlgorithmSets.sets_ok
#print axioms AlgorithmSets.never_one
#print axioms AlgorithmSets.today_kept
#print axioms AlgorithmSets.ethereum_forms
#print axioms AlgorithmSets.dash_sound
