import { describe, expect, it } from 'vitest';
import Fastify, { type HTTPMethods } from 'fastify';
import fc from 'fast-check';
import { observeRegistrations, registeredRouteViolations, type RegisteredRoute } from '../../src/api/brain-catalog/stage0-route-registration.js';
import { buildServerWithHub, type GridServices } from '../../src/api/server.js';
import { ROUTE_CLASS, type RouteClass } from '../../src/api/route-class.js';
import { ROUTE_DID_POLICY, type RouteDIDPolicy } from '../../src/api/policy.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { SpatialMap } from '../../src/space/map.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { AuditChain } from '../../src/audit/chain.js';
import { NousRegistry } from '../../src/registry/registry.js';
import { GovernanceEngine } from '../../src/governance/engine.js';
import { createInMemoryStore } from '../../src/governance/store.js';
import { LoreStorage } from '../../src/lore/LoreStorage.js';
import { ParcelRegistry } from '../../src/civic/parcel-registry.js';
import { ParcelStore } from '../../src/civic/parcel-store.js';
import { createPool } from 'mysql2/promise';

function base(): GridServices {
    return { clock: new WorldClock({ tickRateMs: 100_000 }), space: new SpatialMap(),
        logos: new LogosEngine(), audit: new AuditChain(), gridName: 'genesis' };
}

// Reviewed but not mounted by either normal server configuration. Mounting one now
// changes this inventory and requires review, even if its old table entry remains.
const dormant = [
    'POST /portal/auth/siwe', 'POST /portal/auth/email/signup', 'POST /portal/auth/email/signin',
    'POST /api/v1/governance/commit', 'POST /api/v1/governance/propose', 'POST /api/v1/governance/reveal',
    'POST /api/v1/nous/:civic_did_hash/follow', 'GET /api/v1/nous/:did/relationships/inspect',
    'POST /api/v1/nous/:did/whisper/send', 'GET /api/v1/nous/:did/whispers/pending',
    'POST /api/v1/nous/:did/whispers/ack', 'GET /api/v1/whispers/metrics',
    'GET /api/v1/operator/governance/laws', 'POST /api/v1/polis/bills/:id/watch',
    'POST /api/v1/spawn', 'POST /api/v1/trade',
];
const optional = [
    'GET /health/detailed', 'GET /api/v1/grid/lore', 'GET /api/v1/grid/norms',
    'GET /api/v1/civic/ious', 'POST /api/v1/civic/ious/:id/pay',
    'GET /api/v1/civic/parcels', 'GET /api/v1/civic/parcels/:id',
    ...['bind-shop', 'board/claim', 'board/complete', 'board/post', 'build', 'build-from-blueprint',
        'entry-policy', 'give-to-polis', 'interior/extend', 'invite', 'join', 'leave', 'name',
        'purchase', 'roles', 'roles/revoke', 'unbind-shop'].map(s => `POST /api/v1/civic/parcels/:id/${s}`),
    'GET /api/v1/civic/parcels/:id/interior',
    'GET /api/v1/governance/proposals', 'POST /api/v1/governance/proposals',
    'POST /api/v1/governance/proposals/:id/ballots/commit', 'GET /api/v1/governance/proposals/:id/ballots/history',
    'POST /api/v1/governance/proposals/:id/ballots/reveal', 'GET /api/v1/governance/proposals/:id/body',
];

describe('P-GOALREG-01/02 actual Grid registrations', () => {
    const configs = [false, true].flatMap(full => [false, true].flatMap(admin => [false, true].map(enabled => [full, admin, enabled])));
    it.each(configs)('registered routes: optional services=%s admin=%s optional handlers=%s', async (full, adminEnabled, enabled) => {
        const services = base();
        const pool = createPool({});
        if (full) {
            const registry = new NousRegistry();
            const store = createInMemoryStore();
            Object.assign(services, {
                registry, pool,
                governance: { store, engine: new GovernanceEngine(services.audit, store, registry, services.logos) },
                norms: { loadNorms: async () => [] },
                lore: { storage: new LoreStorage(pool) },
                parcels: { registry: new ParcelRegistry(), store: new ParcelStore(pool) },
                launcher: { spawnNous() {}, attachHealthWatchdog() {}, attachFirehoseHub() {}, clock: { currentTick: 0, running: false } },
            } satisfies Partial<GridServices>);
        }
        const flags = { GRID_ADMIN_ENABLED: adminEnabled, GRID_ENDOWMENT_ENABLED: enabled, GRID_ADMIN_DOCKER_ENABLED: enabled };
        const saved = Object.entries(flags).map(([key, value]) => {
            const old = process.env[key];
            process.env[key] = String(value);
            return [key, old] as const;
        });
        const rows: RegisteredRoute[] = [];
        const { app } = buildServerWithHub(services, undefined, observeRegistrations(rows));
        try {
            await app.ready();
            expect(registeredRouteViolations(rows, adminEnabled)).toEqual([]);
            const keys = rows.map(row => `${row.method} ${row.url}`);
            expect(new Set(keys).size).toBe(keys.length);
            for (const row of rows.filter(r => r.url !== '*')) expect(app.hasRoute({ method: row.method as HTTPMethods, url: row.url }), `${row.method} ${row.url}`).toBe(true);
            // Fastify reports CORS '*' through onRoute, but hasRoute treats it as a non-path.
            const preflight = await app.inject({ method: 'OPTIONS', url: '/api/v1/arbitrary-preflight',
                headers: { origin: 'http://localhost:3001', 'access-control-request-method': 'GET' } });
            expect(preflight.statusCode).toBe(204);
            const absent = [...dormant, ...(full ? [] : optional), ...(adminEnabled ? [] : ['GET /api/v1/admin/config', 'PUT /api/v1/admin/config'])];
            expect(Object.keys(ROUTE_CLASS).filter(key => !keys.includes(key)).sort()).toEqual(absent.sort());
            expect(Object.keys(ROUTE_DID_POLICY).filter(key => !keys.includes(key)).sort()).toEqual(absent.sort());
            expect(keys).toContain('OPTIONS *');
            expect(keys.includes('POST /api/v1/admin/*')).toBe(!adminEnabled);
            console.log(`[P-GOALREG] actual=${keys.length} absent=${absent.length} services=${full} admin=${adminEnabled} optional-handlers=${enabled}`);
        } finally {
            await app.close();
            await pool.end();
            for (const [key, old] of saved) {
                if (old === undefined) delete process.env[key];
                else process.env[key] = old;
            }
        }
    });
});

const seed = Number(process.env.PBT_SEED ?? '1729');
const numRuns = Number(process.env.PBT_RUNS ?? '1000');
console.log(`[P-GOALREG-01/02] seed=${seed} runs=${numRuns}`);
const handler = () => 'test';
const otherHandler = () => 'different';
const route = (method: string, url: string, extras: Partial<RegisteredRoute> = {}): RegisteredRoute => ({
    method, url, handler, generatedHead: false, constrained: false, ...extras,
});
const path = fc.oneof(fc.uuid(), fc.string({ maxLength: 32 })).map(s => `/api/v1/generated/${s}`);

it('P-GOALREG-01 checks exact method and path with both explicit classifications', () => {
    fc.assert(fc.property(path, fc.constantFrom('GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS', 'TRACE'),
        fc.boolean(), fc.boolean(), fc.boolean(), (url, method, hasClass, hasPolicy, constrained) => {
            const key = `${method} ${url}`;
            const classes: Record<string, RouteClass> = { [`${method} ${url}/alias`]: 'inside', [`OTHER ${url}`]: 'outside' };
            const policies: Record<string, RouteDIDPolicy> = { [`${method} ${url}/alias`]: 'public', [`OTHER ${url}`]: 'civic_did_required' };
            if (hasClass) classes[key] = 'inside';
            if (hasPolicy) policies[key] = 'public';
            expect(registeredRouteViolations([route(method, url, { constrained })], true, classes, policies).length === 0)
                .toBe(hasClass && hasPolicy && !constrained);
        }), { seed, numRuns });
});

it('retains the missing-class counterexample from the class-review mutation', () => {
    // Fast-check seed 1729, path 1:0:0: a public GET with no class must fail even if its policy is exact.
    const url = '/api/v1/generated/';
    expect(registeredRouteViolations([route('GET', url)], true, {}, { [`GET ${url}`]: 'public' })).toHaveLength(1);
});

it('P-GOALREG-02 allows only a matching synthesized HEAD without overrides', () => {
    fc.assert(fc.property(path, fc.record({ headMarker: fc.boolean(), getMounted: fc.boolean(), sameHandler: fc.boolean(),
        hasClass: fc.boolean(), hasPolicy: fc.boolean(), override: fc.boolean(), constrained: fc.boolean() }),
    (url, s) => {
        const head = route('HEAD', url, { generatedHead: s.headMarker, handler: s.sameHandler ? handler : otherHandler, constrained: s.constrained });
        const rows = s.getMounted ? [route('GET', url), head] : [head];
        const classes: Record<string, RouteClass> = s.hasClass ? { [`GET ${url}`]: 'inside' } : {};
        const policies: Record<string, RouteDIDPolicy> = s.hasPolicy ? { [`GET ${url}`]: 'public' } : {};
        if (s.override) policies[`HEAD ${url}`] = 'public';
        expect(registeredRouteViolations(rows, true, classes, policies).length === 0)
            .toBe(s.headMarker && s.getMounted && s.sameHandler && s.hasClass && s.hasPolicy && !s.override && !s.constrained);
    }), { seed, numRuns });
});

it('rejects helper-based prefixed, aliased and multi-method routes at registration', async () => {
    const rows: RegisteredRoute[] = [];
    const app = Fastify();
    app.addHook('onRoute', observeRegistrations(rows));
    try {
        app.register(async instance => {
            instance.route({ method: ['GET', 'POST'], url: '/', handler });
            instance.head('/explicit', { handler: otherHandler });
            instance.get('/explicit', { handler, exposeHeadRoute: false });
        }, { prefix: '/new-plugin' });
        await app.ready();
        expect(rows.map(r => `${r.method} ${r.url}`).sort()).toEqual([
            'GET /new-plugin', 'GET /new-plugin/', 'GET /new-plugin/explicit', 'HEAD /new-plugin',
            'HEAD /new-plugin/', 'HEAD /new-plugin/explicit', 'POST /new-plugin', 'POST /new-plugin/',
        ].sort());
        for (const row of rows) expect(app.hasRoute({ method: row.method as HTTPMethods, url: row.url })).toBe(true);
        expect(registeredRouteViolations(rows, true)).toHaveLength(rows.length);
    } finally { await app.close(); }
});

it('P-GOALREG-01 exempts only exact framework and disabled-admin identities without policy overrides', () => {
    fc.assert(fc.property(fc.record({ adminEnabled: fc.boolean(), cors: fc.boolean(), exactPath: fc.boolean(),
        method: fc.constantFrom('GET', 'HEAD', 'TRACE', 'DELETE', 'OPTIONS', 'PATCH', 'PUT', 'POST', 'CONNECT'),
        overrideClass: fc.boolean(), overridePolicy: fc.boolean(), constrained: fc.boolean(),
    }), s => {
        const url = s.cors ? (s.exactPath ? '*' : '/arbitrary/*') : (s.exactPath ? '/api/v1/admin/*' : '/new-admin/*');
        const key = `${s.method} ${url}`;
        const classes: Record<string, RouteClass> = s.overrideClass ? { [key]: 'inside' } : {};
        const policies: Record<string, RouteDIDPolicy> = s.overridePolicy ? { [key]: 'public' } : {};
        const exactException = s.exactPath && (s.cors ? s.method === 'OPTIONS' : !s.adminEnabled && s.method !== 'CONNECT');
        const expected = !s.constrained && (exactException ? !s.overrideClass && !s.overridePolicy
            : s.method !== 'HEAD' && s.overrideClass && s.overridePolicy);
        expect(registeredRouteViolations([route(s.method, url, { constrained: s.constrained })], s.adminEnabled, classes, policies).length === 0).toBe(expected);
    }), { seed, numRuns });
});
