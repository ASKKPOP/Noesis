// @vitest-environment node
/**
 * P-EDGE-REDIRECT-01 (verification/PROPERTIES.md): Edge middleware host/protocol validation.
 *
 * Proves that crafted `X-Forwarded-Proto` (`https://evil.com#`, `javascript:`, `bad proto`, etc.)
 * and crafted `Host` (`system.x@evil.com`, slashes, whitespace, `#`, control chars) NEVER throw
 * an uncaught 500 and NEVER redirect to an attacker origin.
 *
 * Exercises the REAL production code in `auth-site.ts` (`isSystemHost`, `safeRedirectProto`,
 * `buildSystemRedirectUrl`), `system-gate.ts` (`systemHostRoute`), and `middleware.ts` (`middleware`).
 *
 * Seed: FC_SEED (printed). Runs: FC_RUNS (default 1000).
 */
import fc from 'fast-check';
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { buildSystemRedirectUrl, isSystemHost, safeRedirectProto } from './auth-site';
import { middleware } from '../middleware';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.FC_RUNS ? Number(process.env.FC_RUNS) : 1000;
console.log(`[auth-site-redirect] seed=${SEED} runs=${RUNS}`);

const VALID_HOSTNAME = /^[a-z0-9.-]+$/;

const label = fc.oneof(
    fc.stringMatching(/^[a-z0-9]$/),
    fc.stringMatching(/^[a-z0-9][a-z0-9-]{0,9}[a-z0-9]$/).filter((s) => !s.startsWith('xn--')),
);
const tld = fc.stringMatching(/^[a-z]{2,8}$/);
const validSystemHost = fc.tuple(fc.array(label, { minLength: 0, maxLength: 2 }), tld)
    .map(([mid, end]) => ['system', ...mid, end].join('.'));

const craftedBadHost = fc.oneof(
    fc.constantFrom(
        'system.x@evil.com',
        'system.noesiis.com@evil.com',
        'system.noesiis.com/evil',
        'system.noesiis.com#evil',
        'system.noesiis.com evil',
        'system.noesiis.com\tevil',
        'system.noesiis.com\r\nevil',
        'system.noesiis.com\\evil',
        'system.noesiis.com?evil',
        'system.',
        'system',
    ),
    fc.tuple(
        label,
        fc.constantFrom('@', '/', '\\', '#', '?', ' ', '\t', '\r', '\n', '\x00', '\x7f'),
        label,
    ).map(([a, bad, b]) => `system.${a}${bad}${b}.com`),
);

const craftedProto = fc.oneof(
    fc.constantFrom(
        'https://evil.com#',
        'http://evil.com#',
        'javascript:',
        'javascript',
        'bad proto',
        'ftp',
        'data',
        'file',
        'https://evil.com, https',
        '',
        '   ',
        'https\r\nLocation: https://evil.com',
    ),
    fc.string({ maxLength: 40 }),
);

const fallbackProto = fc.constantFrom('http:', 'https:', 'http', 'https');

const redirectablePath = fc.constantFrom('/', '/portal', '/grid', '/systemx', '/apply', '/portal/dashboard');

describe('P-EDGE-REDIRECT-01 host and protocol redirect hardening', () => {
    it('explicit regression: rejects crafted Host headers with @, /, whitespace, #, control chars', () => {
        for (const bad of [
            'system.x@evil.com',
            'system.noesiis.com@attacker.example',
            'system.noesiis.com/path',
            'system.noesiis.com#frag',
            'system.noesiis.com bad',
            'system.noesiis.com\nfoo',
            'system.noesiis.com\x00foo',
        ]) {
            expect(isSystemHost(bad)).toBe(false);
        }
        expect(isSystemHost('system.noesiis.com')).toBe(true);
        expect(isSystemHost('SYSTEM.Noesiis.Com')).toBe(true);
        expect(isSystemHost('system.localhost')).toBe(true);
    });

    it('explicit regression: crafted X-Forwarded-Proto and Host never throw or redirect off-origin in middleware', () => {
        const cases: Array<{ host: string; proto?: string; expectRedirect: boolean }> = [
            { host: 'system.x@evil.com', proto: 'https', expectRedirect: false },
            { host: 'system.x@evil.com', proto: 'https://evil.com#', expectRedirect: false },
            { host: 'system.noesiis.com', proto: 'https://evil.com#', expectRedirect: true },
            { host: 'system.noesiis.com', proto: 'javascript:', expectRedirect: true },
            { host: 'system.noesiis.com', proto: 'bad proto', expectRedirect: true },
            { host: 'system.xn--.aa', expectRedirect: true },
        ];
        for (const c of cases) {
            const headers = new Headers({ host: c.host });
            if (c.proto !== undefined) headers.set('x-forwarded-proto', c.proto);
            const req = new NextRequest('http://system.noesiis.com/portal?next=1', { headers });
            const res = middleware(req);
            if (!c.expectRedirect) {
                expect(res.headers.get('location')).toBeNull();
            } else {
                expect(res.status).toBe(307);
                const loc = res.headers.get('location');
                expect(loc).toBe('http://system.noesiis.com/system');
                const parsed = new URL(loc!);
                expect(parsed.host).toBe('system.noesiis.com');
                expect(parsed.protocol).toBe('http:');
                expect(parsed.pathname).toBe('/system');
                expect(parsed.search).toBe('');
            }
        }
    });

    it('property: isSystemHost returns true iff lowercase starts with system., length > 7, and matches /^[a-z0-9.-]+$/', () => {
        fc.assert(
            fc.property(fc.oneof(validSystemHost, craftedBadHost, fc.string({ maxLength: 40 })), (h) => {
                const lower = h.toLowerCase();
                const expected = lower.startsWith('system.') && lower.length > 7 && VALID_HOSTNAME.test(lower);
                expect(isSystemHost(h)).toBe(expected);
                if (isSystemHost(h)) {
                    expect(h).not.toContain('@');
                    expect(h).not.toContain('/');
                    expect(h).not.toContain('#');
                    expect(h).not.toMatch(/\s/);
                }
            }),
            { seed: SEED, numRuns: RUNS },
        );
    });

    it('property: safeRedirectProto always returns strictly http or https and never throws', () => {
        fc.assert(
            fc.property(fc.option(craftedProto, { nil: null }), fallbackProto, (raw, fb) => {
                const out = safeRedirectProto(raw, fb);
                expect(out === 'http' || out === 'https').toBe(true);
                const first = raw?.split(',')[0]?.trim().toLowerCase();
                if (first === 'http' || first === 'https') {
                    expect(out).toBe(first);
                } else {
                    const expectedFb = fb.replace(/:$/, '').trim().toLowerCase() === 'http' ? 'http' : 'https';
                    expect(out).toBe(expectedFb);
                }
            }),
            { seed: SEED, numRuns: RUNS },
        );
    });

    it('property: buildSystemRedirectUrl always preserves host, sets http/https, clears search, and never throws', () => {
        fc.assert(
            fc.property(validSystemHost, fc.option(craftedProto, { nil: null }), redirectablePath, (h, rawProto, p) => {
                const base = new URL(`http://${h}${p}?foo=bar`);
                const out = buildSystemRedirectUrl(new URL(base.toString()), rawProto, '/system');
                expect(out.host).toBe(base.host);
                expect(out.protocol === 'http:' || out.protocol === 'https:').toBe(true);
                expect(out.pathname).toBe('/system');
                expect(out.search).toBe('');
            }),
            { seed: SEED, numRuns: RUNS },
        );
    });

    it('property: middleware with crafted X-Forwarded-Proto and Host never throws and never redirects to a foreign host', () => {
        fc.assert(
            fc.property(
                fc.oneof(validSystemHost, craftedBadHost),
                fc.option(craftedProto, { nil: null }),
                redirectablePath,
                (hostHeader, rawProto, p) => {
                    const baseHost = 'system.noesiis.com';
                    const headers = new Headers();
                    // Headers.set rejects CR/LF/NUL per Fetch spec; skip only values Fetch itself rejects as header bytes.
                    const safeHeaderVal = (v: string) => !/[\r\n\x00]/.test(v);
                    if (safeHeaderVal(hostHeader)) headers.set('host', hostHeader);
                    else headers.set('host', 'system.x@evil.com');
                    if (rawProto !== null && safeHeaderVal(rawProto)) {
                        headers.set('x-forwarded-proto', rawProto);
                    }
                    const req = new NextRequest(`http://${baseHost}${p}?q=1`, { headers });
                    const res = middleware(req);
                    const loc = res.headers.get('location');
                    if (loc !== null) {
                        const parsed = new URL(loc);
                        expect(parsed.host).toBe(baseHost);
                        expect(parsed.protocol === 'http:' || parsed.protocol === 'https:').toBe(true);
                        expect(parsed.pathname).toBe('/system');
                        expect(parsed.search).toBe('');
                    }
                },
            ),
            { seed: SEED, numRuns: RUNS },
        );
    });
});
