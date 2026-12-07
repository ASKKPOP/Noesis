#!/usr/bin/env node
/**
 * scripts/smoke/ecosystem-signin.mjs — proves on a live host that the sign-in verifiers refuse forged
 * proofs (D-PQC-10, post-quantum plan P4: Google / Apple / Ethereum verifiers accept only an explicit
 * algorithm set). Run it right after a deploy:
 *
 *   node scripts/smoke/ecosystem-signin.mjs --base https://noesiis.com --api https://api.noesiis.com
 *
 *   --base  the dashboard (Auth.js: GET /api/auth/providers must list google and apple)
 *   --api   the Grid (default: --base)
 *   --no-google-jwks   do not fetch Google's public keys (forged tokens then carry no Google kid)
 *
 * What it sends, all forged, never a real credential:
 *   - to POST <api>/portal/auth/oauth/google: Google ID tokens with alg `none`; HS256 keyed with Google's
 *     own public key (alg confusion); an unknown alg; PS256, ES256, RS256 and ML-DSA-44 tokens signed by
 *     (or claiming) a key that is not Google's, under Google's real kid; an expired RS256 token.
 *     Each must get the verifier's refusal: 401 {"error":"invalid_google_token"} and no session cookie.
 *   - to POST <api>/api/v1/portal/auth/verify (Sign-In with Ethereum): a fresh nonce's message with a
 *     66-byte signature (no Ethereum form). Must get 401 {"error":"invalid_signature"}.
 *   - to POST <api>/api/v1/portal/account/link, anonymous, the same signature. Must get
 *     401 {"error":"portal_session_required"} (the route needs a Nous session before any signature check).
 *
 * A refused attempt writes nothing on the Grid (no row, no audit event: every refusal returns before the
 * registry or the audit chain is touched); the SIWE nonce it takes lives in memory and is consumed.
 *
 * Exit: 0 every check passed; 1 a check failed (a forged proof ACCEPTED — 2xx or a session cookie — or a
 * provider missing); 2 nothing failed but some check could not be judged (503 unconfigured, 429, network
 * error, another refusal shape): an answer that is not the verifier's own refusal never counts as a pass.
 * Properties P-SIGNINCHECK-01…03 (verification/PROPERTIES.md); tests grid/test/scripts/ecosystem-signin-smoke.property.test.ts.
 *
 * Needs only Node (>= 20: fetch, Headers.getSetCookie). No dependencies, no secrets.
 */
import { generateKeyPairSync, sign as nodeSign, createHmac, createPublicKey, randomBytes } from 'node:crypto';

export const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
export const GOOGLE_ROUTE = '/portal/auth/oauth/google';
export const SIWE_NONCE_ROUTE = '/api/v1/portal/auth/nonce';
export const SIWE_ROUTE = '/api/v1/portal/auth/verify';
export const LINK_ROUTE = '/api/v1/portal/account/link';
export const PROVIDERS_ROUTE = '/api/auth/providers';

/** The refusal each route answers when its verifier says no. */
export const REFUSAL = {
    google: { status: 401, error: 'invalid_google_token' },
    siwe: { status: 401, error: 'invalid_signature' },
    link: { status: 401, error: 'portal_session_required' },
};

/** A cookie that would carry a session: the Grid's Portal cookie, or any name that looks like one. */
export function isSessionCookie(name) {
    return name === 'noesis_portal_token' || /session|token|auth/i.test(name);
}

/**
 * P-SIGNINCHECK-01/02: judge one refused-proof check.
 * obs = { status: number | null (null: no answer), error: string | null (body.error), cookies: string[] }
 * Accepted (2xx, or any session cookie set) is a fail; exactly the expected refusal with no session
 * cookie is a pass; anything else (503, 429, 404, 5xx, a redirect, another error, no answer) proves
 * nothing about the verifier and is inconclusive.
 */
export function judgeRefusal(obs, expect) {
    const cookie = (obs.cookies ?? []).find(isSessionCookie);
    if (obs.status !== null && obs.status >= 200 && obs.status < 300) {
        return { outcome: 'fail', note: `ACCEPTED: HTTP ${obs.status}${cookie ? `, set ${cookie}` : ''}` };
    }
    if (cookie !== undefined) return { outcome: 'fail', note: `ACCEPTED: set session cookie ${cookie} (HTTP ${obs.status})` };
    if (obs.status === expect.status && obs.error === expect.error) {
        return { outcome: 'pass', note: `refused: ${obs.status} ${obs.error}` };
    }
    if (obs.status === null) return { outcome: 'inconclusive', note: `no answer${obs.error ? `: ${obs.error}` : ''}` };
    return { outcome: 'inconclusive', note: `got ${obs.status} ${obs.error ?? '(no error field)'}, expected ${expect.status} ${expect.error}` };
}

/** P-SIGNINCHECK-03: the providers list passes only when it names both google and apple. */
export function judgeProviders(obs) {
    if (obs.status !== 200 || obs.providers === null || typeof obs.providers !== 'object') {
        return { outcome: 'inconclusive', note: `no provider list (HTTP ${obs.status ?? 'none'})` };
    }
    const missing = ['google', 'apple'].filter((id) => obs.providers[id]?.id !== id);
    if (missing.length > 0) return { outcome: 'fail', note: `missing: ${missing.join(', ')}` };
    return { outcome: 'pass', note: 'google, apple' };
}

/** The run's exit code: 1 when any check failed, else 2 when any was not judged (or none ran), else 0. */
export function verdict(results) {
    if (results.some((r) => r.outcome === 'fail')) return 1;
    if (results.length === 0 || results.some((r) => r.outcome !== 'pass')) return 2;
    return 0;
}

// ── Forged tokens ─────────────────────────────────────────────────────────────────────────────

export const b64url = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');

/** Claims shaped like a Google ID token for a client that is not ours. */
export function googleLikeClaims(nowSec, { expired = false } = {}) {
    return {
        iss: 'https://accounts.google.com',
        aud: 'signin-check.invalid.apps.googleusercontent.com',
        sub: '000000000000000000000',
        email: 'signin-check@invalid.example',
        email_verified: true,
        iat: expired ? nowSec - 7200 : nowSec,
        exp: expired ? nowSec - 3600 : nowSec + 600,
    };
}

/** The forger's own keys: an RSA and a P-256 private key that are not Google's, and a spare public key. */
export function forgeryKeys() {
    return {
        rsa: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey,
        ec: generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey,
        spare: generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'pem' }),
    };
}

/**
 * The forged Google ID tokens. `googleKey` = { kid, pem } of a key from Google's JWKS (the public key
 * the HS256 token is keyed with, and the kid the signed tokens claim), or null.
 */
export function forgeGoogleTokens(nowSec, googleKey = null, keys = forgeryKeys()) {
    const kid = googleKey ? { kid: googleKey.kid } : {};
    const claims = googleLikeClaims(nowSec);
    const jws = (header, signer) => {
        const input = `${b64url(header)}.${b64url(claims)}`;
        return `${input}.${signer(Buffer.from(input)).toString('base64url')}`;
    };
    const { rsa, ec } = keys;
    const hmacKey = googleKey?.pem ?? keys.spare;
    const expiredClaims = googleLikeClaims(nowSec, { expired: true });
    const expiredInput = `${b64url({ alg: 'RS256', typ: 'JWT', ...kid })}.${b64url(expiredClaims)}`;
    return [
        { id: 'alg-none', label: 'alg none, no signature', token: `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url(claims)}.` },
        { id: 'alg-hs256-pubkey', label: `HS256 keyed with ${googleKey ? "Google's" : 'a'} public key`,
            token: jws({ alg: 'HS256', typ: 'JWT', ...kid }, (m) => createHmac('sha256', hmacKey).update(m).digest()) },
        { id: 'alg-unknown', label: 'unknown alg XS999', token: jws({ alg: 'XS999', typ: 'JWT', ...kid }, () => randomBytes(64)) },
        { id: 'ps256-foreign', label: 'PS256, not in the set, foreign key',
            token: jws({ alg: 'PS256', typ: 'JWT', ...kid }, (m) => nodeSign('sha256', m, { key: rsa, padding: 6, saltLength: 32 })) },
        { id: 'es256-foreign', label: 'ES256 signed by a foreign key',
            token: jws({ alg: 'ES256', typ: 'JWT', ...kid }, (m) => nodeSign('sha256', m, { key: ec, dsaEncoding: 'ieee-p1363' })) },
        { id: 'rs256-foreign', label: 'RS256 signed by a foreign key', token: jws({ alg: 'RS256', typ: 'JWT', ...kid }, (m) => nodeSign('sha256', m, rsa)) },
        { id: 'mldsa44-no-key', label: 'ML-DSA-44 (in the set), no such Google key', token: jws({ alg: 'ML-DSA-44', typ: 'JWT', ...kid }, () => randomBytes(2420)) },
        { id: 'rs256-expired', label: 'RS256 expired an hour ago, foreign key',
            token: `${expiredInput}.${nodeSign('sha256', Buffer.from(expiredInput), rsa).toString('base64url')}` },
    ];
}

/** A SIWE message for `domain`/`origin` with `nonce`; the address has no letters, so it is its own EIP-55 form. */
export function siweMessageFor(domain, origin, nonce, now = new Date()) {
    return {
        domain,
        address: '0x0000000000000000000000000000000000000001',
        statement: 'Sign-in check (D-PQC-10): this message carries a malformed signature on purpose.',
        uri: origin,
        version: '1',
        chainId: 1,
        nonce,
        issuedAt: now.toISOString(),
    };
}

/** 66 bytes: neither the 65-byte r‖s‖v form nor the 64-byte EIP-2098 form. */
export const MALFORMED_ETH_SIGNATURE = `0x${'ab'.repeat(66)}`;

// ── Talking to the host ───────────────────────────────────────────────────────────────────────

/** One request, as an observation. Never follows a redirect (a redirect is not a refusal). */
export async function observe(fetchImpl, url, init = {}) {
    try {
        const res = await fetchImpl(url, { redirect: 'manual', ...init });
        const text = await res.text();
        let body = null;
        try { body = JSON.parse(text); } catch { /* not JSON: body stays null */ }
        const cookies = (res.headers.getSetCookie?.() ?? []).map((c) => c.split('=')[0].trim());
        const error = body && typeof body === 'object' && typeof body.error === 'string' ? body.error : null;
        return { status: res.status, error, cookies, body };
    } catch (e) {
        return { status: null, error: String(e?.cause?.code ?? e?.message ?? e), cookies: [], body: null };
    }
}

const postJson = (body) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

/** Google's first RSA key as { kid, pem }, or null when it cannot be fetched. */
export async function fetchGoogleKey(fetchImpl, url = GOOGLE_JWKS_URL) {
    try {
        const res = await fetchImpl(url);
        const jwk = ((await res.json()).keys ?? []).find((k) => k.kty === 'RSA' && typeof k.kid === 'string');
        if (!jwk) return null;
        return { kid: jwk.kid, pem: createPublicKey({ key: jwk, format: 'jwk' }).export({ type: 'spki', format: 'pem' }) };
    } catch {
        return null;
    }
}

/** Every check against `base` (dashboard) and `api` (Grid). Returns [{ id, label, outcome, note }]. */
export async function runChecks({ base, api = base, fetchImpl = fetch, googleKey = null, keys = forgeryKeys(), nowSec = Math.floor(Date.now() / 1000), pauseMs = 250 }) {
    const pause = () => new Promise((r) => setTimeout(r, pauseMs));
    const results = [];
    const push = (id, label, judged) => results.push({ id, label, ...judged });

    for (const t of forgeGoogleTokens(nowSec, googleKey, keys)) {
        push(`google:${t.id}`, t.label, judgeRefusal(await observe(fetchImpl, `${api}${GOOGLE_ROUTE}`, postJson({ id_token: t.token })), REFUSAL.google));
        await pause();
    }

    const nonceObs = await observe(fetchImpl, `${api}${SIWE_NONCE_ROUTE}`);
    const nonce = typeof nonceObs.body?.nonce === 'string' ? nonceObs.body.nonce : null;
    if (nonce === null) {
        push('siwe:malformed-length', '66-byte signature', { outcome: 'inconclusive', note: `no nonce (HTTP ${nonceObs.status ?? 'none'})` });
    } else {
        const origin = new URL(base).origin;
        const message = siweMessageFor(new URL(base).host, origin, nonce);
        push('siwe:malformed-length', '66-byte signature',
            judgeRefusal(await observe(fetchImpl, `${api}${SIWE_ROUTE}`, postJson({ message, signature: MALFORMED_ETH_SIGNATURE })), REFUSAL.siwe));
    }
    await pause();

    push('link:malformed-length', '66-byte signature, no session',
        judgeRefusal(await observe(fetchImpl, `${api}${LINK_ROUTE}`, postJson({ nous_account: '0x0000000000000000000000000000000000000001', signature: MALFORMED_ETH_SIGNATURE })), REFUSAL.link));

    const prov = await observe(fetchImpl, `${base}${PROVIDERS_ROUTE}`);
    push('dashboard:providers', 'Auth.js lists google + apple', judgeProviders({ status: prov.status, providers: prov.body }));
    return results;
}

export function formatTable(results) {
    const w = Math.max(...results.map((r) => r.id.length), 5);
    const lw = Math.max(...results.map((r) => r.label.length), 5);
    const lines = [`${'check'.padEnd(w)}  ${'what'.padEnd(lw)}  result        detail`];
    for (const r of results) lines.push(`${r.id.padEnd(w)}  ${r.label.padEnd(lw)}  ${r.outcome.toUpperCase().padEnd(12)}  ${r.note}`);
    return lines.join('\n');
}

export function parseArgs(argv) {
    const opts = { base: null, api: null, googleJwks: true };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--base') opts.base = argv[++i];
        else if (a === '--api') opts.api = argv[++i];
        else if (a === '--no-google-jwks') opts.googleJwks = false;
        else throw new Error(`unknown argument ${a}`);
    }
    if (!opts.base) throw new Error('usage: scripts/smoke/ecosystem-signin.mjs --base <dashboard url> [--api <grid url>] [--no-google-jwks]');
    opts.base = opts.base.replace(/\/+$/, '');
    opts.api = (opts.api ?? opts.base).replace(/\/+$/, '');
    return opts;
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
    let opts;
    try { opts = parseArgs(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(2); }
    const googleKey = opts.googleJwks ? await fetchGoogleKey(fetch) : null;
    console.log(`[ecosystem-signin] base=${opts.base} api=${opts.api} google kid=${googleKey?.kid ?? '(none)'} at ${new Date().toISOString()}`);
    const results = await runChecks({ base: opts.base, api: opts.api, googleKey });
    console.log(formatTable(results));
    const code = verdict(results);
    console.log(`[ecosystem-signin] ${['OK — every forged proof refused, providers listed', 'FAIL — a check failed (see above)', 'INCONCLUSIVE — a check could not be judged (see above)'][code]}`);
    process.exit(code);
}
