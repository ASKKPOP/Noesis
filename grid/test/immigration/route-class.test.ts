/**
 * D-V3-48 Task B3 — route classes. Review Focus 5: a route added later with no class fails CI,
 * and the runtime default is inside.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildServer } from '../../src/api/server.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { SpatialMap } from '../../src/space/map.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { AuditChain } from '../../src/audit/chain.js';
import { ROUTE_CLASS, lookupClass } from '../../src/api/route-class.js';
import { ROUTE_DID_POLICY } from '../../src/api/policy.js';
// @ts-expect-error — a plain .mjs CI script, no types
import { checkRouteClasses } from '../../../scripts/check-route-classes.mjs';

const ROOT = join(__dirname, '..', '..', '..');
const policyText = readFileSync(join(ROOT, 'grid/src/api/policy.ts'), 'utf8');
const classText = readFileSync(join(ROOT, 'grid/src/api/route-class.ts'), 'utf8');

describe('route classes (B3)', () => {
    it('RF5: lookupClass of an unknown route is inside', () => {
        expect(lookupClass('GET', '/api/v1/some/new/route')).toBe('inside');
        expect(lookupClass('POST', '/health')).toBe('inside');
        expect(lookupClass('GET', '/health')).toBe('outside');
    });

    it('RF5: a route added later with no class fails check-route-classes', () => {
        const clean = checkRouteClasses({ policyText, classText, sources: [] });
        expect(clean.errors).toEqual([]);
        const added = checkRouteClasses({
            policyText, classText,
            sources: [{ file: 'grid/src/api/routes/new.ts', text: "    app.get('/api/v1/brand/new', async () => ({}));" }],
        });
        expect(added.errors).toEqual([
            "grid/src/api/routes/new.ts:1: route 'GET /api/v1/brand/new' has no ROUTE_CLASS entry (grid/src/api/route-class.ts)",
        ]);
        const inPolicyOnly = checkRouteClasses({ policyText: policyText + "\n'GET /api/v1/policy-only': 'public',", classText, sources: [] });
        expect(inPolicyOnly.errors.some((e: string) => e.includes('GET /api/v1/policy-only'))).toBe(true);
    });

    it('widening the open surface fails the check: an inside route switched to outside', () => {
        const widened = classText.replace("'GET /api/v1/grid/regions': 'inside'", "'GET /api/v1/grid/regions': 'outside'");
        expect(widened).not.toBe(classText);
        const r = checkRouteClasses({ policyText, classText: widened, sources: [] });
        expect(r.errors).toEqual([
            "route-class.ts: 'GET /api/v1/grid/regions' is 'outside' but not on the allowed outside list (scripts/check-route-classes.mjs)",
        ]);
    });

    it('every ROUTE_DID_POLICY route is classed, and every route a built server registers is classed', async () => {
        for (const key of Object.keys(ROUTE_DID_POLICY)) expect([key, key in ROUTE_CLASS]).toEqual([key, true]);
        const app = buildServer({ clock: new WorldClock({ tickRateMs: 100_000 }), space: new SpatialMap(), logos: new LogosEngine(), audit: new AuditChain(), gridName: 'Genesis' });
        await app.ready();
        const tree = app.printRoutes({ commonPrefix: false });
        await app.close();
        // Rebuild full paths from the printed tree: "├── /a (GET, HEAD)" then "│   └── /:id (GET)".
        const stack: string[] = [];
        const registered: string[] = [];
        for (const line of tree.split('\n')) {
            const m = /^([│ ]*)[├└]── (\S+)(?: \(([^)]*)\))?/.exec(line);
            if (!m) continue;
            const depth = m[1].length / 4;
            stack.length = depth;
            const full = (stack[depth - 1] ?? '') + m[2];
            stack[depth] = full;
            // The tree merges routes that differ only in a parameter's name (":a|:b"): expand them.
            const variants = full.split('/').reduce<string[]>((acc, seg) => {
                const alts = seg.includes('|') ? seg.split('|') : [seg];
                return acc.flatMap((pre) => alts.map((a) => (pre === '' && a === '' ? '' : `${pre}/${a}`)));
            }, ['']).map((v) => v.replace(/^\/+/, '/'));
            for (const method of (m[3] ?? '').split(',').map((x) => x.trim()).filter(Boolean)) {
                if (method === 'HEAD' || method === 'OPTIONS') continue;
                // a merged variant exists for one method only when the policy table knows it
                const known = variants.filter((v) => `${method} ${v}` in ROUTE_DID_POLICY || `${method} ${v}` in ROUTE_CLASS);
                for (const v of known.length > 0 ? known : variants) registered.push(`${method} ${v}`);
            }
        }
        expect(registered.length).toBeGreaterThan(150);
        expect(registered).toContain('GET /api/v1/grid/regions/:id');
        expect(registered.filter((k) => !(k in ROUTE_CLASS))).toEqual([]);
    });

    it('the outside list is exactly the plan list (Global Constraints) and the border', () => {
        const outside = Object.entries(ROUTE_CLASS).filter(([, c]) => c === 'outside').map(([k]) => k).sort();
        expect(outside).toEqual([
            'GET /api/v1/audit/verify', 'GET /api/v1/grid/clock', 'GET /api/v1/grid/profile', 'GET /api/v1/grid/status',
            'GET /api/v1/immigration/citizen/:existenceDid', 'GET /api/v1/immigration/info', 'GET /api/v1/immigration/pass/check',
            'GET /api/v1/immigration/search', 'GET /api/v1/portal/auth/me', 'GET /api/v1/portal/auth/nonce',
            'GET /api/v1/portal/discover', 'GET /api/v1/portal/grids', 'GET /api/v1/scene/events', 'GET /api/v1/system/map',
            'GET /health', 'GET /health/detailed',
            'POST /api/v1/brain/token/register', 'POST /api/v1/brain/token/register-kem', 'POST /api/v1/brain/token/register-pq', 'POST /api/v1/immigration/admit', 'POST /api/v1/immigration/challenge',
            'POST /api/v1/portal/auth/email/signin', 'POST /api/v1/portal/auth/email/signup', 'POST /api/v1/portal/auth/logout',
            'POST /api/v1/portal/auth/verify', 'POST /api/v1/registry/civic-did/request',
            'POST /portal/api/v1/cross-grid/identity/confirm',
            'POST /portal/auth/email/signin', 'POST /portal/auth/email/signup', 'POST /portal/auth/oauth/apple',
            'POST /portal/auth/oauth/google', 'POST /portal/auth/siwe',
            // Sign-in hand-off to the Nous app.
            'POST /api/v1/portal/auth/handoff/start', 'POST /api/v1/portal/auth/handoff/complete',
            'GET /api/v1/portal/auth/handoff/:handoff',
            'PATCH /api/v1/portal/auth/me', 'GET /api/v1/portal/me/overview', 'GET /api/v1/portal/human/me/progress',
            'GET /api/v1/portal/human/me/nous', 'GET /portal/api/v1/notifications', 'POST /portal/api/v1/notifications/:id/read',
            'GET /api/v1/portal/support/tickets', 'POST /api/v1/portal/support/tickets',
            'GET /api/v1/portal/support/tickets/:id', // D-SITE-03: one's own ticket and its answers
            'POST /api/v1/portal/civic/apply', 'GET /api/v1/portal/civic/application',
            'GET /api/v1/portal/traffic',
            // Operator 2026-12-01: the crew inspects build jobs from outside, signed.
            'GET /api/v1/procurement/jobs/built', 'POST /api/v1/procurement/contracts/:contractId/inspect',
            'GET /api/v1/portal/inspector-key',
            'GET /api/v1/registry/keys',
            'GET /api/v1/research/eia', // fixed public EIA demand feed
        ].sort());
    });
});
