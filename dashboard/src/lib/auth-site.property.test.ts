/**
 * P-SYSAUTH-01..02 (verification/PROPERTIES.md): the system site signs in by email only, and
 * after sign-in only internal paths are honoured. Generated inputs, seed printed (FC_SEED).
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { afterSignIn, authOptions, isSystemHost } from './auth-site';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = 10_000;
console.log(`[auth site] seed=${SEED} runs=${RUNS}`);

const label = fc.stringMatching(/^[a-z0-9-]{1,12}$/);
const caseMix = (s: string) => fc.array(fc.boolean(), { minLength: s.length, maxLength: s.length })
    .map((up) => [...s].map((c, i) => (up[i] ? c.toUpperCase() : c)).join(''));
const systemHost = fc.tuple(fc.array(label, { minLength: 1, maxLength: 3 }), fc.boolean())
    .chain(([rest]) => caseMix(`system.${rest.join('.')}`));
const otherHost = fc.oneof(
    fc.array(label, { minLength: 1, maxLength: 4 }).map((p) => p.join('.')),
    fc.constantFrom('noesiis.com', 'portal.noesiis.com', 'api.noesiis.com', 'localhost', 'system', 'system.', 'mysystem.noesiis.com', 'xsystem.com'),
    fc.string(),
).filter((h) => !(h.toLowerCase().startsWith('system.') && h.length > 7));
const host = fc.oneof(systemHost, otherHost);
const next = fc.option(fc.oneof(
    fc.string(),
    fc.constantFrom('/portal', '/portal/dashboard', '/system', '/system/', '/system/portal-manager', '/system-map', '//evil.example', 'https://evil.example/portal', '/systemx', '/portalx'),
    fc.string().map((s) => `/portal${s}`),
    fc.string().map((s) => `/system/${s}`),
    fc.string().map((s) => `/system?${s}`),
    fc.string().map((s) => `//${s}`),
), { nil: null });

describe('P-SYSAUTH-01 the system site offers email only', () => {
    it('system host: no Google, wallet or Join; any other host: all three; Apple nowhere', () => {
        fc.assert(fc.property(host, (h) => {
            const o = authOptions(h);
            const sys = isSystemHost(h);
            expect(o.system).toBe(sys);
            for (const k of ['google', 'wallet', 'join'] as const) expect(o[k]).toBe(!sys);
            expect(o.apple).toBe(false);
        }), { seed: SEED, numRuns: RUNS });
    });
    it('explicit cases', () => {
        expect(authOptions('system.noesiis.com')).toEqual({ system: true, google: false, apple: false, wallet: false, join: false });
        expect(authOptions('noesiis.com').google).toBe(true);
        expect(authOptions('mysystem.noesiis.com').system).toBe(false);
        expect(authOptions('system.').system).toBe(false);
    });
});

describe('P-SYSAUTH-02 after sign-in, only internal paths', () => {
    it('the destination is /portal[/…|?…] off the system site, or /system[/…|?…] on the system site, and a foreign next gets the site start page', () => {
        fc.assert(fc.property(next, host, (n, h) => {
            const d = afterSignIn(n, h);
            const sys = isSystemHost(h);
            const okPortal = (p: string) => !sys && (p === '/portal' || p.startsWith('/portal/') || p.startsWith('/portal?'));
            const okSystem = (p: string) => sys && (p === '/system' || p.startsWith('/system/') || p.startsWith('/system?'));
            expect(okPortal(d) || okSystem(d)).toBe(true);
            expect(d.startsWith('//')).toBe(false);
            if (n !== null && (okPortal(n) || okSystem(n))) expect(d).toBe(n);
            else expect(d).toBe(sys ? '/system' : '/portal');
        }), { seed: SEED, numRuns: RUNS });
    });
    it('explicit cases', () => {
        expect(afterSignIn('/system/portal-manager/nous-registrations', 'system.noesiis.com')).toBe('/system/portal-manager/nous-registrations');
        expect(afterSignIn('/system/portal-manager', 'noesiis.com')).toBe('/portal');
        expect(afterSignIn('/portal/dashboard', 'system.noesiis.com')).toBe('/system');
        expect(afterSignIn(null, 'system.noesiis.com')).toBe('/system');
        expect(afterSignIn('//evil.example', 'system.noesiis.com')).toBe('/system');
        expect(afterSignIn('/system-map', 'system.noesiis.com')).toBe('/system');
        expect(afterSignIn('/system?tab=1', 'system.noesiis.com')).toBe('/system?tab=1');
        expect(afterSignIn('/systemx?/', 'system.noesiis.com')).toBe('/system');
        expect(afterSignIn('/portalx', 'noesiis.com')).toBe('/portal');
        expect(afterSignIn('/portal/dashboard', 'noesiis.com')).toBe('/portal/dashboard');
    });
});
