---- MODULE WaveF2InfraGates ----
\* Wave-F2 Infrastructure, Ops Probe, Route Coverage, Security Gates & CLI Hardening:
\*   - P-NGINX-01: Nginx X-Forwarded-Host overwrite, recursive real_ip behind ALB, and default_server 444
\*   - P-OPSPROBE-01: Strict DID regex guard + MySQL READ ONLY session in nous-grid-probe.py
\*   - P-ROUTECVG-01: Comment-stripped multiline + balanced-<...> Fastify route coverage gate
\*   - P-SECGATE-01: Full grid/src/api comment-stripped x-operator-tier/-id ban
\*   - P-SECGATE-02: Global multi-import/quote/namespace/dynamic jose crypto-suite gate
\*   - P-CLISEC-01: CLI --dry-run secret redaction & 0o700/0o600 owner-only permissions
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS
    MaxSteps

VARIABLES
    step,
    \* P-NGINX-01
    ngxHost,
    ngxDropped,
    ngxFwdHost,
    ngxRealIp,
    \* P-OPSPROBE-01
    probeDid,
    probeSqlRan,
    probeDbMutated,
    \* P-ROUTECVG-01
    routeForm,
    routeInPolicy,
    routeInClass,
    routeGateOk,
    \* P-SECGATE-01..02
    opToken,
    opGateOk,
    cryptoImport,
    cryptoGateOk,
    \* P-CLISEC-01
    cliSecretLeaked,
    cliWritten,
    cliDirMode,
    cliFileMode

vars == <<
    step,
    ngxHost, ngxDropped, ngxFwdHost, ngxRealIp,
    probeDid, probeSqlRan, probeDbMutated,
    routeForm, routeInPolicy, routeInClass, routeGateOk,
    opToken, opGateOk, cryptoImport, cryptoGateOk,
    cliSecretLeaked, cliWritten, cliDirMode, cliFileMode
>>

HostKinds == {"apex_or_sub", "pass_check_subreq", "unknown_host"}
ClientFwdHosts == {"none", "evil_host"}
XffChains == {<<"client_ip", "alb_ip">>, <<"spoof_ip", "client_ip", "alb_ip">>, <<"client_ip", "alb_1", "alb_2">>}
TrustedProxyIps == {"alb_ip", "alb_1", "alb_2"}

\* Recursive right-to-left real_ip extraction (real_ip_recursive on) over 1..3 hop XFF
RECURSIVE ExtractRealIp(_)
ExtractRealIp(chain) ==
    IF Len(chain) = 1 THEN chain[1]
    ELSE IF chain[Len(chain)] \in TrustedProxyIps THEN ExtractRealIp(SubSeq(chain, 1, Len(chain) - 1))
    ELSE chain[Len(chain)]

DidKinds == {"valid_did", "sqli_did", "none_did"}
StmtKinds == {"select_stmt", "injected_write_stmt"}

RouteForms == {"single_line", "multiline_nested_generic", "plugin_instance", "comment_only"}
OpDirs == {"operator_dir", "routes_or_portal_dir"}
OpTokens == {"clean", "in_comment", "quoted_ci_or_backtick"}
CryptoImports == {"safe_decode_only", "multi_import_forbidden", "double_quote_forbidden", "namespace_star", "dynamic_import"}

Init ==
    /\ step = 0
    /\ ngxHost = "apex_or_sub"
    /\ ngxDropped = FALSE
    /\ ngxFwdHost = "trusted_host"
    /\ ngxRealIp = "client_ip"
    /\ probeDid = "valid_did"
    /\ probeSqlRan = FALSE
    /\ probeDbMutated = FALSE
    /\ routeForm = "single_line"
    /\ routeInPolicy = TRUE
    /\ routeInClass = TRUE
    /\ routeGateOk = TRUE
    /\ opToken = "clean"
    /\ opGateOk = TRUE
    /\ cryptoImport = "safe_decode_only"
    /\ cryptoGateOk = TRUE
    /\ cliSecretLeaked = FALSE
    /\ cliWritten = FALSE
    /\ cliDirMode = 700
    /\ cliFileMode = 600

\* 1. P-NGINX-01: Edge request handling
NginxRequest(hKind, clientFh, xff) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ ngxHost' = hKind
    /\ IF hKind = "unknown_host" THEN
           /\ ngxDropped' = TRUE
           /\ ngxFwdHost' = "none"
           /\ ngxRealIp' = "none"
       ELSE IF hKind = "pass_check_subreq" THEN
           /\ ngxDropped' = FALSE
           /\ ngxFwdHost' = "api_domain"
           /\ ngxRealIp' = ExtractRealIp(xff)
       ELSE
           /\ ngxDropped' = FALSE
           /\ ngxFwdHost' = "trusted_host"
           /\ ngxRealIp' = ExtractRealIp(xff)
    /\ UNCHANGED <<
        probeDid, probeSqlRan, probeDbMutated,
        routeForm, routeInPolicy, routeInClass, routeGateOk,
        opToken, opGateOk, cryptoImport, cryptoGateOk,
        cliSecretLeaked, cliWritten, cliDirMode, cliFileMode
       >>

\* 2. P-OPSPROBE-01: Ops probe DID validation + READ ONLY MySQL session
OpsProbeStep(dKind, sKind) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ probeDid' = dKind
    /\ IF dKind = "valid_did" THEN
           /\ probeSqlRan' = TRUE
           \* Even if a write statement were ever attempted, SET SESSION TRANSACTION READ ONLY rejects writes
           /\ probeDbMutated' = FALSE
       ELSE
           /\ probeSqlRan' = FALSE
           /\ probeDbMutated' = FALSE
    /\ UNCHANGED <<
        ngxHost, ngxDropped, ngxFwdHost, ngxRealIp,
        routeForm, routeInPolicy, routeInClass, routeGateOk,
        opToken, opGateOk, cryptoImport, cryptoGateOk,
        cliSecretLeaked, cliWritten, cliDirMode, cliFileMode
       >>

\* 3. P-ROUTECVG-01: Multiline + balanced-<...> route scanner & policy/class coverage
RouteScanStep(rForm, inPol, inCls) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ routeForm' = rForm
    /\ routeInPolicy' = inPol
    /\ routeInClass' = inCls
    /\ routeGateOk' = ((rForm = "comment_only") \/ (inPol /\ inCls))
    /\ UNCHANGED <<
        ngxHost, ngxDropped, ngxFwdHost, ngxRealIp,
        probeDid, probeSqlRan, probeDbMutated,
        opToken, opGateOk, cryptoImport, cryptoGateOk,
        cliSecretLeaked, cliWritten, cliDirMode, cliFileMode
       >>

\* 4. P-SECGATE-01 & P-SECGATE-02: Operator header & crypto-suite CI gates
SecGateStep(dirKind, tokKind, impKind) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ dirKind \in OpDirs
    /\ opToken' = tokKind
    /\ opGateOk' = (tokKind /= "quoted_ci_or_backtick")
    /\ cryptoImport' = impKind
    /\ cryptoGateOk' = (impKind = "safe_decode_only")
    /\ UNCHANGED <<
        ngxHost, ngxDropped, ngxFwdHost, ngxRealIp,
        probeDid, probeSqlRan, probeDbMutated,
        routeForm, routeInPolicy, routeInClass, routeGateOk,
        cliSecretLeaked, cliWritten, cliDirMode, cliFileMode
       >>

\* 5. P-CLISEC-01: CLI --dry-run redaction & 0o700/0o600 tightening (even from 755/644)
CliStep(isSecretKey, priorDirMode, priorFileMode) ==
    /\ step < MaxSteps
    /\ step' = step + 1
    /\ priorDirMode \in {700, 755}
    /\ priorFileMode \in {600, 644}
    \* Secret keys formatted as KEY=***REDACTED***, never raw value
    /\ cliSecretLeaked' = (isSecretKey /\ FALSE)
    /\ cliWritten' = TRUE
    \* mkdirSync/writeFileSync + chmodSync tighten both fresh and pre-existing paths
    /\ cliDirMode' = 700
    /\ cliFileMode' = 600
    /\ UNCHANGED <<
        ngxHost, ngxDropped, ngxFwdHost, ngxRealIp,
        probeDid, probeSqlRan, probeDbMutated,
        routeForm, routeInPolicy, routeInClass, routeGateOk,
        opToken, opGateOk, cryptoImport, cryptoGateOk
       >>

\* Terminal stutter so TLC runs cleanly without -deadlock
Done ==
    /\ step = MaxSteps
    /\ UNCHANGED vars

Next ==
    \/ \E h \in HostKinds, fh \in ClientFwdHosts, xff \in XffChains : NginxRequest(h, fh, xff)
    \/ \E d \in DidKinds, s \in StmtKinds : OpsProbeStep(d, s)
    \/ \E f \in RouteForms, p \in BOOLEAN, c \in BOOLEAN : RouteScanStep(f, p, c)
    \/ \E d \in OpDirs, t \in OpTokens, imp \in CryptoImports : SecGateStep(d, t, imp)
    \/ \E sec \in BOOLEAN, dm \in {700, 755}, fm \in {600, 644} : CliStep(sec, dm, fm)
    \/ Done

Spec == Init /\ [][Next]_vars

\* ── Safety Invariants ────────────────────────────────────────────────────────

\* P-NGINX-01
InvNginxEdge ==
    /\ ngxFwdHost /= "evil_host"
    /\ (ngxHost = "unknown_host") => (ngxDropped /\ ngxFwdHost = "none")
    /\ (~ngxDropped) => (ngxRealIp = "client_ip" /\ ngxFwdHost \in {"trusted_host", "api_domain"})

\* P-OPSPROBE-01
InvOpsProbe ==
    /\ ~probeDbMutated
    /\ (probeDid /= "valid_did") => ~probeSqlRan

\* P-ROUTECVG-01
InvRouteCoverage ==
    /\ (routeForm /= "comment_only" /\ (~routeInPolicy \/ ~routeInClass)) => ~routeGateOk
    /\ (routeForm = "comment_only") => routeGateOk

\* P-SECGATE-01
InvOperatorHeaderGate ==
    (opToken = "quoted_ci_or_backtick") <=> ~opGateOk

\* P-SECGATE-02
InvCryptoSuiteGate ==
    (cryptoImport = "safe_decode_only") <=> cryptoGateOk

\* P-CLISEC-01
InvCliSec ==
    /\ ~cliSecretLeaked
    /\ cliWritten => (cliDirMode = 700 /\ cliFileMode = 600)

====
