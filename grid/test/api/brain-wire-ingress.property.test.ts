import Fastify, { type FastifyInstance } from 'fastify';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findInvalidWireAction, knownWireActionType, matchingWireEvent, registerBrainWireRoutes } from '../../src/api/routes/brain-wire.js';
import type { GridServices } from '../../src/api/server.js';
import type { BrainAction } from '../../src/integration/types.js';
import type { BrainWireEvent } from '../../src/db/stores/brain-event-ingest-store.js';
import { stage0WireDenies } from '../../src/api/brain-catalog/stage0-gate.js';
import { STAGE0_WIRE_POLICY } from '../../src/api/brain-catalog/stage0-wire-policy.js';

const seed = Number(process.env.PBT_SEED ?? '1729');
const numRuns = Number(process.env.PBT_RUNS ?? '10000');
const routeRuns = Number(process.env.PBT_ROUTE_RUNS ?? '40');
console.log(`[P-GOALINGRESS-01/02] seed=${seed} pure=${numRuns} route=${routeRuns}`);

const known = Object.keys(STAGE0_WIRE_POLICY);
const action = (verb: string, index = 0) => ({ action_type: verb, channel: '', text: '', metadata: { index } });
const validList = fc.array(fc.constantFrom(...known), { maxLength: 8 }).map(v => v.map(action));
/** What Stage 0 lets through; which verbs those are is stage0-gate.property.test.ts's to check. */
const permittedList = fc.array(fc.constantFrom(...known.filter(v => !stage0WireDenies({ action_type: v as BrainAction['action_type'] }))),
    { minLength: 1, maxLength: 8 }).map(v => v.map(action));
const invalidVerb = fc.oneof(
    fc.uuid().map(id => `unreviewed_${id}`),
    fc.constantFrom('__proto__', 'constructor', 'toString', ''),
    fc.integer(), fc.boolean(), fc.constant(null),
);
const invalidAction = fc.oneof(
    invalidVerb.map(action_type => ({ action_type, channel: '', text: '', metadata: {} })),
    fc.constantFrom(null, [], {}, 0, 'noop'),
);

const brainDid = 'did:noesis:nous:wire-ingress';
const civicDid = 'did:civic:noesis:wire-ingress';
function event(payload: unknown, event_type: unknown, index: number) {
    return {
        brain_did: brainDid, event_type, payload, tick: index,
        idempotency_key: index.toString(16).padStart(64, '0'),
    };
}

describe('P-GOALINGRESS-01/02 pure discriminant preflight', () => {
    it('rejects the first malformed or unknown action across generated batches', () => {
        fc.assert(fc.property(validList, invalidAction, validList, (prefix, invalid, suffix) => {
            expect(findInvalidWireAction([...prefix, invalid, ...suffix])).toBe(prefix.length);
            expect(findInvalidWireAction(prefix.concat(suffix))).toBe(-1);
        }), { seed, numRuns });
    });

    it('requires exact known event/action equality, regardless of other payload data', () => {
        fc.assert(fc.property(fc.constantFrom(...known), fc.constantFrom(...known), invalidAction, fc.jsonValue(),
            (eventType, payloadType, invalid, metadata) => {
                expect(matchingWireEvent(eventType, { action_type: payloadType, metadata })).toBe(eventType === payloadType);
                expect(matchingWireEvent(eventType, invalid)).toBe(false);
                expect(matchingWireEvent('unknown', { action_type: 'unknown' })).toBe(false);
            }), { seed, numRuns });
        expect(knownWireActionType(Object.create({ action_type: 'noop' }))).toBeUndefined();
    });
});

describe('Stage 0 wire ingress preflight', () => {
    let app: FastifyInstance;
    let lookups = 0;
    const dispatched: Array<{ actions: BrainAction[]; tick: number }> = [];
    const ingested: BrainWireEvent[] = [];
    function reset() {
        lookups = 0;
        dispatched.length = 0;
        ingested.length = 0;
    }
    function expectNoEffects() {
        expect(lookups).toBe(0);
        expect(dispatched).toEqual([]);
        expect(ingested).toEqual([]);
    }

    beforeAll(async () => {
        app = Fastify({ logger: false });
        app.addHook('onRequest', async req => {
            req.didContext = { did: civicDid, operatorDid: brainDid, tier: 'civic_member' };
        });
        registerBrainWireRoutes(app, {
            gridName: 'genesis',
            coordinator: {
                getRunnerByCivicDid() {
                    lookups++;
                    return {
                        async executeActions(actions: BrainAction[], tick: number) {
                            dispatched.push({ actions, tick });
                        },
                    };
                },
            },
            brainEventIngestStore: {
                async ingestBatch(events: BrainWireEvent[]) {
                    ingested.push(...events);
                    return {
                        total: events.length, accepted: events.length, duplicate: 0,
                        acceptedKeys: events.map(e => e.idempotencyKey),
                    };
                },
            },
        } as unknown as GridServices);
        await app.ready();
    });
    afterAll(async () => { await app.close(); });

    it('P-GOALINGRESS-01 rejects a malformed or unknown action in any position before runner lookup', async () => {
        await fc.assert(fc.asyncProperty(validList, invalidAction, validList, async (prefix, invalid, suffix) => {
            reset();
            const response = await app.inject({
                method: 'POST', url: '/api/v1/brain/actions',
                payload: { tick: 1, actions: [...prefix, invalid, ...suffix] },
            });
            expect(response.statusCode).toBe(400);
            expectNoEffects();
        }), { seed, numRuns: routeRuns });
    });

    it('P-GOALINGRESS-01 rejects unknown or mismatched replay payloads before any ingest and lookup', async () => {
        await fc.assert(fc.asyncProperty(validList, invalidAction, fc.constantFrom(...known), validList, fc.boolean(),
            async (prefix, invalid, verb, suffix, mismatch) => {
                reset();
                const wrong = known.find(t => t !== verb)!;
                const events = [
                    ...prefix.map((p, i) => event(p, p.action_type, i + 1)),
                    event(mismatch ? action(wrong) : invalid, verb, prefix.length + 1),
                    ...suffix.map((p, i) => event(p, p.action_type, prefix.length + i + 2)),
                ];
                const response = await app.inject({ method: 'POST', url: '/api/v1/brain/events/batch', payload: { events } });
                expect(response.statusCode).toBe(400);
                expect(response.json()).toMatchObject({ error: 'invalid_event', index: prefix.length });
                expectNoEffects();
            }), { seed, numRuns: routeRuns });
    });

    it('rejects equal but unknown replay verbs and non-object request bodies', async () => {
        for (const [url, payload] of [
            ['/api/v1/brain/events/batch', { events: [event(action('unknown'), 'unknown', 1)] }],
            ['/api/v1/brain/actions', 'null'],
            ['/api/v1/brain/events/batch', 'null'],
        ] as const) {
            reset();
            const response = await app.inject({
                method: 'POST', url, payload, headers: { 'content-type': 'application/json' },
            });
            expect(response.statusCode).toBe(400);
            expectNoEffects();
        }
    });

    it('P-GOALINGRESS-02 preserves permitted-action ordering and original values in both paths', async () => {
        await fc.assert(fc.asyncProperty(permittedList, fc.nat(), async (actions, tick) => {
            reset();
            const response = await app.inject({ method: 'POST', url: '/api/v1/brain/actions', payload: { actions, tick } });
            expect(response.statusCode).toBe(200);
            expect(response.json()).toEqual({ accepted: actions.length, ok: true });
            expect(dispatched).toEqual([{ actions, tick }]);
            expect(ingested).toEqual([]);
            reset();
            const events = actions.map((p, i) => event(p, p.action_type, i + 1));
            const replay = await app.inject({ method: 'POST', url: '/api/v1/brain/events/batch', payload: { events } });
            expect(replay.statusCode).toBe(200);
            expect(replay.json()).toEqual({ accepted: events.length, duplicate: 0, total: events.length });
            expect(dispatched).toEqual(events.map(e => ({ actions: [e.payload], tick: e.tick })));
            expect(ingested.map(e => ({ payload: e.payload, eventType: e.eventType, tick: e.tick })))
                .toEqual(events.map(e => ({ payload: e.payload, eventType: e.event_type, tick: e.tick })));
        }), { seed, numRuns: routeRuns });
    });
});
