/**
 * P-GOOGLE-01 (verification/PROPERTIES.md): `judgeGoogleClaims` grants a session only for a token
 * from Google's issuer, for one of our client IDs (the website's or the Mac app's native client),
 * not expired, with a verified (boolean true) email.
 * Generated inputs, seed printed (FC_SEED / PBT_SEED; PBT_RUNS).
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { GOOGLE_ISSUERS, googleClientIds, judgeGoogleClaims } from '../../src/api/portal/google-signin.js';

const SEED_ENV = process.env.FC_SEED ?? process.env.PBT_SEED;
const SEED = SEED_ENV !== undefined ? Number(SEED_ENV) : Date.now() % 2147483647;
const RUNS = Number(process.env.PBT_RUNS ?? 1000);
console.log(`[google sign-in judge] seed=${SEED} runs=${RUNS}`);

const CLIENT = '650947093542-abc.apps.googleusercontent.com';
const NATIVE = '650947093542-mac.apps.googleusercontent.com';
const NOW = 1_800_000_000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const iss = fc.oneof(fc.constantFrom(...GOOGLE_ISSUERS), fc.constantFrom('https://evil.example', 'accounts.google.co', ''), fc.string());
const aud = fc.oneof(
    fc.constant(CLIENT),
    fc.constant(NATIVE),
    fc.constant('other-client'),
    fc.constant(''),
    fc.array(fc.constantFrom(CLIENT, NATIVE, 'other-client', 'x', ''), { maxLength: 3 }),
    fc.anything(),
);
const exp = fc.oneof(fc.integer({ min: NOW - 5000, max: NOW + 5000 }), fc.constant(NOW), fc.anything());
const verified = fc.oneof(fc.constant(true), fc.constant(false), fc.constant('true'), fc.anything());
const email = fc.oneof(fc.emailAddress(), fc.emailAddress().map((e) => ` ${e.toUpperCase()} `), fc.string(), fc.anything());

// The Grid's configured IDs: none, the website's, the website's and the app's, blanks among them.
const ids = fc.constantFrom<string[]>([], [''], [CLIENT], [NATIVE], [CLIENT, NATIVE], ['', NATIVE, '']);

function expected(c: Record<string, unknown>, ours: string[]): boolean {
    const a = c['aud'];
    const mine = (x: unknown): boolean => typeof x === 'string' && x !== '' && ours.includes(x);
    const audOk = typeof a === 'string' ? mine(a) : Array.isArray(a) && a.some(mine);
    const e = c['email'];
    return typeof c['iss'] === 'string' && (GOOGLE_ISSUERS as readonly string[]).includes(c['iss'] as string)
        && audOk
        && typeof c['exp'] === 'number' && Number.isFinite(c['exp']) && (c['exp'] as number) > NOW
        && c['email_verified'] === true
        && typeof e === 'string' && EMAIL_RE.test(e.trim().toLowerCase());
}

describe('P-GOOGLE-01 judgeGoogleClaims', () => {
    it('ok exactly when issuer, audience (one of our IDs), expiry, verified flag and email all hold', () => {
        fc.assert(fc.property(ids, iss, aud, exp, verified, email, (ours, i, a, x, v, e) => {
            const c: Record<string, unknown> = { iss: i, aud: a, exp: x, email_verified: v, email: e };
            const r = judgeGoogleClaims(c, { clientIds: ours }, NOW);
            expect(r.ok).toBe(expected(c, ours));
            if (r.ok) {
                expect(r.email).toBe((e as string).trim().toLowerCase());
                expect(EMAIL_RE.test(r.email)).toBe(true);
            }
        }), { seed: SEED, numRuns: RUNS });
    });

    it('no client ID configured → never ok', () => {
        fc.assert(fc.property(iss, aud, exp, verified, email, (i, a, x, v, e) => {
            for (const none of [[], [''], ['', '']]) {
                expect(judgeGoogleClaims({ iss: i, aud: a, exp: x, email_verified: v, email: e }, { clientIds: none }, NOW).ok).toBe(false);
            }
        }), { seed: SEED, numRuns: RUNS });
    });

    it('googleClientIds keeps every non-empty trimmed ID of the two settings, in order', () => {
        const part = fc.oneof(fc.constantFrom('', ' ', CLIENT, ` ${NATIVE} `, 'x'), fc.string());
        fc.assert(fc.property(fc.option(part, { nil: undefined }), fc.option(fc.array(part, { maxLength: 4 }).map((a) => a.join(',')), { nil: undefined }), (web, native) => {
            const got = googleClientIds(web, native);
            const want = [web ?? '', ...(native ?? '').split(',')].map((s) => s.trim()).filter((s) => s !== '');
            expect(got).toEqual(want);
            for (const id of got) expect(id).toBe(id.trim());
            expect(got.includes('')).toBe(false);
        }), { seed: SEED, numRuns: RUNS });
    });

    const good = { iss: 'https://accounts.google.com', aud: CLIENT, exp: NOW + 60, email_verified: true, email: 'info@askkpop.com' };
    it('explicit cases', () => {
        expect(judgeGoogleClaims(good, { clientIds: [CLIENT] }, NOW)).toEqual({ ok: true, email: 'info@askkpop.com' });
        expect(judgeGoogleClaims({ ...good, email_verified: 'true' }, { clientIds: [CLIENT] }, NOW).ok).toBe(false);
        expect(judgeGoogleClaims({ ...good, aud: [CLIENT, 'x'] }, { clientIds: [CLIENT] }, NOW).ok).toBe(true);
        expect(judgeGoogleClaims({ ...good, aud: ['x'] }, { clientIds: [CLIENT] }, NOW).ok).toBe(false);
        // The Mac app's native client: accepted only when the Grid lists it.
        expect(judgeGoogleClaims({ ...good, aud: NATIVE }, { clientIds: [CLIENT] }, NOW).ok).toBe(false);
        expect(judgeGoogleClaims({ ...good, aud: NATIVE }, { clientIds: [CLIENT, NATIVE] }, NOW).ok).toBe(true);
        expect(judgeGoogleClaims({ ...good, aud: '' }, { clientIds: ['', CLIENT] }, NOW).ok).toBe(false);
        expect(judgeGoogleClaims({ ...good, exp: NOW }, { clientIds: [CLIENT] }, NOW).ok).toBe(false);
        expect(judgeGoogleClaims({ ...good, email: ' Info@AskKpop.com ' }, { clientIds: [CLIENT] }, NOW)).toEqual({ ok: true, email: 'info@askkpop.com' });
    });
});
