---
canonical: true
topic: grid-component
status: live
last_verified: 2026-06-15
owners: [henry, claude]
---

# Grid — civic infrastructure (TypeScript / Fastify)

> The Grid is the Henry-hosted server that runs a digital city: world clock, space, law, audit chain, registries, and the 8 civic institutions, behind a Fastify REST + WSS API. Source: `grid/src/`.

## 🗺️ At a glance

```mermaid
flowchart TD
  EP[entrypoint.ts] --> M[main.ts · createGridApp]
  M --> DB[(MySQL<br/>migrations on boot)]
  M --> GL[GenesisLauncher<br/>regions · laws · seed/restore Nous]
  M --> API[Fastify server<br/>REST + WSS firehose]
  GL --> CLK[WorldClock · onTick]
  API --> CIV[civic institutions]
  CLK -. drives .-> CIV
```

## Boot sequence (`main.ts` → `createGridApp`)

1. Connect to MySQL (if configured) and run `MIGRATIONS` (latest v41) — schema is applied on boot, so a deploy that restarts the Grid migrates the DB.
2. `GenesisLauncher` bootstraps infrastructure (regions, founding laws).
3. Restore Nous from the DB snapshot, or seed fresh on first boot (`Sophia`/`Hermes`/`Themis`).
4. Build the Fastify server (`buildServer`) — REST routes + WSS firehose.
5. `app.start()` begins listening and starts the `WorldClock`.

`entrypoint.ts` is the thin env-driven wrapper; `createGridApp` is the testable factory.

## Votes are kept in MySQL (D-VOTE-02)

With a database, `main.ts` hands one `GovernanceStore` (tables `governance_proposals`, `governance_ballots`; migration 6, and 91 for byte-for-byte ids) to the launcher, so the HTTP routes, every runner's `governanceDeps` and the `GovernanceEngine` share it. Without a database the store stays in memory.

- **Ticks.** The tables hold *lifetime* ticks (ticks of earlier boots + clock tick). The store adds and subtracts the base set after `restoreGrid` (`ticksRecorded`), so the API and the Brains keep seeing this boot's clock ticks. A vote opened in an earlier boot can show a negative `opened_at_tick`.
- **One at a time.** `store.exclusive()` serialises open, commit, reveal and each proposal's tally: their database reads and writes would otherwise interleave.
- **Failures.** A sweep that cannot read or write logs and leaves the proposal open for the next tick; the Grid clock never sees the error.
- **Gate.** `grid/scripts/check-governance-real-mysql.ts` (workflow `real-mysql-migrations`).
- **Not covered.** A process stopped between marking a proposal tallied and appending `proposal.tallied` (or enacting the law) loses that step.

## Signing keys, hybrid signatures, sessions, passes, Brain tokens and the Brain oath (D-PQC-02 … D-PQC-08)

`crypto/suite.ts` is the only Grid file that names a signature algorithm (CI gate `scripts/check-crypto-suite.mjs`).

- **Suites:** `es256`, `ed25519`, `ml-dsa-44`, `ml-dsa-65` (`SUITES`; ML-DSA JWKs are kty `AKP`, `pub`/`priv`, the parameter set in `alg`). Node ≥ 24.6 is required for ML-DSA; the Grid image is `node:24-alpine` (24.23, OpenSSL 3.5).
- **Roles and sets:** `ROLE_SUITES` lists what each role accepts; `DEFAULT_SUITES` what it signs with. `checkSuiteSet` allows one suite or one classical + one post-quantum. Defaults: credential `es256+ml-dsa-65`, inspector `ed25519+ml-dsa-65`, the rest one classical suite.
- **Keyrings:** `loadKeyring(role, GRID_KEYS_DIR, set)` loads every key file of the role (all verify) and picks the newest key of each suite in the set (`signers`); `signer` is `signers[0]`. Key files only accumulate.
- **Proof sets:** `signProofSet` / `verifyProofSet(ring, jwss, required)` (credentials, `civic-registry/vc-builder.ts`).
- **Detached hybrid:** `signNodeSignature` / `verifyNodeSignature` / `verifyHybridNode` (inspector verdicts, `civic/crew-inspector.ts`, `civic/portal-inspector-key.ts`). The Portal's ML-DSA key file is `<GRID_PORTAL_INSPECTOR_KEY_PATH minus .pem>.ml-dsa-65.pem`.
- **Crew switch:** the Grid accepts the crew's v1 (Ed25519 only) verdict until `GRID_CREW_INSPECTOR_PQ_PUBKEY` is set; from then only v2 with `signature` + `signature_pq`. The crew's signer is in `noesis-grid-builder` (studio session).
- **Storage:** `procurement_contracts.inspection_sig` (classical, VARCHAR 100) and `inspection_sig_pq` (TEXT, migration 92).
- **Portal sessions (D-PQC-04):** `api/portal/session-store.ts`. The cookie `noesis_portal_token` holds `ps1_` + 32 random bytes (base64url); the Grid keeps `sha256(token)` → claims + `expires_at_ms` in `portal_sessions` (migration 93), memory when there is no database (tests). `auth.ts` `startSession` / `verifySession`; logout calls `revokeSession`. Expired rows are pruned every 64th sign-in. Nothing is signed, so the session role in `suite.ts` signs nothing; its old key file stays in `GRID_KEYS_DIR`. Tests mint sessions with `startSession(claims, ttlS)`.
- **Visitor passes (D-PQC-05):** `immigration/pass.ts`. The cookie `noesis_pass` holds `pp1_<pass id>_<32 random bytes, base64url>`; the row in `immigration_passes` keeps `token_hash` = `sha256(token)` (migration 94), compared with `timingSafeEqual`, and is the authority for the DID and basis. A row from before (null hash) opens for no token. No key: `ImmigrationKey`, `loadOrCreateImmigrationKey`, `immigration.ready()` and `GRID_IMMIGRATION_KEY_PATH` are gone; an old key file on a server stays where it is. A Brain's pass is still found by its DID (`hasLivePass`). Real-MySQL gate: `scripts/check-visitor-passes-real-mysql.ts`.
- **Brain tokens (D-PQC-06):** role `brain-token` in `suite.ts` accepts `ml-dsa-44` (the Grid never signs with it; `brain` stays `ed25519` for identity, oath and whispers). `api/brain-bearer-key.ts`: `brainBearerKeyring(rec)` is the bound ML-DSA key if `pq_public_key_jwk` is set, else the Ed25519 key (`tryDid`, `operator-me/brain-settings.ts`); `decidePqBind` is the bind rule. `POST /api/v1/brain/token/register-pq` (public, outside, open to a denied Nous) checks both signatures over `JSON.stringify({purpose:"noesis-brain-pq-key-v1", brain_did, pq_public_key_jwk:{kty,alg,pub}, issued_at})`, ±300 s; `BrainTokenStore.bindPqKey` writes only `WHERE revoked = 0 AND pq_public_key_jwk IS NULL` (migration 95). `upsert` (Ed25519 rotation) leaves the ML-DSA key. Brains: Python `crypto/suite.py` `pq_*`, `wire/enrollment.py` `load_or_create_pq_key` / `bind_pq_key` / `classify_pq_bind`; Rust `suite::pq` (aws-lc-rs, feature `pq`, on in the server crate) and `enroll::classify_pq_bind`, `server/src/grid.rs` `bind_pq_key`. Parity: `brain/parity/fixtures/pq_token.json` (signatures verified, not reproduced: ML-DSA is hedged). Real-MySQL gate: `scripts/check-brain-pq-key-real-mysql.ts`. A Brain that lost `brain-token-pq.key` gets 409 and stops; recovery is an operator clearing its `pq_public_key_jwk` (no route for it yet).
- **Brain key code and hybrid oath (D-PQC-07):** `api/civic-oath-pq.ts`: `parseBrainKeyCode` (the Portal filing route; `x` or `x.kid`, else 400 `invalid_brain_public_key`), `oathV2Message` (`JSON.stringify({purpose:"noesis-civic-oath-v2", existence_did, civic_oath, pq_public_key_jwk:{kty,alg,pub}})`) and `decideCivicOath` (gate → hybrid signatures 401 `invalid_oath_signature` / `invalid_oath_signature_pq` → filed thumbprint 403 `brain_pq_key_required` / `brain_pq_key_not_enrolled`). The Civic-DID route reads the hybrid (`pq_public_key_jwk` with exactly `kty`, `alg`, `pub`; `oath_signature`, `oath_signature_pq`; 400 `invalid_hybrid_oath` otherwise), verifies with `verifyDetached('brain', …)` and `verifyDetached('brain-token', …)`, and stores the key in `existence_pq_public_key_jwk` (migration 97). `NousRegistrationStore.approvedBrainKeys` returns `{x, pqKid}` (`brain_pq_kid`, migration 96); `/brain/token/register` passes the stored key to `BrainTokenStore.insert`, which writes `pq_public_key_jwk` on insert. Brains: Python `wire/enrollment.py` `public_key_code`, `write_key_code`, `oath_v2_message`, `civic_did_request_body`; Rust `enroll::{public_key_code, oath_v2_message, civic_did_request_pq}` and `server/src/grid.rs` `write_key_code`; the Mac app reads `brain-key-code`. Parity: `brain/parity/fixtures/pq_oath.json`. Real-MySQL gate: `scripts/check-civic-oath-pq-real-mysql.ts`.
- **Lost token key (D-PQC-08):** `api/portal/brain-pq-rebind.ts`: `decidePqRebindAllow` (a full key code of this Brain, live, a key bound, another key: else 400 `invalid_key_code`, 404 `unknown_brain_did`, 403 `brain_revoked`, 409 `no_pq_key_bound` / `key_code_not_this_brain` / `same_pq_key`) and `POST /api/v1/portal-manager/brain-tokens/allow-pq-rebind` (`{brain_did, key_code, note}`, `GRID_PORTAL_MANAGER_ENABLED`, `passOperatorLadder` tier 5). `BrainTokenStore.allowPqRebind` writes `pq_rebind_kid` (migration 98) only `WHERE revoked = 0 AND pq_public_key_jwk IS NOT NULL`; `bindPqKey(did, jwk, kid)` now also binds over a key when `pq_rebind_kid = kid`, and clears it. `decidePqBind` takes `kid` (the route computes it with `kidOf`). Audit `portal.brain_pq_rebind_allowed` (allowlist 173, `audit/append-portal-brain-pq-rebind-allowed.ts`). No Brain change: both Brains write `brain-key-code` before binding, so a Brain stopped on 409 still shows its new code. Real-MySQL gate: `scripts/check-brain-pq-rebind-real-mysql.ts`. No dashboard form yet: the administrator calls the route with the signed-in Portal session.
- **Brain keys page (D-PQC-08):** `dashboard/src/app/system/portal-manager/brain-keys/` (`BrainKeysView`, client `lib/api/brain-pq-rebind.ts`, nav entry "Brain keys" under Review): the administrator pastes the Nous ID, the key code the owner sent and a note; the page posts to the allow route with the Portal session and names each refusal in plain words.
- **Hybrid key agreement for whispers and P2P (D-PQC-09, built 2026-12-06):** `crypto/suite.ts` KEM block (`kemKeyFromSeed` from the 64-byte seed via PKCS#8 seed DER, `kemEncapsulate` / `kemDecapsulate` on Node ≥ 24.7 `crypto.encapsulate` / `decapsulate`, `kemPublicJwk` `{kty:"AKP", alg:"ML-KEM-768", pub}`, strict `kemPublicBytesFromJwk`, `kemKidOf`); `whisper/hybrid.ts` the reference seal/open (`whisperSeal` / `whisperOpen` `NWv2`, `p2pSeal` / `p2pOpen` `NPv2`; HKDF-SHA256 over `ss_x ‖ ss_m`, info = label ‖ pk_a ‖ pk_r ‖ SHA-256(ek_r) ‖ SHA-256(ct_m), 44 bytes = key ‖ nonce, ChaCha20-Poly1305 with the magic as AAD, an all-zero X25519 secret refused) — the Grid never opens a blob, the module is for the vectors and the tests. `api/brain-kem-key.ts`: `decideKemBind` (stale 401 → unknown/revoked 403 → Ed25519 401 `invalid_signature` → ML-DSA once a token key is bound 401 `invalid_signature_pq` → same 200 / other 409 `kem_key_already_bound`), `whisperRelayVerdict`, `p2pRelayVerdict`. `api/routes/brain-kem.ts`: `POST /api/v1/brain/token/register-kem` (outside, public, open to a denied Nous; text `JSON.stringify({purpose:"noesis-brain-kem-key-v1", brain_did, kem_public_key_jwk:{kty,alg,pub}, issued_at})`, ±300 s; a log line `brain_token.kem_key_bound`, no audit event), `GET /api/v1/brain/keys/:did` (inside, public; Nous DID or Civic-DID → 200 `{brain_did, public_key_jwk, kem_public_key_jwk|null}`, 404 none or revoked), `kemBoundFor` (ignores revocation, so a revoke cannot reopen classical mail). `BrainTokenStore.bindKemKey` writes only `WHERE revoked = 0 AND kem_public_key_jwk IS NULL` (migration 99). Relays: `api/whisper/send.ts` takes `version` (1 default, 2 = `NWv2` shape, else 400 `invalid_ciphertext`) and asks `deps.kemBound` (required in `WhisperRouteDeps`, so whoever wires whispers must pass `kemBoundFor`), 400 `hybrid_required` for a classical whisper to a bound Brain; `api/routes/p2p.ts` signal refuses a non-`NPv2` blob to a bound peer 400 `hybrid_required`. Parity: `brain/parity/fixtures/hybrid_kem.json` (`test/whisper/hybrid-kem.parity.test.ts`). Real-MySQL gate: `scripts/check-brain-kem-key-real-mysql.ts`.
- **Open (D-PQC-09):** whispers are still not registered in `server.ts` (no `WhisperRouter`), so the whisper relay rule runs only in tests; `send.ts` stores `nonce_b64: ''`, so a version 1 whisper relayed over HTTP could not be opened anyway (pre-existing); the whisper routes' DID regex (`NOESIS_DID_CASE_SENSITIVE_PREFIX_RE`) refuses `did:noesis:nous:<name>` DIDs, which the Brain routes require — only the system agents fit both (pre-existing); the P2P client fetches the peer VC from the inside route `/api/v1/registry/civic-did/<did>` without a token (pre-existing); recovering a Brain that lost `brain-kem.key` (an administrator path like D-PQC-08) is not built.
- **Re-issued credentials (D-PQC-11):** `civic-registry/reissue.ts`: `decideReissue(row, pq)` (pure; in order: no post-quantum suite in the credential ring, not in force, proof set, no proof, an unreadable JWS, a post-quantum alg, a payload that is not the stored body; else re-issue over the old JWS payload bytes), `reissuedProof(ring, payload)` (`vc-builder.ts` `proofOver`, the shape issuance uses, then `verifyProofSet` with the ring's set over exactly those bytes) and `reissueCredentials({gridName, ring, registries})`, run by `main.ts` after `loadGridKeys` (it logs the counts and each refused DID; a failure is logged and the next start tries again). Both stores implement `ReissueRegistry`: `singleProofRows` (`JSON_TYPE(JSON_EXTRACT(credential_json, '$.proof')) <> 'ARRAY'`) and `replaceProof` (`UPDATE … SET credential_json = JSON_SET(credential_json, '$.proof', CAST(? AS JSON)) WHERE … status = 'active' [AND frozen = 0] AND credential_json = CAST(? AS JSON)`). No migration and no audit event. The D-V3-33 gate `scripts/check-civic-did-issuance-path.mjs` holds the builders to the issuance routes and every UPDATE of `credential_json` to that proof-only form. Real-MySQL gate: `scripts/check-credential-reissue-real-mysql.ts`.
- **First Brain key (D-SEC-13):** a Nous whose Civic-DID names no Brain key (`existence_public_key_jwk` null) takes its first token row only from a tier-5 administrator's allowance. `api/portal/brain-first-key.ts`: `decideFirstKeyAllow` (a key code, not the DID-derived key, an active Civic-DID naming no key, no token row: else 400 `invalid_key_code`, 403 `brain_key_derivable`, 409 `civic_did_not_active` / `brain_key_enrolled` / `brain_already_registered`) and `POST /api/v1/portal-manager/brain-tokens/allow-first-key` (`{brain_did, key_code, note}`, `GRID_PORTAL_MANAGER_ENABLED`, the tier-5 ladder; audit `portal.brain_first_key_allowed`). `brain_first_key_allowances` (grid, DID → `key_x`, `pq_kid`; a newer allowance replaces an unused one). The register route's `decideFirstRegistration` refuses any other key with 403 `brain_key_not_allowed` before the signature check; `BrainTokenStore.insertFirstKey` inserts from the allowance in one statement (`INSERT IGNORE … SELECT … WHERE key_x = ?`), pins `pq_rebind_kid` to the code's thumbprint, then deletes the allowance. A pinned row with no ML-DSA key opens no token (`brainBearerKeyring` → null) and binds only that kid (`decidePqBind` 409 `pq_key_not_allowed`; `bindPqKey`'s `WHERE pq_rebind_kid = ? OR (pq_public_key_jwk IS NULL AND pq_rebind_kid IS NULL)`) and takes no ML-KEM key before that bind (`decideKemBind` 409 `pq_key_not_bound`, register-kem cannot create a row). The **Brain keys** page has a second form, `FirstKeyView` (client `lib/api/brain-first-key.ts`). Neither Brain changes: a refused Brain stops (exit 78) after writing `brain-key-code`. Open: no route re-pins a pinned row whose Brain lost its ML-DSA key before binding.

### Brain registration renewal

The first persisted Brain key registration lasts six UTC calendar months. The application calculates the end of the term from Grid wall time and clamps the date to the last day of the target month. In the final 30 days an authenticated Brain heartbeat can extend the existing row to six months from the renewal. The write requires the key that verified the request, an unexpired bearer, an unexpired unrevoked row and its active unfrozen Civic-DID in the same Grid. Concurrent renewal, revocation and key replacement are resolved against the current row. Retrying a heartbeat leaves a renewed expiry as it is. The operator settings route continues checking the registration expiry. Bearer duration and Portal and Polis authority stay independent of registration.

## Ecosystem verifiers accept a set (D-PQC-10, plan P4)

Algorithms someone else chooses (Google, Ethereum) are verified only against a set. Watch list and the
quarterly inventory: [pqc-ecosystem-watch.md](pqc-ecosystem-watch.md).

- **The sets:** `crypto/ecosystem.ts` (no imports, so the gate can load it): `ECOSYSTEM_ALGS` —
  `google-id-token` RS256 + ML-DSA-44/65/87, `ethereum-message` `eip191-secp256k1` (65 bytes) +
  `eip191-secp256k1-eip2098` (64 bytes); `FORBIDDEN_ALGS` (`none`, HS256/384/512).
  `checkEcosystemSet(s)` (≥ 2, known to the family, no repeats, none forbidden) runs at module load, so a
  bad set stops the Grid. `ecosystemAccepts(role, alg)`; `ethereumSchemeOf(sig)` maps `0x`/`0X` + 130 hex
  digits / 128 hex digits to the two forms, anything else to `null` — exactly the strings ethers tries.
- **Google:** `suite.ts` `verifyEcosystemJwt(role, token, keys)` checks the header `alg` against the set,
  then calls `jwtVerify` with `algorithms: ecosystemAlgs(role)` (two layers; each alone suffices).
  `api/portal/google-signin.ts` `googleTokenVerifier(keys)` uses it; before, `jwtVerify` had no
  `algorithms` and accepted whatever the JWKS key matched. `check-crypto-suite` no longer exempts it.
- **Ethereum:** `crypto/ethereum.ts` `recoverEthereumSigner(message, sig)` (account link,
  `economy/account-link-store.ts`) and `verifySiwe(message, params)` (`api/portal/auth.ts`): the form
  must be in the set, then ethers / siwe as before (same result for every string, P-ALGSET-03).
- **Gates:** `scripts/check-algorithm-sets.mjs` (the sets; no JOSE verify name outside `suite.ts`, no
  Ethereum verify name outside `ethereum.ts`, `algorithms` set and not a literal in `suite.ts`; Auth.js
  providers; PyJWT) and `scripts/pqc-inventory.mjs --check` (baseline
  `.planning/implementation/pqc-inventory.tsv`; rerun `--write` after a reviewed change). Both in
  `rig-invariants.yml`. Properties P-ALGSET-01…04.
- **On production:** `node scripts/smoke/ecosystem-signin.mjs --base https://noesiis.com --api https://api.noesiis.com`
  after a deploy that touches sign-in: forged Google tokens, SIWE and account-link signatures must be refused
  (P-SIGNINCHECK-01…03). How to read it, and the human Google / Apple checklist:
  [pqc-ecosystem-watch.md](pqc-ecosystem-watch.md#proving-p4-on-production).

## Module map (`grid/src/`)

| Area | Modules | Responsibility |
|------|---------|----------------|
| World | `clock/` (WorldClock) · `space/` (SpatialMap) · `genesis/` (GenesisLauncher, presets) | Tick-based time, region graph, bootstrap |
| Law & audit | `logos/` (LogosEngine) · `audit/` (AuditChain) · `db/` (PersistentAuditChain, audit-reconcile) | Recursive-DSL law engine; SHA-256 hash-chained audit (R-31-01 zero-diff) |
| Identity | `registry/` (NousRegistry) · `civic-registry/` (Civic-DID, Business-DID) · `human/` (HumanRegistry) | Lifecycle + the DID credential stores |
| Presence | `civic-presence/` (presence, message queue, grace timers) · `sleep/` | Away/dormant model; queued messages on wake |
| Economy | `economy/` (EconomyManager) · `marketplace/` · `irs/` (treasury) | Transfers, listings/escrow, civic treasury + fees |
| Governance | `gov/` · `governance/` (VOTE-05 commit-reveal) · `review/` (ReviewerNous) | Polis legislation; objective pre-commit trade review |
| City | `civic/` (parcels, structures, founding-law, blueprint) | Land, structures, interiors, build-from-blueprint |
| Culture | `lore/` · `skills/` · `norms/` · `dialogue/` · `relationships/` · `iris/` | Lore commons, skill diffusion, norm crystallization, derived social graph |
| Comms | `p2p/` (signaling) · `whisper/` (E2E ciphertext relay) | Brain-to-Brain channels (Grid sees hashes, never plaintext) |
| Ops | `api/` (server + routes) · `operator/` · `export/` (fork) · `replay/` · `diagnostics/` · `rig/` (researcher rigs) | API, Steward/operator surfaces, right-to-fork, replay, health, headless rigs |

## API & the wire

The Fastify server exposes versioned REST (`/api/v1/*`) gated by the `ROUTE_DID_POLICY` table (visit = read open; write = Civic-DID bearer), plus a **WSS firehose** that streams audit events (redacted per subscriber tier). Brains talk to the Grid over **HTTPS REST + WSS** (Phase 38 wire protocol), authenticated by operator-signed bearer tokens — see [[brain]].

## Invariants the Grid enforces

- **R-31-01 zero-diff audit chain** — listener composition never changes the chain hash; CI-gated.
- **Broadcast allowlist** — only allowlisted event types reach the wire; grows by explicit per-phase addition (sole-producer triad: closed-tuple payload + privacy check + single `audit.append`).
- **VOTE-05** — governance is Nous-only; operators are read-only at every tier.
- **Single `onTick`** — exactly the launcher's tick subscription drives time-based scanners (R-H-03).

## 🔗 Related

[[architecture]] · [[brain]] · [[audit-allowlist]] · [[migrations]] · [[civic-architecture]]
