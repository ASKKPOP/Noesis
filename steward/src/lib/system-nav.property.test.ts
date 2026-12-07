/**
 * P-SYSNAV-01..03 (verification/PROPERTIES.md): the system site's left menu lights exactly one
 * matching entry, the most specific one, and none when nothing matches. Generated inputs, seed
 * printed (FC_SEED). Kept byte-identical in dashboard/src/lib and steward/src/lib
 * (scripts/check-system-nav-sync.mjs).
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { SYSTEM_NAV, activeHref, appHrefs, navMatches } from './system-nav';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = 10_000;
console.log(`[system nav] seed=${SEED} runs=${RUNS}`);

const seg = fc.stringMatching(/^[a-z-]{1,8}$/);
const path = fc.array(seg, { minLength: 0, maxLength: 4 }).map((p) => `/${p.join('/')}`);
const realHrefs = SYSTEM_NAV.flatMap((s) => s.items.map((i) => i.href));
// Paths built around the real menu, so matches are common, plus free paths.
const nearPath = fc.oneof(
    path,
    fc.tuple(fc.constantFrom(...realHrefs), fc.array(seg, { maxLength: 2 })).map(([h, rest]) => [h, ...rest].join('/')),
    fc.constantFrom(...realHrefs).map((h) => `${h}x`),
);
const hrefs = fc.oneof(fc.constant(realHrefs), fc.uniqueArray(path, { maxLength: 6 }));

describe('P-SYSNAV-01 the lit entry matches the path', () => {
    it('activeHref returns a listed href that matches, or null', () => {
        fc.assert(fc.property(nearPath, hrefs, (p, hs) => {
            const a = activeHref(p, hs);
            if (a !== null) { expect(hs).toContain(a); expect(navMatches(p, a)).toBe(true); }
        }), { seed: SEED, numRuns: RUNS });
    });
});

describe('P-SYSNAV-02 the most specific entry wins', () => {
    it('no matching href is longer than the lit one', () => {
        fc.assert(fc.property(nearPath, hrefs, (p, hs) => {
            const a = activeHref(p, hs);
            for (const h of hs) if (navMatches(p, h)) expect(a !== null && h.length <= a.length).toBe(true);
        }), { seed: SEED, numRuns: RUNS });
    });
});

describe('P-SYSNAV-03 nothing lit when nothing matches', () => {
    it('null exactly when no href matches', () => {
        fc.assert(fc.property(nearPath, hrefs, (p, hs) => {
            expect(activeHref(p, hs) === null).toBe(!hs.some((h) => navMatches(p, h)));
        }), { seed: SEED, numRuns: RUNS });
    });
    it('explicit cases', () => {
        expect(activeHref('/system/portal-manager/nous-registrations', realHrefs)).toBe('/system/portal-manager/nous-registrations');
        expect(activeHref('/system/portal-manager', realHrefs)).toBe('/system/portal-manager');
        expect(activeHref('/system/portal-managerx', realHrefs)).toBe('/system');
        expect(activeHref('/system', realHrefs)).toBe('/system');
        expect(activeHref('/system-map', realHrefs)).toBeNull();
        expect(activeHref('/systemx', realHrefs)).toBeNull();
        expect(activeHref('/system/grid/nous/did:x', realHrefs)).toBe('/system/grid/nous');
        expect(activeHref('/system/grid/immigration', realHrefs)).toBe('/system/grid/immigration');
        expect(activeHref('/system/grid', realHrefs)).toBe('/system/grid');
        expect(activeHref('/system/settings/profile', realHrefs)).toBe('/system/settings');
        // A page outside the menu (Notifications) lights Home, its nearest parent.
        expect(activeHref('/system/notifications', realHrefs)).toBe('/system');
        // Every entry is served by the dashboard now; the steward lights nothing.
        expect(appHrefs('steward')).toEqual([]);
        expect(appHrefs('dashboard')).toEqual(realHrefs);
        expect(activeHref('/console/nous', appHrefs('dashboard'))).toBeNull();
    });
});
