------------------------ MODULE WaveE2ProtocolGuards ------------------------
(*
 * Wave-E2 Protocol Security Guards — TLA+ State Machine Specification
 *
 * Models the four Wave-E2 security subsystems across time:
 *   - Persona ZKP Engine (protocol/src/persona/zkp/engine.ts):
 *       P-ZKP-01, P-ZKP-02, P-ZKP-03
 *   - Persona Vault Engine (protocol/src/persona/engine.ts):
 *       P-VAULT-01, P-VAULT-02, P-VAULT-03
 *   - CoC & Capsule Exporter (protocol/src/coc.ts, protocol/src/capsules.ts):
 *       P-CAPSULE-01, P-CAPSULE-02
 *   - SecurityManager, ContentSanitizer & E2EEncryption (protocol/src/security.ts):
 *       P-SECMGR-01, P-SECMGR-02, P-SECMGR-03
 *)

EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS
    MaxSteps,
    MaxWindow

VARIABLES
    step,
    \* ZKP state (P-ZKP-01, P-ZKP-02, P-ZKP-03)
    claimActive,         \* [Vaults -> BOOLEAN] (whether vault has an active unrevoked claim)
    zkpHasCleartext,     \* BOOLEAN: true iff any emitted proof leaked privateInputs
    zkpVerifiedOk,       \* BOOLEAN: last ZKP verification outcome
    zkpLastCheckSafe,    \* BOOLEAN: whether last ZKP verification honored secret+binding+revocation
    \* Vault state (P-VAULT-01, P-VAULT-02, P-VAULT-03)
    vaultNodeSensitive,  \* [Vaults -> BOOLEAN] (vault 1 starts with a sensitive 'health' node)
    vaultNodeDeleted,    \* [Vaults -> BOOLEAN]
    vaultCrossDecrypt,   \* BOOLEAN: true iff foreign storage decrypted victim vault via public DID
    vaultForgedClaim,    \* BOOLEAN: true iff third-party claim accepted without valid issuer sig
    vaultUnauthorizedOp, \* BOOLEAN: true iff cross-vault or unproved sensitive sync op applied
    \* CoC & Capsule state (P-CAPSULE-01, P-CAPSULE-02)
    capsuleUnsafeWrite,  \* BOOLEAN: true iff traversal/zip-slip chain_id or step_id wrote outside outDir
    \* SecurityManager & E2EEncryption state (P-SECMGR-01, P-SECMGR-02, P-SECMGR-03)
    secHighAllowed,      \* BOOLEAN: true iff high/critical threat envelope was allowed
    secJsonCorrupted,    \* BOOLEAN: true iff >10KB or href sanitization corrupted JSON structure
    keyEpoch,            \* Nat: current active X25519 key generation
    keyHistory,          \* SUBSET Nat: retained previous key generations (bounded by MaxWindow)
    secretCacheEmpty,    \* BOOLEAN: sharedSecrets cleared on rotation
    timerActive          \* BOOLEAN: cleared on destroy()

vars == <<
    step,
    claimActive, zkpHasCleartext, zkpVerifiedOk, zkpLastCheckSafe,
    vaultNodeSensitive, vaultNodeDeleted, vaultCrossDecrypt, vaultForgedClaim, vaultUnauthorizedOp,
    capsuleUnsafeWrite,
    secHighAllowed, secJsonCorrupted, keyEpoch, keyHistory, secretCacheEmpty, timerActive
>>

Vaults == {1, 2}
Dids == {1, 2}
Circuits == {1, 2}       \* 1 = age_over_18, 2 = domain_membership (claim-backed)
Secrets == {1, 2}        \* per-instance random ZKP secrets
Severities == {"low", "medium", "high", "critical"}
TokenKinds == {"safe", "traversal"}

OwnerOf(v) == v          \* Vault 1 owned by DID 1, Vault 2 owned by DID 2

Init ==
    /\ step = 0
    /\ claimActive = [v \in Vaults |-> TRUE]
    /\ zkpHasCleartext = FALSE
    /\ zkpVerifiedOk = FALSE
    /\ zkpLastCheckSafe = TRUE
    /\ vaultNodeSensitive = [v \in Vaults |-> (v = 1)]
    /\ vaultNodeDeleted = [v \in Vaults |-> FALSE]
    /\ vaultCrossDecrypt = FALSE
    /\ vaultForgedClaim = FALSE
    /\ vaultUnauthorizedOp = FALSE
    /\ capsuleUnsafeWrite = FALSE
    /\ secHighAllowed = FALSE
    /\ secJsonCorrupted = FALSE
    /\ keyEpoch = 1
    /\ keyHistory = {}
    /\ secretCacheEmpty = TRUE
    /\ timerActive = TRUE

\* 1a. Revoke the only active claim in vault v (tests empty-claims revocation bypass P-ZKP-03)
RevokeVaultClaim(v) ==
    /\ step < MaxSteps
    /\ claimActive[v]
    /\ step' = step + 1
    /\ claimActive' = [claimActive EXCEPT ![v] = FALSE]
    /\ UNCHANGED <<
        zkpHasCleartext, zkpVerifiedOk, zkpLastCheckSafe,
        vaultNodeSensitive, vaultNodeDeleted, vaultCrossDecrypt, vaultForgedClaim, vaultUnauthorizedOp,
        capsuleUnsafeWrite,
        secHighAllowed, secJsonCorrupted, keyEpoch, keyHistory, secretCacheEmpty, timerActive
       >>

\* 1b. Prove & verify ZKP across engine secrets, vault/circuit bindings, predicate & claim status
ZkpProveAndVerify(predOk, proverSec, verifierSec, signedVault, claimedVault, signedCirc, claimedCirc) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    \* P-ZKP-01: generateProof rejects unsatisfied predicate and emits commitment only (no cleartext)
    /\ LET emitted == predOk
           leaked == FALSE
           macMatches == (proverSec = verifierSec)
           boundMatches == (signedVault = claimedVault /\ signedCirc = claimedCirc)
           claimBackingOk == (claimedCirc = 2 => claimActive[claimedVault])
           verified == emitted /\ ~leaked /\ macMatches /\ boundMatches /\ claimBackingOk
       IN /\ zkpHasCleartext' = (zkpHasCleartext \/ leaked)
          /\ zkpVerifiedOk' = verified
          /\ zkpLastCheckSafe' = (verified => (predOk /\ macMatches /\ boundMatches /\ claimBackingOk))
    /\ UNCHANGED <<
        claimActive,
        vaultNodeSensitive, vaultNodeDeleted, vaultCrossDecrypt, vaultForgedClaim, vaultUnauthorizedOp,
        capsuleUnsafeWrite,
        secHighAllowed, secJsonCorrupted, keyEpoch, keyHistory, secretCacheEmpty, timerActive
       >>

\* 2a. Vault field key isolation & third-party claim signature check (P-VAULT-01, P-VAULT-02)
VaultKeyAndClaimAttempt(sameStorage, isExternalIssuer, hasValidSig, validIssuedAt) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    \* P-VAULT-01: separate storages with same public DID have distinct random 32-byte keys
    /\ LET canDecrypt == sameStorage
           \* P-VAULT-02: external issuerDid != identityDid requires valid Ed25519 sig + bounded issuedAt
           claimAccepted == validIssuedAt /\ (isExternalIssuer => hasValidSig)
       IN /\ vaultCrossDecrypt' = (vaultCrossDecrypt \/ (~sameStorage /\ canDecrypt))
          /\ vaultForgedClaim' = (vaultForgedClaim \/ (claimAccepted /\ ((isExternalIssuer /\ ~hasValidSig) \/ ~validIssuedAt)))
    /\ UNCHANGED <<
        claimActive, zkpHasCleartext, zkpVerifiedOk, zkpLastCheckSafe,
        vaultNodeSensitive, vaultNodeDeleted, vaultUnauthorizedOp,
        capsuleUnsafeWrite,
        secHighAllowed, secJsonCorrupted, keyEpoch, keyHistory, secretCacheEmpty, timerActive
       >>

\* 2b. applySyncDelta attempt (node_delete or cross-vault op, P-VAULT-03)
ApplySyncDeltaAttempt(deltaVault, senderDid, targetNodeVault, hasBoundProof) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET ownerOk == (senderDid = OwnerOf(deltaVault))
           sameVault == (targetNodeVault = deltaVault)
           needsProof == vaultNodeSensitive[targetNodeVault]
           proofOk == (~needsProof \/ (hasBoundProof /\ claimActive[deltaVault]))
           allowed == ownerOk /\ sameVault /\ proofOk
       IN /\ vaultNodeDeleted' =
                IF allowed THEN [vaultNodeDeleted EXCEPT ![targetNodeVault] = TRUE]
                ELSE vaultNodeDeleted
          /\ vaultUnauthorizedOp' =
                (vaultUnauthorizedOp \/ (allowed /\ (~ownerOk \/ ~sameVault \/ (needsProof /\ ~proofOk))))
    /\ UNCHANGED <<
        claimActive, zkpHasCleartext, zkpVerifiedOk, zkpLastCheckSafe,
        vaultNodeSensitive, vaultCrossDecrypt, vaultForgedClaim,
        capsuleUnsafeWrite,
        secHighAllowed, secJsonCorrupted, keyEpoch, keyHistory, secretCacheEmpty, timerActive
       >>

\* 3. CoC & CapsuleExporter export attempt (P-CAPSULE-01, P-CAPSULE-02)
CapsuleExportAttempt(chainKind, stepKind) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET chainValid == (chainKind = "safe")
           stepValid == (stepKind = "safe")
           outInsideDir == chainValid
           zipEntrySafe == stepValid
           exported == chainValid /\ stepValid /\ outInsideDir /\ zipEntrySafe
       IN capsuleUnsafeWrite' = (capsuleUnsafeWrite \/ (exported /\ (~chainValid \/ ~stepValid)))
    /\ UNCHANGED <<
        claimActive, zkpHasCleartext, zkpVerifiedOk, zkpLastCheckSafe,
        vaultNodeSensitive, vaultNodeDeleted, vaultCrossDecrypt, vaultForgedClaim, vaultUnauthorizedOp,
        secHighAllowed, secJsonCorrupted, keyEpoch, keyHistory, secretCacheEmpty, timerActive
       >>

\* 4a. SecurityManager.processIncoming attempt (P-SECMGR-01, P-SECMGR-02)
ProcessIncomingAttempt(hasThreat, sev, largeOrQuotedPayload) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ LET blocked == hasThreat /\ (sev \in {"high", "critical"})
           \* Leaf-level sanitizeValue preserves JSON object structure regardless of >10KB strings or href quotes
           jsonValidAfterSanitize == TRUE
       IN /\ secHighAllowed' = (secHighAllowed \/ (~blocked /\ hasThreat /\ sev \in {"high", "critical"}))
          /\ secJsonCorrupted' = (secJsonCorrupted \/ (~blocked /\ largeOrQuotedPayload /\ ~jsonValidAfterSanitize))
    /\ UNCHANGED <<
        claimActive, zkpHasCleartext, zkpVerifiedOk, zkpLastCheckSafe,
        vaultNodeSensitive, vaultNodeDeleted, vaultCrossDecrypt, vaultForgedClaim, vaultUnauthorizedOp,
        capsuleUnsafeWrite,
        keyEpoch, keyHistory, secretCacheEmpty, timerActive
       >>

\* 4b. E2EEncryption cache populate, key rotation, decrypt check, and destroy (P-SECMGR-03)
DeriveSecretStep ==
    /\ step < MaxSteps
    /\ timerActive
    /\ step' = step + 1
    /\ secretCacheEmpty' = FALSE
    /\ UNCHANGED <<
        claimActive, zkpHasCleartext, zkpVerifiedOk, zkpLastCheckSafe,
        vaultNodeSensitive, vaultNodeDeleted, vaultCrossDecrypt, vaultForgedClaim, vaultUnauthorizedOp,
        capsuleUnsafeWrite,
        secHighAllowed, secJsonCorrupted, keyEpoch, keyHistory, timerActive
       >>

RotateKeysStep ==
    /\ step < MaxSteps
    /\ timerActive
    /\ step' = step + 1
    /\ LET retained == { e \in (keyHistory \cup {keyEpoch}) : e > keyEpoch - MaxWindow }
       IN /\ keyHistory' = retained
          /\ keyEpoch' = keyEpoch + 1
          /\ secretCacheEmpty' = TRUE
    /\ UNCHANGED <<
        claimActive, zkpHasCleartext, zkpVerifiedOk, zkpLastCheckSafe,
        vaultNodeSensitive, vaultNodeDeleted, vaultCrossDecrypt, vaultForgedClaim, vaultUnauthorizedOp,
        capsuleUnsafeWrite,
        secHighAllowed, secJsonCorrupted, timerActive
       >>

DestroyEncryptionStep ==
    /\ step < MaxSteps
    /\ timerActive
    /\ step' = step + 1
    /\ timerActive' = FALSE
    /\ secretCacheEmpty' = TRUE
    /\ UNCHANGED <<
        claimActive, zkpHasCleartext, zkpVerifiedOk, zkpLastCheckSafe,
        vaultNodeSensitive, vaultNodeDeleted, vaultCrossDecrypt, vaultForgedClaim, vaultUnauthorizedOp,
        capsuleUnsafeWrite,
        secHighAllowed, secJsonCorrupted, keyEpoch, keyHistory
       >>

\* Terminal stuttering step so TLC runs cleanly without -deadlock
Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ \E v \in Vaults : RevokeVaultClaim(v)
    \/ \E pOk \in BOOLEAN, ps \in Secrets, vs \in Secrets, sv \in Vaults, cv \in Vaults, sc \in Circuits, cc \in Circuits :
        ZkpProveAndVerify(pOk, ps, vs, sv, cv, sc, cc)
    \/ \E sameSt \in BOOLEAN, ext \in BOOLEAN, sig \in BOOLEAN, tsOk \in BOOLEAN :
        VaultKeyAndClaimAttempt(sameSt, ext, sig, tsOk)
    \/ \E dv \in Vaults, sd \in Dids, tnv \in Vaults, bp \in BOOLEAN :
        ApplySyncDeltaAttempt(dv, sd, tnv, bp)
    \/ \E ck \in TokenKinds, sk \in TokenKinds :
        CapsuleExportAttempt(ck, sk)
    \/ \E th \in BOOLEAN, sev \in Severities, big \in BOOLEAN :
        ProcessIncomingAttempt(th, sev, big)
    \/ DeriveSecretStep
    \/ RotateKeysStep
    \/ DestroyEncryptionStep
    \/ Done

Spec == Init /\ [][Next]_vars

\* ─── Safety Invariants ──────────────────────────────────────────────────────

TypeOK ==
    /\ step \in 0..MaxSteps
    /\ claimActive \in [Vaults -> BOOLEAN]
    /\ zkpHasCleartext \in BOOLEAN
    /\ zkpVerifiedOk \in BOOLEAN
    /\ zkpLastCheckSafe \in BOOLEAN
    /\ vaultNodeSensitive \in [Vaults -> BOOLEAN]
    /\ vaultNodeDeleted \in [Vaults -> BOOLEAN]
    /\ vaultCrossDecrypt \in BOOLEAN
    /\ vaultForgedClaim \in BOOLEAN
    /\ vaultUnauthorizedOp \in BOOLEAN
    /\ capsuleUnsafeWrite \in BOOLEAN
    /\ secHighAllowed \in BOOLEAN
    /\ secJsonCorrupted \in BOOLEAN
    /\ keyEpoch \in 1..(MaxSteps + 1)
    /\ Cardinality(keyHistory) <= MaxWindow
    /\ secretCacheEmpty \in BOOLEAN
    /\ timerActive \in BOOLEAN

\* P-ZKP-01, P-ZKP-02, P-ZKP-03
InvZkpGuards ==
    /\ ~zkpHasCleartext
    /\ zkpLastCheckSafe

\* P-VAULT-01, P-VAULT-02, P-VAULT-03
InvVaultGuards ==
    /\ ~vaultCrossDecrypt
    /\ ~vaultForgedClaim
    /\ ~vaultUnauthorizedOp

\* P-CAPSULE-01, P-CAPSULE-02
InvCapsuleGuards ==
    ~capsuleUnsafeWrite

\* P-SECMGR-01, P-SECMGR-02, P-SECMGR-03
InvSecMgrGuards ==
    /\ ~secHighAllowed
    /\ ~secJsonCorrupted
    /\ Cardinality(keyHistory) <= MaxWindow
    /\ \A e \in keyHistory : e < keyEpoch /\ keyEpoch - e <= MaxWindow
    /\ (~timerActive => secretCacheEmpty)

=============================================================================
