/-
  Wave-F2 Infrastructure, Ops Probe, Route Coverage, Security Gates & CLI Hardening:
    - P-NGINX-01: Nginx X-Forwarded-Host overwrite, recursive real_ip extraction & default_server 444
    - P-OPSPROBE-01: Strict DID validation & READ ONLY MySQL session in nous-grid-probe.py
    - P-ROUTECVG-01: Comment-stripped multiline + balanced-<...> Fastify route coverage gate
    - P-SECGATE-01: Full grid/src/api comment-stripped x-operator-tier and x-operator-id ban
    - P-SECGATE-02: Global multi-import/quote/namespace/dynamic jose crypto-suite gate
    - P-CLISEC-01: CLI --dry-run secret redaction & 0o700/0o600 owner-only permissions
-/

namespace WaveF2

-- ============================================================================
-- Part 1: P-NGINX-01 — Nginx Host Dispatch, X-Forwarded-Host & Recursive real_ip
-- ============================================================================

inductive HostKind where
  | apexOrSub
  | passCheckSubreq
  | unknownHost
  deriving Repr, DecidableEq

inductive FwdHostVal where
  | trustedHost
  | apiDomain
  | clientSpoof
  | dropped
  deriving Repr, DecidableEq

inductive EdgeResult where
  | drop444
  | proxy (fwdHost : FwdHostVal) (realIp : Nat)
  deriving Repr, DecidableEq

def extractRealIp (trusted : Nat → Bool) (fallback : Nat) : List Nat → Nat
  | [] => fallback
  | [ip] => ip
  | ip :: rest =>
    let tailIp := extractRealIp trusted fallback rest
    if trusted tailIp then ip else tailIp

/-- Right-to-left recursive stripping over reversed X-Forwarded-For hop list. -/
def realIpRightmostUntrusted (trusted : Nat → Bool) (fallback : Nat) : List Nat → Nat
  | [] => fallback
  | [ip] => ip
  | ip :: rest =>
    if trusted ip then realIpRightmostUntrusted trusted fallback rest else ip

def nginxDispatch (trusted : Nat → Bool) (h : HostKind) (_clientFwd : FwdHostVal)
    (remoteAddr : Nat) (xffRightToLeft : List Nat) : EdgeResult :=
  match h with
  | .unknownHost => .drop444
  | .passCheckSubreq =>
    .proxy .apiDomain (realIpRightmostUntrusted trusted remoteAddr xffRightToLeft)
  | .apexOrSub =>
    .proxy .trustedHost (realIpRightmostUntrusted trusted remoteAddr xffRightToLeft)

theorem ngx_unknown_444 (trusted : Nat → Bool) (cf : FwdHostVal) (ra : Nat) (xff : List Nat) :
    nginxDispatch trusted .unknownHost cf ra xff = .drop444 := by
  rfl

theorem ngx_no_spoof_host (trusted : Nat → Bool) (h : HostKind) (cf : FwdHostVal)
    (ra : Nat) (xff : List Nat) (fh : FwdHostVal) (ip : Nat)
    (hp : nginxDispatch trusted h cf ra xff = .proxy fh ip) :
    fh ≠ .clientSpoof := by
  unfold nginxDispatch at hp
  cases h with
  | unknownHost => cases hp
  | passCheckSubreq => cases hp; decide
  | apexOrSub => cases hp; decide

theorem ngx_realip_rightmost (trusted : Nat → Bool) (ra spoof client alb : Nat)
    (halb : trusted alb = true) (hcli : trusted client = false) :
    realIpRightmostUntrusted trusted ra [alb, client, spoof] = client := by
  simp [realIpRightmostUntrusted, halb, hcli]

-- ============================================================================
-- Part 2: P-OPSPROBE-01 — Strict DID Guard & Read-Only MySQL Session
-- ============================================================================

inductive ProbeDid where
  | valid (id : Nat)
  | invalidSqli
  | missing
  deriving Repr, DecidableEq

def isValidProbeDid : ProbeDid → Bool
  | .valid _ => true
  | .invalidSqli => false
  | .missing => false

structure ProbeOutcome where
  sqlExecuted : Bool
  dbMutated : Bool
  deriving Repr, DecidableEq

def runProbeTurn (d : ProbeDid) (readOnlySession : Bool) (attemptsWrite : Bool) : ProbeOutcome :=
  if !isValidProbeDid d then
    { sqlExecuted := false, dbMutated := false }
  else
    { sqlExecuted := true, dbMutated := attemptsWrite && !readOnlySession }

theorem probe_reject_bad_did (d : ProbeDid) (ro aw : Bool)
    (hbad : isValidProbeDid d = false) :
    (runProbeTurn d ro aw).sqlExecuted = false ∧ (runProbeTurn d ro aw).dbMutated = false := by
  unfold runProbeTurn
  simp [hbad]

theorem probe_readonly_no_write (d : ProbeDid) (aw : Bool) :
    (runProbeTurn d true aw).dbMutated = false := by
  unfold runProbeTurn
  cases isValidProbeDid d <;> simp

-- ============================================================================
-- Part 3: P-ROUTECVG-01 — Multiline + Balanced-<...> Fastify Route Coverage
-- ============================================================================

inductive RouteDeclForm where
  | singleLine
  | multilineNestedGeneric
  | pluginInstance
  | commentedOut
  deriving Repr, DecidableEq

def scannerDiscovers : RouteDeclForm → Bool
  | .singleLine => true
  | .multilineNestedGeneric => true
  | .pluginInstance => true
  | .commentedOut => false

def routeGatesPass (f : RouteDeclForm) (inPolicy inClass : Bool) : Bool :=
  if scannerDiscovers f then inPolicy && inClass else true

theorem route_gate_sound (f : RouteDeclForm) (inPol inCls : Bool)
    (hlive : f ≠ .commentedOut) :
    routeGatesPass f inPol inCls = true ↔ (inPol = true ∧ inCls = true) := by
  unfold routeGatesPass scannerDiscovers
  cases f with
  | commentedOut => contradiction
  | singleLine => simp
  | multilineNestedGeneric => simp
  | pluginInstance => simp

theorem route_comment_ignored (inPol inCls : Bool) :
    routeGatesPass .commentedOut inPol inCls = true := by
  rfl

-- ============================================================================
-- Part 4: P-SECGATE-01 & P-SECGATE-02 — Operator Header & Crypto-Suite Gates
-- ============================================================================

inductive ApiSubdir where
  | operatorDir
  | adminDir
  | governanceDir
  | routesDir
  | portalDir
  | preHandlersDir
  deriving Repr, DecidableEq

inductive HeaderToken where
  | none
  | inCommentOnly
  | singleQuoted
  | doubleQuoted
  | backtickOrMixedCase
  deriving Repr, DecidableEq

def opHeaderGateAllows (_dir : ApiSubdir) (tok : HeaderToken) : Bool :=
  match tok with
  | .none => true
  | .inCommentOnly => true
  | .singleQuoted => false
  | .doubleQuoted => false
  | .backtickOrMixedCase => false

theorem op_gate_catches_all (dir : ApiSubdir) (tok : HeaderToken) :
    opHeaderGateAllows dir tok = true ↔ (tok = .none ∨ tok = .inCommentOnly) := by
  cases tok <;> simp [opHeaderGateAllows]

inductive JoseImportForm where
  | allowedDecodeOrJwk
  | multiImportForbidden
  | doubleQuoteForbidden
  | subpathImport
  | namespaceStar
  | defaultImport
  | dynamicImportOrRequire
  deriving Repr, DecidableEq

def cryptoSuiteAllows : JoseImportForm → Bool
  | .allowedDecodeOrJwk => true
  | .multiImportForbidden => false
  | .doubleQuoteForbidden => false
  | .subpathImport => false
  | .namespaceStar => false
  | .defaultImport => false
  | .dynamicImportOrRequire => false

theorem crypto_gate_catches_all (imp : JoseImportForm) :
    cryptoSuiteAllows imp = true ↔ imp = .allowedDecodeOrJwk := by
  cases imp <;> simp [cryptoSuiteAllows]

-- ============================================================================
-- Part 5: P-CLISEC-01 — CLI --dry-run Redaction & 0o700 / 0o600 Permissions
-- ============================================================================

inductive EnvValue where
  | raw (v : Nat)
  | redacted
  deriving Repr, DecidableEq

def formatDryRunVal (isSecretKey : Bool) (v : Nat) : EnvValue :=
  if isSecretKey then .redacted else .raw v

theorem cli_redacts_secret (v : Nat) :
    formatDryRunVal true v = .redacted := by
  rfl

theorem cli_keeps_public (v : Nat) :
    formatDryRunVal false v = .raw v := by
  rfl

structure FsModes where
  dirMode : Nat
  fileMode : Nat
  deriving Repr, DecidableEq

def enforceCliModes (_prior : FsModes) : FsModes :=
  { dirMode := 0o700, fileMode := 0o600 }

theorem cli_modes_owner_only (prior : FsModes) :
    (enforceCliModes prior).dirMode % 64 = 0 ∧
    (enforceCliModes prior).fileMode % 64 = 0 ∧
    (enforceCliModes prior).dirMode = 0o700 ∧
    (enforceCliModes prior).fileMode = 0o600 := by
  simp [enforceCliModes]

#print axioms ngx_unknown_444
#print axioms ngx_no_spoof_host
#print axioms ngx_realip_rightmost
#print axioms probe_reject_bad_did
#print axioms probe_readonly_no_write
#print axioms route_gate_sound
#print axioms route_comment_ignored
#print axioms op_gate_catches_all
#print axioms crypto_gate_catches_all
#print axioms cli_redacts_secret
#print axioms cli_keeps_public
#print axioms cli_modes_owner_only

end WaveF2
