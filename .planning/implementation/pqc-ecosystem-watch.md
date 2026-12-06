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
