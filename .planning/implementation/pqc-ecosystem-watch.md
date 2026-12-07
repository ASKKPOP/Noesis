# Post-quantum ecosystem watch (D-PQC-10, plan P4)

Operator, 2026-12-06: "Start P4". Some of our cryptography is chosen by others: Ethereum, Amazon's
certificates, OpenSSH, WebRTC, Google, Apple. We cannot move those alone. Three rules carry us until
each one ships a post-quantum option:

1. **Keep a sign-in path that needs no wallet.** Email, Google and Apple sign-in stay; Ethereum sign-in is
   never the only way in.
2. **Verifiers accept a set of algorithms, never one.** Every verifier of an ecosystem token or signature
   takes its algorithms from one list: `grid/src/crypto/ecosystem.ts` (Grid) and
   `dashboard/src/lib/ecosystem-algorithms.ts` (dashboard). `none`, HMAC and unknown algorithms are refused
   before any key is used. Gate: `node scripts/check-algorithm-sets.mjs`. Properties P-ALGSET-01…04.
3. **Adopt each option the month it ships**, using the table below: what it is today, what to adopt, what
   tells us it is time, and where it plugs in.

## The dependencies

| Dependency | Today | Adopt | Trigger | Where it plugs in |
|---|---|---|---|---|
| **Ethereum / EVM** — Sign-In with Ethereum, the DID → wallet link, ERC-4337 accounts (`NousAccount`), escrow / land / treasury signatures (not deployed) | secp256k1 ECDSA (EIP-191 messages; 65-byte and 64-byte EIP-2098 signatures) | A post-quantum signature the EVM verifies (a precompile or an account-abstraction scheme with a wallet that signs it) | An Ethereum hard fork ships a post-quantum verification precompile, or a mainstream wallet signs user ops with one | Grid: a new member of `ECOSYSTEM_ALGS['ethereum-message']` plus a branch in `crypto/ethereum.ts`. Contracts: `NousAccount.validateUserOp` (the `D-PQC-10` NatSpec note there) — a scheme byte in `userOp.signature` and a set of accepted schemes. Until then a wallet's key is as strong as secp256k1. |
| **WebPKI certificates** (AWS ACM on the ALB, `noesiis.com`, `api.noesiis.com`) | RSA-2048 certificate (Amazon RSA 2048 M01/M04); key exchange already X25519MLKEM768 for clients that offer it | A post-quantum (ML-DSA) or hybrid certificate | ACM issues one and current Chrome, Safari and Firefox accept it | ACM certificate on the ALB listener (console / infra). Nothing in our code: the ALB terminates TLS (`docker/nginx.noesiis.conf.template`). |
| **OpenSSH authentication** (deploys, backups, session messages, crew uploads) | RSA-2048 deploy key, `ssh-ed25519` host key; key exchange can already be `mlkem768x25519-sha256` | A post-quantum or hybrid SSH key type | A released OpenSSH on both our Macs and the host supports one | The operator's keys and the host's `sshd`; `deploy.sh`, `scripts/session-msg.sh`. Rotate keys; no code change. |
| **aiortc DTLS** (Brain ↔ Brain WebRTC media and data) | DTLS 1.2 ECDHE with self-signed certificate fingerprints (aiortc 1.14) | DTLS 1.3 with a hybrid ML-KEM group | aiortc (or the libwebrtc it follows) negotiates an ML-KEM group | `brain/pyproject.toml` (bump aiortc), `brain/src/noesis_brain/wire/p2p.py`. The signaling around it is ours and moves in P3 (D-PQC-09). |
| **coturn TURN** (relay for WebRTC) | Long-term credentials with an HMAC-SHA1 shared secret (symmetric, not broken by a quantum computer) | Nothing for the secret; follow DTLS above for the media | — | `docker-compose.aws.yml` (`coturn`, behind its own NLB), `grid/src/p2p/turn-credentials.ts` (served by `GET /api/v1/p2p/turn-credentials`). |
| **Google ID tokens** (Grid Google sign-in; dashboard Google provider) | RS256 from Google's JWKS | ML-DSA (already in the set: ML-DSA-44/65/87) | Google publishes an ML-DSA key in its JWKS / metadata | Grid: `ECOSYSTEM_ALGS['google-id-token']` in `grid/src/crypto/ecosystem.ts`. Dashboard: `ID_TOKEN_ALGS.google`. Already accepted: no code change when Google moves, unless it picks an algorithm outside the set. |
| **Apple ID tokens** (dashboard Apple provider) | RS256 from Apple's JWKS; our client secret to Apple is an ES256 JWT Apple requires | ML-DSA (already in the set) for tokens; whatever Apple requires for the client secret | Apple publishes a new key type, or changes the client-secret algorithm | `ID_TOKEN_ALGS.apple` in `dashboard/src/lib/ecosystem-algorithms.ts`; `AUTH_APPLE_SECRET` (made outside the code). |
| **Apple code signing** (Nous.app; the Brain binary inside it) | Ad-hoc or local-identity `codesign` today (`apps/nous-mac/build.sh`); Apple Developer ID (RSA / ECDSA) when distributed | Whatever post-quantum signature Apple's code signing and notarization adopt | Xcode / `codesign` offers it | `apps/nous-mac/build.sh`, `.github/workflows/nous-app-release.yml`. The Brain release itself is signed with our own Ed25519 key (`BrainRelease.swift`), which is ours to move (plan P2). |

What the sets do **not** do: the dashboard never checks an ID token's signature in the code flow (Auth.js
receives it over TLS straight from the provider; only its `alg` is checked against the set), and the Brain
and the Nous.app verify no ecosystem token at all (the Nous.app only reads a Google token's claims).

## The inventory, each quarter

`scripts/pqc-inventory.mjs` lists every use of cryptography in the repository, one row per file and
algorithm family, classed `own` (ours, quantum-vulnerable), `eco` (an ecosystem's), `hyb` (hybrid or
post-quantum) or `safe` (hashes, symmetric). The reviewed baseline is
`.planning/implementation/pqc-inventory.tsv` (`own`, `eco`, `hyb` rows only).

```bash
node scripts/pqc-inventory.mjs            # the table and the counts
node scripts/pqc-inventory.mjs --check    # CI: fails on a new own/eco row or an unclassified one
node scripts/pqc-inventory.mjs --write    # after review: rewrite the baseline, commit it with the change
```

CI runs `--check` on every push (`rig-invariants.yml`), so a new quantum-vulnerable use cannot land
without someone reviewing it and updating the baseline in the same PR.

**Re-run it by hand each quarter** — 2027-03, 2027-06, 2027-09, 2027-12 — and go through this page's
table: has any trigger fired? Note the date and the answer here. No cron or scheduled job does this.

| Quarter | Rows (own · eco · hyb · safe) | Trigger fired? | By |
|---|---|---|---|
| 2026-12-06 (P4) | 33 · 32 · 14 · 189 | none | P4 build |

## Proving P4 on production

`scripts/smoke/ecosystem-signin.mjs` sends forged sign-in proofs to a live host and checks that each one
is refused. It needs only Node, holds no secret and sends no real credential. Run it right after the P4
deploy, and again after any deploy that touches sign-in:

```bash
node scripts/smoke/ecosystem-signin.mjs --base https://noesiis.com --api https://api.noesiis.com
```

| Check | Sent | Pass |
|---|---|---|
| `google:*` (8) | `POST /portal/auth/oauth/google` with Google-shaped ID tokens: alg `none`; HS256 keyed with Google's own public key; unknown alg `XS999`; PS256, ES256 and RS256 signed by a key that is not Google's; ML-DSA-44 (in the set, but Google has no such key); RS256 expired an hour ago. Each signed token carries a real Google `kid`, so it reaches the signature check. | `401 invalid_google_token`, no session cookie |
| `siwe:malformed-length` | Sign-In with Ethereum: a fresh nonce's message with a 66-byte signature | `401 invalid_signature` |
| `link:malformed-length` | The account link, anonymous, same signature | `401 portal_session_required`. The route needs a Nous session before it checks any signature, so this check covers only the gate in front of it. The set check itself is covered by `grid/test/crypto/algorithm-sets.property.test.ts`. |
| `dashboard:providers` | `GET /api/auth/providers` on the dashboard | lists `google` and `apple` |

Exit 0 means every check passed. Exit 1 means a check failed: a forged proof was **accepted** (a 2xx answer
or a session cookie), or a provider is missing. Exit 2 means nothing failed but a check could not be judged:
a 503 (`google_signin_unconfigured`), a 429, no answer, or another refusal. Such an answer never counts as a
pass, because the request never reached the verifier. Properties P-SIGNINCHECK-01…03.

A refused attempt writes nothing on the Grid. Every refusal returns before the human registry or the audit
chain is touched. The SIWE nonce it takes is held in memory and consumed. The script sends 11 requests
250 ms apart. Note that the Grid has no `trustProxy`, so its 120-per-minute "per IP" limit counts every
request behind nginx together. Do not run the script in a loop.

**Baseline before the P4 deploy** (2026-12-06, two runs at 23:13 and 23:21 UTC, `noesiis.com` /
`api.noesiis.com`, Google kid `943a3a5d…`): all 11 checks passed both times, exit 0.

**What changes after the deploy.** Nothing in this table. Before P4, jose already refused every one of
these tokens with the same `401 invalid_google_token`. It never verifies `none`, and Google's key set has no
key for HS256, ES256, PS256 or ML-DSA. SIWE refused a 66-byte signature through ethers before P4 too. The
test `the pre-P4 verifier … gives the same table` shows this against the real route. What P4 changes
cannot be seen from outside: the algorithm is refused before any key is looked up, the Grid fails to start
on a malformed set, and an ML-DSA token from Google will be accepted once Google publishes such a key. So
after the deploy this script proves that sign-in still refuses every forged proof and is still configured. It
does not prove that P4 is live. To prove P4 is live, compare the deployed image's commit with `main`.

**The human step (the operator, after the deploy).** The script cannot sign in. In a private window:

1. Open https://noesiis.com/portal/auth and click **Continue with Google**. Pick your account.
   Expected: you land on `/portal`, signed in. In DevTools → Network,
   `POST https://api.noesiis.com/portal/auth/oauth/google` answers 200 (201 the first time) and sets
   `noesis_portal_token`. A failure shows as `/portal/auth?error=…`. If the dashboard log
   (`docker logs noesis-dashboard`) says `unexpected JWT "alg" header parameter`, Google signed with an
   algorithm outside `ID_TOKEN_ALGS.google`.
2. Sign out, then click **Continue with Apple** and complete Apple's prompt. Expected: you land on
   `/portal` with the dashboard session. Apple is not wired to the Grid yet, so no Grid request follows.
   The `alg` error has the same meaning for `ID_TOKEN_ALGS.apple`.
