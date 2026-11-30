# Google sign-in → Portal account Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person who signs in with Google gets a Grid Portal session. The Grid verifies Google's ID token, then links the existing account with that verified email or creates one.

**Architecture:** There is a pure decision function `judgeGoogleClaims(claims, cfg, nowSec)` (testable, modelled in Lean/TLA+) and a thin route that does three things: verify the JWT signature via jose's remote JWKS, call the judge, and find or create the human. The dashboard keeps the `id_token` in its Auth.js token and posts it from a small page.

**Tech Stack:** Fastify + jose 6 (grid), Next 15 + Auth.js v5 (dashboard), vitest + fast-check, Lean 4, TLA+.

**Spec:** `docs/superpowers/specs/2026-11-30-google-portal-bridge-design.md`

## Global Constraints

- Route path is `POST /portal/auth/oauth/google`. Do not add a route: `scripts/check-no-did-exception-count.mjs` must still count 5.
- Accepted `iss` values are `accounts.google.com` and `https://accounts.google.com`. `aud` must equal `process.env.GRID_GOOGLE_CLIENT_ID`. `email_verified` must be boolean `true`.
- Refusal → 401 `{error:'invalid_google_token'}`. Missing client ID → 503 `{error:'google_signin_unconfigured'}`. Missing registry → 503 `human_registry_unavailable`.
- The new audit enum value is exactly `'google'`. Event types are unchanged and the allowlist stays +0.
- The cookie is identical to email sign-in: `noesis_portal_token`, httpOnly, sameSite strict, `COOKIE_SECURE`, path `/`, 24 h, the same ES256 JWT claims.
- Never log the token or the email; audit stores only `sha256(email.toLowerCase().trim())`.
- Property tests: ≥1,000 cases, 10 seeds, seed printed.

## Review Focus

1. An email with uppercase letters from Google must link to the existing lowercase account, not create a second one. That is Task 2's test `links existing account case-insensitively`.
2. A token whose `aud` is an array containing our ID must be accepted, and an array without it refused. Task 1: `aud array`.
3. `email_verified` given as the string `"true"` must be refused, because only boolean true counts. Task 1.
4. A token for a valid account whose JWKS signature fails must not create an account. Task 2: `bad signature creates nothing`.
5. A page refresh after sign-in, with the id_token already used, must still just post again. Google ID tokens are reusable until they expire and the Grid is idempotent per email, so the page needs no special case. Task 2's idempotence test covers it.

---

### Task 1: The judge (pure) and its proofs

**Files:**
- Create: `grid/src/api/portal/google-signin.ts`
- Test: `grid/test/portal/google-signin.property.test.ts`
- Create: `verification/lean/Verification/GoogleSignin.lean`, imported in `verification/lean/Verification.lean`
- Create: `verification/tla/GoogleSignin.tla` and `GoogleSignin.cfg`
- Modify: `verification/PROPERTIES.md` (rows P-GOOGLE-01…04)

**Interfaces:**
- Produces: `export type GoogleVerdict = { ok: true; email: string } | { ok: false }`.
- Produces: `export function judgeGoogleClaims(claims: Record<string, unknown>, cfg: { clientId: string }, nowSec: number): GoogleVerdict`. The returned email is lowercased and trimmed.
- Produces: `export const GOOGLE_ISSUERS = ['accounts.google.com', 'https://accounts.google.com'] as const`.

- [ ] Property tests:
  - P-GOOGLE-01: generated claims are ok iff iss ∈ GOOGLE_ISSUERS, aud equals the client ID or is an array containing it, `exp > nowSec` (a number), `email_verified === true`, and the email matches `/^[^\s@]+@[^\s@]+\.[^\s@]+$/`.
  - Explicit cases: `email_verified: "true"` is refused; aud given as an array works both ways.
- [ ] Implement, run with 10 seeds, break once (accept `"true"`) and confirm a failure, then revert.
- [ ] Lean: model the verdict as a conjunction of the five checks. Theorems `ok_imp_verified`, `ok_imp_aud`, `ok_imp_unexpired`, `any_fail_refuses`. `lake build` twice. Break once.
- [ ] TLA+: the state is accounts (a set of emails→DIDs) and a cookie flag. Actions are SignIn(token) with token ∈ {good(e), bad}. Invariants P-GOOGLE-02 (one DID per email) and P-GOOGLE-04 (bad tokens change nothing). TLC twice; break once.
- [ ] Commit.

### Task 2: The route

**Files:**
- Modify: `grid/src/api/portal/oauth-stub.ts` → keep the Apple stub; Google moves to `google-signin.ts` and its `registerGoogleSignInRoute(app, services)`.
- Modify: `grid/src/api/portal/auth.ts` (export a small `issuePortalSession(reply, human, gridName)` used by the email, SIWE and Google paths, without changing their output).
- Modify: the three audit enums (`append-human-identified.ts`, `append-portal-auth-login.ts`, `append-portal-auth-register.ts`): add `'google'`.
- Modify: `docker-compose.aws.yml` grid env `GRID_GOOGLE_CLIENT_ID: ${AUTH_GOOGLE_ID:-}`.
- Test: `grid/test/portal/google-signin.route.test.ts`.

**Interfaces:**
- Consumes: `judgeGoogleClaims`.
- Consumes: `issuePortalSession(reply: FastifyReply, human: HumanRecord, gridName: string): Promise<void>`.
- The route takes an injectable verifier, `services.googleTokenVerifier?: (idToken: string) => Promise<Record<string, unknown>>`. It defaults to jose `jwtVerify(token, createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs')))`, with the verifier's audience and issuer options unset; the judge checks those.

- [ ] Tests with a fake verifier:
  - new email → 200, a `did:noesis:human:email:` DID, `is_new: true`, cookie set, `human.identified` / `portal.auth_register` / `portal.auth_login` events with method `google`;
  - same email again → same DID, `is_new: false`, only `portal.auth_login`;
  - `links existing account case-insensitively` (`Info@AskKpop.com` → existing `info@askkpop.com` DID);
  - `bad signature creates nothing` (verifier throws → 401, registry size unchanged, no Set-Cookie);
  - judge refusal → 401;
  - no client ID → 503;
  - missing body → 401.
- [ ] Stateful property test, ≥1,000 cases × 10 seeds: random sequences of good and bad sign-ins over a small email pool. Invariants: accounts = distinct verified emails seen; every DID matches `^did:noesis:human:`.
- [ ] Run the full grid suite once, plus `node scripts/check-no-did-exception-count.mjs` and `node scripts/check-route-classes.mjs`.
- [ ] Commit.

### Task 3: The page

**Files:**
- Modify: `dashboard/src/auth.ts`. In the `jwt` callback, keep `account.id_token` on first sign-in. In the `session` callback, expose `session.idToken`. Add type augmentation.
- Modify: `dashboard/src/app/portal/auth/page.tsx`. `handleSocial('google')` uses `callbackUrl: '/portal/auth/google?next=<next>'`.
- Create: `dashboard/src/app/portal/auth/google/page.tsx`. A client page: `useSession()`; when there is an idToken, `fetch(`${GRID_ORIGIN}/portal/auth/oauth/google`, {method:'POST', credentials:'include', body: JSON{id_token}})`; on 200, `router.replace(next || '/portal')`; on failure, show "Google sign-in could not be completed" plus a link back to `/portal/auth`.
- Test: `dashboard/src/app/portal/auth/google/page.test.tsx` covers posting the token, redirecting on 200, and the error on 401.

- [ ] Tests, implement, `npx vitest run` for that file, `tsc` clean for the changed files.
- [ ] Commit.

### Task 4: Ship

- [ ] PR (Class B, V-11 table) → CI green → merge.
- [ ] Announce on the session stack. Deploy grid (rebuild) and dashboard (rebuild), then reload nginx.
- [ ] Prod checks, twice:
  - a garbage token → 401;
  - `/api/auth/providers` → Google present;
  - the operator signs in with Google as info@askkpop.com, and `/api/v1/portal/auth/me` → 200 with the **existing** DID `did:noesis:human:email:d01161f2-…`.
- [ ] Update wiki (`wiki/2-concepts/city/portal.md`, sign-in) and memory.
