/-
Brain startup bearer-token minting and operator-settings fetch
(Phase 38 WIRE-02 / Phase 40 D-40-01 / D-PQC-01, D-PQC-06).
P-BRAINSTART-01.

  brain/src/noesis_brain/__main__.py
  brain/src/noesis_brain/wire/token_manager.py
-/

namespace BrainStartupToken

structure TokenRecord where
  tokenId : Nat
  issuedAt : Nat
  expiresAt : Nat
  deriving DecidableEq, Repr

structure StartupEnv where
  hasGridUrl : Bool
  hasCivicDid : Bool
  hasDataDir : Bool
  deriving DecidableEq, Repr

inductive StartupOutcome where
  | envDefaults
  | refusedNoDataDir
  | gridSettings (usedToken : TokenRecord)
  deriving DecidableEq, Repr

/-- `TokenManager._should_rotate`: true once `now + rotateBefore >= expiresAt`. -/
def shouldRotate (rec : TokenRecord) (now rotateBefore : Nat) : Bool :=
  decide (rec.expiresAt ≤ now + rotateBefore)

/-- `TokenManager.create`: issues a fresh token with `expiresAt = now + ttl`. -/
def mintToken (nextId now ttl : Nat) : TokenRecord :=
  { tokenId := nextId, issuedAt := now, expiresAt := now + ttl }

/-- `TokenManager.get_valid_token`: mints when absent or inside the rotation window, else reuses. -/
def getValidToken (current : Option TokenRecord) (nextId now ttl rotateBefore : Nat) : TokenRecord :=
  match current with
  | none => mintToken nextId now ttl
  | some rec =>
      if shouldRotate rec now rotateBefore then
        mintToken nextId now ttl
      else
        rec

/-- `create_brain_app_from_env` startup branch before LLM construction. -/
def startupStep
    (env : StartupEnv)
    (current : Option TokenRecord)
    (nextId now ttl rotateBefore : Nat) : StartupOutcome :=
  if !env.hasGridUrl then
    .envDefaults
  else if !env.hasCivicDid then
    .envDefaults
  else if !env.hasDataDir then
    .refusedNoDataDir
  else
    .gridSettings (getValidToken current nextId now ttl rotateBefore)

/-- P-BRAINSTART-01: `getValidToken` always returns a token strictly outside the rotation window
whenever `rotateBefore < ttl`. -/
theorem getValidToken_fresh
    (current : Option TokenRecord)
    (nextId now ttl rotateBefore : Nat)
    (hWindow : rotateBefore < ttl) :
    now + rotateBefore < (getValidToken current nextId now ttl rotateBefore).expiresAt := by
  cases current with
  | none =>
      simp [getValidToken, mintToken]
      omega
  | some rec =>
      unfold getValidToken shouldRotate
      by_cases h : rec.expiresAt ≤ now + rotateBefore
      · simp [h, mintToken]
        omega
      · simp [h]
        omega

/-- P-BRAINSTART-01: when joining a Grid with `BRAIN_DATA_DIR` set, startup passes the exact
valid token from `getValidToken` to `_fetch_operator_settings` and that token is outside the
rotation window. -/
theorem startup_fetches_with_valid_token
    (env : StartupEnv)
    (current : Option TokenRecord)
    (nextId now ttl rotateBefore : Nat)
    (hGrid : env.hasGridUrl = true)
    (hCivic : env.hasCivicDid = true)
    (hDir : env.hasDataDir = true)
    (hWindow : rotateBefore < ttl) :
    startupStep env current nextId now ttl rotateBefore =
      .gridSettings (getValidToken current nextId now ttl rotateBefore) ∧
    now + rotateBefore < (getValidToken current nextId now ttl rotateBefore).expiresAt := by
  refine ⟨?_, getValidToken_fresh current nextId now ttl rotateBefore hWindow⟩
  simp [startupStep, hGrid, hCivic, hDir]

/-- P-BRAINSTART-01: joining a Grid with `CIVIC_DID` but no `BRAIN_DATA_DIR` refuses before
minting any token or fetching operator settings. -/
theorem startup_refuses_without_data_dir
    (env : StartupEnv)
    (current : Option TokenRecord)
    (nextId now ttl rotateBefore : Nat)
    (hGrid : env.hasGridUrl = true)
    (hCivic : env.hasCivicDid = true)
    (hNoDir : env.hasDataDir = false) :
    startupStep env current nextId now ttl rotateBefore = .refusedNoDataDir := by
  simp [startupStep, hGrid, hCivic, hNoDir]

/-- P-BRAINSTART-01: offline startup (`hasGridUrl = false`) uses env defaults without minting
a token or fetching operator settings. -/
theorem startup_offline_uses_env
    (env : StartupEnv)
    (current : Option TokenRecord)
    (nextId now ttl rotateBefore : Nat)
    (hOffline : env.hasGridUrl = false) :
    startupStep env current nextId now ttl rotateBefore = .envDefaults := by
  simp [startupStep, hOffline]

#print axioms getValidToken_fresh
#print axioms startup_fetches_with_valid_token
#print axioms startup_refuses_without_data_dir
#print axioms startup_offline_uses_env

end BrainStartupToken
