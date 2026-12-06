/-
Hybrid X25519 + ML-KEM-768 key agreement for whispers and the P2P SDP handoff (D-PQC-09,
2026-12-06): P-KEMPQ-01, P-KEMPQ-02, P-KEMPQ-03, P-KEMPQ-04, P-KEMPQ-05.

  grid/src/api/brain-kem-key.ts  `decideKemBind`, `whisperRelayVerdict`, `p2pRelayVerdict`
  grid/src/db/stores/brain-token-store.ts  `bindKemKey`
  grid/src/whisper/hybrid.ts, brain/src/noesis_brain/crypto/hybrid.py, brain-rs/src/hybrid.rs  the combiner
  brain/src/noesis_brain/whisper/decrypt.py  what the recipient opens
  brain/src/noesis_brain/wire/enrollment.py, brain-rs/src/enroll.rs  `classify_kem_bind`

`decideKemBind` is the code's, in its order (the signature checks arrive as `edOk`, `pqOk`; keys are
compared by their `pub`; `issued_at` is an Int here, the code also refuses a non-safe integer, which
the property tests cover). `bindKem` is the store's `UPDATE … WHERE revoked = 0 AND
kem_public_key_jwk IS NULL`. The relay verdicts take the blob's shape check as a Bool (`isWhisperV2`,
`isP2pV2`: magic and minimum length, checked byte for byte by the property tests). `ikm` is the
combiner's input `ss_x ‖ ss_m`; HKDF-SHA256, X25519, ML-KEM-768 and ChaCha20-Poly1305 are assumed
(the KDF a random oracle, ML-KEM IND-CCA2), not modelled.
Interleavings, stale directory snapshots and an adversary who breaks Ed25519 and X25519 are the TLA+
spec verification/tla/HybridKem.tla; the property tests run the real code in three languages.
-/

namespace HybridKem

variable {Key Kem : Type} [DecidableEq Kem]

structure Rec (Key Kem : Type) where
  revoked : Bool
  /-- The Brain's ML-DSA-44 token key (D-PQC-06), if bound. -/
  pq : Option Key
  /-- `brain_tokens.kem_public_key_jwk` (migration 99). -/
  kem : Option Kem

inductive Verdict where
  | bind
  | same
  | refuse (status : Nat)
deriving DecidableEq

/-- `KEM_BIND_SKEW_S`. -/
def skew : Nat := 300

/-- `decideKemBind`: fresh, known, live, Ed25519 signature, the ML-DSA signature once a token key is
    bound, then bind once (the same key again is `same`, another 409). -/
def decideKemBind (rec : Option (Rec Key Kem)) (nowS issuedAt : Int) (edOk pqOk : Bool) (pub : Kem) : Verdict :=
  if skew < (nowS - issuedAt).natAbs then .refuse 401
  else match rec with
    | none => .refuse 403
    | some r =>
      if r.revoked then .refuse 403
      else if !edOk then .refuse 401
      else if r.pq.isSome && !pqOk then .refuse 401
      else match r.kem with
        | some b => if b = pub then .same else .refuse 409
        | none => .bind

/-- The store's `bindKemKey`: only a live row with no KEM key takes one. -/
def bindKem (r : Rec Key Kem) (k : Kem) : Option (Rec Key Kem) :=
  if r.revoked = false ∧ r.kem = none then some { r with kem := some k } else none

/-- P-KEMPQ-03: binding (or confirming) needs a fresh request from a known, live Brain with a valid
    Ed25519 signature, and a valid ML-DSA signature once its token key is bound. -/
theorem bind_needs_everything (rec : Option (Rec Key Kem)) (nowS issuedAt : Int) (edOk pqOk : Bool) (pub : Kem)
    (h : decideKemBind rec nowS issuedAt edOk pqOk pub = .bind ∨ decideKemBind rec nowS issuedAt edOk pqOk pub = .same) :
    edOk = true ∧ (nowS - issuedAt).natAbs ≤ skew ∧
    ∃ r, rec = some r ∧ r.revoked = false ∧ (r.pq.isSome = true → pqOk = true) := by
  unfold decideKemBind at h
  by_cases hs : skew < (nowS - issuedAt).natAbs
  · simp [hs] at h
  · cases rec with
    | none => simp [hs] at h
    | some r =>
      by_cases hr : r.revoked = true
      · simp [hs, hr] at h
      · cases hp : r.pq.isSome <;> cases edOk <;> cases pqOk <;> simp [hs, hr, hp] at h <;>
          exact ⟨rfl, Nat.le_of_not_lt hs, r, rfl, by simpa using hr, by simp [hp]⟩

/-- P-KEMPQ-03, the point of the ML-DSA check: once the token key is bound, a request whose ML-DSA
    signature fails is refused whatever its Ed25519 signature — a forger who broke Ed25519 binds
    nothing. -/
theorem classical_forgery_refused (r : Rec Key Kem) (hp : r.pq.isSome = true) (nowS issuedAt : Int) (pub : Kem) :
    ∃ s, decideKemBind (some r) nowS issuedAt true false pub = .refuse s := by
  unfold decideKemBind
  by_cases hs : skew < (nowS - issuedAt).natAbs
  · exact ⟨401, by simp [hs]⟩
  · by_cases hr : r.revoked = true
    · exact ⟨403, by simp [hs, hr]⟩
    · exact ⟨401, by simp [hs, hr, hp]⟩

/-- P-KEMPQ-03: a bound key is never replaced — the verdict on a Brain with a key is never `bind`,
    and `same` only for that very key. -/
theorem bind_once (r : Rec Key Kem) (b : Kem) (hb : r.kem = some b) (nowS issuedAt : Int) (edOk pqOk : Bool) (pub : Kem) :
    decideKemBind (some r) nowS issuedAt edOk pqOk pub ≠ .bind ∧
    (decideKemBind (some r) nowS issuedAt edOk pqOk pub = .same → pub = b) := by
  unfold decideKemBind
  by_cases hs : skew < (nowS - issuedAt).natAbs
  · simp [hs]
  · by_cases hr : r.revoked = true
    · simp [hs, hr]
    · cases hp : r.pq.isSome <;> cases edOk <;> cases pqOk <;> simp [hs, hr, hb, hp] <;>
        by_cases he : b = pub <;> simp [he]

/-- A revoked Brain binds nothing. -/
theorem revoked_refused (r : Rec Key Kem) (hr : r.revoked = true) (nowS issuedAt : Int) (edOk pqOk : Bool) (pub : Kem) :
    (∃ s, decideKemBind (some r) nowS issuedAt edOk pqOk pub = .refuse s) ∧ bindKem r pub = none := by
  refine ⟨?_, by simp [bindKem, hr]⟩
  unfold decideKemBind
  by_cases hs : skew < (nowS - issuedAt).natAbs
  · exact ⟨401, by simp [hs]⟩
  · exact ⟨403, by simp [hs, hr]⟩

/-- P-KEMPQ-03, the store: it binds only a live row with no key, and what it binds is that key. -/
theorem store_binds_once (r r' : Rec Key Kem) (k : Kem) (h : bindKem r k = some r') :
    r.kem = none ∧ r.revoked = false ∧ r'.kem = some k ∧ r'.pq = r.pq ∧ r'.revoked = r.revoked := by
  unfold bindKem at h
  by_cases hc : r.revoked = false ∧ r.kem = none
  · rw [if_pos hc, Option.some.injEq] at h
    subst h; exact ⟨hc.2, hc.1, rfl, rfl, rfl⟩
  · simp [hc] at h

/-- A relay verdict. -/
inductive Relay where
  | ok
  | hybridRequired
  | invalidCiphertext
deriving DecidableEq

/-- `whisperRelayVerdict`: `version` absent means 1; `v2Shape` is `isWhisperV2(blob)`. -/
def whisperRelay (version : Option Nat) (v2Shape : Bool) (recipientBound : Bool) : Relay :=
  let v := version.getD 1
  if v ≠ 1 ∧ v ≠ 2 then .invalidCiphertext
  else if v = 2 ∧ v2Shape = false then .invalidCiphertext
  else if recipientBound ∧ v ≠ 2 then .hybridRequired
  else .ok

/-- `p2pRelayVerdict`: `v2Shape` is `isP2pV2(blob)`. -/
def p2pRelay (v2Shape : Bool) (recipientBound : Bool) : Relay :=
  if recipientBound ∧ v2Shape = false then .hybridRequired else .ok

/-- P-KEMPQ-04: to a Brain with a bound KEM key the relay passes only a well-shaped version 2
    whisper ... -/
theorem whisper_no_downgrade (version : Option Nat) (v2Shape : Bool)
    (h : whisperRelay version v2Shape true = .ok) : version = some 2 ∧ v2Shape = true := by
  unfold whisperRelay at h
  cases version with
  | none => simp at h
  | some v =>
    by_cases h1 : v = 1
    · subst h1; simp at h
    · by_cases h2 : v = 2
      · subst h2; cases v2Shape <;> simp at h ⊢
      · simp [h1, h2] at h

/-- ... and a version 1 whisper to it is refused `hybrid_required` (so the honest sender knows to
    fetch the key again), never relayed ... -/
theorem whisper_v1_hybrid_required (v2Shape : Bool) (version : Option Nat) (hv : version = none ∨ version = some 1) :
    whisperRelay version v2Shape true = .hybridRequired := by
  rcases hv with h | h <;> subst h <;> simp [whisperRelay]

/-- ... and only an `NPv2` P2P blob. -/
theorem p2p_no_downgrade (v2Shape : Bool) (h : p2pRelay v2Shape true = .ok) : v2Shape = true := by
  cases v2Shape <;> simp_all [p2pRelay]

/-- P-KEMPQ-05: to a Brain without a KEM key, everything relays as before D-PQC-09: a version 1 (or
    unversioned) whisper and any P2P blob. -/
theorem old_brains_unchanged (v2Shape : Bool) (version : Option Nat) (hv : version = none ∨ version = some 1) :
    whisperRelay version v2Shape false = .ok ∧ p2pRelay v2Shape false = .ok := by
  rcases hv with h | h <;> subst h <;> simp [whisperRelay, p2pRelay]

/-- A malformed version 2 blob is refused even to a Brain without a KEM key. -/
theorem v2_needs_shape (b : Bool) : whisperRelay (some 2) false b = .invalidCiphertext := by
  simp [whisperRelay]

/-- What the recipient opens (`decrypt.py` / `keyring.open_hybrid`): version 2 only with its own key
    (`sealedToMine`: the blob opens under its ML-KEM seed and X25519 key), version 1 only while it
    has no bound KEM key, any other version never. -/
def opens (kemOn : Bool) (ver : Nat) (sealedToMine : Bool) : Bool :=
  if ver = 2 then kemOn && sealedToMine
  else if ver = 1 then !kemOn
  else false

/-- P-KEMPQ-04, the recipient: once hybrid, it opens nothing classical ... -/
theorem open_no_downgrade (ver : Nat) (s : Bool) (h : opens true ver s = true) : ver = 2 := by
  unfold opens at h
  by_cases h2 : ver = 2
  · exact h2
  · by_cases h1 : ver = 1 <;> simp [h1, h2] at h

/-- ... and a classical Brain opens version 1 as before (P-KEMPQ-05). -/
theorem classical_opens_v1 (s : Bool) : opens false 1 s = true := by simp [opens]

/-- What a Brain makes of a Grid answer to register-kem (`classify_kem_bind` = `classify_pq_bind`). -/
inductive Answer where
  | bound
  | legacy
  | wait
  | refused
deriving DecidableEq

def classifyKemBind (status : Nat) : Answer :=
  if status = 200 then .bound
  else if status = 404 then .legacy
  else if status = 429 ∨ (500 ≤ status ∧ status ≤ 599) then .wait
  else .refused

/-- After the answer: hybrid on 200 only; a refusal does NOT stop the Brain (unlike register-pq) —
    it stays classical, so a Grid that refuses can never take a Brain down. `none` = ask again. -/
def hybridAfter (status : Nat) : Option Bool :=
  match classifyKemBind status with
  | .bound => some true
  | .wait => none
  | .legacy => some false
  | .refused => some false

/-- P-KEMPQ-02, P-KEMPQ-05: the Brain seals and opens hybrid exactly when the Grid answered 200. -/
theorem hybrid_iff_200 (s : Nat) : hybridAfter s = some true ↔ s = 200 := by
  unfold hybridAfter classifyKemBind
  by_cases h2 : s = 200
  · subst h2; simp
  · by_cases h4 : s = 404
    · subst h4; simp
    · by_cases hw : s = 429 ∨ (500 ≤ s ∧ s ≤ 599)
      · simp [h2, h4, hw]
      · simp only [h2, h4, hw, if_false]; simp [hw]

/-- It asks again exactly on 429 and 5xx. -/
theorem wait_iff (s : Nat) : hybridAfter s = none ↔ s = 429 ∨ (500 ≤ s ∧ s ≤ 599) := by
  unfold hybridAfter classifyKemBind
  by_cases h2 : s = 200
  · subst h2; simp
  · by_cases h4 : s = 404
    · subst h4; simp
    · by_cases hw : s = 429 ∨ (500 ≤ s ∧ s ≤ 599)
      · simp [h2, h4, hw]
      · simp only [h2, h4, hw, if_false]; simp [hw]

/-- P-KEMPQ-01, the combiner's input: `ss_x ‖ ss_m` with a 32-byte X25519 secret splits back into
    both halves, so the KDF sees both secrets, each in its place (the ML-KEM half alone keeps it
    secret once X25519 falls; the X25519 half alone if ML-KEM fails). -/
theorem ikm_split (a b c d : List UInt8) (ha : a.length = 32) (hc : c.length = 32) (h : a ++ b = c ++ d) :
    a = c ∧ b = d :=
  List.append_inj h (by rw [ha, hc])

/-- P-KEMPQ-01, the transcript: `label ‖ pk_a ‖ pk_r ‖ H(ek_r) ‖ H(ct_m)` with fixed-length parts
    names each part, so two key schedules agree only when every part does. -/
theorem info_split (l a r e c l' a' r' e' c' : List UInt8)
    (hl : l.length = l'.length) (ha : a.length = 32) (ha' : a'.length = 32) (hr : r.length = 32) (hr' : r'.length = 32)
    (he : e.length = 32) (he' : e'.length = 32)
    (h : l ++ a ++ r ++ e ++ c = l' ++ a' ++ r' ++ e' ++ c') :
    l = l' ∧ a = a' ∧ r = r' ∧ e = e' ∧ c = c' := by
  simp only [List.append_assoc] at h
  obtain ⟨h1, h⟩ := List.append_inj h hl
  obtain ⟨h2, h⟩ := List.append_inj h (by rw [ha, ha'])
  obtain ⟨h3, h⟩ := List.append_inj h (by rw [hr, hr'])
  obtain ⟨h4, h5⟩ := List.append_inj h (by rw [he, he'])
  exact ⟨h1, h2, h3, h4, h5⟩

end HybridKem

#print axioms HybridKem.bind_needs_everything
#print axioms HybridKem.classical_forgery_refused
#print axioms HybridKem.bind_once
#print axioms HybridKem.revoked_refused
#print axioms HybridKem.store_binds_once
#print axioms HybridKem.whisper_no_downgrade
#print axioms HybridKem.whisper_v1_hybrid_required
#print axioms HybridKem.p2p_no_downgrade
#print axioms HybridKem.old_brains_unchanged
#print axioms HybridKem.v2_needs_shape
#print axioms HybridKem.open_no_downgrade
#print axioms HybridKem.classical_opens_v1
#print axioms HybridKem.hybrid_iff_200
#print axioms HybridKem.wait_iff
#print axioms HybridKem.ikm_split
#print axioms HybridKem.info_split
