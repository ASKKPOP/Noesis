------------------------- MODULE BrainStartupToken -------------------------
(* Brain startup bearer-token minting and operator-settings fetch
   (Phase 38 WIRE-02 / Phase 40 D-40-01 / D-PQC-01, D-PQC-06).
   brain/src/noesis_brain/__main__.py
   brain/src/noesis_brain/wire/token_manager.py

   P-BRAINSTART-01: when create_brain_app_from_env() joins a Grid (GRID_URL,
     CIVIC_DID, and NOUS_DID set) with BRAIN_DATA_DIR present, it constructs
     TokenManager from its stored Brain key, obtains a valid non-stale JWT via
     TokenManager.get_valid_token() (issuing or rotating whenever no token
     exists or the 1-hour pre-expiry window is reached), and passes that exact
     bearer token to _fetch_operator_settings before constructing the LLM
     adapter; without BRAIN_DATA_DIR it exits with EXIT_GRID_REFUSED without
     constructing TokenManager or fetching settings; without GRID_URL it uses
     environment model defaults without constructing TokenManager or fetching
     settings. *)
EXTENDS Naturals

CONSTANTS TokenTtl, RotateBefore, MaxClock

VARIABLES
    phase,
    hasGridUrl,
    hasCivicDid,
    hasDataDir,
    clockNow,
    tokenGen,
    tokenExpiresAt,
    fetchedWithGen,
    outcome

vars == <<phase, hasGridUrl, hasCivicDid, hasDataDir, clockNow,
          tokenGen, tokenExpiresAt, fetchedWithGen, outcome>>

Phases == {"Init", "TokenReady", "SettingsFetched", "Done"}
Outcomes == {"pending", "refused_no_datadir", "env_defaults", "grid_settings"}

ShouldRotate(exp, now) == now + RotateBefore >= exp

Init ==
    /\ phase = "Init"
    /\ hasGridUrl \in BOOLEAN
    /\ hasCivicDid \in BOOLEAN
    /\ hasDataDir \in BOOLEAN
    /\ clockNow \in 0..MaxClock
    /\ tokenGen \in {0, 1}
    /\ tokenExpiresAt \in IF tokenGen = 0 THEN {0} ELSE 1..(MaxClock + TokenTtl)
    /\ fetchedWithGen = 0
    /\ outcome = "pending"

\* Offline / local mode (no GRID_URL): use env defaults directly.
StartOffline ==
    /\ phase = "Init"
    /\ ~hasGridUrl
    /\ phase' = "Done"
    /\ outcome' = "env_defaults"
    /\ UNCHANGED <<hasGridUrl, hasCivicDid, hasDataDir, clockNow,
                   tokenGen, tokenExpiresAt, fetchedWithGen>>

\* GRID_URL set without CIVIC_DID (and no enrollment dir): warn and use env defaults.
StartUnenrolledFallback ==
    /\ phase = "Init"
    /\ hasGridUrl
    /\ ~hasCivicDid
    /\ phase' = "Done"
    /\ outcome' = "env_defaults"
    /\ UNCHANGED <<hasGridUrl, hasCivicDid, hasDataDir, clockNow,
                   tokenGen, tokenExpiresAt, fetchedWithGen>>

\* D-PQC-01: GRID_URL + CIVIC_DID without BRAIN_DATA_DIR refuses before TokenManager.
RefuseWithoutDataDir ==
    /\ phase = "Init"
    /\ hasGridUrl
    /\ hasCivicDid
    /\ ~hasDataDir
    /\ phase' = "Done"
    /\ outcome' = "refused_no_datadir"
    /\ UNCHANGED <<hasGridUrl, hasCivicDid, hasDataDir, clockNow,
                   tokenGen, tokenExpiresAt, fetchedWithGen>>

\* TokenManager.get_valid_token(): mint if none or inside rotation window, else reuse.
PrepareValidToken ==
    /\ phase = "Init"
    /\ hasGridUrl
    /\ hasCivicDid
    /\ hasDataDir
    /\ IF tokenGen = 0 \/ ShouldRotate(tokenExpiresAt, clockNow)
       THEN /\ tokenGen' = tokenGen + 1
            /\ tokenExpiresAt' = clockNow + TokenTtl
       ELSE /\ UNCHANGED <<tokenGen, tokenExpiresAt>>
    /\ phase' = "TokenReady"
    /\ UNCHANGED <<hasGridUrl, hasCivicDid, hasDataDir, clockNow,
                   fetchedWithGen, outcome>>

\* _fetch_operator_settings(grid_url, bearer_token) receives get_valid_token()'s JWT.
FetchOperatorSettings ==
    /\ phase = "TokenReady"
    /\ fetchedWithGen' = tokenGen
    /\ phase' = "SettingsFetched"
    /\ UNCHANGED <<hasGridUrl, hasCivicDid, hasDataDir, clockNow,
                   tokenGen, tokenExpiresAt, outcome>>

FinishGridStartup ==
    /\ phase = "SettingsFetched"
    /\ phase' = "Done"
    /\ outcome' = "grid_settings"
    /\ UNCHANGED <<hasGridUrl, hasCivicDid, hasDataDir, clockNow,
                   tokenGen, tokenExpiresAt, fetchedWithGen>>

Next ==
    \/ StartOffline
    \/ StartUnenrolledFallback
    \/ RefuseWithoutDataDir
    \/ PrepareValidToken
    \/ FetchOperatorSettings
    \/ FinishGridStartup

Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ phase \in Phases
    /\ hasGridUrl \in BOOLEAN
    /\ hasCivicDid \in BOOLEAN
    /\ hasDataDir \in BOOLEAN
    /\ clockNow \in 0..MaxClock
    /\ tokenGen \in 0..2
    /\ tokenExpiresAt \in 0..(MaxClock + TokenTtl)
    /\ fetchedWithGen \in 0..2
    /\ outcome \in Outcomes

\* P-BRAINSTART-01: settings are fetched only with an active, non-stale JWT from get_valid_token().
TokenValidWhenFetched ==
    /\ (phase \in {"TokenReady", "SettingsFetched"} \/ outcome = "grid_settings") =>
        /\ hasGridUrl /\ hasCivicDid /\ hasDataDir
        /\ tokenGen > 0
        /\ clockNow + RotateBefore < tokenExpiresAt
    /\ (phase = "SettingsFetched" \/ outcome = "grid_settings") =>
        fetchedWithGen = tokenGen

\* P-BRAINSTART-01: missing BRAIN_DATA_DIR never fetches settings and always refuses.
NoDataDirNeverFetches ==
    (hasGridUrl /\ hasCivicDid /\ ~hasDataDir) =>
        /\ fetchedWithGen = 0
        /\ (phase = "Done" => outcome = "refused_no_datadir")

\* P-BRAINSTART-01: offline startup never fetches settings and uses env defaults.
OfflineNeverFetches ==
    (~hasGridUrl) =>
        /\ fetchedWithGen = 0
        /\ (phase = "Done" => outcome = "env_defaults")
=============================================================================
