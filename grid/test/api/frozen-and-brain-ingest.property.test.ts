/**
 * Triple Verification (Class A — 10-seed PBT) for:
 *   P-FROZEN-GATE-01  — Portal frozen/banned preHandler normalizes query strings,
 *                       fragments, and trailing slashes so sanctioned humans
 *                       cannot bypass portal action route gates.
 *   P-BRAIN-INGEST-01 — POST /api/v1/brain/events/batch rejects any batch
 *                       containing an event whose `brain_did` differs from the
 *                       authenticated caller's existence-DID with HTTP 403
 *                       `brain_did_mismatch` and ingests 0 rows.
 *
 * Exercises REAL `isPortalActionRoute`, REAL `registerFrozenCheck` (Fastify
 * inject), REAL `findBrainDidMismatch`, and REAL `POST /api/v1/brain/events/batch`
 * via `buildServer`.
 *
 * Control with FC_SEED (default 20261213) / FC_RUNS (default 1000).
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fc from 'fast-check';
import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import {
    isPortalActionRoute,
    normalizePortalPath,
    registerFrozenCheck,
} from '../../src/api/portal/check-frozen.js';
import {
    findBrainDidMismatch,
    registerBrainWireRoutes,
    type WireCoordinator,
    type WireRunner,
} from '../../src/api/routes/brain-wire.js';
import { tryDid } from '../../src/api/preHandlers/tryDid.js';
import type { GridServices } from '../../src/api/server.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { AuditChain } from '../../src/audit/chain.js';
import type { BrainTokenRecord, BrainTokenStore } from '../../src/db/stores/brain-token-store.js';
import type {
    BrainEventIngestStore,
    BrainWireEvent,
    IngestResult,
} from '../../src/db/stores/brain-event-ingest-store.js';
import type { BrainAction } from '../../src/integration/types.js';

const SEED = Number(process.env.FC_SEED ?? 20261213);
const RUNS = Number(process.env.FC_RUNS ?? 1000);
console.log(`[frozen-and-brain-ingest.property] seed=${SEED} runs=${RUNS}`);

const HUMAN_DID = 'did:noesis:human:0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef';
const GRID_NAME = 'genesis';
const NOUS_A_DID = 'did:noesis:nous:pbt-nous-alpha';
const NOUS_B_DID = 'did:noesis:nous:pbt-nous-beta';
const NOUS_C_DID = 'did:noesis:nous:pbt-nous-gamma';
const CIVIC_A_DID = 'did:civic:noesis:pbt-civic-alpha';

interface SanctionFlags {
    frozen: number;
    banned: number;
}

interface PortalRouteSpec {
    readonly method: 'POST' | 'PATCH';
    readonly basePath: string;
    readonly isAction: boolean;
}

const PORTAL_ROUTE_SPECS: readonly PortalRouteSpec[] = [
    { method: 'POST', basePath: '/api/v1/portal/community/posts', isAction: true },
    { method: 'POST', basePath: '/api/v1/portal/community/posts/7/replies', isAction: true },
    { method: 'PATCH', basePath: '/api/v1/portal/auth/me', isAction: true },
    { method: 'POST', basePath: '/api/v1/portal/nous/spawn', isAction: true },
    { method: 'POST', basePath: '/api/v1/portal/civic/apply', isAction: true },
    { method: 'POST', basePath: '/api/v1/portal/wallet/transfer', isAction: true },
    { method: 'POST', basePath: '/api/v1/portal/chat/onboard', isAction: true },
    { method: 'POST', basePath: '/api/v1/portal/community/follow/did:noesis:human:0x1', isAction: true },
    { method: 'POST', basePath: '/api/v1/portal/auth/verify', isAction: false },
];

class TrackingIngestStore implements BrainEventIngestStore {
    private readonly seen = new Map<string, BrainWireEvent>();

    async ingestBatch(events: BrainWireEvent[]): Promise<IngestResult> {
        let accepted = 0;
        let duplicate = 0;
        const acceptedKeys: string[] = [];
        for (const evt of events) {
            if (this.seen.has(evt.idempotencyKey)) {
                duplicate++;
            } else {
                this.seen.set(evt.idempotencyKey, evt);
                accepted++;
                acceptedKeys.push(evt.idempotencyKey);
            }
        }
        return { accepted, duplicate, total: events.length, acceptedKeys };
    }

    clear(): void {
        this.seen.clear();
    }

    size(): number {
        return this.seen.size;
    }

    allEvents(): BrainWireEvent[] {
        return Array.from(this.seen.values());
    }
}

const safeTokenArb = fc.stringMatching(/^[a-zA-Z0-9_=-]{0,16}$/);
const hex64Arb = fc.stringMatching(/^[0-9a-f]{64}$/);

describe('P-FROZEN-GATE-01 — Portal frozen/banned route normalization', () => {
    let portalApp: FastifyInstance;
    let currentFlags: SanctionFlags = { frozen: 0, banned: 0 };

    beforeAll(async () => {
        portalApp = Fastify({ logger: false });
        portalApp.addHook('preHandler', async (req) => {
            (req as typeof req & { session: { humanDid: string } }).session = { humanDid: HUMAN_DID };
        });

        const sanctionStore: GridServices['humanSanctionStore'] = {
            existsByDid: async () => true,
            setBanned: async () => {},
            setFrozen: async () => {},
            getFlags: async () => currentFlags,
        } as unknown as GridServices['humanSanctionStore'];

        registerFrozenCheck(portalApp, {
            clock: new WorldClock({ tickRateMs: 100_000 }),
            audit: new AuditChain(),
            humanSanctionStore: sanctionStore,
        } as unknown as GridServices);

        portalApp.post('/api/v1/portal/community/posts', async (_req, reply) => reply.send({ ok: true }));
        portalApp.post('/api/v1/portal/community/posts/:id/replies', async (_req, reply) => reply.send({ ok: true }));
        portalApp.patch('/api/v1/portal/auth/me', async (_req, reply) => reply.send({ ok: true }));
        portalApp.post('/api/v1/portal/nous/spawn', async (_req, reply) => reply.send({ ok: true }));
        portalApp.post('/api/v1/portal/civic/apply', async (_req, reply) => reply.send({ ok: true }));
        portalApp.post('/api/v1/portal/wallet/transfer', async (_req, reply) => reply.send({ ok: true }));
        portalApp.post('/api/v1/portal/chat/onboard', async (_req, reply) => reply.send({ ok: true }));
        portalApp.post('/api/v1/portal/community/follow/:did', async (_req, reply) => reply.send({ ok: true }));
        portalApp.post('/api/v1/portal/auth/verify', async (_req, reply) => reply.send({ ok: true }));

        await portalApp.ready();
    });

    afterAll(async () => {
        await portalApp.close().catch(() => {});
    });

    it('P-FROZEN-GATE-01 (pure): query string, fragment, and trailing slashes never change isPortalActionRoute verdict', () => {
        fc.assert(
            fc.property(
                fc.oneof(
                    fc.constantFrom(...PORTAL_ROUTE_SPECS.map((s) => s.basePath)),
                    fc.stringMatching(/^\/[a-z0-9/_-]{1,40}$/),
                ),
                safeTokenArb,
                safeTokenArb,
                fc.integer({ min: 0, max: 4 }),
                (basePath, queryVal, fragVal, slashCount) => {
                    const expected = isPortalActionRoute(basePath);
                    const slashes = '/'.repeat(slashCount);
                    expect(isPortalActionRoute(`${basePath}?k=${queryVal}`)).toBe(expected);
                    expect(isPortalActionRoute(`${basePath}#${fragVal}`)).toBe(expected);
                    expect(isPortalActionRoute(`${basePath}${slashes}`)).toBe(expected);
                    expect(isPortalActionRoute(`${basePath}${slashes}?k=${queryVal}#${fragVal}`)).toBe(expected);
                    expect(normalizePortalPath(`${basePath}${slashes}?k=${queryVal}#${fragVal}`)).toBe(
                        normalizePortalPath(basePath),
                    );
                },
            ),
            { seed: SEED, numRuns: RUNS },
        );
    });

    it('P-FROZEN-GATE-01 (Fastify preHandler): frozen/banned humans are always 403 on portal action routes regardless of query/trailing slash', async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.constantFrom(...PORTAL_ROUTE_SPECS),
                fc.boolean(),
                fc.boolean(),
                safeTokenArb,
                fc.constantFrom(0, 1),
                fc.constantFrom(0, 1),
                async (spec, addTrailingSlash, addQuery, queryVal, frozen, banned) => {
                    currentFlags = { frozen, banned };
                    const slash = addTrailingSlash ? '/' : '';
                    const query = addQuery ? `?x=${queryVal}` : '';
                    const url = `${spec.basePath}${slash}${query}`;

                    const res = await portalApp.inject({ method: spec.method, url });

                    if (spec.isAction && (banned === 1 || frozen === 1)) {
                        expect(res.statusCode).toBe(403);
                        expect(res.json()).toMatchObject({
                            error: banned === 1 ? 'human_banned' : 'human_frozen',
                        });
                    } else {
                        // Fastify's default router treats trailing slash on exact routes as 404
                        // when not blocked by preHandler; when preHandler does NOT block, it
                        // must never return 403 human_frozen/human_banned.
                        expect(res.statusCode).not.toBe(403);
                    }
                },
            ),
            { seed: SEED, numRuns: RUNS },
        );
    });
});

describe('P-BRAIN-INGEST-01 — Cross-Nous brain_did spoofing guard', () => {
    let gridApp: FastifyInstance;
    let jwtA: string;
    let ingestStore: TrackingIngestStore;
    let dispatchedCount = 0;

    beforeAll(async () => {
        const { privateKey, publicKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
        const jwk = await exportJWK(publicKey);
        const tokenRec: BrainTokenRecord = {
            brainDid: NOUS_A_DID,
            publicKeyJwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, alg: 'EdDSA' },
            issuedAt: Math.floor(Date.now() / 1000),
            expiresAt: Math.floor(Date.now() / 1000) + 86400,
            revoked: false,
        };

        const tokenStore = {
            async getByDid(brainDid: string) {
                return brainDid === NOUS_A_DID ? tokenRec : null;
            },
            async isRevoked() {
                return false;
            },
            async upsert() {},
            async insert() {},
            async revoke() {
                return false;
            },
        } as unknown as BrainTokenStore;

        const runner: WireRunner = {
            async executeActions(_actions: BrainAction[], _tick: number) {
                dispatchedCount++;
            },
        };

        const coordinator: WireCoordinator = {
            getRunnerByCivicDid(civicDid: string) {
                return civicDid === CIVIC_A_DID ? runner : undefined;
            },
        };

        ingestStore = new TrackingIngestStore();

        gridApp = Fastify({ logger: false });
        gridApp.addHook('onRequest', async (req) => {
            const ctx = await tryDid(req, { brainTokenStore: tokenStore });
            if (ctx) {
                req.didContext = ctx;
            }
        });

        registerBrainWireRoutes(gridApp, {
            clock: new WorldClock({ tickRateMs: 100_000 }),
            audit: new AuditChain(),
            gridName: GRID_NAME,
            coordinator,
            brainEventIngestStore: ingestStore,
        } as unknown as GridServices & {
            coordinator?: WireCoordinator;
            brainEventIngestStore?: BrainEventIngestStore;
        });
        await gridApp.ready();

        jwtA = await new SignJWT({ sub: CIVIC_A_DID })
            .setProtectedHeader({ alg: 'EdDSA' })
            .setIssuer(NOUS_A_DID)
            .setIssuedAt()
            .setExpirationTime('1h')
            .sign(privateKey);
    });

    afterAll(async () => {
        await gridApp.close().catch(() => {});
    });

    it('P-BRAIN-INGEST-01: batch accepts iff every event has brain_did === callerBrainDid; spoofed batches ingest 0 rows', async () => {
        const eventArb = fc.record({
            idempotency_key: hex64Arb,
            brain_did: fc.constantFrom(NOUS_A_DID, NOUS_B_DID, NOUS_C_DID),
            tick: fc.integer({ min: 0, max: 10_000 }),
            event_type: fc.constant('noop'),
            payload: fc.constant({ action_type: 'noop', channel: '', text: '', metadata: {} }),
        });

        await fc.assert(
            fc.asyncProperty(
                fc.array(eventArb, { minLength: 1, maxLength: 5 }),
                async (events) => {
                    ingestStore.clear();
                    dispatchedCount = 0;

                    const expectedMismatch = findBrainDidMismatch(events, NOUS_A_DID);

                    const res = await gridApp.inject({
                        method: 'POST',
                        url: '/api/v1/brain/events/batch',
                        payload: { events },
                        headers: { authorization: `Bearer ${jwtA}` },
                    });

                    if (expectedMismatch !== -1) {
                        expect(res.statusCode).toBe(403);
                        expect(res.json()).toMatchObject({
                            error: 'brain_did_mismatch',
                            index: expectedMismatch,
                        });
                        expect(ingestStore.size()).toBe(0);
                        expect(dispatchedCount).toBe(0);
                    } else {
                        expect(res.statusCode).toBe(200);
                        const body = res.json() as { accepted: number; duplicate: number; total: number };
                        expect(body.accepted + body.duplicate).toBe(events.length);
                        expect(body.total).toBe(events.length);
                        for (const stored of ingestStore.allEvents()) {
                            expect(stored.brainDid).toBe(NOUS_A_DID);
                        }
                    }
                },
            ),
            { seed: SEED, numRuns: RUNS },
        );
    });
});
