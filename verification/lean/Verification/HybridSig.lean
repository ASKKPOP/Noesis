/-
Hybrid signatures (D-PQC-03, 2026-12-06): post-quantum plan P2. P-HYBRID-01, P-HYBRID-02,
P-HYBRID-03.

  grid/src/crypto/suite.ts          `checkSuiteSet`, `verifyProofSet`, `verifyHybridNode`
  grid/src/civic/crew-inspector.ts  `checkInspection`, `inspectionMessage`

A proof, as the checker sees it after P-SUITE-01 picked its key: the suite of the key it names
(none when it names no key the checker holds, or is not a JWS), whether its signature verifies,
and the bytes it signs. The crew's switch to hybrid over time is the TLA+ spec
verification/tla/HybridSig.tla; the property tests run the real code.
-/

namespace HybridSig

inductive Suite where
  | es256 | ed25519 | mlDsa44 | mlDsa65
  deriving DecidableEq, Repr

/-- `SUITES[s].pq`. -/
def pq : Suite → Bool
  | .mlDsa44 | .mlDsa65 => true
  | _ => false

structure Proof where
  suite : Option Suite
  valid : Bool
  payload : Nat

/-- The loop of `verifyProofSet`: each proof must name a required suite not seen yet, verify, and
sign the same bytes as the ones before; at the end every required suite must have been seen. -/
def go (req : List Suite) : List Suite → Option Nat → List Proof → Option Nat
  | seen, pay, [] => if req.all (fun s => seen.contains s) then pay else none
  | seen, pay, p :: ps =>
    match p.suite with
    | none => none
    | some s =>
      if req.contains s && !seen.contains s && p.valid then
        match pay with
        | none => go req (s :: seen) (some p.payload) ps
        | some q => if q = p.payload then go req (s :: seen) (some q) ps else none
      else none

/-- `verifyProofSet(k, jwss, required)`. -/
def verify (req : List Suite) (ps : List Proof) : Option Nat :=
  if req.length = 0 || ps.length != req.length then none else go req [] none ps

theorem go_sound (req : List Suite) :
    ∀ (ps : List Proof) (seen : List Suite) (pay : Option Nat) (m : Nat),
      go req seen pay ps = some m →
      (∀ q, pay = some q → q = m) ∧
      ∀ s ∈ req, s ∈ seen ∨ ∃ p ∈ ps, p.suite = some s ∧ p.valid = true ∧ p.payload = m := by
  intro ps
  induction ps with
  | nil =>
    intro seen pay m h
    simp only [go] at h
    split at h
    · rename_i hall
      subst h
      refine ⟨fun q hq => (Option.some.inj hq).symm, fun s hs => Or.inl ?_⟩
      have := List.all_eq_true.mp hall s hs
      simpa using this
    · simp at h
  | cons p ps ih =>
    intro seen pay m h
    simp only [go] at h
    cases hp : p.suite with
    | none => simp [hp] at h
    | some s =>
      simp only [hp] at h
      split at h
      · rename_i hc
        simp only [Bool.and_eq_true, Bool.not_eq_true'] at hc
        cases hpay : pay with
        | none =>
          simp only [hpay] at h
          have ⟨hq, hall⟩ := ih (s :: seen) (some p.payload) m h
          have hpm : p.payload = m := hq p.payload rfl
          refine ⟨fun q hq' => by simp at hq', fun t ht => ?_⟩
          rcases hall t ht with hin | ⟨p', hp', h1, h2, h3⟩
          · rcases List.mem_cons.mp hin with heq | hin'
            · exact Or.inr ⟨p, List.mem_cons_self _ _, by rw [hp, heq], hc.2, hpm⟩
            · exact Or.inl hin'
          · exact Or.inr ⟨p', List.mem_cons_of_mem _ hp', h1, h2, h3⟩
        | some q =>
          simp only [hpay] at h
          split at h
          · rename_i hqe
            have ⟨hq, hall⟩ := ih (s :: seen) (some q) m h
            have hqm : q = m := hq q rfl
            refine ⟨fun q' hq' => by simp at hq'; rw [← hq']; exact hqm, fun t ht => ?_⟩
            rcases hall t ht with hin | ⟨p', hp', h1, h2, h3⟩
            · rcases List.mem_cons.mp hin with heq | hin'
              · exact Or.inr ⟨p, List.mem_cons_self _ _, by rw [hp, heq], hc.2, by rw [← hqe]; exact hqm⟩
              · exact Or.inl hin'
            · exact Or.inr ⟨p', List.mem_cons_of_mem _ hp', h1, h2, h3⟩
          · simp at h
      · simp at h

/-- P-HYBRID-01 (soundness): an accepted proof set has, for EVERY suite the checker requires, a
proof under a key of that suite whose signature verifies over the returned bytes. -/
theorem accepted_has_every_suite {req : List Suite} {ps : List Proof} {m : Nat}
    (h : verify req ps = some m) :
    ∀ s ∈ req, ∃ p ∈ ps, p.suite = some s ∧ p.valid = true ∧ p.payload = m := by
  unfold verify at h
  split at h
  · simp at h
  · intro s hs
    rcases (go_sound req ps [] none m h).2 s hs with hin | hex
    · simp at hin
    · exact hex

theorem go_all_valid (req : List Suite) :
    ∀ (ps : List Proof) (seen : List Suite) (pay : Option Nat) (m : Nat),
      go req seen pay ps = some m →
      ∀ p ∈ ps, p.valid = true ∧ ∃ s, p.suite = some s ∧ s ∈ req := by
  intro ps
  induction ps with
  | nil => intro _ _ _ _ p hp; simp at hp
  | cons p ps ih =>
    intro seen pay m h p' hp'
    simp only [go] at h
    cases hp : p.suite with
    | none => simp [hp] at h
    | some s =>
      simp only [hp] at h
      split at h
      · rename_i hc
        simp only [Bool.and_eq_true, Bool.not_eq_true', List.contains_iff_mem] at hc
        have hrest : ∃ pay', go req (s :: seen) pay' ps = some m := by
          cases hpay : pay with
          | none => exact ⟨_, by simpa [hpay] using h⟩
          | some q =>
            simp only [hpay] at h
            split at h
            · exact ⟨_, h⟩
            · simp at h
        obtain ⟨pay', hrest⟩ := hrest
        rcases List.mem_cons.mp hp' with heq | hin
        · subst heq
          exact ⟨hc.2, s, hp, hc.1.1⟩
        · exact ih _ _ m hrest p' hin
      · simp at h

/-- P-HYBRID-01: every proof of an accepted set verifies under a key of a required suite — no
proof is ever carried along unchecked. -/
theorem accepted_all_valid {req : List Suite} {ps : List Proof} {m : Nat}
    (h : verify req ps = some m) : ∀ p ∈ ps, p.valid = true ∧ ∃ s, p.suite = some s ∧ s ∈ req := by
  unfold verify at h
  split at h
  · simp at h
  · exact go_all_valid req ps [] none m h

/-- P-HYBRID-01 (no stripping): a set missing a required suite is refused. -/
theorem stripped_refused {req : List Suite} {ps : List Proof} {s : Suite}
    (hs : s ∈ req) (hmiss : ∀ p ∈ ps, p.suite ≠ some s) : verify req ps = none := by
  cases h : verify req ps with
  | none => rfl
  | some m =>
    obtain ⟨p, hp, h1, _⟩ := accepted_has_every_suite h s hs
    exact absurd h1 (hmiss p hp)

/-- P-HYBRID-01 (no splicing): two valid proofs over different bytes never form a set. -/
theorem splice_refused (a b : Suite) (x y : Nat) (hxy : x ≠ y) :
    verify [a, b] [⟨some a, true, x⟩, ⟨some b, true, y⟩] = none := by
  simp [verify, go]
  intros
  omega

/-- The honest proof set `signProofSet` makes: one valid proof per suite, all over the same bytes. -/
def honest (req : List Suite) (m : Nat) : List Proof := req.map (fun s => ⟨some s, true, m⟩)

/-- `checkSuiteSet` (the shape part): non-empty, no repeats, at most one classical and one
post-quantum suite. -/
def wellFormed (set : List Suite) : Bool :=
  set.length > 0 && set.length ≤ 2 && (set.filter pq).length ≤ 1 && (set.filter (fun s => !pq s)).length ≤ 1

/-- P-HYBRID-01 (completeness): for every well-formed set of one or two suites, what the signer
makes is accepted, returning its bytes. -/
theorem honest_accepted (m : Nat) :
    ∀ set ∈ [[Suite.es256], [Suite.ed25519], [Suite.mlDsa44], [Suite.mlDsa65],
             [Suite.es256, Suite.mlDsa44], [Suite.es256, Suite.mlDsa65],
             [Suite.ed25519, Suite.mlDsa44], [Suite.ed25519, Suite.mlDsa65],
             [Suite.mlDsa44, Suite.es256], [Suite.mlDsa65, Suite.es256],
             [Suite.mlDsa44, Suite.ed25519], [Suite.mlDsa65, Suite.ed25519]],
      verify set (honest set m) = some m := by
  intro set hset
  simp only [List.mem_cons, List.mem_singleton, List.not_mem_nil, or_false] at hset
  rcases hset with h | h | h | h | h | h | h | h | h | h | h | h <;> subst h <;> simp [verify, go, honest]

/-- The shape rule refuses two classical suites, two post-quantum suites and the empty set, and
keeps a classical + post-quantum pair. -/
theorem wellFormed_two_classical_refused :
    wellFormed [.es256, .ed25519] = false ∧ wellFormed [.mlDsa44, .mlDsa65] = false ∧
      wellFormed [] = false ∧ wellFormed [.es256, .mlDsa65] = true := by
  decide

/-! ### Detached hybrid signatures and verdicts (`verifyHybridNode`, `checkInspection`) -/

inductive Inspector where
  | crew | portal
  deriving DecidableEq, Repr

/-- What a sender put on the wire: the text it signed (version and inspector line), whether its
classical half verifies over that text, and its post-quantum half (none: not sent; some v: sent,
v = verifies over that text under the checker's post-quantum key). -/
structure Verdict where
  version : Nat
  signedAs : Inspector
  classicalOk : Bool
  pqHalf : Option Bool

/-- `checkInspection` with the checker's keys: `pqKey` is whether a post-quantum key is configured.
A signature checks against the text the CHECKER builds, so a half verifies only when the sender
signed that very text (its version and inspector). -/
def check (pqKey : Bool) (checker : Inspector) (v : Verdict) : Bool :=
  let sameText (ver : Nat) := decide (v.version = ver) && decide (v.signedAs = checker)
  if pqKey then
    match v.pqHalf with
    | none => false
    | some ok => sameText 2 && v.classicalOk && ok
  else
    match v.pqHalf with
    | some _ => false
    | none => sameText 1 && v.classicalOk

/-- P-HYBRID-02 (no downgrade): with a post-quantum key configured, an accepted verdict is the v2
text with a post-quantum half that verifies — the sender cannot pick the classical-only rule. -/
theorem no_downgrade {c : Inspector} {v : Verdict} (h : check true c v = true) :
    v.version = 2 ∧ v.pqHalf = some true ∧ v.classicalOk = true := by
  unfold check at h
  cases hp : v.pqHalf with
  | none => simp [hp] at h
  | some ok =>
    simp [hp] at h
    exact ⟨h.1.1.1, by rw [h.2], h.1.2⟩

/-- P-HYBRID-01 against a quantum forger: someone who can make any classical signature but no
post-quantum one gets nothing accepted once the post-quantum key is configured. -/
theorem quantum_forger_refused (c : Inspector) (ver : Nat) (as : Inspector) (half : Option Bool)
    (hforge : half ≠ some true) : check true c ⟨ver, as, true, half⟩ = false := by
  cases half with
  | none => simp [check]
  | some ok =>
    cases ok with
    | false => simp [check]
    | true => exact absurd rfl hforge

/-- P-HYBRID-03: an accepted verdict was signed as this inspector (crew never stands for Portal,
nor the reverse), in the version the checker's keys call for. -/
theorem bound_to_inspector_and_version {k : Bool} {c : Inspector} {v : Verdict}
    (h : check k c v = true) : v.signedAs = c ∧ v.version = (if k then 2 else 1) := by
  unfold check at h
  cases k <;> cases hp : v.pqHalf <;> simp [hp] at h <;> simp [h]

/-- Without a post-quantum key, a post-quantum half is refused, not ignored. -/
theorem unconfigured_pq_refused (c : Inspector) (v : Verdict) (ok : Bool) (hp : v.pqHalf = some ok) :
    check false c v = false := by
  simp [check, hp]

/-- The "able to fail" counterpart: a checker that ignores the post-quantum half and the version
(the classical rule alone) accepts a quantum forger's verdict. -/
def legacyCheck (c : Inspector) (v : Verdict) : Bool := decide (v.signedAs = c) && v.classicalOk

theorem legacy_accepts_quantum_forger :
    legacyCheck .crew ⟨1, .crew, true, none⟩ = true ∧ check true .crew ⟨1, .crew, true, none⟩ = false := by
  decide

end HybridSig
