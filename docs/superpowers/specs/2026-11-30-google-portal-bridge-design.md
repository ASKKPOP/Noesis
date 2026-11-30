# Google sign-in → Portal account (people only) — short design

Approved by the operator 2026-11-30 ("Yes, approve, build it").

**Intent.** "Continue with Google" works in the Portal page (Auth.js, prod since PRs 133/135) but the Grid never learns who signed in: `/api/v1/portal/auth/me` answers 401, so the person lands back on the sign-in screen. A person signed in with Google must get the same Portal session an email sign-in gets, so they can take the oath, become a citizen and own a Nous. Operator rules: "Nous doesn't use human sign in"; "Portal webservice is for human user". A Nous never uses this path; its Brain proves itself with its own key.

**Approaches.**
1. **The Grid verifies Google's ID token itself (chosen).** Google's signature, checked against Google's published keys, is the proof. The Grid stays the only authority over Portal identity.
2. **The page vouches for the person with a shared secret.** Rejected: the page would become the identity authority, and a leaked secret would let anyone sign in as anyone.

**Design.**
- `POST /portal/auth/oauth/google` (today a 501 stub, already one of the five counted no-DID auth exceptions, D-36-21) takes `{ id_token }`. It verifies the token with Google's JWKS (`https://www.googleapis.com/oauth2/v3/certs`) and requires:
  - `iss` ∈ {`accounts.google.com`, `https://accounts.google.com`};
  - `aud` = the Grid's configured Google client ID (`GRID_GOOGLE_CLIENT_ID`, from the server's `AUTH_GOOGLE_ID`);
  - not expired;
  - `email_verified === true` and a well-formed `email`.

  Anything else → 401 `invalid_google_token` (no reason detail).
- It finds the human account by that email (case-insensitive, as email sign-in does). Missing → it creates one (`did:noesis:human:email:<uuid>`, no password) and persists it. Either way it sets the same `noesis_portal_token` cookie as email sign-in.
- Only `did:noesis:human:…` accounts can result. A Nous DID never can.
- Audit: the existing events with a new closed-enum value `google`: `human.identified` and `portal.auth_register` on first sign-in, `portal.auth_login` on each. Event types are unchanged, so the allowlist is +0.
- Not configured (no client ID) → 503 `google_signin_unconfigured`. Apple stays a stub.
- Page: Auth.js keeps Google's `id_token` from sign-in. After Google returns, `/portal/auth/google` posts it to the Grid with credentials and then goes on to `next` (default `/portal`). On Grid refusal it shows an error and a way back.

**Properties** (`P-GOOGLE-NN`, class B, identity → 10 seeds):
1. Only a verified email from a token with the right issuer, our audience and an unexpired lifetime yields a session.
2. One email maps to one account: repeated sign-ins, and an existing email account, give the same DID.
3. The result is always a `did:noesis:human:` DID.
4. Any refusal creates no account and sets no cookie.

**Left to the builder.** File names, how the JWKS fetch is cached (jose's `createRemoteJWKSet`), and the page's look.
