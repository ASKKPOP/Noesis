/**
 * Wave-G2 Grid Banned-Human Auth/Session Enforcement, Whisper Cross-Nous IDOR & Queue Bounds,
 * Oversight D-SEC-12 / H5 Audit Gate, Admin .env / execFile Hardening, and
 * Operator Quota / Brain-Settings / Local-AI Settings Hardening:
 *
 *   - P-BANENFORCE-01: POST /api/v1/operator/humans/:did/ban revokes all active portal_sessions for targetDid
 *   - P-BANENFORCE-02: SIWE verify, email/signin, Google sign-in, handoff, GET/PATCH /me, and requirePortalSession enforce banned (403 human_banned) & frozen writes (403 human_frozen)
 *   - P-WHISPER-03: Whisper send/pending/ack enforce cross-Nous caller DID match (403 cross_nous_forbidden) and drop unregistered recipients without queue growth
 *   - P-WHISPER-04: PendingStore.enqueue enforces maxPerRecipient & maxGlobal FIFO bounds; forkTokenStore.put prunes expired entries & caps active entries
 *   - P-OVERSIGHT-05: Grid-Manager oversight redacts eth_address (null, D-SEC-12) and hashes human_owner / operator_did for < H5, preserving raw values for H5
 *   - P-OVERSIGHT-06: Grid-Manager oversight audit gates unredacted H5_SENSITIVE_AUDIT_EVENTS payloads, sensitive keys, and human DIDs to H5 (operatorTier >= 5)
 *   - P-ADMINCFG-01: Admin .env config rejects CR/LF/NUL/oversized/non-own values (400 invalid_value) and restart uses execFile('docker', ['compose', 'restart', service], { cwd, timeout: 30_000 })
 *   - P-OPME-01: operator-quota-store normalizes string & pre-parsed MySQL JSON config_value with positive fallback; brain-settings enforces expiry, Civic-DID status/revocation, and frozen 409 gate
 *   - P-OPME-02: PATCH /api/v1/operator/me/settings validates plain-object local_ai, bounded model names, temperature (0..2), and max_tokens (1..131072)
 */

import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fc from 'fast-check';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyRateLimit from '@fastify/rate-limit';
import { Wallet } from 'ethers';
import { SignJWT, generateKeyPair, exportJWK } from 'jose';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { AuditChain } from '../../src/audit/chain.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { SpatialMap } from '../../src/space/map.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { NousRegistry } from '../../src/registry/registry.js';
import { HumanRegistry } from '../../src/human/HumanRegistry.js';
import { buildServer, type GridServices } from '../../src/api/server.js';
import {
    COOKIE_NAME,
    registerPortalAuthRoutes,
    startSession,
    verifySession,
} from '../../src/api/portal/auth.js';
import {
    configureSessionStore,
    listSessionsOf,
    memoryBackend,
} from '../../src/api/portal/session-store.js';
import { registerGoogleSignInRoute } from '../../src/api/portal/google-signin.js';
import { registerHandoffRoutes } from '../../src/api/portal/handoff.js';
import { registerBanHumanRoute } from '../../src/api/operator/ban-human.js';
import { requirePortalSession } from '../../src/api/preHandlers/requireDid.js';
import type { OperatorGrant } from '../../src/api/preHandlers/operatorAuth.js';
import { whisperRoutes } from '../../src/api/whisper/routes.js';
import { verifyWhisperCallerOwner } from '../../src/api/whisper/send.js';
import { PendingStore } from '../../src/whisper/pending-store.js';
import { WhisperRouter } from '../../src/whisper/router.js';
import { TickRateLimiter } from '../../src/whisper/rate-limit.js';
import { WhisperMetricsCounter } from '../../src/whisper/metrics-counter.js';
import type { Envelope } from '../../src/whisper/types.js';
import { forkTokenStore } from '../../src/api/operator/fork-token-store.js';
import {
    H5_SENSITIVE_AUDIT_EVENTS,
    readAudit,
    readBrainKeys,
    readHumanDetail,
    readHumans,
    readNous,
    redactAuditItemForTier,
    redactHumanIdentityForTier,
    type AuditItem,
} from '../../src/api/grid-manager/oversight-sources.js';
import { parseOversightQuery } from '../../src/api/grid-manager/oversight-query.js';
import {
    MAX_ADMIN_ENV_VALUE_LENGTH,
    isValidAdminEnvValue,
    registerAdminConfigRoutes,
    serializeEnvFile,
} from '../../src/api/admin/config.js';
import {
    RESTARTABLE_SERVICES,
    registerAdminRestartRoute,
} from '../../src/api/admin/restart.js';
import {
    getEventRateLimit,
    getQuotaLimit,
} from '../../src/operator/data/operator-quota-store.js';
import {
    MAX_LOCAL_AI_MAX_TOKENS,
    MAX_LOCAL_AI_TEMPERATURE,
    MAX_MODEL_NAME_LENGTH,
    validateOperatorSettingsPatch,
} from '../../src/api/routes/operator-me/settings.js';
import type { BrainTokenRecord, BrainTokenStore } from '../../src/db/stores/brain-token-store.js';

const SEED = Number(process.env.FC_SEED ?? 20261213);
const NUM_RUNS = Number(process.env.FC_RUNS ?? 1_000);
console.log(`[Wave-G2 PBT] seed=${SEED} numRuns=${NUM_RUNS}`);

const PBT_OPTS = { seed: SEED, numRuns: NUM_RUNS };
const GRID = 'genesis';
const H5_OPERATOR_DID = 'did:noesis:human:0x00000000000000000000000000000000000000f5';
const H1_OPERATOR_DID = 'did:noesis:human:0x00000000000000000000000000000000000000f1';
const H4_OPERATOR_DID = 'did:noesis:human:0x00000000000000000000000000000000000000f4';
const H5_OP_ID = 'op:55555555-5555-4555-8555-555555555555';
const H1_OP_ID = 'op:11111111-1111-4111-8111-111111111111';
const H4_OP_ID = 'op:44444444-4444-4444-8444-444444444444';

const sha256Hex = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');
const hex40Arb = fc.string({
    unit: fc.constantFrom(...'0123456789abcdef'.split('')),
    minLength: 40,
    maxLength: 40,
});

function makeSanctionMap() {
    const flags = new Map<string, { frozen: number; banned: number }>();
    const store: NonNullable<GridServices['humanSanctionStore']> = {
        async existsByDid(did: string) {
            return flags.has(did);
        },
        async setBanned(did: string) {
            const cur = flags.get(did) ?? { frozen: 0, banned: 0 };
            flags.set(did, { ...cur, banned: 1 });
        },
        async setFrozen(did: string) {
            const cur = flags.get(did) ?? { frozen: 0, banned: 0 };
            flags.set(did, { ...cur, frozen: 1 });
        },
        async getFlags(did: string) {
            return flags.get(did) ?? null;
        },
    };
    return { flags, store };
}

function makeEnvelope(overrides: Partial<Envelope> = {}): Envelope {
    return {
        version: 1,
        from_did: 'did:noesis:alice',
        to_did: 'did:noesis:bob',
        tick: 1,
        nonce_b64: '',
        ephemeral_pub_b64: '',
        ciphertext_b64: Buffer.alloc(48, 7).toString('base64'),
        ciphertext_hash: 'a'.repeat(64),
        envelope_id: 'env-1',
        ...overrides,
    };
}

// ── 1. P-BANENFORCE-01 & P-BANENFORCE-02 ─────────────────────────────────────

describe('Wave-G2 Area 1: P-BANENFORCE-01..02 banned-human session revocation & auth enforcement', () => {
    beforeEach(() => {
        configureSessionStore(memoryBackend());
    });

    it('P-BANENFORCE-01: stateful sequence — banning a human revokes all their live portal sessions while leaving other humans untouched', async () => {
        const DIDS = [
            'did:noesis:human:0x1111111111111111111111111111111111111111',
            'did:noesis:human:0x2222222222222222222222222222222222222222',
            'did:noesis:human:0x3333333333333333333333333333333333333333',
        ];
        const { flags, store } = makeSanctionMap();
        const app = Fastify({ logger: false });
        app.addHook('onRequest', async (req) => {
            req.didContext = {
                did: H5_OPERATOR_DID,
                tier: 'human_visitor',
                operatorDid: H5_OPERATOR_DID,
                operatorTier: 5,
                operatorId: H5_OP_ID,
            };
        });
        registerBanHumanRoute(app, {
            clock: new WorldClock({ tickRateMs: 100_000 }),
            audit: new AuditChain(),
            gridName: GRID,
            humanSanctionStore: store,
        } as unknown as GridServices);
        await app.ready();

        const opArb = fc.array(
            fc.oneof(
                fc.record({ kind: fc.constant('mint' as const), who: fc.integer({ min: 0, max: 2 }) }),
                fc.record({ kind: fc.constant('ban' as const), who: fc.integer({ min: 0, max: 2 }) }),
            ),
            { minLength: 1, maxLength: 6 },
        );

        await fc.assert(
            fc.asyncProperty(opArb, async (ops) => {
                configureSessionStore(memoryBackend());
                flags.clear();
                for (const d of DIDS) flags.set(d, { frozen: 0, banned: 0 });
                const tokensByWho: string[][] = [[], [], []];
                const bannedSet = new Set<number>();

                for (const op of ops) {
                    const did = DIDS[op.who]!;
                    if (op.kind === 'mint') {
                        if (!bannedSet.has(op.who)) {
                            tokensByWho[op.who]!.push(await startSession({ did, grid_name: GRID }, 3600));
                        }
                    } else {
                        const res = await app.inject({
                            method: 'POST',
                            url: `/api/v1/operator/humans/${did}/ban`,
                            payload: { reason: 'severe abuse violation' },
                        });
                        expect(res.statusCode).toBe(200);
                        bannedSet.add(op.who);
                        expect(await listSessionsOf(did)).toHaveLength(0);
                        for (const tok of tokensByWho[op.who]!) {
                            await expect(verifySession(tok)).rejects.toThrow();
                        }
                    }
                }

                for (let i = 0; i < DIDS.length; i++) {
                    const live = await listSessionsOf(DIDS[i]!);
                    if (bannedSet.has(i)) {
                        expect(live).toHaveLength(0);
                    } else {
                        expect(live).toHaveLength(tokensByWho[i]!.length);
                    }
                }
            }),
            PBT_OPTS,
        );

        await app.close();
    });

    it('P-BANENFORCE-02: requirePortalSession enforces banned (403 human_banned on all methods, priority) & frozen (403 human_frozen on writes, allowed on GET)', async () => {
        const USER_DID = 'did:noesis:human:0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
        const { flags, store } = makeSanctionMap();
        const app = Fastify({ logger: false });
        await app.register(fastifyCookie);
        app.addHook('onRequest', async (req, reply) => {
            const ctx = await requirePortalSession(req, reply, { humanSanctionStore: store });
            if (!ctx) return;
            req.didContext = ctx;
        });
        app.get('/probe', async () => ({ ok: true }));
        app.post('/probe', async () => ({ ok: true }));
        app.patch('/probe', async () => ({ ok: true }));
        await app.ready();

        const validCookie = await startSession({ did: USER_DID, grid_name: GRID }, 3600);

        await fc.assert(
            fc.asyncProperty(
                fc.constantFrom('GET' as const, 'POST' as const, 'PATCH' as const),
                fc.boolean(),
                fc.constantFrom(0, 1),
                fc.constantFrom(0, 1),
                async (method, hasCookie, banned, frozen) => {
                    flags.set(USER_DID, { banned, frozen });
                    const res = await app.inject({
                        method,
                        url: '/probe',
                        cookies: hasCookie ? { [COOKIE_NAME]: validCookie } : {},
                    });
                    if (!hasCookie) {
                        expect(res.statusCode).toBe(401);
                    } else if (banned === 1) {
                        expect(res.statusCode).toBe(403);
                        expect(res.json().error).toBe('human_banned');
                    } else if (frozen === 1 && method !== 'GET') {
                        expect(res.statusCode).toBe(403);
                        expect(res.json().error).toBe('human_frozen');
                    } else {
                        expect(res.statusCode).toBe(200);
                    }
                },
            ),
            PBT_OPTS,
        );

        await app.close();
    });

    it('P-BANENFORCE-02: SIWE verify, email/signin, Google sign-in, handoff, GET/PATCH /me, and full buildServer portal_session_required reject banned humans with 403 human_banned', async () => {
        const { flags, store } = makeSanctionMap();
        const humanRegistry = new HumanRegistry();
        const audit = new AuditChain();
        const services: GridServices = {
            clock: new WorldClock({ tickRateMs: 100_000 }),
            space: new SpatialMap(),
            logos: new LogosEngine(),
            audit,
            gridName: GRID,
            humanRegistry,
            humanSanctionStore: store,
            pool: {
                execute: async () => [[], []],
                query: async () => [[], []],
            } as unknown as Pool,
        };

        const app = buildServer(services);
        // Also mount isolated google route with deterministic fake verifier for direct ID-token testing
        const gApp = Fastify({ logger: false });
        await gApp.register(fastifyCookie);
        registerGoogleSignInRoute(gApp, services, {
            clientIds: ['test-client-id'],
            nowSec: () => 1_800_000_000,
            verifier: async (tok) => ({
                iss: 'https://accounts.google.com',
                aud: 'test-client-id',
                exp: 1_800_000_600,
                email_verified: true,
                email: tok,
            }),
        });
        await app.ready();
        await gApp.ready();

        // 1. Email signup -> ban -> email/signin, GET /me, PATCH /me, handoff/complete, portal_session_required all 403 human_banned
        const signup = await app.inject({
            method: 'POST',
            url: '/api/v1/portal/auth/email/signup',
            payload: { email: 'banned-user@example.com', password: 'strong-password-123' },
        });
        expect(signup.statusCode).toBe(201);
        const emailDid = signup.json<{ did: string }>().did;
        const preBanCookie = await startSession({ did: emailDid, grid_name: GRID }, 3600);

        // Start a handoff & complete BEFORE ban, then ban -> polling handoff/:id must NOT mint a session!
        const hStart1 = await app.inject({ method: 'POST', url: '/api/v1/portal/auth/handoff/start' });
        const handoffId1 = hStart1.json<{ handoff: string }>().handoff;
        const hComp1 = await app.inject({
            method: 'POST',
            url: '/api/v1/portal/auth/handoff/complete',
            cookies: { [COOKIE_NAME]: preBanCookie },
            payload: { handoff: handoffId1 },
        });
        expect(hComp1.statusCode).toBe(204);

        flags.set(emailDid, { frozen: 0, banned: 1 });

        const hTakeBanned = await app.inject({
            method: 'GET',
            url: `/api/v1/portal/auth/handoff/${handoffId1}`,
        });
        expect(hTakeBanned.statusCode).toBe(403);
        expect(hTakeBanned.json().error).toBe('human_banned');

        // Handoff complete by banned session -> 403 human_banned
        const hStart2 = await app.inject({ method: 'POST', url: '/api/v1/portal/auth/handoff/start' });
        const handoffId2 = hStart2.json<{ handoff: string }>().handoff;
        const hCompBanned = await app.inject({
            method: 'POST',
            url: '/api/v1/portal/auth/handoff/complete',
            cookies: { [COOKIE_NAME]: preBanCookie },
            payload: { handoff: handoffId2 },
        });
        expect(hCompBanned.statusCode).toBe(403);
        expect(hCompBanned.json().error).toBe('human_banned');

        // Email signin while banned -> 403 human_banned, no set-cookie
        const emailSigninRes = await app.inject({
            method: 'POST',
            url: '/api/v1/portal/auth/email/signin',
            payload: { email: 'banned-user@example.com', password: 'strong-password-123' },
        });
        expect(emailSigninRes.statusCode).toBe(403);
        expect(emailSigninRes.json().error).toBe('human_banned');
        expect(emailSigninRes.headers['set-cookie']).toBeUndefined();

        // Google sign-in for banned email account -> 403 human_banned, no set-cookie
        const googleRes = await gApp.inject({
            method: 'POST',
            url: '/portal/auth/oauth/google',
            payload: { id_token: 'banned-user@example.com' },
        });
        expect(googleRes.statusCode).toBe(403);
        expect(googleRes.json().error).toBe('human_banned');
        expect(googleRes.headers['set-cookie']).toBeUndefined();

        // GET /me and PATCH /me with pre-existing cookie -> 403 human_banned
        const getMeRes = await app.inject({
            method: 'GET',
            url: '/api/v1/portal/auth/me',
            cookies: { [COOKIE_NAME]: preBanCookie },
        });
        expect(getMeRes.statusCode).toBe(403);
        expect(getMeRes.json().error).toBe('human_banned');

        const patchMeRes = await app.inject({
            method: 'PATCH',
            url: '/api/v1/portal/auth/me',
            cookies: { [COOKIE_NAME]: preBanCookie },
            payload: { onboarding_goal: 'attempt bypass' },
        });
        expect(patchMeRes.statusCode).toBe(403);
        expect(patchMeRes.json().error).toBe('human_banned');

        // portal_session_required route (/api/v1/operator/me/settings) -> 403 human_banned
        const opMeRes = await app.inject({
            method: 'GET',
            url: '/api/v1/operator/me/settings',
            cookies: { [COOKIE_NAME]: preBanCookie },
        });
        expect(opMeRes.statusCode).toBe(403);
        expect(opMeRes.json().error).toBe('human_banned');

        // 2. SIWE verify for banned wallet -> 403 human_banned, no session cookie minted
        const wallet = Wallet.createRandom();
        const siweDid = `did:noesis:human:${wallet.address.toLowerCase()}`;
        flags.set(siweDid, { frozen: 0, banned: 1 });
        const nonceRes = await app.inject({ method: 'GET', url: '/api/v1/portal/auth/nonce' });
        const nonce = nonceRes.json<{ nonce: string }>().nonce;
        const issuedAt = new Date().toISOString();
        const siweObj = {
            domain: 'localhost',
            address: wallet.address,
            statement: 'Sign in to Noesis Portal',
            uri: 'http://localhost',
            version: '1',
            chainId: 1,
            nonce,
            issuedAt,
        };
        const { SiweMessage } = await import('siwe');
        const prepared = new SiweMessage(siweObj).prepareMessage();
        const signature = await wallet.signMessage(prepared);
        const siweVerifyRes = await app.inject({
            method: 'POST',
            url: '/api/v1/portal/auth/verify',
            payload: { message: siweObj, signature },
        });
        expect(siweVerifyRes.statusCode).toBe(403);
        expect(siweVerifyRes.json().error).toBe('human_banned');
        expect(siweVerifyRes.headers['set-cookie']).toBeUndefined();

        await gApp.close();
        await app.close();
    });
});

// ── 2. P-WHISPER-03 & P-WHISPER-04 ───────────────────────────────────────────

describe('Wave-G2 Area 2: P-WHISPER-03..04 cross-Nous IDOR, registered-recipient check & queue bounds', () => {
    afterEach(() => {
        forkTokenStore._clear();
    });

    it('P-WHISPER-03: verifyWhisperCallerOwner & HTTP send/pending/ack block cross-Nous IDOR (403) and unregistered recipients never pollute PendingStore', async () => {
        const ALICE = 'did:noesis:alice';
        const BOB = 'did:noesis:bob';
        const GHOST = 'did:noesis:ghost';

        // Property 1: pure caller ownership check across 1,000 generated caller/target/header combinations
        const didArb = fc.constantFrom(
            ALICE,
            BOB,
            GHOST,
            'did:noesis:human:0x1111111111111111111111111111111111111111',
            'did:civic:noesis:alice',
        );
        fc.assert(
            fc.property(
                fc.option(
                    fc.record({
                        did: didArb,
                        operatorDid: fc.option(didArb, { nil: undefined }),
                    }),
                    { nil: null },
                ),
                fc.option(fc.constantFrom('Bearer forged.jwt.tok', ''), { nil: undefined }),
                fc.constantFrom(ALICE, BOB),
                (ctx, authHeader, targetDid) => {
                    const fakeReq = {
                        didContext: ctx,
                        headers: authHeader !== undefined ? { authorization: authHeader } : {},
                    } as never;
                    const verdict = verifyWhisperCallerOwner(fakeReq, targetDid);
                    if (ctx !== null) {
                        const effective = ctx.operatorDid ?? ctx.did;
                        if (effective === targetDid) {
                            expect(verdict).toEqual({ ok: true });
                        } else {
                            expect(verdict).toEqual({
                                ok: false,
                                status: 403,
                                error: 'cross_nous_forbidden',
                            });
                        }
                    } else if (authHeader && authHeader.trim().length > 0) {
                        expect(verdict).toEqual({ ok: false, status: 401, error: 'did_required' });
                    } else {
                        expect(verdict).toEqual({ ok: true });
                    }
                },
            ),
            PBT_OPTS,
        );

        // Integration check on real whisperRoutes + real NousRegistry
        const audit = new AuditChain();
        const pendingStore = new PendingStore(audit);
        const registry = new NousRegistry();
        registry.spawn({ name: 'Alice', did: ALICE, publicKey: 'pk-a', region: 'agora' }, 'genesis.noesis', 1, 0);
        registry.spawn({ name: 'Bob', did: BOB, publicKey: 'pk-b', region: 'agora' }, 'genesis.noesis', 1, 0);
        const router = new WhisperRouter({
            audit,
            registry,
            rateLimiter: new TickRateLimiter({ rateBudget: 1000, rateWindowTicks: 1000, envelopeVersion: 1 }),
            pendingStore,
            metricsCounter: new WhisperMetricsCounter(),
        });

        let injectedCaller: string | null = ALICE;
        const app = Fastify({ logger: false });
        await app.register(fastifyRateLimit, { max: 10_000, timeWindow: '1 minute' });
        app.addHook('onRequest', async (req) => {
            if (injectedCaller !== null) {
                req.didContext = {
                    did: 'did:civic:noesis:caller',
                    tier: 'civic_member',
                    operatorDid: injectedCaller,
                };
            }
        });
        await app.register(whisperRoutes, {
            deps: {
                whisperRouter: router,
                pendingStore,
                registry,
                worldClock: { currentTick: () => 7 },
                metricsCounter: new WhisperMetricsCounter(),
                kemBound: async () => false,
            },
        });
        await app.ready();

        const ctB64 = Buffer.alloc(64, 9).toString('base64');

        // Alice tries to send as Bob -> 403 cross_nous_forbidden
        injectedCaller = ALICE;
        const spoofSend = await app.inject({
            method: 'POST',
            url: `/api/v1/nous/${BOB}/whisper/send`,
            remoteAddress: '127.0.0.1',
            payload: { to_did: ALICE, ciphertext_blob_b64: ctB64 },
        });
        expect(spoofSend.statusCode).toBe(403);
        expect(spoofSend.json().error).toBe('cross_nous_forbidden');

        // Alice sends to registered Bob -> 202 and queued
        const validSend = await app.inject({
            method: 'POST',
            url: `/api/v1/nous/${ALICE}/whisper/send`,
            remoteAddress: '127.0.0.1',
            payload: { to_did: BOB, ciphertext_blob_b64: ctB64 },
        });
        expect(validSend.statusCode).toBe(202);
        expect(pendingStore.countFor(BOB)).toBe(1);

        // Alice tries to read or ack Bob's pending whispers -> 403 cross_nous_forbidden
        const idorPending = await app.inject({
            method: 'GET',
            url: `/api/v1/nous/${BOB}/whispers/pending`,
            remoteAddress: '127.0.0.1',
        });
        expect(idorPending.statusCode).toBe(403);
        expect(idorPending.json().error).toBe('cross_nous_forbidden');

        const envId = pendingStore.drainFor(BOB)[0]!.envelope_id;
        const idorAck = await app.inject({
            method: 'POST',
            url: `/api/v1/nous/${BOB}/whispers/ack`,
            remoteAddress: '127.0.0.1',
            payload: { envelope_ids: [envId] },
        });
        expect(idorAck.statusCode).toBe(403);
        expect(idorAck.json().error).toBe('cross_nous_forbidden');
        expect(pendingStore.countFor(BOB)).toBe(1);

        // Alice sends to UNREGISTERED Ghost -> silent 202 drop, ZERO queue entries, ZERO audit events
        const auditBefore = audit.length;
        const ghostSend = await app.inject({
            method: 'POST',
            url: `/api/v1/nous/${ALICE}/whisper/send`,
            remoteAddress: '127.0.0.1',
            payload: { to_did: GHOST, ciphertext_blob_b64: ctB64 },
        });
        expect(ghostSend.statusCode).toBe(202);
        expect(pendingStore.countFor(GHOST)).toBe(0);
        expect(audit.length).toBe(auditBefore);
        expect(router.route(makeEnvelope({ from_did: ALICE, to_did: GHOST, envelope_id: 'e-ghost' }), 8)).toBe(false);
        expect(pendingStore.countFor(GHOST)).toBe(0);

        await app.close();
        pendingStore.dispose();
    });

    it('P-WHISPER-04: PendingStore enforces maxPerRecipient and maxGlobal FIFO eviction across arbitrary enqueue/ack/evict sequences', () => {
        const RECIPS = [
            'did:noesis:r1',
            'did:noesis:r2',
            'did:noesis:r3',
            'did:noesis:r4',
        ];
        const opArb = fc.array(
            fc.oneof(
                fc.record({
                    kind: fc.constant('enq' as const),
                    fromIdx: fc.integer({ min: 0, max: 3 }),
                    toIdx: fc.integer({ min: 0, max: 3 }),
                }),
                fc.record({
                    kind: fc.constant('ackFirst' as const),
                    toIdx: fc.integer({ min: 0, max: 3 }),
                }),
                fc.record({
                    kind: fc.constant('death' as const),
                    whoIdx: fc.integer({ min: 0, max: 3 }),
                }),
            ),
            { minLength: 1, maxLength: 25 },
        );

        fc.assert(
            fc.property(
                fc.integer({ min: 1, max: 5 }),
                fc.integer({ min: 2, max: 10 }),
                opArb,
                (maxPerRecipient, maxGlobal, ops) => {
                    const audit = new AuditChain();
                    const store = new PendingStore(audit, { maxPerRecipient, maxGlobal });
                    let seq = 0;

                    for (const op of ops) {
                        if (op.kind === 'enq') {
                            seq += 1;
                            store.enqueue(
                                makeEnvelope({
                                    from_did: RECIPS[op.fromIdx]!,
                                    to_did: RECIPS[op.toIdx]!,
                                    envelope_id: `env-${seq}`,
                                }),
                            );
                        } else if (op.kind === 'ackFirst') {
                            const did = RECIPS[op.toIdx]!;
                            const cur = store.drainFor(did);
                            if (cur[0]) {
                                store.ackDelete(did, new Set([cur[0].envelope_id]));
                            }
                        } else {
                            store.evictDid(RECIPS[op.whoIdx]!);
                        }

                        // Bounds invariants must hold after EVERY step
                        let sum = 0;
                        for (const r of RECIPS) {
                            const c = store.countFor(r);
                            expect(c).toBeLessThanOrEqual(maxPerRecipient);
                            const drained = store.drainFor(r);
                            expect(drained).toHaveLength(c);
                            // FIFO order: envelope seq numbers strictly increasing within each queue
                            const nums = drained.map((e) => Number(e.envelope_id.slice(4)));
                            for (let i = 1; i < nums.length; i++) {
                                expect(nums[i]!).toBeGreaterThan(nums[i - 1]!);
                            }
                            sum += c;
                        }
                        expect(store.size()).toBe(sum);
                        expect(store.size()).toBeLessThanOrEqual(maxGlobal);
                    }
                    store.dispose();
                },
            ),
            PBT_OPTS,
        );
    });

    it('P-WHISPER-04: forkTokenStore.put prunes expired entries and caps active tokens via FIFO eviction', () => {
        fc.assert(
            fc.property(
                fc.integer({ min: 1, max: 8 }),
                fc.array(
                    fc.record({
                        id: fc.integer({ min: 1, max: 30 }),
                        ttlDeltaMs: fc.integer({ min: -5_000, max: 60_000 }),
                    }),
                    { minLength: 1, maxLength: 25 },
                ),
                (cap, puts) => {
                    forkTokenStore._clear();
                    const now = Date.now();
                    for (const p of puts) {
                        forkTokenStore.put(
                            `tok-${p.id}`,
                            {
                                nousDid: 'did:civic:noesis:test',
                                archiveBytes: Buffer.from('x'),
                                expiresAt: now + p.ttlDeltaMs,
                            },
                            cap,
                        );
                        expect(forkTokenStore._size()).toBeLessThanOrEqual(cap);
                    }
                    forkTokenStore._clear();
                },
            ),
            PBT_OPTS,
        );
    });
});

// ── 3. P-OVERSIGHT-05 & P-OVERSIGHT-06 ───────────────────────────────────────

describe('Wave-G2 Area 3: P-OVERSIGHT-05..06 D-SEC-12 human wallet/DID redaction & H5 audit gate', () => {
    const DEFAULT_QUERY = (parseOversightQuery({}) as { ok: true; query: ReturnType<typeof parseOversightQuery> extends { ok: true; query: infer Q } ? Q : never }).query;

    it('P-OVERSIGHT-05: D-SEC-12 eth_address is null and human_owner / operator_did are SHA-256 hashed for every tier < 5, and unredacted iff tier >= 5', async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.integer({ min: 1, max: 5 }),
                hex40Arb,
                async (tier, rawHex) => {
                    const ethAddr = `0x${rawHex.toLowerCase()}`;
                    const humanDid = `did:noesis:human:${ethAddr}`;
                    const expectedHash = sha256Hex(humanDid);

                    // Pure helper check
                    const redacted = redactHumanIdentityForTier(humanDid, tier);
                    if (tier < 5) {
                        expect(redacted).toBe(expectedHash);
                        expect(redacted).not.toContain(rawHex.toLowerCase());
                    } else {
                        expect(redacted).toBe(humanDid);
                    }

                    // Store readers check (readHumans, readHumanDetail, readNous, readBrainKeys)
                    const humans = new HumanRegistry();
                    const created = humans.createHuman({ eth_address: ethAddr, grid_name: GRID, region: 'agora' });
                    const registry = new NousRegistry();
                    registry.spawn(
                        { name: 'OwnedNous', did: 'did:noesis:nous:owned', publicKey: 'pk', region: 'agora', humanOwner: created.did },
                        'genesis.noesis',
                        1,
                        0,
                    );
                    const fakePool = {
                        query: async (sql: string) => {
                            if (sql.includes('FROM brain_tokens')) {
                                return [[{
                                    brain_did: 'did:noesis:nous:owned',
                                    operator_did: created.did,
                                    issued_at: 100,
                                    expires_at: 200,
                                    revoked: 0,
                                    revoked_at_tick: null,
                                    has_pq_key: 1,
                                    has_kem_key: 0,
                                    pq_rebind_allowed: 0,
                                }] as unknown as RowDataPacket[], []];
                            }
                            return [[] as unknown as RowDataPacket[], []];
                        },
                    } as unknown as Pool;

                    const services = {
                        gridName: GRID,
                        humanRegistry: humans,
                        registry,
                        pool: fakePool,
                    } as unknown as GridServices;

                    const hList = await readHumans({ services, query: DEFAULT_QUERY, operatorTier: tier });
                    const hDetail = await readHumanDetail(services, created.did, tier);
                    const nList = await readNous({ services, query: DEFAULT_QUERY, operatorTier: tier });
                    const bKeys = await readBrainKeys({ services, query: DEFAULT_QUERY, operatorTier: tier });

                    expect(Object.keys(hList.items[0]!).sort()).toEqual(['created_at_ms', 'did', 'eth_address', 'region']);
                    expect(hDetail?.person.did).toBe(created.did);

                    if (tier < 5) {
                        expect(hList.items[0]!.eth_address).toBeNull();
                        expect(hDetail?.person.eth_address).toBeNull();
                        expect(nList.items[0]!.human_owner).toBe(expectedHash);
                        expect(bKeys.tokens.items[0]!['operator_did']).toBe(expectedHash);
                    } else {
                        expect(hList.items[0]!.eth_address).toBe(ethAddr);
                        expect(hDetail?.person.eth_address).toBe(ethAddr);
                        expect(nList.items[0]!.human_owner).toBe(created.did);
                        expect(bKeys.tokens.items[0]!['operator_did']).toBe(created.did);
                    }
                },
            ),
            PBT_OPTS,
        );
    });

    it('P-OVERSIGHT-06: redactAuditItemForTier & GET /api/v1/grid-manager/audit gate sensitive audit payloads & raw human DIDs to H5 (operatorTier >= 5)', async () => {
        const sensitiveEvents = [...H5_SENSITIVE_AUDIT_EVENTS];
        const publicEvents = ['nous.spawned', 'trade.settled', 'nous.moved'];

        fc.assert(
            fc.property(
                fc.integer({ min: 1, max: 5 }),
                fc.boolean(),
                fc.constantFrom(...sensitiveEvents),
                fc.constantFrom(...publicEvents),
                hex40Arb,
                fc.nat({ max: 500 }),
                (tier, isSens, sensType, pubType, rawHex, tick) => {
                    const humanDid = `did:noesis:human:0x${rawHex.toLowerCase()}`;
                    const item: AuditItem = {
                        id: 1,
                        event_type: isSens ? sensType : pubType,
                        actor_did: humanDid,
                        target_did: humanDid,
                        payload: isSens
                            ? { human_did: humanDid, reason_hash: 'b'.repeat(64), tick }
                            : { amount: 42, human_did: humanDid, email: 'secret@example.com', tick },
                        created_at_ms: 1_000,
                        tick,
                    };

                    const out = redactAuditItemForTier(item, tier);
                    if (tier >= 5) {
                        expect(out).toEqual(item);
                    } else {
                        const hashed = sha256Hex(humanDid);
                        expect(out.actor_did).toBe(hashed);
                        expect(out.target_did).toBe(hashed);
                        expect(JSON.stringify(out)).not.toContain(rawHex.toLowerCase());
                        if (isSens) {
                            expect(out.payload).toEqual({ redacted: true, tick });
                        } else {
                            expect(out.payload).toEqual({
                                amount: 42,
                                human_did: hashed,
                                email: '[REDACTED]',
                                tick,
                            });
                        }
                    }
                },
            ),
            PBT_OPTS,
        );

        // End-to-end HTTP check across H1, H4, and H5 on GET /api/v1/grid-manager/audit & /humans
        const walletHex = '0x00000000000000000000000000000000000000c9';
        const humanRegistry = new HumanRegistry();
        const person = humanRegistry.createHuman({ eth_address: walletHex, grid_name: GRID, region: 'agora' });
        const audit = new AuditChain();
        audit.loadEntries([
            {
                id: 1,
                eventType: 'operator.human_banned',
                actorDid: H5_OP_ID,
                targetDid: person.did,
                payload: { tier: 'H5', action: 'ban_human', operator_id: H5_OP_ID, human_did: person.did, reason_hash: 'c'.repeat(64), tick: 9 },
                prevHash: '0',
                eventHash: 'e1',
                createdAt: 1_000,
            },
            {
                id: 2,
                eventType: 'trade.settled',
                actorDid: 'did:noesis:nous:alpha',
                targetDid: 'did:noesis:nous:beta',
                payload: { amount: 10, tick: 10 },
                prevHash: 'e1',
                eventHash: 'e2',
                createdAt: 2_000,
            },
        ]);

        const allowlist = new Map<string, OperatorGrant>([
            [H1_OPERATOR_DID, { operatorId: H1_OP_ID, tier: 1, source: 'db' }],
            [H4_OPERATOR_DID, { operatorId: H4_OP_ID, tier: 4, source: 'db' }],
            [H5_OPERATOR_DID, { operatorId: H5_OP_ID, tier: 5, source: 'env' }],
        ]);
        const app = buildServer({
            clock: new WorldClock({ tickRateMs: 100_000 }),
            space: new SpatialMap(),
            logos: new LogosEngine(),
            audit,
            gridName: GRID,
            humanRegistry,
            operatorAllowlist: allowlist,
        });
        await app.ready();

        const c1 = await startSession({ did: H1_OPERATOR_DID, grid_name: GRID }, 3600);
        const c4 = await startSession({ did: H4_OPERATOR_DID, grid_name: GRID }, 3600);
        const c5 = await startSession({ did: H5_OPERATOR_DID, grid_name: GRID }, 3600);

        for (const cookie of [c1, c4]) {
            const hRes = await app.inject({ method: 'GET', url: '/api/v1/grid-manager/humans', cookies: { [COOKIE_NAME]: cookie } });
            expect(hRes.statusCode).toBe(200);
            expect(hRes.json().items[0].eth_address).toBeNull();

            const aRes = await app.inject({ method: 'GET', url: '/api/v1/grid-manager/audit', cookies: { [COOKIE_NAME]: cookie } });
            expect(aRes.statusCode).toBe(200);
            const items = aRes.json().items as AuditItem[];
            expect(items[0]!.payload).toEqual({ amount: 10, tick: 10 });
            expect(items[1]!.payload).toEqual({ redacted: true, tick: 9 });
            expect(items[1]!.target_did).toBe(sha256Hex(person.did));

            // Probing ?actor=<raw human DID> as < H5 returns empty (no deanonymization oracle)
            const probeRes = await app.inject({
                method: 'GET',
                url: `/api/v1/grid-manager/audit?actor=${encodeURIComponent(person.did)}`,
                cookies: { [COOKIE_NAME]: cookie },
            });
            expect(probeRes.statusCode).toBe(200);
            expect(probeRes.json().total).toBe(0);
        }

        // H5 receives raw eth_address and full unredacted sensitive audit payload
        const h5Humans = await app.inject({ method: 'GET', url: '/api/v1/grid-manager/humans', cookies: { [COOKIE_NAME]: c5 } });
        expect(h5Humans.json().items[0].eth_address).toBe(walletHex);
        const h5Audit = await app.inject({ method: 'GET', url: '/api/v1/grid-manager/audit', cookies: { [COOKIE_NAME]: c5 } });
        expect(h5Audit.json().items[1].payload.human_did).toBe(person.did);

        // Direct library readAudit without operatorTier keeps public payload parity
        const libAudit = await readAudit({ services: { audit, gridName: GRID } as GridServices, query: DEFAULT_QUERY });
        expect(libAudit.items[0]!.payload).toEqual({ amount: 10, tick: 10 });

        await app.close();
    });
});

// ── 4. P-ADMINCFG-01 ─────────────────────────────────────────────────────────

describe('Wave-G2 Area 4: P-ADMINCFG-01 admin .env control-char injection guard & execFile restart', () => {
    it('P-ADMINCFG-01: isValidAdminEnvValue & serializeEnvFile prevent CR/LF/NUL line injection and Object.prototype key corruption', () => {
        const safeCharArb = fc
            .string({ maxLength: 120 })
            .map((s) => s.replace(/[\r\n\0]/g, 'x'));

        fc.assert(
            fc.property(
                safeCharArb,
                fc.constantFrom('\n', '\r', '\0'),
                safeCharArb,
                (prefix, ctrl, suffix) => {
                    // Any string containing \r, \n, or \0 is ALWAYS rejected
                    const injected = `${prefix}${ctrl}INJECTED_KEY=evil${suffix}`;
                    expect(isValidAdminEnvValue(injected)).toBe(false);

                    // Safe bounded string is accepted and preserves single-line structure in serializeEnvFile
                    expect(isValidAdminEnvValue(prefix)).toBe(true);
                    const baseEnv = 'LLM_MODEL=qwen3:4b\ntoString=keep_me\nconstructor=keep_ctor\n# comment';
                    const out = serializeEnvFile({ LLM_MODEL: prefix }, baseEnv);
                    expect(out.split('\n')).toHaveLength(baseEnv.split('\n').length);
                    expect(out).toContain('toString=keep_me');
                    expect(out).toContain('constructor=keep_ctor');
                },
            ),
            PBT_OPTS,
        );

        expect(isValidAdminEnvValue('a'.repeat(MAX_ADMIN_ENV_VALUE_LENGTH))).toBe(true);
        expect(isValidAdminEnvValue('a'.repeat(MAX_ADMIN_ENV_VALUE_LENGTH + 1))).toBe(false);
        expect(isValidAdminEnvValue(123)).toBe(false);
        expect(isValidAdminEnvValue(null)).toBe(false);
    });

    it('P-ADMINCFG-01: PUT /api/v1/admin/config rejects CR/LF/NUL/non-string values with 400 invalid_value and POST /api/v1/admin/restart/:service uses execFile argv without /bin/sh', async () => {
        const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'wave-g2-admin-'));
        const envFile = path.join(tmpDir, '.env');
        await fs.writeFile(envFile, 'LLM_MODEL=qwen3:4b\n', 'utf8');

        const prevAdmin = process.env.GRID_ADMIN_ENABLED;
        const prevDocker = process.env.GRID_ADMIN_DOCKER_ENABLED;
        const prevEnvPath = process.env.GRID_ADMIN_ENV_PATH;
        const prevProjDir = process.env.GRID_ADMIN_PROJECT_DIR;
        process.env.GRID_ADMIN_ENABLED = 'true';
        process.env.GRID_ADMIN_DOCKER_ENABLED = 'true';
        process.env.GRID_ADMIN_ENV_PATH = envFile;
        process.env.GRID_ADMIN_PROJECT_DIR = '/safe/dir; touch /tmp/pwned';

        const execCalls: Array<{ file: string; args: readonly string[]; options: { cwd: string; timeout: number } }> = [];
        const allowlist = new Map<string, OperatorGrant>([[H5_OPERATOR_DID, { operatorId: H5_OP_ID, tier: 5, source: 'env' }]]);

        const app = Fastify({ logger: false });
        app.addHook('onRequest', async (req) => {
            req.didContext = { did: H5_OPERATOR_DID, tier: 'human_visitor', operatorDid: H5_OPERATOR_DID, operatorTier: 5, operatorId: H5_OP_ID };
        });
        registerAdminConfigRoutes(app, allowlist);
        registerAdminRestartRoute(app, allowlist, {
            execFileFn: async (file, args, options) => {
                execCalls.push({ file, args, options });
                return { stdout: 'restarted', stderr: '' };
            },
        });
        await app.ready();

        try {
            for (const badVal of ['qwen3\nGRID_ADMIN_ENABLED=true', 'qwen3\rFOO=1', 'qwen3\0bar', 42, 'x'.repeat(4097)]) {
                const res = await app.inject({
                    method: 'PUT',
                    url: '/api/v1/admin/config',
                    payload: { updates: { LLM_MODEL: badVal } },
                });
                expect(res.statusCode).toBe(400);
                expect(res.json().error).toBe('invalid_value');
            }
            expect(await fs.readFile(envFile, 'utf8')).toBe('LLM_MODEL=qwen3:4b\n');

            // Valid update succeeds cleanly
            const okUpdate = await app.inject({
                method: 'PUT',
                url: '/api/v1/admin/config',
                payload: { updates: { LLM_MODEL: 'qwen3:8b' } },
            });
            expect(okUpdate.statusCode).toBe(200);
            expect(await fs.readFile(envFile, 'utf8')).toBe('LLM_MODEL=qwen3:8b\n');

            // Disallowed service (e.g. mysql or shell metacharacters) -> 400, zero execFile calls
            const badRestart = await app.inject({
                method: 'POST',
                url: '/api/v1/admin/restart/mysql',
            });
            expect(badRestart.statusCode).toBe(400);
            expect(execCalls).toHaveLength(0);

            // Allowlisted service -> invokes docker directly via execFile with cwd (never `cd ... &&`)
            for (const svc of RESTARTABLE_SERVICES) {
                const okRestart = await app.inject({
                    method: 'POST',
                    url: `/api/v1/admin/restart/${svc}`,
                });
                expect(okRestart.statusCode).toBe(200);
            }
            expect(execCalls).toHaveLength(RESTARTABLE_SERVICES.size);
            expect(execCalls[0]).toEqual({
                file: 'docker',
                args: ['compose', 'restart', 'grid'],
                options: { cwd: '/safe/dir; touch /tmp/pwned', timeout: 30_000 },
            });
        } finally {
            process.env.GRID_ADMIN_ENABLED = prevAdmin;
            process.env.GRID_ADMIN_DOCKER_ENABLED = prevDocker;
            process.env.GRID_ADMIN_ENV_PATH = prevEnvPath;
            process.env.GRID_ADMIN_PROJECT_DIR = prevProjDir;
            await app.close();
            await fs.rm(tmpDir, { recursive: true, force: true });
        }
    });
});

// ── 5. P-OPME-01 & P-OPME-02 ─────────────────────────────────────────────────

describe('Wave-G2 Area 5: P-OPME-01..02 operator quota JSON normalization, brain-settings gate & LocalAiSettings validation', () => {
    it('P-OPME-01: getQuotaLimit & getEventRateLimit handle string & pre-parsed MySQL JSON config_value and fall back to positive defaults on malformed values', async () => {
        const rawConfigArb = fc.oneof(
            fc.integer({ min: 1, max: 10_000 }),
            fc.integer({ min: 1, max: 10_000 }).map((n) => JSON.stringify(n)),
            fc.integer({ min: -500, max: 0 }),
            fc.integer({ min: -500, max: 0 }).map((n) => JSON.stringify(n)),
            fc.constantFrom(null, undefined, 'not-json', '{}', { nested: 5 }, [5], true, NaN, Infinity),
        );

        await fc.assert(
            fc.asyncProperty(rawConfigArb, async (rawVal) => {
                const fakePool = {
                    query: async (sql: string) => {
                        if (sql.includes('operator_quota_overrides')) {
                            return [[], []];
                        }
                        return [rawVal === undefined ? [] : [{ config_value: rawVal }], []];
                    },
                } as unknown as Pool;

                const qLimit = await getQuotaLimit(fakePool, GRID, H1_OPERATOR_DID);
                const rLimit = await getEventRateLimit(fakePool, GRID, H1_OPERATOR_DID);

                expect(Number.isFinite(qLimit) && qLimit > 0).toBe(true);
                expect(Number.isFinite(rLimit) && rLimit > 0).toBe(true);

                const parsedNum =
                    typeof rawVal === 'number'
                        ? rawVal
                        : typeof rawVal === 'string'
                          ? (() => {
                                try {
                                    return JSON.parse(rawVal) as unknown;
                                } catch {
                                    return null;
                                }
                            })()
                          : null;
                const isValidPos = typeof parsedNum === 'number' && Number.isFinite(parsedNum) && parsedNum > 0;
                expect(qLimit).toBe(isValidPos ? parsedNum : 3);
                expect(rLimit).toBe(isValidPos ? parsedNum : 600);
            }),
            PBT_OPTS,
        );
    });

    it('P-OPME-01: GET /api/v1/operator/me/brain-settings rejects expired brain_tokens row (401), inactive/revoked Civic-DID (403), mismatched sub (401), and frozen Civic-DID (409 civic_did_frozen)', async () => {
        const BRAIN_DID = 'did:noesis:nous:brain-wave-g2';
        const CIVIC_DID = 'did:civic:noesis:brain-wave-g2';
        const { privateKey, publicKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
        const jwk = await exportJWK(publicKey);
        const publicKeyJwk = { kty: jwk.kty, crv: jwk.crv, x: jwk.x, alg: 'EdDSA' } as Record<string, unknown>;

        const signBrainToken = (sub: string) =>
            new SignJWT({ sub })
                .setProtectedHeader({ alg: 'EdDSA' })
                .setIssuer(BRAIN_DID)
                .setIssuedAt()
                .setExpirationTime('1h')
                .sign(privateKey);

        let recState: BrainTokenRecord = {
            brainDid: BRAIN_DID,
            publicKeyJwk,
            issuedAt: Math.floor(Date.now() / 1000) - 60,
            expiresAt: Math.floor(Date.now() / 1000) + 3600,
            revoked: false,
            operatorDid: H1_OPERATOR_DID,
        };
        let civicState: { civicDid: string; status: 'active' | 'revoked' } | null = {
            civicDid: CIVIC_DID,
            status: 'active',
        };
        let didRevoked = false;
        let didFrozen = false;

        const brainTokenStore = {
            async getByDid(did: string) {
                return did === BRAIN_DID ? recState : null;
            },
            async isRevoked(did: string) {
                return did === BRAIN_DID ? recState.revoked : false;
            },
        } as unknown as BrainTokenStore;

        const app = buildServer({
            clock: new WorldClock({ tickRateMs: 100_000 }),
            space: new SpatialMap(),
            logos: new LogosEngine(),
            audit: new AuditChain(),
            gridName: GRID,
            registry: new NousRegistry(),
            brainTokenStore,
            civicDidStore: {
                getByExistenceDid: async () => civicState,
            } as never,
            didStore: {
                isRevoked: async () => didRevoked,
            },
            presenceService: {
                isFrozen: async () => didFrozen,
            } as never,
            pool: {
                execute: async () => [[], []],
                query: async () => [[], []],
            } as unknown as Pool,
        });
        await app.ready();

        const validJwt = await signBrainToken(CIVIC_DID);
        const wrongSubJwt = await signBrainToken('did:civic:noesis:impostor');

        // 1. Healthy active + unfrozen -> 200
        const okRes = await app.inject({
            method: 'GET',
            url: '/api/v1/operator/me/brain-settings',
            headers: { authorization: `Bearer ${validJwt}` },
        });
        expect(okRes.statusCode).toBe(200);

        // 2. Expired brain_tokens row -> 401 brain_token_expired
        recState = { ...recState, expiresAt: Math.floor(Date.now() / 1000) - 5 };
        const expRes = await app.inject({
            method: 'GET',
            url: '/api/v1/operator/me/brain-settings',
            headers: { authorization: `Bearer ${validJwt}` },
        });
        expect(expRes.statusCode).toBe(401);
        expect(expRes.json().error).toBe('brain_token_expired');
        recState = { ...recState, expiresAt: Math.floor(Date.now() / 1000) + 3600 };

        // 3. Mismatched JWT sub vs civicDidStore -> 401 invalid_brain_token
        const subMismatchRes = await app.inject({
            method: 'GET',
            url: '/api/v1/operator/me/brain-settings',
            headers: { authorization: `Bearer ${wrongSubJwt}` },
        });
        expect(subMismatchRes.statusCode).toBe(401);
        expect(subMismatchRes.json().error).toBe('invalid_brain_token');

        // 4. Inactive Civic-DID -> 403 civic_did_inactive
        civicState = { civicDid: CIVIC_DID, status: 'revoked' };
        const inactiveRes = await app.inject({
            method: 'GET',
            url: '/api/v1/operator/me/brain-settings',
            headers: { authorization: `Bearer ${validJwt}` },
        });
        expect(inactiveRes.statusCode).toBe(403);
        expect(inactiveRes.json().error).toBe('civic_did_inactive');
        civicState = { civicDid: CIVIC_DID, status: 'active' };

        // 5. didStore.isRevoked -> 403 civic_did_revoked
        didRevoked = true;
        const revRes = await app.inject({
            method: 'GET',
            url: '/api/v1/operator/me/brain-settings',
            headers: { authorization: `Bearer ${validJwt}` },
        });
        expect(revRes.statusCode).toBe(403);
        expect(revRes.json().error).toBe('civic_did_revoked');
        didRevoked = false;

        // 6. Frozen Civic-DID -> 409 civic_did_frozen
        didFrozen = true;
        const frozenRes = await app.inject({
            method: 'GET',
            url: '/api/v1/operator/me/brain-settings',
            headers: { authorization: `Bearer ${validJwt}` },
        });
        expect(frozenRes.statusCode).toBe(409);
        expect(frozenRes.json().error).toBe('civic_did_frozen');

        await app.close();
    });

    it('P-OPME-02: validateOperatorSettingsPatch & PATCH /api/v1/operator/me/settings accept valid bounded patches and reject malformed types with 400 invalid_settings', async () => {
        const validModelArb = fc
            .string({ minLength: 1, maxLength: MAX_MODEL_NAME_LENGTH })
            .filter((s) => s.trim().length > 0 && !/[\r\n\0]/.test(s));

        const validBodyArb = fc.record(
            {
                local_ai: fc.record(
                    {
                        small_model: validModelArb,
                        primary_model: validModelArb,
                        large_model: validModelArb,
                        temperature: fc.double({ min: 0, max: MAX_LOCAL_AI_TEMPERATURE, noNaN: true, noDefaultInfinity: true }),
                        max_tokens: fc.integer({ min: 1, max: MAX_LOCAL_AI_MAX_TOKENS }),
                        _version: fc.constant(2 as const),
                    },
                    { requiredKeys: [] },
                ),
            },
            { requiredKeys: [] },
        );

        const invalidBodyArb = fc.oneof(
            fc.constant(null),
            fc.constant(['array']),
            fc.constant('string-body'),
            fc.constant({ local_ai: 'abc' }),
            fc.constant({ local_ai: null }),
            fc.constant({ local_ai: [1, 2, 3] }),
            fc.constant({ local_ai: 99 }),
            fc.constant({ unknown_top_key: true }),
            fc.constant({ _version: 99 }),
            fc.constant({ local_ai: { extra_field: 'nope' } }),
            fc.constant({ local_ai: { small_model: '' } }),
            fc.constant({ local_ai: { primary_model: '   ' } }),
            fc.constant({ local_ai: { large_model: 'x'.repeat(MAX_MODEL_NAME_LENGTH + 1) } }),
            fc.constant({ local_ai: { small_model: 'qwen\nevil' } }),
            fc.double({ min: 2.01, max: 100, noNaN: true }).map((t) => ({ local_ai: { temperature: t } })),
            fc.double({ min: -100, max: -0.01, noNaN: true }).map((t) => ({ local_ai: { temperature: t } })),
            fc.constant({ local_ai: { temperature: Number.NaN } }),
            fc.constant({ local_ai: { temperature: Number.POSITIVE_INFINITY } }),
            fc.integer({ min: -1000, max: 0 }).map((m) => ({ local_ai: { max_tokens: m } })),
            fc.integer({ min: MAX_LOCAL_AI_MAX_TOKENS + 1, max: MAX_LOCAL_AI_MAX_TOKENS + 50_000 }).map((m) => ({
                local_ai: { max_tokens: m },
            })),
            fc.constant({ local_ai: { max_tokens: 12.5 } }),
            fc.constant({ local_ai: { _version: 1 } }),
        );

        fc.assert(
            fc.property(validBodyArb, (good) => {
                expect(validateOperatorSettingsPatch(good).ok).toBe(true);
            }),
            PBT_OPTS,
        );

        fc.assert(
            fc.property(invalidBodyArb, (bad) => {
                expect(validateOperatorSettingsPatch(bad)).toEqual({
                    ok: false,
                    error: 'invalid_settings',
                });
            }),
            PBT_OPTS,
        );

        // HTTP regression: PATCH /api/v1/operator/me/settings with { local_ai: "abc" } -> 400 invalid_settings
        let storedJson: string | null = null;
        const app = buildServer({
            clock: new WorldClock({ tickRateMs: 100_000 }),
            space: new SpatialMap(),
            logos: new LogosEngine(),
            audit: new AuditChain(),
            gridName: GRID,
            pool: {
                execute: async (sql: string, params?: unknown[]) => {
                    if (sql.startsWith('SELECT')) {
                        return [storedJson ? [{ settings: storedJson }] : [], []];
                    }
                    storedJson = String(params?.[2] ?? '');
                    return [{ affectedRows: 1 }, []];
                },
                query: async () => [[], []],
            } as unknown as Pool,
        });
        await app.ready();

        const cookie = await startSession({ did: H1_OPERATOR_DID, grid_name: GRID }, 3600);
        const badPatch = await app.inject({
            method: 'PATCH',
            url: '/api/v1/operator/me/settings',
            cookies: { [COOKIE_NAME]: cookie },
            payload: { local_ai: 'abc' },
        });
        expect(badPatch.statusCode).toBe(400);
        expect(badPatch.json().error).toBe('invalid_settings');
        expect(storedJson).toBeNull();

        const goodPatch = await app.inject({
            method: 'PATCH',
            url: '/api/v1/operator/me/settings',
            cookies: { [COOKIE_NAME]: cookie },
            payload: { local_ai: { primary_model: 'qwen3:8b', temperature: 0.8, max_tokens: 4096 } },
        });
        expect(goodPatch.statusCode).toBe(200);
        expect(goodPatch.json().local_ai.primary_model).toBe('qwen3:8b');

        await app.close();
    });
});
