/**
 * Wave-F3 Grid Integrity Property + Regression Suite:
 *   - P-AUDITPRIV-01: Audit trail allowlist/per-DID redaction & drift-alert DID hashing
 *   - P-AUDITPRIV-02: Audit trail & firehose frozen-DID enforcement (4403 close)
 *   - P-AUDITCHAIN-01: AuditChain.stableStringify undefined-key round-trip parity & DM target guard
 *   - P-AUDITCHAIN-02: AuditReconcile COUNT(*) vs MAX(id) interior-gap detection & replay
 *   - P-REL-TICK-01: RelationshipListener missing-tick NaN-free fallback & snapshot clamping
 *   - P-PROJBOARD-01: Project Boards brain_tokens expiry & FOR SHARE / verifyLockedBrain check
 *   - P-PROJBOARD-02: Project Boards readers normalization, LIMIT 200 & corrupt-row isolation
 *   - P-LOGOS-01: LogosEngine.enact/amend strict isLaw + bounded depth <= 32 validation
 *   - P-LOGOS-02: LogosEngine reputation_above unknown-tier fail-closed & LoreQuotaTracker pruning
 */

import { createHash } from 'node:crypto';
import { describe, it, expect, vi } from 'vitest';
import fc from 'fast-check';
import Fastify from 'fastify';
import fastifyWebsocket from '@fastify/websocket';
import { WebSocket as WsClient } from 'ws';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import { buildServer, buildServerWithHub, type GridServices } from '../../src/api/server.js';
import { registerVisitorAuditTrailRoute } from '../../src/api/routes/visitor-audit-trail.js';
import { registerAuditFirehoseRoute } from '../../src/api/routes/audit-firehose.js';
import { registerGovernanceOperatorRoutes } from '../../src/api/operator/governance-laws.js';
import { COOKIE_NAME, startSession } from '../../src/api/portal/auth.js';
import type { OperatorGrant } from '../../src/api/preHandlers/operatorAuth.js';
import { WsFirehoseHub } from '../../src/audit/firehose-hub.js';
import { AuditChain } from '../../src/audit/chain.js';
import type { AuditEntry } from '../../src/audit/types.js';
import { isAllowlisted } from '../../src/audit/broadcast-allowlist.js';
import { AuditReconcile } from '../../src/db/audit-reconcile.js';
import type { DatabaseConnection } from '../../src/db/connection.js';
import type { IAuditStore } from '../../src/db/types.js';
import type { BrainTokenRecord, BrainTokenStore } from '../../src/db/stores/brain-token-store.js';
import type { CivicDidStore } from '../../src/civic-registry/civic-did-store.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { SpatialMap } from '../../src/space/map.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { InvalidLawError, MAX_CONDITION_DEPTH, isCondition, isLaw } from '../../src/logos/law-shape.js';
import type { Law, RuleCondition } from '../../src/logos/types.js';
import { LoreQuotaTracker } from '../../src/lore/LoreQuotaTracker.js';
import { NousRegistry } from '../../src/registry/registry.js';
import { NousRunner } from '../../src/integration/nous-runner.js';
import type { BrainAction, IBrainBridge } from '../../src/integration/types.js';
import { RelationshipListener } from '../../src/relationships/listener.js';
import { RelationshipStorage } from '../../src/relationships/storage.js';
import { DEFAULT_RELATIONSHIP_CONFIG } from '../../src/relationships/config.js';
import { canonicalEdge, decayedWeight, sortedPairKey, warmthBucket } from '../../src/relationships/canonical.js';
import type { Edge } from '../../src/relationships/types.js';
import {
    MAX_BOARD_REVISIONS,
    buildRevision,
    canRead,
    changeReaders,
    normalizeReaders,
    parseRevisionRow,
    type Board,
} from '../../src/project-boards.js';
import { withOperatorContext } from '../helpers/operator-session.js';

// The handlers behind actions Stage 0 closes to a Nous, tested with the gate held open (stage0-gate.property.test.ts tests the gate).
vi.mock('../../src/api/brain-catalog/stage0-gate.js', async (original) => ({
    ...(await original<object>()), stage0RouteDenies: () => false, stage0WireDenies: () => false,
}));

const SEED = Number(process.env['PBT_SEED'] ?? 20261213);
const RUNS = Number(process.env['PBT_RUNS'] ?? 1000);
console.info(`[wave-f3-grid-integrity] seed=${SEED} runs=${RUNS}`);

// ── 1. P-AUDITPRIV-01 & P-AUDITPRIV-02 ────────────────────────────────────────

describe('P-AUDITPRIV-01 & P-AUDITPRIV-02: Audit trail, firehose, and drift-alerts privacy & frozen-DID guards', () => {
    const GRID = 'genesis';
    const CIVIC_A = 'did:civic:noesis:f3-alice';
    const CIVIC_B = 'did:civic:noesis:f3-bob';
    const HUMAN_VISITOR = 'did:noesis:human:0xf3visitor';
    const OP_DID = 'did:noesis:human:0xf3operator';
    const OP_ALLOW = new Map<string, OperatorGrant>([
        [OP_DID, { operatorId: 'op:22222222-2222-4222-8222-222222222222', tier: 5 }],
    ]);

    it('filters non-allowlisted events, redacts cross-DID & frozen civic_member payloads, and hashes public drift actor_did', async () => {
        const frozenSet = new Set<string>();
        const audit = new AuditChain();
        const { app } = buildServerWithHub({
            clock: new WorldClock({ tickRateMs: 100_000 }),
            space: new SpatialMap(),
            logos: new LogosEngine(),
            audit,
            gridName: GRID,
            operatorAllowlist: OP_ALLOW,
            presenceService: {
                isFrozen: async (did: string) => frozenSet.has(did),
            } as unknown as GridServices['presenceService'],
        });
        await app.ready();

        try {
            const tokenA = await startSession({ sub: CIVIC_A }, 3600);
            const visitorCookie = await startSession({ did: HUMAN_VISITOR, grid_name: GRID }, 3600);
            const opCookie = await startSession({ did: OP_DID, grid_name: GRID }, 3600);

            // Seed allowlisted + non-allowlisted + cross-citizen + targeted + world-heartbeat events
            audit.append('nous.spoke', CIVIC_A, { channel: 'agora', secret_note: 'own', tick: 1 });
            audit.append('nous.spoke', CIVIC_B, { channel: 'agora', secret_note: 'other', tick: 2 });
            audit.append('nous.moved', CIVIC_B, { to: 'market', tick: 3 }, CIVIC_A); // targetDid === CIVIC_A
            audit.append('tick', 'did:noesis:system', { tick: 4, epoch: 0 });
            audit.append('portal.notification_dispatched', CIVIC_A, { private_queue: 'leak', tick: 5 });
            audit.append('trade.rejected', CIVIC_B, { reason: 'private', tick: 6 });

            // 1. Anonymous visitor: sees ONLY the 4 allowlisted events, all redacted
            const anonRes = await app.inject({ method: 'GET', url: '/api/v1/audit/trail' });
            expect(anonRes.statusCode).toBe(200);
            const anonEntries = anonRes.json().entries as Array<Record<string, unknown>>;
            expect(anonEntries).toHaveLength(4);
            expect(anonEntries.every((e) => isAllowlisted(String(e.event_type)))).toBe(true);
            expect(anonEntries.every((e) => Object.keys(e.payload as object).length === 0)).toBe(true);
            expect(anonEntries.some((e) => e.actor_did === CIVIC_A || e.actor_did === CIVIC_B)).toBe(false);

            // 2. Human visitor session: also redacted, zero non-allowlisted events
            const humanRes = await app.inject({
                method: 'GET',
                url: '/api/v1/audit/trail',
                cookies: { [COOKIE_NAME]: visitorCookie },
            });
            expect(humanRes.statusCode).toBe(200);
            expect(humanRes.json().entries).toEqual(anonEntries);

            // 3. Active civic_member CIVIC_A: sees full entry for own actor, targeted at CIVIC_A, and 'tick',
            //    but redacted entry for CIVIC_B's untargeted 'nous.spoke', and zero non-allowlisted events
            const civicRes = await app.inject({
                method: 'GET',
                url: '/api/v1/audit/trail',
                headers: { authorization: `Bearer ${tokenA}` },
            });
            expect(civicRes.statusCode).toBe(200);
            const civicEntries = civicRes.json().entries as Array<{
                event_type: string;
                actor_did: string;
                payload: Record<string, unknown>;
            }>;
            expect(civicEntries).toHaveLength(4);
            // Entry 0: CIVIC_A's own nous.spoke -> full
            expect(civicEntries[0].actor_did).toBe(CIVIC_A);
            expect(civicEntries[0].payload).toEqual({ channel: 'agora', secret_note: 'own', tick: 1 });
            // Entry 1: CIVIC_B's untargeted nous.spoke -> redacted!
            expect(civicEntries[1].actor_did).toBe('nous');
            expect(civicEntries[1].payload).toEqual({});
            // Entry 2: CIVIC_B targeting CIVIC_A -> full
            expect(civicEntries[2].actor_did).toBe(CIVIC_B);
            expect(civicEntries[2].payload).toEqual({ to: 'market', tick: 3 });
            // Entry 3: tick -> full
            expect(civicEntries[3].event_type).toBe('tick');
            expect(civicEntries[3].payload).toEqual({ tick: 4, epoch: 0 });

            // 4. Freeze CIVIC_A -> demoted to redacted non-civic view for ALL entries
            frozenSet.add(CIVIC_A);
            const frozenRes = await app.inject({
                method: 'GET',
                url: '/api/v1/audit/trail',
                headers: { authorization: `Bearer ${tokenA}` },
            });
            expect(frozenRes.statusCode).toBe(200);
            expect(frozenRes.json().entries).toEqual(anonEntries);
            frozenSet.delete(CIVIC_A);

            // 5. Drift alerts: hashed actor_did for non-operators, raw actor_did for verified operator
            const expectedHashA = createHash('sha256').update(CIVIC_A).digest('hex');
            const expectedHashB = createHash('sha256').update(CIVIC_B).digest('hex');
            for (const headersOrCookies of [
                {},
                { headers: { authorization: `Bearer ${tokenA}` } },
                { cookies: { [COOKIE_NAME]: visitorCookie } },
            ]) {
                const driftPublic = await app.inject({
                    method: 'GET',
                    url: '/api/v1/audit/drift-alerts',
                    ...headersOrCookies,
                });
                expect(driftPublic.statusCode).toBe(200);
                const alerts = driftPublic.json().alerts as Array<{ actor_did: string; event_type: string }>;
                expect(alerts).toHaveLength(2);
                expect(alerts[0].actor_did).toBe(expectedHashA);
                expect(alerts[1].actor_did).toBe(expectedHashB);
            }

            const driftOp = await app.inject({
                method: 'GET',
                url: '/api/v1/audit/drift-alerts',
                cookies: { [COOKIE_NAME]: opCookie },
            });
            expect(driftOp.statusCode).toBe(200);
            const opAlerts = driftOp.json().alerts as Array<{ actor_did: string }>;
            expect(opAlerts[0].actor_did).toBe(CIVIC_A);
            expect(opAlerts[1].actor_did).toBe(CIVIC_B);
        } finally {
            await app.close();
        }
    });

    it('property: generated audit streams and caller states satisfy P-AUDITPRIV-01 & P-AUDITPRIV-02', async () => {
        const eventGen = fc.record({
            eventType: fc.constantFrom(
                'nous.spoke',
                'nous.moved',
                'tick',
                'portal.notification_dispatched',
                'trade.rejected',
                'reflection.completed',
            ),
            actor: fc.constantFrom(CIVIC_A, CIVIC_B),
            target: fc.constantFrom<string | undefined>(undefined, CIVIC_A, CIVIC_B),
            tick: fc.nat(500),
        });
        const callerGen = fc.record({
            mode: fc.constantFrom<'anon' | 'civicA' | 'civicB'>('anon', 'civicA', 'civicB'),
            frozen: fc.boolean(),
            limit: fc.integer({ min: 1, max: 10 }),
        });

        let frozenFlag = false;
        let currentAudit = new AuditChain();
        let activeDidCtx: { did: string; tier: 'civic_member' } | null = null;

        const app = Fastify({ logger: false });
        app.addHook('onRequest', async (req) => {
            req.didContext = activeDidCtx;
        });
        registerVisitorAuditTrailRoute(app, {
            get audit() {
                return currentAudit;
            },
            presenceService: {
                isFrozen: async () => frozenFlag,
            },
        } as unknown as GridServices);
        await app.ready();

        try {
            await fc.assert(
                fc.asyncProperty(
                    fc.array(eventGen, { minLength: 1, maxLength: 12 }),
                    callerGen,
                    async (events, caller) => {
                        currentAudit = new AuditChain();
                        for (const ev of events) {
                            currentAudit.append(ev.eventType, ev.actor, { tick: ev.tick, data: 'v' }, ev.target);
                        }
                        frozenFlag = caller.frozen;
                        const callerDid = caller.mode === 'civicA' ? CIVIC_A : caller.mode === 'civicB' ? CIVIC_B : null;
                        activeDidCtx = callerDid ? { did: callerDid, tier: 'civic_member' } : null;

                        const res = await app.inject({
                            method: 'GET',
                            url: `/api/v1/audit/trail?limit=${caller.limit}`,
                        });
                        expect(res.statusCode).toBe(200);
                        const entries = res.json().entries as Array<{
                            tick: number;
                            event_type: string;
                            actor_did: string;
                            payload: Record<string, unknown>;
                        }>;

                        const expectedAllowlisted = currentAudit
                            .all()
                            .filter((e) => isAllowlisted(e.eventType))
                            .slice(-caller.limit);

                        expect(entries).toHaveLength(expectedAllowlisted.length);
                        for (let i = 0; i < entries.length; i++) {
                            const src = expectedAllowlisted[i];
                            const got = entries[i];
                            expect(isAllowlisted(got.event_type)).toBe(true);
                            const relevant =
                                callerDid !== null &&
                                !caller.frozen &&
                                (src.actorDid === callerDid || src.targetDid === callerDid || src.eventType === 'tick');
                            if (relevant) {
                                expect(got.actor_did).toBe(src.actorDid);
                                expect(got.payload).toEqual(src.payload);
                            } else {
                                expect(got.actor_did).toBe(src.eventType.split('.')[0]);
                                expect(got.payload).toEqual({});
                            }
                        }
                    },
                ),
                { seed: SEED, numRuns: RUNS },
            );
        } finally {
            await app.close();
        }
    });

    it('audit firehose enforces D-SEC-06 iss->sub binding in fallback tryDid and closes frozen DIDs with 4403', async () => {
        const NOUS_A = 'did:noesis:nous:f3-firehose-a';
        const { privateKey, publicKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
        const jwk = await exportJWK(publicKey);
        const rec: BrainTokenRecord = {
            brainDid: NOUS_A,
            publicKeyJwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, alg: 'EdDSA' },
            issuedAt: Math.floor(Date.now() / 1000),
            expiresAt: Math.floor(Date.now() / 1000) + 3600,
            revoked: false,
            operatorDid: null,
        };
        const brainTokenStore = {
            getByDid: async (d: string) => (d === NOUS_A ? rec : null),
            isRevoked: async () => false,
        } as unknown as BrainTokenStore;
        const civicDidStore = {
            getByExistenceDid: async (g: string, d: string) =>
                g === GRID && d === NOUS_A ? { civicDid: CIVIC_A, existenceDid: NOUS_A, status: 'active' as const } : null,
        } as unknown as CivicDidStore;
        const frozenSet = new Set<string>();

        const directApp = Fastify({ logger: false });
        const audit = new AuditChain();
        const hub = new WsFirehoseHub(audit, GRID);
        await directApp.register(fastifyWebsocket);
        await directApp.register(async (instance) => {
            registerAuditFirehoseRoute(instance, hub, {
                brainTokenStore,
                civicDidStore,
                gridName: GRID,
                presenceService: { isFrozen: async (did: string) => frozenSet.has(did) },
            });
        });
        await directApp.listen({ port: 0, host: '127.0.0.1' });
        const addr = directApp.server.address();
        if (!addr || typeof addr === 'string') throw new Error('no port');
        const wsUrl = `ws://127.0.0.1:${addr.port}/api/v1/audit/firehose`;

        const mint = (sub: string) =>
            new SignJWT({ sub })
                .setProtectedHeader({ alg: 'EdDSA' })
                .setIssuer(NOUS_A)
                .setIssuedAt()
                .setExpirationTime('1h')
                .sign(privateKey);

        try {
            // 1. Frozen bound Civic-DID -> closed 4403 civic_did_frozen before hub.onConnect
            frozenSet.add(CIVIC_A);
            const validJwt = await mint(CIVIC_A);
            const closedResult = await new Promise<{ code: number; reason: string }>((resolve, reject) => {
                const ws = new WsClient(wsUrl, { headers: { authorization: `Bearer ${validJwt}` } });
                const t = setTimeout(() => reject(new Error('close timeout')), 3000);
                ws.once('close', (code, reason) => {
                    clearTimeout(t);
                    resolve({ code, reason: reason.toString() });
                });
            });
            expect(closedResult.code).toBe(4403);
            expect(closedResult.reason).toBe('civic_did_frozen');
            frozenSet.delete(CIVIC_A);

            // 2. Spoofed sub (CIVIC_B signed by NOUS_A) -> fallback tryDid rejects iss->sub mismatch,
            //    demoting caller to anonymous visitor (receives redacted visitor frame, NOT CIVIC_B's payload!)
            const spoofJwt = await mint(CIVIC_B);
            const spoofFrames = await new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
                const ws = new WsClient(wsUrl, { headers: { authorization: `Bearer ${spoofJwt}` } });
                const frames: Array<Record<string, unknown>> = [];
                const t = setTimeout(() => reject(new Error('spoof frame timeout')), 3000);
                ws.on('message', (buf) => {
                    const parsed = JSON.parse(buf.toString()) as Record<string, unknown>;
                    frames.push(parsed);
                    if (frames.length === 1) {
                        audit.append('nous.spoke', CIVIC_B, { secret: 'bob-payload', tick: 9 });
                    } else if (frames.length === 2) {
                        clearTimeout(t);
                        ws.close();
                        resolve(frames);
                    }
                });
            });
            expect(spoofFrames[0].type).toBe('hello');
            const evEntry = spoofFrames[1].entry as Record<string, unknown>;
            expect(evEntry.family).toBe('nous');
            expect(evEntry).not.toHaveProperty('payload');
            expect(evEntry).not.toHaveProperty('actorDid');
        } finally {
            await hub.close();
            await directApp.close();
        }
    });
});

// ── 2. P-AUDITCHAIN-01 & P-AUDITCHAIN-02 ─────────────────────────────────────

function reorderObjectKeys(value: unknown): unknown {
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(reorderObjectKeys);
    const obj = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(obj).sort().reverse()) {
        Object.defineProperty(out, k, {
            value: reorderObjectKeys(obj[k]),
            enumerable: true,
            configurable: true,
            writable: true,
        });
    }
    return out;
}

describe('P-AUDITCHAIN-01 & P-AUDITCHAIN-02: AuditChain undefined-key parity, DM target guard & interior-gap reconcile', () => {
    const jsonWithUndefinedArb: fc.Arbitrary<unknown> = fc.letrec((tie) => ({
        val: fc.oneof(
            { maxDepth: 3 },
            fc.constant(undefined),
            fc.constant(null),
            fc.boolean(),
            fc.integer({ min: -10_000, max: 10_000 }),
            fc.string({ maxLength: 24 }),
            fc.array(tie('val'), { maxLength: 4 }),
            fc.dictionary(fc.string({ minLength: 1, maxLength: 8 }), tie('val'), { maxKeys: 5 }),
        ),
    })).val;

    const payloadWithUndefinedArb = fc.dictionary(
        fc.string({ minLength: 1, maxLength: 10 }),
        jsonWithUndefinedArb,
        { maxKeys: 6 },
    );

    it('P-AUDITCHAIN-01: stableStringify and AuditChain.verify survive JSON.stringify + MySQL key reorder with undefined keys', () => {
        fc.assert(
            fc.property(fc.array(payloadWithUndefinedArb, { minLength: 1, maxLength: 6 }), (payloads) => {
                const chain = new AuditChain();
                for (let i = 0; i < payloads.length; i++) {
                    const p = payloads[i];
                    const persistedPayload = reorderObjectKeys(
                        JSON.parse(JSON.stringify(p)),
                    ) as Record<string, unknown>;
                    expect(AuditChain.stableStringify(p)).toBe(AuditChain.stableStringify(persistedPayload));
                    chain.append('nous.spoke', `did:noesis:n${i}`, p);
                }
                expect(chain.verify().valid).toBe(true);

                // Simulate full MySQL JSON column write + read-back with reversed key order
                const reloaded: AuditEntry[] = chain.all().map((e) => ({
                    ...e,
                    payload: reorderObjectKeys(JSON.parse(JSON.stringify(e.payload))) as Record<string, unknown>,
                }));
                const restored = new AuditChain();
                restored.loadEntries(reloaded);
                expect(restored.verify()).toEqual({ valid: true, legacyHashed: 0 });
                expect(restored.head).toBe(chain.head);
            }),
            { seed: SEED, numRuns: RUNS },
        );
    });

    it('P-AUDITCHAIN-01: NousRunner direct_message rejects missing or empty target_did without appending undefined targetDid', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            await fc.assert(
                fc.asyncProperty(
                    fc.oneof<unknown>(
                        fc.constant(undefined),
                        fc.constant(null),
                        fc.constant(''),
                        fc.integer(),
                        fc.boolean(),
                        fc.constantFrom('did:noesis:hermes', 'did:noesis:nous:peer1'),
                    ),
                    async (rawTarget) => {
                        const audit = new AuditChain();
                        const space = new SpatialMap();
                        const registry = new NousRegistry();
                        const bridge: IBrainBridge = {
                            connected: true,
                            sendTick: async () => [],
                            sendMessage: async () => [],
                            getState: async () => ({}),
                            queryMemory: async () => ({ entries: [] }),
                            forceTelos: async () => ({ telos_hash_before: 'a'.repeat(64), telos_hash_after: 'b'.repeat(64) }),
                        };
                        const runner = new NousRunner({
                            nousDid: 'did:noesis:sophia',
                            nousName: 'Sophia',
                            bridge,
                            space,
                            audit,
                            registry,
                            economy: { validateTransfer: () => ({ valid: true }) } as unknown as Parameters<typeof NousRunner>[0]['economy'],
                        });
                        const action = {
                            action_type: 'direct_message',
                            channel: 'direct',
                            text: 'hello peer',
                            metadata: rawTarget === undefined ? {} : { target_did: rawTarget },
                        } as unknown as BrainAction;

                        await runner.executeActions([action], 7);
                        const dms = audit.query({ eventType: 'nous.direct_message' });
                        const valid = typeof rawTarget === 'string' && rawTarget.length > 0;
                        expect(dms).toHaveLength(valid ? 1 : 0);
                        if (valid) {
                            expect(dms[0].payload['targetDid']).toBe(rawTarget);
                            expect(Object.values(dms[0].payload).some((v) => v === undefined)).toBe(false);
                        }
                    },
                ),
                { seed: SEED, numRuns: RUNS },
            );
        } finally {
            warnSpy.mockRestore();
        }
    });

    it('P-AUDITCHAIN-02: AuditReconcile detects and replays arbitrary interior and tail missing IDs', async () => {
        const infoSpy = vi.spyOn((await import('../../src/util/logger.js')).logger, 'info').mockImplementation(() => {});
        const warnSpy = vi.spyOn((await import('../../src/util/logger.js')).logger, 'warn').mockImplementation(() => {});
        try {
            await fc.assert(
                fc.asyncProperty(
                    fc.integer({ min: 1, max: 25 }),
                    fc.array(fc.boolean(), { minLength: 25, maxLength: 25 }),
                    async (len, keepMask) => {
                        const chain = new AuditChain();
                        const persisted = new Map<number, AuditEntry>();
                        for (let i = 1; i <= len; i++) {
                            const entry = chain.append('nous.spoke', `did:noesis:n${i}`, { tick: i });
                            if (keepMask[i - 1]) {
                                persisted.set(entry.id!, entry);
                            }
                        }

                        const store: IAuditStore = {
                            append: async (_grid, entry) => {
                                persisted.set(entry.id!, entry);
                            },
                            loadAll: async () => [...persisted.values()].sort((a, b) => (a.id ?? 0) - (b.id ?? 0)),
                        };

                        const db = {
                            query: async <T>(sql: string, params: unknown[]): Promise<T[]> => {
                                if (sql.includes('MAX(id)')) {
                                    const ids = [...persisted.keys()];
                                    const maxId = ids.length === 0 ? 0 : Math.max(...ids);
                                    return [{ max_id: maxId, cnt: ids.length } as unknown as T];
                                }
                                if (sql.includes('SELECT id FROM audit_trail')) {
                                    const cap = Number(params[1]);
                                    return [...persisted.keys()]
                                        .filter((id) => id <= cap)
                                        .sort((a, b) => a - b)
                                        .map((id) => ({ id } as unknown as T));
                                }
                                return [];
                            },
                            execute: async () => ({} as never),
                            getPool: () => {
                                throw new Error('unused');
                            },
                        } as unknown as DatabaseConnection;

                        const reconcile = new AuditReconcile(chain, store, db, 'genesis');
                        await reconcile.run();

                        // Every interior AND tail gap must now be persisted
                        expect(persisted.size).toBe(len);
                        for (let i = 1; i <= len; i++) {
                            expect(persisted.has(i)).toBe(true);
                        }

                        // Loaded chain verifies cleanly
                        const reloaded = await store.loadAll('genesis');
                        const restored = new AuditChain();
                        restored.loadEntries(reloaded);
                        expect(restored.verify().valid).toBe(true);
                        expect(restored.head).toBe(chain.head);
                    },
                ),
                { seed: SEED, numRuns: RUNS },
            );
        } finally {
            infoSpy.mockRestore();
            warnSpy.mockRestore();
        }
    });
});

// ── 3. P-REL-TICK-01 ──────────────────────────────────────────────────────────

describe('P-REL-TICK-01: RelationshipListener missing-tick fallback & RelationshipStorage.snapshot clamping', () => {
    const DIDS = ['did:noesis:alpha', 'did:noesis:beta', 'did:noesis:gamma', 'did:noesis:delta'] as const;

    type RelOp =
        | { kind: 'tick'; tick: number }
        | { kind: 'spoke'; a: number; b: number; tick?: number }
        | { kind: 'settled'; a: number; b: number; tick?: number }
        | { kind: 'reviewed_fail'; a: number; b: number; tick?: number }
        | { kind: 'telos'; a: number; b: number; tick?: number }
        | { kind: 'reset' };

    const optTick = fc.option(fc.nat(200), { nil: undefined });
    const relOpArb: fc.Arbitrary<RelOp> = fc.oneof(
        fc.record({ kind: fc.constant('tick' as const), tick: fc.nat(200) }),
        fc.record({ kind: fc.constant('spoke' as const), a: fc.nat(3), b: fc.nat(3), tick: optTick }),
        fc.record({ kind: fc.constant('settled' as const), a: fc.nat(3), b: fc.nat(3), tick: optTick }),
        fc.record({ kind: fc.constant('reviewed_fail' as const), a: fc.nat(3), b: fc.nat(3), tick: optTick }),
        fc.record({ kind: fc.constant('telos' as const), a: fc.nat(3), b: fc.nat(3), tick: optTick }),
        fc.constant({ kind: 'reset' as const }),
    );

    it('stateful sequence: missing payload.tick never produces NaN/undefined recency_tick, weight, warmth, or snapshot param', async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.array(relOpArb, { minLength: 1, maxLength: 30 }),
                fc.nat(300),
                async (ops, queryTick) => {
                    const chain = new AuditChain();
                    const listener = new RelationshipListener(chain, DEFAULT_RELATIONSHIP_CONFIG);

                    for (const op of ops) {
                        if (op.kind === 'reset') {
                            listener.reset();
                            continue;
                        }
                        if (op.kind === 'tick') {
                            chain.append('tick', 'did:noesis:system', { tick: op.tick });
                            continue;
                        }
                        const didA = DIDS[op.a];
                        const didB = DIDS[op.b];
                        const tickPart = op.tick !== undefined ? { tick: op.tick } : {};
                        if (op.kind === 'spoke') {
                            chain.append('nous.spoke', didA, { channel: 'agora', text: 'hi', to_did: didB, ...tickPart });
                        } else if (op.kind === 'settled') {
                            chain.append('trade.settled', didA, { counterparty: didB, amount: 10, nonce: 'n', ...tickPart });
                        } else if (op.kind === 'reviewed_fail') {
                            chain.append('trade.reviewed', 'did:noesis:reviewer', {
                                trade_id: 'n',
                                reviewer_did: 'did:noesis:reviewer',
                                verdict: 'fail',
                                proposer_did: didA,
                                counterparty_did: didB,
                                ...tickPart,
                            });
                        } else {
                            chain.append('telos.refined', didA, {
                                did: didA,
                                partner_did: didB,
                                before_goal_hash: 'a'.repeat(64),
                                after_goal_hash: 'b'.repeat(64),
                                triggered_by_dialogue_id: 'd1',
                                ...tickPart,
                            });
                        }
                    }

                    const capturedParams: unknown[][] = [];
                    const pool = {
                        query: async (_sql: string, params: unknown[]) => {
                            capturedParams.push(params);
                            return [[], []];
                        },
                    } as unknown as Pool;
                    const storage = new RelationshipStorage(pool);

                    for (const edge of listener.allEdges()) {
                        expect(typeof edge.recency_tick).toBe('number');
                        expect(Number.isFinite(edge.recency_tick)).toBe(true);
                        expect(edge.recency_tick).toBeGreaterThanOrEqual(0);
                        expect(Number.isFinite(edge.weight)).toBe(true);
                        expect(Number.isFinite(edge.valence)).toBe(true);

                        const decayed = decayedWeight(edge, queryTick, DEFAULT_RELATIONSHIP_CONFIG.tau);
                        expect(Number.isFinite(decayed)).toBe(true);
                        expect(['cold', 'warm', 'hot']).toContain(warmthBucket(decayed, DEFAULT_RELATIONSHIP_CONFIG));
                    }

                    for (const d of DIDS) {
                        const top = listener.getTopNFor(d, 5, queryTick);
                        for (const item of top) {
                            expect(Number.isFinite(item.recency_tick)).toBe(true);
                            expect(Number.isFinite(item.weight)).toBe(true);
                        }
                    }

                    await storage.snapshot(listener.allEdges(), queryTick);
                    if (listener.size > 0) {
                        expect(capturedParams).toHaveLength(1);
                        const flat = capturedParams[0];
                        for (let i = 0; i < flat.length; i += 8) {
                            const recParam = flat[i + 5];
                            expect(typeof recParam).toBe('number');
                            expect(Number.isInteger(recParam)).toBe(true);
                            expect(recParam as number).toBeGreaterThanOrEqual(0);
                        }
                    }

                    // Rebuild idempotency when no mid-sequence reset cleared pre-reset history
                    if (!ops.some((o) => o.kind === 'reset')) {
                        const rebuilt = new RelationshipListener(chain, DEFAULT_RELATIONSHIP_CONFIG);
                        rebuilt.rebuildFromChain();
                        expect(rebuilt.size).toBe(listener.size);
                        for (const edge of listener.allEdges()) {
                            const other = rebuilt.getEdge(edge.did_a, edge.did_b)!;
                            expect(canonicalEdge(other)).toBe(canonicalEdge(edge));
                            expect(sortedPairKey(other.did_a, other.did_b)).toBe(sortedPairKey(edge.did_a, edge.did_b));
                        }
                    }
                },
            ),
            { seed: SEED, numRuns: RUNS },
        );
    });

    it('RelationshipStorage.snapshot clamps synthetic NaN, negative, float, and undefined recency_tick to non-negative integers', async () => {
        const captured: unknown[][] = [];
        const pool = {
            query: async (_sql: string, params: unknown[]) => {
                captured.push(params);
                return [[], []];
            },
        } as unknown as Pool;
        const storage = new RelationshipStorage(pool);
        const badEdges: Edge[] = [
            { did_a: 'did:a', did_b: 'did:b', valence: 0.1, weight: 0.2, recency_tick: Number.NaN, last_event_hash: 'h1' },
            { did_a: 'did:a', did_b: 'did:c', valence: 0.1, weight: 0.2, recency_tick: -12.9, last_event_hash: 'h2' },
            { did_a: 'did:a', did_b: 'did:d', valence: 0.1, weight: 0.2, recency_tick: 19.8, last_event_hash: 'h3' },
            { did_a: 'did:a', did_b: 'did:e', valence: 0.1, weight: 0.2, recency_tick: undefined as unknown as number, last_event_hash: 'h4' },
        ];
        await storage.snapshot(badEdges[Symbol.iterator](), 50);
        expect(captured).toHaveLength(1);
        const p = captured[0];
        expect([p[5], p[13], p[21], p[29]]).toEqual([0, 0, 19, 0]);
    });
});

// ── 4. P-PROJBOARD-01 & P-PROJBOARD-02 ────────────────────────────────────────

describe('P-PROJBOARD-01 & P-PROJBOARD-02: Project Boards expiry, FOR SHARE + verifyLockedBrain, readers normalization & revision bounds', () => {
    const OWNER = 'did:noesis:human:owner001';
    const READER_FULL = 'did:noesis:human:alice12345';
    const READER_SUBSTR = 'did:noesis:human:alice';
    const NOUS = 'did:noesis:nous:boardbot1';
    const CIVIC = 'did:civic:noesis:boardbot1';

    it('P-PROJBOARD-02 property: normalizeReaders prevents String.prototype.includes substring IDOR and char-splitting', () => {
        const humanDidArb = fc.stringMatching(/^did:noesis:human:[a-z0-9]{4,14}$/);
        fc.assert(
            fc.property(
                fc.array(humanDidArb, { maxLength: 6 }),
                humanDidArb,
                fc.boolean(),
                (readersList, candidate, asJsonString) => {
                    const rawReaders = asJsonString ? JSON.stringify(readersList) : readersList;
                    const board: Board = {
                        id: '11111111-1111-4111-8111-111111111111',
                        ownerDid: OWNER,
                        nousDid: NOUS,
                        readers: rawReaders as unknown as string[],
                        revisionId: '22222222-2222-4222-8222-222222222222',
                        savedAt: '2026-12-13T00:00:00.000Z',
                    };

                    const expectedAllowed = candidate === OWNER || readersList.includes(candidate);
                    expect(canRead(board, candidate, false)).toBe(expectedAllowed);

                    if (candidate !== OWNER) {
                        const updated = changeReaders(board, OWNER, candidate, true);
                        expect(updated).not.toBeNull();
                        expect(updated!.every((r) => r.startsWith('did:noesis:human:'))).toBe(true);
                        expect(updated!.includes(candidate)).toBe(true);
                    }
                },
            ),
            { seed: SEED, numRuns: RUNS },
        );

        // Explicit substring IDOR regression: READER_SUBSTR is a prefix of READER_FULL inside JSON string
        const jsonStringBoard: Board = {
            id: '11111111-1111-4111-8111-111111111111',
            ownerDid: OWNER,
            nousDid: NOUS,
            readers: JSON.stringify([READER_FULL]) as unknown as string[],
            revisionId: 'rev-1',
            savedAt: '2026-12-13T00:00:00.000Z',
        };
        expect(canRead(jsonStringBoard, READER_SUBSTR, false)).toBe(false);
        expect(canRead(jsonStringBoard, '["did:noesis:human:alice12345"]', false)).toBe(false);
        expect(canRead(jsonStringBoard, READER_FULL, false)).toBe(true);
        expect(normalizeReaders('{not-valid-json')).toEqual([]);
        expect(parseRevisionRow('{corrupt-json')).toBeNull();
    });

    it('P-PROJBOARD-01 & P-PROJBOARD-02 HTTP integration: enforces brain_tokens expiry, Brain GET FOR SHARE + verifyLockedBrain, LIMIT 200, and corrupt-row isolation', async () => {
        const GRID = 'genesis';
        const key1 = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
        const jwk1 = await exportJWK(key1.publicKey);
        const key2 = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
        const jwk2 = await exportJWK(key2.publicKey);

        // tryDid sees key1, while locked DB row can be switched to expired or rotated key2
        let dbTokenExpiresAt = Math.floor(Date.now() / 1000) + 3600;
        let dbLockedJwk = jwk1;
        const executedSql: string[] = [];

        const revTemplate = buildRevision(OWNER, {
            parentId: null,
            nousDid: NOUS,
            sourceUrl: 'https://example.org/power',
            series: 'MW',
            startUtc: '2024-01-01T00:00:00Z',
            values: Array<number | null>(336).fill(5),
            isSimulation: true,
            nextQuestion: 'q',
        });

        const boardId = '33333333-3333-4333-8333-333333333333';
        // 240 rows including corrupt rows — SQL LIMIT 200 + parseRevisionRow must cap & isolate!
        const allRevisionRows: Array<{ revision: string }> = [
            { revision: '{corrupt-historical-row-1' },
            ...Array.from({ length: 239 }, (_, idx) => ({
                revision: JSON.stringify({ ...revTemplate, seqTag: idx }),
            })),
        ];

        const mockConn = {
            beginTransaction: async () => {},
            commit: async () => {},
            rollback: async () => {},
            release: () => {},
            destroy: () => {},
            execute: async (sql: string, params: unknown[] = []) => {
                const norm = sql.replace(/\s+/g, ' ').trim();
                executedSql.push(norm);

                if (norm.includes('FROM human_users WHERE')) {
                    const did = params[1];
                    const ok = did === OWNER || did === READER_FULL || did === READER_SUBSTR;
                    return [ok ? [{ did }] : [], []];
                }
                if (norm.includes('FROM nous_registrations r')) {
                    expect(norm).toContain('t.expires_at > UNIX_TIMESTAMP()');
                    const nowSec = Math.floor(Date.now() / 1000);
                    if (dbTokenExpiresAt <= nowSec) {
                        return [[], []];
                    }
                    return [[{
                        ownerDid: OWNER,
                        nousDid: NOUS,
                        civic_did: CIVIC,
                        public_key_jwk: JSON.stringify(dbLockedJwk),
                        pq_public_key_jwk: null,
                        pq_rebind_kid: null,
                    }] as unknown as RowDataPacket[], []];
                }
                if (norm.includes('FROM project_boards b')) {
                    const row = {
                        id: boardId,
                        ownerDid: OWNER,
                        nousDid: NOUS,
                        // Simulate mysql2 returning JSON column as raw string!
                        readers: JSON.stringify([READER_FULL]),
                        revisionId: revTemplate.revisionId,
                        savedAt: revTemplate.savedAt,
                        researchMode: 'saved',
                        researchNextRun: null,
                        researchGrantId: null,
                        nextRun: null,
                        endDate: null,
                        scheduleRevision: null,
                    };
                    return [[row] as unknown as RowDataPacket[], []];
                }
                if (norm.includes('FROM project_board_revisions')) {
                    const limitMatch = norm.match(/LIMIT\s+(\d+)/i);
                    const cap = limitMatch ? Number(limitMatch[1]) : allRevisionRows.length;
                    return [allRevisionRows.slice(0, cap) as unknown as RowDataPacket[], []];
                }
                if (norm.includes('FROM project_board_schedules')) {
                    return [[], []];
                }
                if (norm.startsWith('SELECT * FROM project_boards')) {
                    return [[{
                        id: boardId,
                        ownerDid: OWNER,
                        nousDid: NOUS,
                        readers: JSON.stringify([READER_FULL]),
                        revisionId: revTemplate.revisionId,
                        savedAt: revTemplate.savedAt,
                    }] as unknown as RowDataPacket[], []];
                }
                return [[], []];
            },
        } as unknown as PoolConnection;

        const pool = {
            getConnection: async () => mockConn,
            query: async () => [[], []],
            execute: async () => [[], []],
        } as unknown as Pool;

        const tokenRec: BrainTokenRecord = {
            brainDid: NOUS,
            publicKeyJwk: { kty: jwk1.kty, crv: jwk1.crv, x: jwk1.x, alg: 'EdDSA' },
            issuedAt: Math.floor(Date.now() / 1000),
            expiresAt: Math.floor(Date.now() / 1000) + 3600,
            revoked: false,
            operatorDid: OWNER,
        };
        const brainTokenStore = {
            getByDid: async (d: string) => (d === NOUS ? tokenRec : null),
            isRevoked: async () => false,
        } as unknown as BrainTokenStore;
        const civicDidStore = {
            getByExistenceDid: async (g: string, d: string) =>
                g === GRID && d === NOUS ? { civicDid: CIVIC, existenceDid: NOUS, status: 'active' as const } : null,
            get: async (g: string, c: string) =>
                g === GRID && c === CIVIC ? { civicDid: CIVIC, existenceDid: NOUS, status: 'active' as const } : null,
        } as unknown as CivicDidStore;

        const app = buildServer({
            clock: new WorldClock({ tickRateMs: 100_000 }),
            space: new SpatialMap(),
            logos: new LogosEngine(),
            audit: new AuditChain(),
            gridName: GRID,
            pool,
            brainTokenStore,
            civicDidStore,
        });
        await app.ready();

        try {
            const brainJwt = await new SignJWT({ sub: CIVIC })
                .setProtectedHeader({ alg: 'EdDSA' })
                .setIssuer(NOUS)
                .setIssuedAt()
                .setExpirationTime('1h')
                .sign(key1.privateKey);

            // 1. Valid non-expired Brain GET /:id: uses FOR SHARE, verifies locked JWT, caps LIMIT 200, skips 1 corrupt row -> 199 revisions (200 OK, not 503!)
            executedSql.length = 0;
            const okBrain = await app.inject({
                method: 'GET',
                url: `/api/v1/project-boards/${boardId}`,
                headers: { authorization: `Bearer ${brainJwt}` },
            });
            expect(okBrain.statusCode).toBe(200);
            expect(okBrain.json().revisions).toHaveLength(MAX_BOARD_REVISIONS - 1);
            expect(executedSql.some((s) => s.includes('FROM project_boards b') && s.endsWith('FOR SHARE'))).toBe(true);
            expect(executedSql.some((s) => s.includes('FROM nous_registrations r') && s.endsWith('FOR SHARE'))).toBe(true);
            expect(executedSql.some((s) => s.includes(`LIMIT ${MAX_BOARD_REVISIONS}`))).toBe(true);

            // 2. Rotated/mismatched locked key in DB (TOCTOU after tryDid) -> verifyLockedBrain rejects -> 404
            dbLockedJwk = jwk2;
            const rotatedBrain = await app.inject({
                method: 'GET',
                url: `/api/v1/project-boards/${boardId}`,
                headers: { authorization: `Bearer ${brainJwt}` },
            });
            expect(rotatedBrain.statusCode).toBe(404);
            dbLockedJwk = jwk1;

            // 3. Expired brain_tokens row in DB -> pairs() excludes expired token -> 404 & empty list
            dbTokenExpiresAt = Math.floor(Date.now() / 1000) - 10;
            const expiredBrain = await app.inject({
                method: 'GET',
                url: `/api/v1/project-boards/${boardId}`,
                headers: { authorization: `Bearer ${brainJwt}` },
            });
            expect(expiredBrain.statusCode).toBe(404);
            const expiredList = await app.inject({
                method: 'GET',
                url: '/api/v1/project-boards',
                headers: { authorization: `Bearer ${brainJwt}` },
            });
            expect(expiredList.statusCode).toBe(200);
            expect(expiredList.json().boards).toEqual([]);
            dbTokenExpiresAt = Math.floor(Date.now() / 1000) + 3600;

            // 4. Substring-DID human caller gets 404 even when MySQL returns readers as raw JSON string
            const substrCookie = await startSession({ did: READER_SUBSTR, grid_name: GRID }, 3600);
            const substrRes = await app.inject({
                method: 'GET',
                url: `/api/v1/portal/project-boards/${boardId}`,
                cookies: { [COOKIE_NAME]: substrCookie },
            });
            expect(substrRes.statusCode).toBe(404);

            // Exact reader succeeds and receives 199 non-corrupt revisions
            const fullReaderCookie = await startSession({ did: READER_FULL, grid_name: GRID }, 3600);
            const readerRes = await app.inject({
                method: 'GET',
                url: `/api/v1/portal/project-boards/${boardId}`,
                cookies: { [COOKIE_NAME]: fullReaderCookie },
            });
            expect(readerRes.statusCode).toBe(200);
            expect(readerRes.json().revisions).toHaveLength(MAX_BOARD_REVISIONS - 1);

            // 5. Portal POST acquires FOR SHARE on activeHuman check
            const ownerCookie = await startSession({ did: OWNER, grid_name: GRID }, 3600);
            executedSql.length = 0;
            const grantRes = await app.inject({
                method: 'POST',
                url: `/api/v1/portal/project-boards/${boardId}/readers`,
                cookies: { [COOKIE_NAME]: ownerCookie },
                payload: { did: READER_SUBSTR, grant: true },
            });
            expect(grantRes.statusCode).toBe(200);
            expect(executedSql.filter((s) => s.includes('FROM human_users') && s.endsWith('FOR SHARE')).length).toBeGreaterThanOrEqual(2);
        } finally {
            await app.close();
        }
    });
});

// ── 5. P-LOGOS-01 & P-LOGOS-02 ────────────────────────────────────────────────

function buildNestedNot(depth: number): RuleCondition {
    let cond: RuleCondition = { type: 'true' };
    for (let i = 0; i < depth; i++) {
        cond = { type: 'not', condition: cond };
    }
    return cond;
}

describe('P-LOGOS-01 & P-LOGOS-02: LogosEngine strict isLaw, bounded depth, reputation_above fail-closed & LoreQuotaTracker pruning', () => {
    const baseLaw: Law = {
        id: 'law-f3-base',
        title: 'Wave F3 Base Law',
        description: 'Valid baseline law',
        severity: 'minor',
        status: 'active',
        ruleLogic: {
            condition: { type: 'true' },
            action: 'deny',
            sanction_on_violation: 'warning',
        },
    };

    it('P-LOGOS-01: enforces MAX_CONDITION_DEPTH = 32 and closed enums across isLaw, LogosEngine.enact/amend, and operator CRUD routes', async () => {
        expect(isCondition(buildNestedNot(MAX_CONDITION_DEPTH))).toBe(true);
        expect(isCondition(buildNestedNot(MAX_CONDITION_DEPTH + 1))).toBe(false);

        const app = Fastify({ logger: false });
        const logos = new LogosEngine();
        const savedChanges: unknown[] = [];
        logos.subscribe(async (c) => {
            savedChanges.push(c);
        });
        const audit = new AuditChain();
        withOperatorContext(app, { tier: 5 });
        registerGovernanceOperatorRoutes(app, { logos, audit } as unknown as GridServices);
        await app.ready();

        try {
            // Seed valid law via POST
            const okPost = await app.inject({
                method: 'POST',
                url: '/api/v1/operator/governance/laws',
                payload: { law: baseLaw },
            });
            expect(okPost.statusCode).toBe(200);
            expect(savedChanges).toHaveLength(1);

            const invalidLaws: unknown[] = [
                { ...baseLaw, id: 'bad-1', ruleLogic: null },
                { ...baseLaw, id: 'bad-2', ruleLogic: {} },
                { ...baseLaw, id: 'bad-3', severity: 'apocalyptic' },
                { ...baseLaw, id: 'bad-4', status: 'draft' },
                { ...baseLaw, id: 'bad-5', ruleLogic: { ...baseLaw.ruleLogic, action: 'nuke' } },
                { ...baseLaw, id: 'bad-6', ruleLogic: { ...baseLaw.ruleLogic, sanction_on_violation: 'banish_forever' } },
                { ...baseLaw, id: 'bad-7', ruleLogic: { ...baseLaw.ruleLogic, condition: { type: 'compare', field: 'x', op: '===', value: 1 } } },
                { ...baseLaw, id: 'bad-8', ruleLogic: { ...baseLaw.ruleLogic, condition: { type: 'compare', field: 'x', op: '==', value: { nested: 1 } } } },
                { ...baseLaw, id: 'bad-9', ruleLogic: { ...baseLaw.ruleLogic, condition: { type: 'has_role' } } },
                { ...baseLaw, id: 'bad-10', ruleLogic: { ...baseLaw.ruleLogic, condition: buildNestedNot(MAX_CONDITION_DEPTH + 1) } },
            ];

            for (const bad of invalidLaws) {
                expect(isLaw(bad)).toBe(false);
                await expect(logos.enact(bad as Law)).rejects.toThrow(InvalidLawError);

                const postRes = await app.inject({
                    method: 'POST',
                    url: '/api/v1/operator/governance/laws',
                    payload: { law: bad },
                });
                expect(postRes.statusCode).toBe(400);
                expect(postRes.json()).toEqual({ error: 'invalid_law' });
            }

            // Invalid PUT updates against existing law -> 400 invalid_updates, law unchanged, save not called
            const badUpdates: unknown[] = [
                { severity: 'bogus' },
                { status: 'bogus' },
                { ruleLogic: null },
                { ruleLogic: { ...baseLaw.ruleLogic, condition: buildNestedNot(MAX_CONDITION_DEPTH + 1) } },
            ];
            for (const upd of badUpdates) {
                await expect(logos.amend(baseLaw.id, upd as Partial<Omit<Law, 'id'>>)).rejects.toThrow(InvalidLawError);
                const putRes = await app.inject({
                    method: 'PUT',
                    url: `/api/v1/operator/governance/laws/${baseLaw.id}`,
                    payload: { updates: upd },
                });
                expect(putRes.statusCode).toBe(400);
                expect(putRes.json()).toEqual({ error: 'invalid_updates' });
            }
            expect(savedChanges).toHaveLength(1);
            expect(logos.getLaw(baseLaw.id)).toEqual(baseLaw);
        } finally {
            await app.close();
        }
    });

    it('P-LOGOS-01 & P-LOGOS-02 property: reputation_above fails closed on unknown tiers and bounded depth never throws', () => {
        const KNOWN_TIERS = ['unverified', 'bronze', 'silver', 'gold', 'platinum'] as const;
        const tierArb = fc.oneof(
            fc.constantFrom(...KNOWN_TIERS),
            fc.string({ minLength: 1, maxLength: 16 }).filter((s) => !(KNOWN_TIERS as readonly string[]).includes(s)),
        );

        const engine = new LogosEngine();
        fc.assert(
            fc.property(tierArb, tierArb, fc.integer({ min: 0, max: 45 }), (actorTier, reqTier, depth) => {
                const repRes = engine.evaluateCondition(
                    { type: 'reputation_above', tier: reqTier },
                    { action_type: 'trade', actor_did: 'did:noesis:a', actor_reputation_tier: actorTier },
                );
                const actorIdx = (KNOWN_TIERS as readonly string[]).indexOf(actorTier);
                const reqIdx = (KNOWN_TIERS as readonly string[]).indexOf(reqTier);
                if (actorIdx === -1 || reqIdx === -1) {
                    expect(repRes).toBe(false);
                } else {
                    expect(repRes).toBe(actorIdx >= reqIdx);
                }

                const deepCond = buildNestedNot(depth);
                expect(isCondition(deepCond)).toBe(depth <= MAX_CONDITION_DEPTH);
                expect(() =>
                    engine.evaluateCondition(deepCond, { action_type: 'speak', actor_did: 'did:noesis:a' }),
                ).not.toThrow();
                if (depth > MAX_CONDITION_DEPTH) {
                    expect(engine.evaluateCondition(deepCond, { action_type: 'speak', actor_did: 'did:noesis:a' })).toBe(false);
                }
            }),
            { seed: SEED, numRuns: RUNS },
        );
    });

    it('P-LOGOS-02 property: LoreQuotaTracker.tryConsume enforces K per epoch and prunes stale epochs inline', () => {
        fc.assert(
            fc.property(
                fc.integer({ min: 1, max: 5 }),
                fc.integer({ min: 5, max: 30 }),
                fc.array(
                    fc.record({
                        did: fc.constantFrom('did:noesis:a', 'did:noesis:b', 'did:noesis:c'),
                        tickDelta: fc.integer({ min: 0, max: 45 }),
                    }),
                    { minLength: 1, maxLength: 80 },
                ),
                (k, epochLen, steps) => {
                    const tracker = new LoreQuotaTracker(k, epochLen);
                    const modelCounts = new Map<string, number>();
                    let tick = 0;

                    for (const step of steps) {
                        tick += step.tickDelta;
                        const epoch = Math.floor(tick / epochLen);
                        const key = `${step.did}|${epoch}`;
                        const used = modelCounts.get(key) ?? 0;
                        const expected = used < k;
                        if (expected) modelCounts.set(key, used + 1);

                        expect(tracker.tryConsume(step.did, tick)).toBe(expected);

                        // Inspect internal per-DID map: all e < epoch must have been pruned inline!
                        const internal = (tracker as unknown as { counts: Map<string, Map<number, number>> }).counts;
                        const didMap = internal.get(step.did)!;
                        expect(didMap.size).toBe(1);
                        expect([...didMap.keys()]).toEqual([epoch]);
                    }
                },
            ),
            { seed: SEED, numRuns: RUNS },
        );
    });
});
