/-
Whisper keys and Brain token keys (D-PQC-01, 2026-12-05): findings F-1 and F-2 of the
post-quantum analysis. P-WHISPER-01, P-WHISPER-02, P-BRAINKEY-01, P-BRAINKEY-02.

  brain/src/noesis_brain/whisper/keyring.py   `Keyring`
  brain/src/noesis_brain/whisper/nonce.py     `derive_nonce`
  brain/src/noesis_brain/__main__.py          the Brain's signing key
  grid/src/api/routes/brain-token.ts          `didDerivedEd25519X`, the register refusal

The hash and the keyed PRF are ideal: a nonce is the tuple of its inputs, so equal outputs mean
equal inputs. Restarts over time are the TLA+ spec verification/tla/WhisperKeys.tla; the
property tests run the real code.
-/

namespace WhisperKeys

/-- A key is either computable by anyone from a DID, or a secret one Brain holds. -/
inductive Key where
  | derived (did : String)
  | secret (did : String)
  deriving DecidableEq

/-- What an outsider can compute: keys of the form SHA-256(DID). -/
def outsiderKnows : Key → Bool
  | .derived _ => true
  | .secret _ => false

/-- P-WHISPER-01: a Nous's whisper key is its Brain's secret (Keyring(did, secret)). -/
def whisperKey (did : String) : Key := .secret did

theorem whisper_key_not_outsider (did : String) : outsiderKnows (whisperKey did) = false := rfl

/-- The code before D-PQC-01: crypto_box_seed_keypair(SHA-256(DID)). -/
def legacyWhisperKey (did : String) : Key := .derived did

theorem legacy_whisper_key_outsider (did : String) : outsiderKnows (legacyWhisperKey did) = true := rfl

/-- `derive_nonce`: (recipient, tick, counter, message) under the sender's key. -/
def nonce (recipient : String) (tick counter : Nat) (msg : String) : String × Nat × Nat × String :=
  (recipient, tick, counter, msg)

/-- P-WHISPER-02: one nonce never seals two different messages, whatever tick and counter
repeat after a restart. -/
theorem nonce_fixes_message {r r' : String} {t t' c c' : Nat} {m m' : String}
    (h : nonce r t c m = nonce r' t' c' m') : m = m' := by
  simp [nonce] at h
  exact h.2.2.2

/-- The old nonce had no message in it: after a restart the same (tick, counter) sealed two
different messages under one nonce. -/
def legacyNonce (tick counter : Nat) (_msg : String) : Nat × Nat := (tick, counter)

theorem legacy_nonce_reuses : legacyNonce 0 0 "m1" = legacyNonce 0 0 "m2" ∧ "m1" ≠ "m2" := by
  exact ⟨rfl, by decide⟩

/-- P-BRAINKEY-02: the key a Brain joining a Grid signs with: its own stored key when it has a
data folder, otherwise none (it refuses to start). -/
def brainSigningKey (did : String) (dataDir : Bool) : Option Key :=
  if dataDir then some (.secret did) else none

theorem brain_never_signs_with_derived (did : String) (dataDir : Bool) (k : Key)
    (h : brainSigningKey did dataDir = some k) : outsiderKnows k = false := by
  cases dataDir <;> simp [brainSigningKey] at h
  subst h; rfl

theorem no_data_dir_no_key (did : String) : brainSigningKey did false = none := rfl

/-- P-BRAINKEY-01: POST /api/v1/brain/token/register binds key k for brain `did` only when k is
not the key computable from that DID. -/
def gridBinds (did : String) (k : Key) : Bool := k != .derived did

theorem grid_never_binds_own_derived (did : String) : gridBinds did (.derived did) = false := by
  simp [gridBinds]

theorem grid_binds_secret (did other : String) : gridBinds did (.secret other) = true := by
  simp [gridBinds]

end WhisperKeys

#print axioms WhisperKeys.whisper_key_not_outsider
#print axioms WhisperKeys.legacy_whisper_key_outsider
#print axioms WhisperKeys.nonce_fixes_message
#print axioms WhisperKeys.legacy_nonce_reuses
#print axioms WhisperKeys.brain_never_signs_with_derived
#print axioms WhisperKeys.no_data_dir_no_key
#print axioms WhisperKeys.grid_never_binds_own_derived
#print axioms WhisperKeys.grid_binds_secret
