/-
Crypto agility (D-PQC-02, 2026-12-05): post-quantum plan P1. P-SUITE-01, P-SUITE-02,
P-SUITE-03, P-SUITE-04.

  grid/src/crypto/suite.ts   `ROLE_SUITES`, `headerAccepted`, `pickKey`, `parseSuiteConfig`, `loadKeyring`

D-PQC-03 (P2) added the ML-DSA suites (credential and inspector accept ML-DSA-65); signing with a
SET of suites (hybrid) is Verification/HybridSig.lean. D-PQC-06 added the `brainToken` role (a Brain's
ML-DSA-44 bearer-token key; binding it is Verification/BrainPqKey.lean).

A key id stands for the key (it is the RFC 7638 thumbprint). Rotation and restarts over time are
the TLA+ spec verification/tla/SuiteKeys.tla; the property tests run the real code.
-/

namespace SuiteKeys

inductive Suite where
  | es256
  | ed25519
  | mlDsa44
  | mlDsa65
  deriving DecidableEq, Repr

inductive Role where
  | session | credential | pass | brain | brainToken | oath | inspector
  deriving DecidableEq, Repr

/-- The JOSE `alg` of a suite (`SUITES[s].alg`). -/
def alg : Suite → String
  | .es256 => "ES256"
  | .ed25519 => "EdDSA"
  | .mlDsa44 => "ML-DSA-44"
  | .mlDsa65 => "ML-DSA-65"

/-- `ROLE_SUITES`. -/
def roleSuites : Role → List Suite
  | .session => [.es256, .ed25519]
  | .credential => [.es256, .ed25519, .mlDsa65]
  | .pass => [.ed25519]
  | .brain => [.ed25519]
  | .brainToken => [.mlDsa44]
  | .oath => [.ed25519, .es256]
  | .inspector => [.ed25519, .mlDsa65]

structure Key where
  role : Role
  suite : Suite
  kid : String

structure Header where
  alg : String
  kid : Option String

/-- `headerAccepted(role, header, key, onlyKey)`. -/
def headerAccepted (r : Role) (h : Header) (k : Key) (onlyKey : Bool) : Bool :=
  decide (k.role = r) && (roleSuites r).contains k.suite && decide (h.alg = alg k.suite) &&
    (match h.kid with
     | none => onlyKey
     | some id => decide (id = k.kid))

/-- P-SUITE-01 (soundness): an accepted header names a key of the role, of a suite the role
accepts, with that suite's algorithm, by its key id — or names none and the key is the role's
only key. -/
theorem accepted_sound {r : Role} {h : Header} {k : Key} {o : Bool}
    (ha : headerAccepted r h k o = true) :
    k.role = r ∧ k.suite ∈ roleSuites r ∧ h.alg = alg k.suite ∧
      (h.kid = some k.kid ∨ (h.kid = none ∧ o = true)) := by
  unfold headerAccepted at ha
  cases hk : h.kid with
  | none =>
    simp [hk] at ha
    exact ⟨ha.1.1.1, ha.1.1.2, ha.1.2, Or.inr ⟨rfl, ha.2⟩⟩
  | some id =>
    simp [hk] at ha
    exact ⟨ha.1.1.1, ha.1.1.2, ha.1.2, Or.inl (by rw [ha.2])⟩

/-- P-SUITE-01 (completeness): what a key of the role signs, with its suite's algorithm and its
key id, is accepted. -/
theorem honest_accepted {r : Role} {k : Key} (o : Bool)
    (hr : k.role = r) (hs : k.suite ∈ roleSuites r) :
    headerAccepted r ⟨alg k.suite, some k.kid⟩ k o = true := by
  simp [headerAccepted, hr, hs]

/-- Distinct suites have distinct algorithms: a token of one suite never passes as another's. -/
theorem alg_injective {a b : Suite} (h : alg a = alg b) : a = b := by
  cases a <;> cases b <;> simp_all [alg]

/-- P-SUITE-02: a key of one role is never accepted for another role, whatever the header. -/
theorem no_cross_role {r : Role} {h : Header} {k : Key} {o : Bool} (hne : k.role ≠ r) :
    headerAccepted r h k o = false := by
  simp [headerAccepted, hne]

/-- A token that names no key is never accepted when the role has more than one key. -/
theorem kidless_needs_only_key {r : Role} {h : Header} {k : Key}
    (hk : h.kid = none) : headerAccepted r h k false = false := by
  simp [headerAccepted, hk]

/-- The code before P1: one key, no role, the algorithm fixed. -/
def legacyAccepted (_r : Role) (h : Header) : Bool := decide (h.alg = "ES256")

/-- Under it a session token passes as a credential: the "able to fail" counterpart of
`no_cross_role`. -/
theorem legacy_cross_role :
    legacyAccepted .session ⟨"ES256", none⟩ = true ∧ legacyAccepted .credential ⟨"ES256", none⟩ = true := by
  decide

/-- One `role=suite` entry of GRID_SIG_SUITE (`parseSuiteConfig`): kept only when the role
accepts the suite, otherwise the Grid refuses to start. -/
def parseEntry (r : Role) (s : Suite) : Option Suite :=
  if (roleSuites r).contains s then some s else none

/-- P-SUITE-04: a configured suite is always one the role accepts. -/
theorem parse_sound {r : Role} {s s' : Suite} (h : parseEntry r s = some s') : s' ∈ roleSuites r := by
  unfold parseEntry at h
  split at h
  · rename_i hc
    simp at h
    subst h
    simpa using hc
  · simp at h

/-- P-SUITE-04: a suite a role does not accept is refused. -/
theorem parse_refuses {r : Role} {s : Suite} (h : s ∉ roleSuites r) : parseEntry r s = none := by
  simp [parseEntry, h]

/-- The key a header's kid picks from the keys in the role's directory (`byKid.get`). -/
def pick (keys : List Key) (id : String) : Option Key := keys.find? (fun k => decide (k.kid = id))

/-- P-SUITE-03: a rotation adds key files and never removes one, so the key that signed an
earlier token is still the one its kid picks. -/
theorem rotation_keeps_signer (keys more : List Key) (id : String) (k : Key)
    (h : pick keys id = some k) : pick (keys ++ more) id = some k := by
  simp [pick, List.find?_append] at h ⊢
  simp [h]

end SuiteKeys
