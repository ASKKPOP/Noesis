/**
 * P-SYSGATE-01..05 (verification/PROPERTIES.md): the administration site's sign-in gate.
 * Generated inputs, seed printed (FC_SEED).
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { afterSignIn } from './auth-site';
import { gateFromWhoami, signInHref, systemHostRoute, systemHostServes } from './system-gate';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = 10_000;
console.log(`[system gate] seed=${SEED} runs=${RUNS}`);

const SYSTEM = 'system.noesiis.com';
const systemHost = fc.oneof(
    fc.constantFrom(SYSTEM, 'SYSTEM.noesiis.com', 'system.localhost', `${SYSTEM}:443`, 'system.localhost:3001'),
    fc.stringMatching(/^[a-z0-9.-]{1,20}$/).map((s) => `system.${s}`),
);
const otherHost = fc.oneof(
    fc.constantFrom('noesiis.com', 'portal.noesiis.com', 'api.noesiis.com', 'grid.noesiis.com', 'localhost:3001',
        'mysystem.noesiis.com', 'system.', 'system', ''),
    fc.string(),
).filter((h) => { const n = h.split(':')[0].toLowerCase(); return !(n.startsWith('system.') && n.length > 7); });
const anyHost = fc.oneof(systemHost, otherHost, fc.constant(null), fc.constant(undefined));

const seg = fc.oneof(
    fc.stringMatching(/^[a-z0-9_-]{1,10}$/),
    fc.constantFrom('system', 'portal', 'auth', 'api', '_next', 'static', 'favicon.ico', 'sw.js', 'x.json', '..', '.', '%2e', 'did:noesis:nous:a'),
    fc.string({ unit: 'grapheme', maxLength: 6 }).filter((s) => !s.includes('/')),
);
/** Paths around the gate's own prefixes, so both answers are common. */
const path = fc.oneof(
    fc.array(seg, { maxLength: 4 }).map((p) => `/${p.join('/')}`),
    fc.tuple(fc.constantFrom('/system', '/portal/auth', '/_next', '/api/auth', '/portal', '/console', '/apply', '/worldmap', '/systemx', '/system-map'),
        fc.array(seg, { maxLength: 3 })).map(([h, rest]) => [h, ...rest].join('/')),
);

const adminPath = fc.tuple(fc.constant('/system'), fc.array(seg, { maxLength: 4 })).map(([h, rest]) => [h, ...rest].join('/'));
const search = fc.oneof(fc.constant(''), fc.string({ unit: 'grapheme', maxLength: 12 }).map((s) => `?${s}`));

describe('P-SYSGATE-01 off the system host nothing changes', () => {
    it('every path on any other host passes untouched', () => {
        fc.assert(fc.property(otherHost, path, (h, p) => {
            expect(systemHostRoute(h, p)).toEqual({ kind: 'pass' });
        }), { seed: SEED, numRuns: RUNS });
    });
});

describe('P-SYSGATE-02 the system host serves only the admin site', () => {
    it('a path passes exactly when it is an admin page, exact /portal/auth, Next files or a static file; OAuth and all else go to /system', () => {
        fc.assert(fc.property(systemHost, path, (h, p) => {
            const r = systemHostRoute(h, p);
            const served = p === '/system' || p.startsWith('/system/')
                || p === '/portal/auth'
                || p.startsWith('/_next/')
                || /^\/[^/]+\.[A-Za-z0-9]+$/.test(p);
            expect(systemHostServes(p)).toBe(served);
            expect(r).toEqual(served ? { kind: 'pass' } : { kind: 'redirect', to: '/system' });
        }), { seed: SEED, numRuns: RUNS });
    });
    it('explicit cases', () => {
        expect(systemHostRoute(SYSTEM, '/')).toEqual({ kind: 'redirect', to: '/system' });
        expect(systemHostRoute(SYSTEM, '/portal')).toEqual({ kind: 'redirect', to: '/system' });
        expect(systemHostRoute(SYSTEM, '/portal/dashboard')).toEqual({ kind: 'redirect', to: '/system' });
        expect(systemHostRoute(SYSTEM, '/apply')).toEqual({ kind: 'redirect', to: '/system' });
        expect(systemHostRoute(SYSTEM, '/worldmap/genesis')).toEqual({ kind: 'redirect', to: '/system' });
        expect(systemHostRoute(SYSTEM, '/worldmap/orbital')).toEqual({ kind: 'redirect', to: '/system' });
        expect(systemHostRoute(SYSTEM, '/system-map')).toEqual({ kind: 'redirect', to: '/system' });
        expect(systemHostRoute(SYSTEM, '/portal/authx')).toEqual({ kind: 'redirect', to: '/system' });
        expect(systemHostRoute(SYSTEM, '/portal/auth/google')).toEqual({ kind: 'redirect', to: '/system' });
        expect(systemHostRoute(SYSTEM, '/system')).toEqual({ kind: 'pass' });
        expect(systemHostRoute(SYSTEM, '/system/grid/nous')).toEqual({ kind: 'pass' });
        expect(systemHostRoute(SYSTEM, '/portal/auth')).toEqual({ kind: 'pass' });
        expect(systemHostRoute(SYSTEM, '/_next/static/chunks/a.js')).toEqual({ kind: 'pass' });
        expect(systemHostRoute(SYSTEM, '/api/auth/session')).toEqual({ kind: 'redirect', to: '/system' });
        expect(systemHostRoute(SYSTEM, '/favicon.ico')).toEqual({ kind: 'pass' });
        expect(systemHostRoute(SYSTEM, '/landing/hero.png')).toEqual({ kind: 'redirect', to: '/system' });
        expect(systemHostRoute('noesiis.com', '/')).toEqual({ kind: 'pass' });
        expect(systemHostRoute('system.localhost:3001', '/')).toEqual({ kind: 'redirect', to: '/system' });
    });
});

describe('P-SYSGATE-03 a redirect never loops', () => {
    it('the redirect target is served on the same host', () => {
        fc.assert(fc.property(anyHost, path, (h, p) => {
            const r = systemHostRoute(h, p);
            if (r.kind === 'redirect') expect(systemHostRoute(h, r.to)).toEqual({ kind: 'pass' });
        }), { seed: SEED, numRuns: RUNS });
    });
});

describe('P-SYSGATE-04 signing in comes back to the page asked for', () => {
    it('an admin page (with its query) survives the trip through the sign-in page', () => {
        fc.assert(fc.property(adminPath, search, (p, q) => {
            const href = signInHref(p, q);
            expect(href.startsWith('/portal/auth?next=')).toBe(true);
            const next = new URL(href, `https://${SYSTEM}`).searchParams.get('next');
            expect(afterSignIn(next, SYSTEM)).toBe(`${p}${q}`);
        }), { seed: SEED, numRuns: RUNS });
    });
    it('any other path comes back to Home, never off the site', () => {
        fc.assert(fc.property(path, search, (p, q) => {
            const next = new URL(signInHref(p, q), `https://${SYSTEM}`).searchParams.get('next');
            const back = afterSignIn(next, SYSTEM);
            expect(back === '/system' || back.startsWith('/system/') || back.startsWith('/system?')).toBe(true);
            if (!(p === '/system' || p.startsWith('/system/'))) expect(back).toBe('/system');
        }), { seed: SEED, numRuns: RUNS });
    });
});

describe('P-SYSGATE-05 the admin site shows only on a 200 from whoami', () => {
    it('200 in, 401 sign in, 403 not a system user, anything else unavailable', () => {
        fc.assert(fc.property(fc.oneof(fc.integer({ min: -1, max: 999 }), fc.constantFrom(0, 200, 401, 403, 404, 500, 503)), (s) => {
            const g = gateFromWhoami(s);
            expect(g === 'in').toBe(s === 200);
            expect(g).toBe(s === 200 ? 'in' : s === 401 ? 'sign_in' : s === 403 ? 'not_operator' : 'unavailable');
        }), { seed: SEED, numRuns: RUNS });
    });
});
