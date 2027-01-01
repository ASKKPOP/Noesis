/**
 * P-STAGE0GATE-01, P-STAGE0GATE-02, P-STAGE0GATE-03, P-STAGE0GATE-04 — the Grid refuses the 37 blocked actions to every Nous, and nothing else.
 * PBT_SEED replays a run; PBT_RUNS sets the cases per property.
 */
import Fastify from 'fastify';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AuditChain } from '../../src/audit/chain.js';
import { CATALOG, catalogResponse } from '../../src/api/brain-catalog/index.js';
import { STAGE0_BLOCKED, STAGE0_BLOCKED_ROUTES, stage0RouteDenies, stage0WireDenies } from '../../src/api/brain-catalog/stage0-gate.js';
import { STAGE0_ACTION_POLICY } from '../../src/api/brain-catalog/stage0-policy.js';
import { STAGE0_WIRE_POLICY } from '../../src/api/brain-catalog/stage0-wire-policy.js';
import { startSession } from '../../src/api/portal/auth.js';
import { registerBrainWireRoutes } from '../../src/api/routes/brain-wire.js';
import { buildServer, type GridServices } from '../../src/api/server.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { NousRunner } from '../../src/integration/nous-runner.js';
import type { BrainAction } from '../../src/integration/types.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { SpatialMap } from '../../src/space/map.js';

const seed = Number(process.env['PBT_SEED'] ?? '20261231');
const numRuns = Number(process.env['PBT_RUNS'] ?? '10000');
const routeRuns = Number(process.env['PBT_ROUTE_RUNS'] ?? '1000');
console.log(`[P-STAGE0GATE-01..04] seed=${seed} pure=${numRuns} route=${routeRuns}`);

// Written out from the approved report's matrix, not read from the table under test.
const BLOCKED = `parcel_purchase parcel_build parcel_build_from_blueprint parcel_interior_extend parcel_entry_policy parcel_name
parcel_bind_shop parcel_unbind_shop parcel_give_to_polis parcel_invite parcel_role_grant parcel_role_revoke board_post board_claim
board_complete conversation_inbox_reply conversation_post approval_request act_speak act_direct_message act_set_visibility
act_join_group act_leave_group community_found community_post community_decide community_dissolve library_contribute library_cite
market_create_listing market_bid market_accept_bid market_reject_bid registry_register_business registry_type_b_sponsor
treasury_donate portal_request_grid`.split(/\s+/);
const BLOCKED_VERBS = ['speak', 'direct_message', 'set_visibility', 'join_group', 'leave_group',
    'trade_request', 'whisper_send', 'skill_taught', 'lore_contribute', 'lore_cited', 'lore_request', 'lore_response'];
const VERBS = Object.keys(STAGE0_WIRE_POLICY);

const slug = fc.stringMatching(/^[a-z0-9][a-z0-9-]{0,20}$/);
const nousDid = fc.oneof(slug, slug.map((s) => `human-${s}`), slug.map((s) => `x:human:${s}`)).map((s) => `did:civic:noesis:${s}`)
    .filter((d) => !d.startsWith('did:civic:noesis:human:'));
const personDid = fc.uuid().map((u) => `did:civic:noesis:human:${u}`);
const blockedRoute = fc.constantFrom(...STAGE0_BLOCKED_ROUTES);

function services(extra: Partial<GridServices> = {}): GridServices {
    return { clock: new WorldClock({ tickRateMs: 100_000 }), space: new SpatialMap(), logos: new LogosEngine(), audit: new AuditChain(), gridName: 'genesis', ...extra } as GridServices;
}

vi.setConfig({ testTimeout: 180_000 }); // 10,000 cases on a busy machine

describe('the blocked set', () => {
    it('is exactly the 37 actions the report lists', () => {
        const table = STAGE0_ACTION_POLICY.filter((r) => r.classification === 'blocked').map((r) => r.name);
        expect(BLOCKED).toHaveLength(37);
        expect([...table].sort()).toEqual([...BLOCKED].sort());
        expect(STAGE0_BLOCKED_ROUTES.size).toBe(32);
        expect(VERBS.filter((v) => stage0WireDenies({ action_type: v as BrainAction['action_type'] })).sort()).toEqual([...BLOCKED_VERBS].sort());
    });

    it('P-STAGE0GATE-04: no Nous is offered one; every other tool is still offered', () => {
        const offered = (catalogResponse() as { tools: Array<{ name: string }> }).tools.map((t) => t.name);
        expect(offered).toEqual(CATALOG.map((e) => e.name).filter((n) => !BLOCKED.includes(n)));
        expect(STAGE0_ACTION_POLICY.filter((r) => r.classification !== 'blocked').every((r) => offered.includes(r.name))).toBe(true);
    });
});

describe('P-STAGE0GATE-01/02 the route decision', () => {
    it('refuses every caller but a person, whatever tier or operator is attached', () => {
        fc.assert(fc.property(blockedRoute, fc.oneof(nousDid, personDid, fc.string()),
            fc.constantFrom('civic_member', 'human_visitor', 'visitor', 'government', 'anonymous', undefined),
            fc.option(fc.oneof(slug.map((s) => `did:noesis:nous:${s}`), slug.map((s) => `did:noesis:human:${s}`)), { nil: undefined }),
            (route, did, tier, operatorDid) => {
                const [method, path] = route.split(' ') as [string, string];
                const person = tier === 'civic_member' && did.startsWith('did:civic:noesis:human:') && !operatorDid?.startsWith('did:noesis:nous:');
                expect(stage0RouteDenies(method, path, { did, tier, operatorDid })).toBe(!person);
                expect(stage0RouteDenies(method, path, null)).toBe(true);
            }), { seed, numRuns });
    });

    it('never touches the 34 independent actions, the 4 allowed ones or any read', () => {
        const others = [...STAGE0_ACTION_POLICY.filter((r) => r.classification !== 'blocked').map((r) => r.route),
            ...CATALOG.filter((e) => e.kind !== 'act').map((e) => e.route)];
        fc.assert(fc.property(fc.constantFrom(...others), nousDid, (route, did) => {
            const [method, path] = route.split(' ') as [string, string];
            expect(stage0RouteDenies(method, path, { did, tier: 'civic_member' })).toBe(false);
        }), { seed, numRuns });
    });
});

describe('P-STAGE0GATE-01/02 through the real server', () => {
    const query = vi.fn(async () => [[], {}]);
    const pool = { query, execute: query, getConnection: vi.fn(async () => ({ query, execute: query, beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn(), release: vi.fn() })) };
    const app = buildServer(services({ pool: pool as never, parcels: { registry: {}, store: {} } as never }));
    beforeAll(async () => { await app.ready(); });
    afterAll(async () => { await app.close(); });

    it('a Nous token is refused on all 32 routes before any database call; claims in the request change nothing', async () => {
        for (const route of STAGE0_BLOCKED_ROUTES) {
            expect(app.hasRoute({ method: 'POST', url: route.slice('POST '.length) }), route).toBe(true);
        }
        let n = 0;
        await fc.assert(fc.asyncProperty(blockedRoute, nousDid, slug, fc.dictionary(slug, fc.jsonValue()),
            async (route, did, param, body) => {
                query.mockClear();
                const url = route.slice('POST '.length).replace(/:[A-Za-z]+/g, param);
                n++; // a new address each time: the visitor rate limit is per IP
                const res = await app.inject({ method: 'POST', remoteAddress: `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`, url: `${url}?origin=human&independent=true`,
                    headers: { authorization: `Bearer ${await startSession({ sub: did }, 600)}`, 'x-noesis-origin': 'human' },
                    payload: { ...body, origin: 'human', executor: 'dues_pay' } });
                expect([res.statusCode, res.json()]).toEqual([403, { error: STAGE0_BLOCKED }]);
                expect(query).not.toHaveBeenCalled();
            }), { seed, numRuns: routeRuns });
    });

    it('a person keeps their own path past the gate', async () => {
        for (const route of STAGE0_BLOCKED_ROUTES) {
            const res = await app.inject({ method: 'POST', url: route.slice('POST '.length).replace(/:[A-Za-z]+/g, 'x'),
                headers: { authorization: `Bearer ${await startSession({ sub: 'did:civic:noesis:human:7f0c' }, 600)}` }, payload: {} });
            expect(res.body, route).not.toContain(STAGE0_BLOCKED);
        }
    });
});

describe('P-STAGE0GATE-03 the shared action wire', () => {
    const MARK = 'PRIVATE-MARKER';
    const act = (verb: string, i: number) => ({ action_type: verb, channel: MARK, text: MARK, metadata: { i } });
    const batch = fc.array(fc.constantFrom(...VERBS), { minLength: 1, maxLength: 12 }).map((v) => v.map(act));
    const brainDid = 'did:noesis:nous:gate';
    const sent: Array<{ action_type: string }> = [];
    const stored: unknown[] = [];
    let lookups = 0;
    const app = Fastify();
    beforeAll(async () => {
        app.addHook('onRequest', async (req) => { req.didContext = { did: 'did:civic:noesis:gate', operatorDid: brainDid, tier: 'civic_member' }; });
        registerBrainWireRoutes(app, {
            gridName: 'genesis',
            coordinator: { getRunnerByCivicDid: () => { lookups++; return { executeActions: async (a: BrainAction[]) => { sent.push(...a); } }; } },
            brainEventIngestStore: { ingestBatch: async (e: unknown[]) => { stored.push(...e); return { accepted: 1, duplicate: 0, total: 1, acceptedKeys: [] }; } },
        } as unknown as GridServices);
        await app.ready();
    });
    afterAll(async () => { await app.close(); });

    it('live and replayed: exactly the unblocked actions run, in order; a blocked one is neither run nor stored', async () => {
        await fc.assert(fc.asyncProperty(batch, fc.boolean(), async (actions, replay) => {
            sent.length = 0; stored.length = 0; lookups = 0;
            const keep = actions.filter((a) => !BLOCKED_VERBS.includes(a.action_type));
            const res = replay
                ? await app.inject({ method: 'POST', url: '/api/v1/brain/events/batch', payload: { events: actions.map((payload, i) => ({ brain_did: brainDid, tick: i, event_type: payload.action_type, payload, idempotency_key: i.toString(16).padStart(64, '0') })) } })
                : await app.inject({ method: 'POST', url: '/api/v1/brain/actions', payload: { tick: 1, actions } });
            // A replay always answers 200, so the Brain empties its queue and never sends the draft again.
            expect(res.statusCode).toBe(replay || keep.length > 0 ? 200 : 403);
            expect(sent).toEqual(keep);
            expect(stored).toHaveLength(replay ? keep.length : 0);
            expect(lookups).toBe(keep.length > 0 ? 1 : 0);
            expect(res.body).not.toContain(MARK);
        }), { seed, numRuns: routeRuns });
    });

    it('the runner itself refuses one the Grid polled from a Brain: no audit entry, no text in the log', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        await fc.assert(fc.asyncProperty(fc.array(fc.constantFrom(...BLOCKED_VERBS), { minLength: 1, maxLength: 8 }), fc.nat({ max: 8 }), async (verbs, at) => {
            warn.mockClear();
            const audit = new AuditChain();
            const setVisibility = vi.fn();
            const runner = new NousRunner({ nousDid: brainDid, nousName: 'Gate', bridge: { connected: true } as never, space: new SpatialMap(), audit, registry: { get: () => undefined, touch: vi.fn(), setVisibility } as never } as never);
            const actions = verbs.map(act);
            actions.splice(Math.min(at, actions.length), 0, act('noop', 99));
            await runner.executeActions(actions as unknown as BrainAction[], 5);
            expect(audit.length).toBe(0);
            expect(setVisibility).not.toHaveBeenCalled();
            expect(warn).toHaveBeenCalledTimes(verbs.length);
            expect(JSON.stringify(warn.mock.calls)).not.toContain(MARK);
        }), { seed, numRuns: routeRuns });
        warn.mockRestore();
    });
});
