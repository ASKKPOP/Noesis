/**
 * Wave-I2 Grid Runtime, Dialogue, Library & Group Security — Property-Based Test Suite.
 *
 * Class A, correctness-critical (>= 1,000 runs × 10 seeds = 10,000 cases per property):
 *   - P-RUNNER-WHISPER-01: NousRunner.executeActions whisper_send enforces non-null object envelope,
 *                          sender DID ownership (from_did === nousDid), and envelope field size bounds
 *                          (1 <= ciphertext_b64 <= 65_536, nonce_b64 <= 256, ephemeral_pub_b64 <= 256),
 *                          pins { from_did: nousDid, tick }, and breaks (never returns) on malformed,
 *                          spoofed, oversized, rate-limited, or tombstoned whispers so sibling actions
 *                          in the same BrainAction[] batch always execute.
 *   - P-DIALOGUE-BOUND-01: DialogueAggregator filters whisperObs in drainPending() strictly to the
 *                          active sliding window [windowCeiling - windowTicks + 1, windowCeiling] so
 *                          ancient whispers never unlock minExchanges, prunes expired whisper observations
 *                          in place, and caps buffers, whisperBuffers, delivered, and per-DID delivered sets.
 *   - P-LIB-PAY-01:        POST /api/v1/library/curators/pay enforces verifyDisbursementAuth (rejecting
 *                          missing and court-conviction-only JWTs with 403), hashes auth.legislationRef
 *                          into legislation_ref_hash, and emits zero orphaned irs.disbursement_authorized
 *                          audit events on 402 insufficient_treasury_balance (authorized == executed == paid).
 *   - P-LIB-BOUND-01:      POST /api/v1/library/contribute & LibraryStore.contribute enforce title (1..255)
 *                          and body (1..65_536) bounds before quota/hashing (exact stored-to-hashed title),
 *                          cite rejects missing entries (404) and self-citations (409) with zero lore.cited,
 *                          curate rejects missing entries (404) and self-links (400) with zero audit events,
 *                          and listEntries escapes %, _, and \ wildcards in LIKE searches.
 *   - P-GROUPMEM-01:       NousRunner leave_group restricts self-dispatched reason strictly to 'voluntary',
 *                          and GroupStore enforces grid-scoped active group ownership across joinGroup,
 *                          leaveGroup, listMembers, and startProject, suppresses duplicate active-member
 *                          group.member_joined events, and requires status='active' on leaveGroup
 *                          (preserving activeMembers === joins - leaves).
 */

import { createHash } from 'node:crypto';
import { describe, it, expect, vi } from 'vitest';
import fc from 'fast-check';
import Fastify from 'fastify';
import type { Pool, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { AuditChain } from '../../src/audit/chain.js';
import { NousRunner } from '../../src/integration/nous-runner.js';
import { NousRegistry } from '../../src/registry/registry.js';
import { SpatialMap } from '../../src/space/map.js';
import { EconomyManager } from '../../src/economy/config.js';
import { Reviewer } from '../../src/review/index.js';
import type {
    BrainAction,
    IBrainBridge,
    TickParams,
    MessageParams,
    EventParams,
    MemoryEntry,
} from '../../src/integration/types.js';
import { WhisperRouter } from '../../src/whisper/router.js';
import { PendingStore } from '../../src/whisper/pending-store.js';
import { TickRateLimiter } from '../../src/whisper/rate-limit.js';
import type { Envelope } from '../../src/whisper/types.js';
import { DialogueAggregator } from '../../src/dialogue/aggregator.js';
import { registerLibraryRoutes } from '../../src/api/routes/library.js';
import { LibraryStore } from '../../src/library/library-store.js';
import type { GridServices } from '../../src/api/server.js';
import type { DIDContext } from '../../src/api/preHandlers/types.js';
import { startSession } from '../../src/api/portal/auth.js';
import { GOV_SESSION_ISSUER_DID } from '../../src/civic-registry/government-session.js';
import { GroupStore, type GroupRole } from '../../src/economy/group-store.js';
import { makeAccountsPool } from '../helpers/accounts-pool.js';

// The handlers behind actions Stage 0 closes to a Nous, tested with the gate held open (stage0-gate.property.test.ts tests the gate).
vi.mock('../../src/api/brain-catalog/stage0-gate.js', async (original) => ({
    ...(await original<object>()), stage0RouteDenies: () => false, stage0WireDenies: () => false,
}));

const sha256Hex = (s: string): string => createHash('sha256').update(s).digest('hex');

const DEFAULT_SEEDS = [
    20261213, 20261214, 20261215, 20261216, 20261217,
    20261218, 20261219, 20261220, 20261221, 20261222,
] as const;

const SEEDS: readonly number[] = process.env.PBT_SEED
    ? [Number(process.env.PBT_SEED)]
    : DEFAULT_SEEDS;

const NUM_RUNS = process.env.PBT_RUNS ? Number(process.env.PBT_RUNS) : 1_000;

console.log(`[wave-i2-pbt] seeds=${SEEDS.join(',')} runs_per_seed=${NUM_RUNS}`);

function makeStubBridge(): IBrainBridge {
    return {
        connected: true,
        sendTick: (_p: TickParams) => Promise.resolve([]),
        sendMessage: (_p: MessageParams) => Promise.resolve([]),
        sendEvent: (_p: EventParams) => { /* no-op */ },
        getState: () => Promise.resolve({}),
        queryMemory: (_p: { query: string; limit?: number }) =>
            Promise.resolve({ entries: [] as MemoryEntry[] }),
        forceTelos: (_t: Record<string, unknown>) =>
            Promise.resolve({ telos_hash_before: '0'.repeat(64), telos_hash_after: '0'.repeat(64) }),
    };
}

// ═══════════════════════════════════════════════════════════════════════════
// 1. P-RUNNER-WHISPER-01 — NousRunner whisper_send Ownership, Bounds & Batch
// ═══════════════════════════════════════════════════════════════════════════

describe('P-RUNNER-WHISPER-01 — NousRunner whisper_send sender ownership, size bounds, pinned tick & batch continuation', () => {
    const RUNNER_DID = 'did:noesis:alice';
    const BOB_DID = 'did:noesis:bob';
    const SPOOF_DID = 'did:noesis:mallory';
    const GHOST_DID = 'did:noesis:ghost';
    const VALID_HASH = 'a'.repeat(64);

    type BatchItemSpec =
        | { kind: 'speak'; text: string }
        | { kind: 'whisper_valid'; envTick: number; ctLen: number; nonceLen: number; ephLen: number; toGhost: boolean }
        | { kind: 'whisper_spoof'; fromDid: string }
        | { kind: 'whisper_malformed'; raw: null | undefined | string | number | unknown[] }
        | { kind: 'whisper_bad_bounds'; ctLen: number; nonceLen: number; ephLen: number };

    const itemArb: fc.Arbitrary<BatchItemSpec> = fc.oneof(
        fc.record({
            kind: fc.constant('speak' as const),
            text: fc.string({ minLength: 1, maxLength: 24 }).filter((s) => s.trim().length > 0),
        }),
        fc.record({
            kind: fc.constant('whisper_valid' as const),
            envTick: fc.constantFrom(0, 1, 999, 77_777),
            ctLen: fc.constantFrom(1, 44, 1024, 65_536),
            nonceLen: fc.constantFrom(0, 32, 256),
            ephLen: fc.constantFrom(0, 44, 256),
            toGhost: fc.boolean(),
        }),
        fc.record({
            kind: fc.constant('whisper_spoof' as const),
            fromDid: fc.constantFrom(BOB_DID, SPOOF_DID, '', 'did:noesis:eve'),
        }),
        fc.record({
            kind: fc.constant('whisper_malformed' as const),
            raw: fc.constantFrom(null, undefined, 'not-an-object', 42, [1, 2]),
        }),
        fc.oneof(
            fc.record({
                kind: fc.constant('whisper_bad_bounds' as const),
                ctLen: fc.constantFrom(0, 65_537, 70_000),
                nonceLen: fc.constant(32),
                ephLen: fc.constant(44),
            }),
            fc.record({
                kind: fc.constant('whisper_bad_bounds' as const),
                ctLen: fc.constant(44),
                nonceLen: fc.constantFrom(257, 512),
                ephLen: fc.constant(44),
            }),
            fc.record({
                kind: fc.constant('whisper_bad_bounds' as const),
                ctLen: fc.constant(44),
                nonceLen: fc.constant(32),
                ephLen: fc.constantFrom(257, 512),
            }),
        ),
    );

    for (const seed of SEEDS) {
        it(`[seed=${seed}] P-RUNNER-WHISPER-01: enforces from_did===nousDid, size bounds, pinned tick, and non-aborting batch continuation`, async () => {
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
            const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
            try {
                await fc.assert(
                    fc.asyncProperty(
                        fc.integer({ min: 1, max: 500 }),
                        fc.integer({ min: 1, max: 2 }),
                        fc.array(itemArb, { minLength: 1, maxLength: 7 }),
                        async (worldTick, rateBudget, specs) => {
                            const registry = new NousRegistry();
                            const audit = new AuditChain();
                            const space = new SpatialMap();
                            space.addRegion({
                                id: 'agora', name: 'Agora', description: 'public square',
                                regionType: 'public', capacity: 20, properties: {},
                            });
                            registry.spawn({ name: 'Alice', did: RUNNER_DID, publicKey: 'pk-a', region: 'agora' }, 'genesis.noesis', 0, 100);
                            registry.spawn({ name: 'Bob', did: BOB_DID, publicKey: 'pk-b', region: 'agora' }, 'genesis.noesis', 0, 100);
                            registry.spawn({ name: 'Mallory', did: SPOOF_DID, publicKey: 'pk-m', region: 'agora' }, 'genesis.noesis', 0, 100);
                            Reviewer.resetForTesting();
                            const reviewer = new Reviewer(audit, registry);
                            const economy = new EconomyManager({ initialSupply: 100, minTransfer: 1, maxTransfer: 1000 });
                            const pendingStore = new PendingStore(audit);
                            const rateLimiter = new TickRateLimiter({
                                rateBudget,
                                rateWindowTicks: 10,
                                envelopeVersion: 1,
                            });
                            const router = new WhisperRouter({ audit, registry, rateLimiter, pendingStore });
                            const routeSpy = vi.spyOn(router, 'route');

                            const runner = new NousRunner({
                                nousDid: RUNNER_DID,
                                nousName: 'Alice',
                                bridge: makeStubBridge(),
                                space,
                                audit,
                                registry,
                                economy,
                                reviewer,
                                whisperRouter: router,
                            });

                            let expectedSpokes = 0;
                            let expectedValidRouteAttempts = 0;
                            let expectedAcceptedWhispers = 0;
                            let budgetLeft = rateBudget;

                            const actions: BrainAction[] = specs.map((spec, idx) => {
                                if (spec.kind === 'speak') {
                                    expectedSpokes++;
                                    return {
                                        action_type: 'speak',
                                        channel: 'agora',
                                        text: spec.text,
                                    };
                                }
                                if (spec.kind === 'whisper_malformed') {
                                    return {
                                        action_type: 'whisper_send',
                                        channel: '',
                                        text: '',
                                        envelope: spec.raw as unknown as Envelope,
                                    };
                                }
                                if (spec.kind === 'whisper_spoof') {
                                    return {
                                        action_type: 'whisper_send',
                                        channel: '',
                                        text: '',
                                        envelope: {
                                            version: 1,
                                            from_did: spec.fromDid,
                                            to_did: BOB_DID,
                                            tick: worldTick,
                                            nonce_b64: 'A'.repeat(32),
                                            ephemeral_pub_b64: 'B'.repeat(44),
                                            ciphertext_b64: 'C'.repeat(44),
                                            ciphertext_hash: VALID_HASH,
                                            envelope_id: `spoof-${idx}`,
                                        },
                                    };
                                }
                                if (spec.kind === 'whisper_bad_bounds') {
                                    return {
                                        action_type: 'whisper_send',
                                        channel: '',
                                        text: '',
                                        envelope: {
                                            version: 1,
                                            from_did: RUNNER_DID,
                                            to_did: BOB_DID,
                                            tick: worldTick,
                                            nonce_b64: 'A'.repeat(spec.nonceLen),
                                            ephemeral_pub_b64: 'B'.repeat(spec.ephLen),
                                            ciphertext_b64: 'C'.repeat(spec.ctLen),
                                            ciphertext_hash: VALID_HASH,
                                            envelope_id: `bounds-${idx}`,
                                        },
                                    };
                                }
                                // whisper_valid
                                expectedValidRouteAttempts++;
                                if (!spec.toGhost && budgetLeft > 0) {
                                    budgetLeft--;
                                    expectedAcceptedWhispers++;
                                }
                                return {
                                    action_type: 'whisper_send',
                                    channel: '',
                                    text: '',
                                    envelope: {
                                        version: 1,
                                        from_did: RUNNER_DID,
                                        to_did: spec.toGhost ? GHOST_DID : BOB_DID,
                                        tick: spec.envTick,
                                        nonce_b64: 'A'.repeat(spec.nonceLen),
                                        ephemeral_pub_b64: 'B'.repeat(spec.ephLen),
                                        ciphertext_b64: 'C'.repeat(spec.ctLen),
                                        ciphertext_hash: VALID_HASH,
                                        envelope_id: `ok-${idx}`,
                                    },
                                };
                            });

                            await runner.executeActions(actions, worldTick);

                            // 1. Non-aborting batch continuation: ALL speak actions in the batch executed!
                            const spokes = audit.query({ eventType: 'nous.spoke' });
                            expect(spokes.length).toBe(expectedSpokes);

                            // 2. Router called ONLY for pre-validated runner-owned bounded envelopes
                            expect(routeSpy).toHaveBeenCalledTimes(expectedValidRouteAttempts);

                            // 3. Every emitted whisper event and queued envelope has pinned from_did === RUNNER_DID and tick === worldTick
                            const whispers = audit.query({ eventType: 'nous.whispered' });
                            expect(whispers.length).toBe(expectedAcceptedWhispers);
                            for (const w of whispers) {
                                expect(w.actorDid).toBe(RUNNER_DID);
                                expect(w.payload['from_did']).toBe(RUNNER_DID);
                                expect(w.payload['tick']).toBe(worldTick);
                            }

                            const queuedForBob = pendingStore.drainFor(BOB_DID);
                            expect(queuedForBob.length).toBe(expectedAcceptedWhispers);
                            for (const env of queuedForBob) {
                                expect(env.from_did).toBe(RUNNER_DID);
                                expect(env.tick).toBe(worldTick);
                                expect(env.ciphertext_b64.length).toBeGreaterThan(0);
                                expect(env.ciphertext_b64.length).toBeLessThanOrEqual(65_536);
                                expect(env.nonce_b64.length).toBeLessThanOrEqual(256);
                                expect(env.ephemeral_pub_b64.length).toBeLessThanOrEqual(256);
                            }
                            expect(pendingStore.countFor(GHOST_DID)).toBe(0);
                            pendingStore.dispose();
                        },
                    ),
                    { seed, numRuns: NUM_RUNS },
                );
            } finally {
                warnSpy.mockRestore();
                errSpy.mockRestore();
            }
        });
    }
});

// ═══════════════════════════════════════════════════════════════════════════
// 2. P-DIALOGUE-BOUND-01 — DialogueAggregator Sliding Window & Bounded Caches
// ═══════════════════════════════════════════════════════════════════════════

describe('P-DIALOGUE-BOUND-01 — DialogueAggregator sliding-window whisperObs filtering & bounded caches', () => {
    const DIDS = [
        'did:noesis:d0',
        'did:noesis:d1',
        'did:noesis:d2',
        'did:noesis:d3',
        'did:noesis:d4',
    ] as const;

    type DlgStep =
        | { kind: 'whisper'; a: number; b: number; advance: number }
        | { kind: 'twoSpokes'; a: number; b: number; advance: number }
        | { kind: 'threeSpokes'; a: number; b: number; advance: number }
        | { kind: 'soloSpoke'; a: number; advance: number };

    const distinctPairArb = fc.tuple(fc.integer({ min: 0, max: 4 }), fc.integer({ min: 0, max: 3 })).map(([a, bRaw]) => {
        const b = bRaw >= a ? bRaw + 1 : bRaw;
        return { a, b };
    });

    const dlgStepArb: fc.Arbitrary<DlgStep> = fc.oneof(
        fc.tuple(distinctPairArb, fc.integer({ min: 0, max: 5 })).map(([{ a, b }, advance]) => ({
            kind: 'whisper' as const, a, b, advance,
        })),
        fc.tuple(distinctPairArb, fc.integer({ min: 1, max: 6 })).map(([{ a, b }, advance]) => ({
            kind: 'twoSpokes' as const, a, b, advance,
        })),
        fc.tuple(distinctPairArb, fc.integer({ min: 1, max: 4 })).map(([{ a, b }, advance]) => ({
            kind: 'threeSpokes' as const, a, b, advance,
        })),
        fc.record({
            kind: fc.constant('soloSpoke' as const),
            a: fc.integer({ min: 0, max: 4 }),
            advance: fc.integer({ min: 1, max: 5 }),
        }),
    );

    for (const seed of SEEDS) {
        it(`[seed=${seed}] P-DIALOGUE-BOUND-01: ancient whispers never unlock minExchanges and all aggregator maps/sets stay within configured caps`, () => {
            fc.assert(
                fc.property(
                    fc.integer({ min: 3, max: 5 }),
                    fc.integer({ min: 2, max: 4 }),
                    fc.integer({ min: 2, max: 4 }),
                    fc.array(dlgStepArb, { minLength: 2, maxLength: 16 }),
                    (windowTicks, maxTrackedPairs, maxDeliveredPerDid, steps) => {
                        const minExchanges = 3;
                        const audit = new AuditChain();
                        const agg = new DialogueAggregator(audit, {
                            windowTicks,
                            minExchanges,
                            maxTrackedPairs,
                            maxDeliveredPerDid,
                        });

                        let tick = 1;
                        // Reference log of all spoke & whisper ticks per sorted pair key ("didA|didB")
                        const pairWhispers = new Map<string, number[]>();

                        for (const step of steps) {
                            tick += step.advance;
                            if (step.kind === 'whisper') {
                                const dA = DIDS[step.a]!;
                                const dB = DIDS[step.b]!;
                                const pKey = [dA, dB].sort().join('|');
                                audit.append('nous.whispered', dA, {
                                    from_did: dA,
                                    to_did: dB,
                                    tick,
                                    ciphertext_hash: 'f'.repeat(64),
                                });
                                const list = pairWhispers.get(pKey) ?? [];
                                list.push(tick);
                                pairWhispers.set(pKey, list);

                                // Whisper buffer for this pair is pruned in place and capped
                                const wBuf = agg.getWhisperBuffer(`${pKey}|whisper`);
                                expect(wBuf.length).toBeLessThanOrEqual(Math.max(32, windowTicks * 4));
                                for (const w of wBuf) {
                                    expect(w.tick).toBeGreaterThanOrEqual(tick - windowTicks + 1);
                                }
                            } else if (step.kind === 'twoSpokes') {
                                const dA = DIDS[step.a]!;
                                const dB = DIDS[step.b]!;
                                const t1 = tick;
                                const t2 = tick + 1;
                                tick = t2;
                                audit.append('nous.spoke', dA, { name: 'a', channel: 'agora', text: 'hi', tick: t1 });
                                audit.append('nous.spoke', dB, { name: 'b', channel: 'agora', text: 'yo', tick: t2 });
                            } else if (step.kind === 'threeSpokes') {
                                const dA = DIDS[step.a]!;
                                const dB = DIDS[step.b]!;
                                const t1 = tick;
                                const t2 = tick + 1;
                                const t3 = tick + 2;
                                tick = t3;
                                audit.append('nous.spoke', dA, { name: 'a', channel: 'agora', text: '1', tick: t1 });
                                audit.append('nous.spoke', dB, { name: 'b', channel: 'agora', text: '2', tick: t2 });
                                audit.append('nous.spoke', dA, { name: 'a', channel: 'agora', text: '3', tick: t3 });
                            } else {
                                const dA = DIDS[step.a]!;
                                audit.append('nous.spoke', dA, { name: 'a', channel: `ch-${tick}`, text: 'solo', tick });
                            }

                            // Drain for every DID at current tick and check sliding-window soundness
                            for (const did of DIDS) {
                                const emitted = agg.drainPending(did, tick);
                                for (const ctx of emitted) {
                                    const pKey = [did, ctx.counterparty_did].sort().join('|');
                                    const ceiling = Math.max(ctx.window_end_tick, tick);
                                    const floor = ceiling - windowTicks + 1;
                                    const activeWhisperTicks = (pairWhispers.get(pKey) ?? []).filter(
                                        (wt) => wt >= floor && wt <= ceiling,
                                    );
                                    const spokeTicks = ctx.utterances.map((u) => u.tick);
                                    // Note: ctx.utterances slices last 5, so spoke count is >= ctx.utterances.length
                                    const uniqueInWindow = new Set([...spokeTicks, ...activeWhisperTicks]);
                                    if (ctx.exchange_count < minExchanges) {
                                        // Could ONLY fire if active whispers inside [floor, ceiling] supplied the difference!
                                        expect(uniqueInWindow.size).toBeGreaterThanOrEqual(minExchanges);
                                    }
                                }
                            }

                            // Inspect internal map/set bounds directly
                            const internal = agg as unknown as {
                                buffers: Map<string, unknown>;
                                whisperBuffers: Map<string, unknown[]>;
                                delivered: Map<string, Set<string>>;
                            };
                            expect(internal.buffers.size).toBeLessThanOrEqual(maxTrackedPairs);
                            expect(internal.whisperBuffers.size).toBeLessThanOrEqual(maxTrackedPairs);
                            expect(internal.delivered.size).toBeLessThanOrEqual(maxTrackedPairs);
                            for (const set of internal.delivered.values()) {
                                expect(set.size).toBeLessThanOrEqual(maxDeliveredPerDid);
                            }
                        }
                    },
                ),
                { seed, numRuns: NUM_RUNS },
            );
        });
    }
});

// ═══════════════════════════════════════════════════════════════════════════
// 3. P-LIB-PAY-01 — Curators Pay Legislative Auth & Zero Orphaned Audit Events
// ═══════════════════════════════════════════════════════════════════════════

describe('P-LIB-PAY-01 — POST /api/v1/library/curators/pay legislative auth & zero orphaned irs.disbursement_authorized', () => {
    const CURATORS = [
        'did:civic:noesis:alice',
        'did:civic:noesis:bob',
    ] as const;

    type PayAuthKind = 'missing' | 'court_only' | 'member' | 'legislation';
    type PayOp =
        | { kind: 'pay'; auth: PayAuthKind; legIdx: number; rate: bigint }
        | { kind: 'topUp'; delta: bigint };

    const payOpArb: fc.Arbitrary<PayOp> = fc.oneof(
        fc.record({
            kind: fc.constant('pay' as const),
            auth: fc.constantFrom<PayAuthKind>('missing', 'court_only', 'member', 'legislation'),
            legIdx: fc.integer({ min: 0, max: 1 }),
            rate: fc.constantFrom(100n, 300n, 600n),
        }),
        fc.record({
            kind: fc.constant('topUp' as const),
            delta: fc.constantFrom(200n, 500n),
        }),
    );

    for (const seed of SEEDS) {
        it(`[seed=${seed}] P-LIB-PAY-01: rejects court-only/missing auth (403), hashes legislationRef, and emits zero orphaned authorized events on 402`, async () => {
            const legRefs = ['law-lib-budget-01', 'law-lib-budget-02'] as const;
            const legJwts = [
                await startSession({ iss: GOV_SESSION_ISSUER_DID, legislation_ref: legRefs[0] }, 3600),
                await startSession({ iss: GOV_SESSION_ISSUER_DID, legislation_ref: legRefs[1] }, 3600),
            ] as const;
            const courtOnlyJwt = await startSession(
                { iss: GOV_SESSION_ISSUER_DID, court_conviction_ref: 'court-case-99' },
                3600,
            );

            await fc.assert(
                fc.asyncProperty(
                    fc.constantFrom(0n, 250n, 500n, 1_200n),
                    fc.integer({ min: 1, max: 2 }),
                    fc.array(payOpArb, { minLength: 1, maxLength: 8 }),
                    async (initTreasury, numCurators, ops) => {
                        const activeCurators = CURATORS.slice(0, numCurators);
                        const db = makeAccountsPool({
                            otherQuery: (sql) => {
                                if (/FROM library_curators/i.test(sql)) {
                                    return [
                                        activeCurators.map((did) => ({
                                            curator_civic_did: did,
                                            term_start_tick: 1,
                                            term_end_tick: 1000,
                                            status: 'active',
                                        })),
                                        {},
                                    ];
                                }
                                return [[], {}];
                            },
                        });
                        db.seedTreasury(initTreasury);
                        const audit = new AuditChain();
                        let currentTier: DIDContext = { did: 'did:gov:noesis:session', tier: 'government' };

                        const services = {
                            gridName: 'genesis',
                            currentTick: () => 10,
                            pool: db.pool,
                            audit,
                            civicDidStore: {
                                get: async () => ({ status: 'active', frozen: false }),
                            },
                        } as unknown as GridServices;

                        const app = Fastify({ logger: false });
                        app.addHook('onRequest', async (req) => {
                            req.didContext = currentTier;
                        });
                        registerLibraryRoutes(app, services);

                        let expectedTotalSupply = initTreasury;
                        let totalCuratorsPaid = 0;

                        try {
                            for (const op of ops) {
                                if (op.kind === 'topUp') {
                                    const nextT = db.treasuryOf() + op.delta;
                                    db.seedTreasury(nextT);
                                    expectedTotalSupply += op.delta;
                                    continue;
                                }

                                const tBefore = db.treasuryOf();
                                const authBefore = audit.query({ eventType: 'irs.disbursement_authorized' }).length;
                                const execBefore = audit.query({ eventType: 'irs.disbursement_executed' }).length;

                                currentTier = op.auth === 'member'
                                    ? { did: CURATORS[0], tier: 'civic_member' }
                                    : { did: 'did:gov:noesis:session', tier: 'government' };

                                const headers: Record<string, string> = {};
                                if (op.auth === 'court_only') {
                                    headers.authorization = `Bearer ${courtOnlyJwt}`;
                                } else if (op.auth === 'legislation') {
                                    headers.authorization = `Bearer ${legJwts[op.legIdx]!}`;
                                }

                                const res = await app.inject({
                                    method: 'POST',
                                    url: '/api/v1/library/curators/pay',
                                    headers,
                                    payload: { rate_bios: op.rate.toString() },
                                });

                                const totalNeeded = op.rate * BigInt(numCurators);

                                if (op.auth !== 'legislation') {
                                    expect(res.statusCode).toBe(403);
                                    expect(db.treasuryOf()).toBe(tBefore);
                                    expect(audit.query({ eventType: 'irs.disbursement_authorized' }).length).toBe(authBefore);
                                    expect(audit.query({ eventType: 'irs.disbursement_executed' }).length).toBe(execBefore);
                                } else if (tBefore < totalNeeded) {
                                    expect(res.statusCode).toBe(402);
                                    expect(db.treasuryOf()).toBe(tBefore);
                                    // ZERO orphaned irs.disbursement_authorized events on 402!
                                    expect(audit.query({ eventType: 'irs.disbursement_authorized' }).length).toBe(authBefore);
                                    expect(audit.query({ eventType: 'irs.disbursement_executed' }).length).toBe(execBefore);
                                } else {
                                    expect(res.statusCode).toBe(200);
                                    expect(res.json().paid).toBe(numCurators);
                                    totalCuratorsPaid += numCurators;
                                    expect(db.treasuryOf()).toBe(tBefore - totalNeeded);

                                    const authAfter = audit.query({ eventType: 'irs.disbursement_authorized' });
                                    expect(authAfter.length).toBe(authBefore + numCurators);
                                    const expectedLegHash = sha256Hex(legRefs[op.legIdx]!);
                                    for (const ev of authAfter.slice(authBefore)) {
                                        expect(ev.payload['legislation_ref_hash']).toBe(expectedLegHash);
                                    }
                                }

                                // Global audit parity & wei conservation after every step
                                const allAuth = audit.query({ eventType: 'irs.disbursement_authorized' }).length;
                                const allExec = audit.query({ eventType: 'irs.disbursement_executed' }).length;
                                expect(allAuth).toBe(totalCuratorsPaid);
                                expect(allExec).toBe(totalCuratorsPaid);

                                let actualSupply = db.treasuryOf();
                                for (const d of CURATORS) actualSupply += db.balanceOf(d);
                                expect(actualSupply).toBe(expectedTotalSupply);
                            }
                        } finally {
                            await app.close();
                        }
                    },
                ),
                { seed, numRuns: NUM_RUNS },
            );
        });
    }
});

// ═══════════════════════════════════════════════════════════════════════════
// 4. P-LIB-BOUND-01 — Library Contribute, Cite, Curate & LIKE Escaping Guards
// ═══════════════════════════════════════════════════════════════════════════

interface FakeLibEntry {
    entry_id: string;
    grid_name: string;
    contributor_civic_did: string;
    content_hash: string;
    title: string;
    body: string;
    category: string;
    citation_count: number;
    status: string;
    pinned: number;
    contributed_tick: number;
}

function evalEscapedLike(value: string, likePattern: string): boolean {
    // Converts SQL LIKE pattern with '\' escape char into an exact JS RegExp
    let rx = '^';
    for (let i = 0; i < likePattern.length; i++) {
        const ch = likePattern[i]!;
        if (ch === '\\' && i + 1 < likePattern.length) {
            const next = likePattern[++i]!;
            rx += next.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        } else if (ch === '%') {
            rx += '.*';
        } else if (ch === '_') {
            rx += '.';
        } else {
            rx += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        }
    }
    rx += '$';
    return new RegExp(rx, 'i').test(value);
}

function makeFakeLibraryPool(activeCurators: ReadonlySet<string>) {
    const entries = new Map<string, FakeLibEntry>();
    const links: Array<{ grid_name: string; entry_id: string; related_entry_id: string }> = [];
    let lastLikeParam: string | null = null;

    const pool = {
        query: async (sqlRaw: string, params: unknown[] = []) => {
            const sql = sqlRaw.replace(/\s+/g, ' ').trim();

            if (/^INSERT INTO library_entries/i.test(sql)) {
                const [entryId, gridName, contributorDid, contentHash, title, body, category, tick] = params as [
                    string, string, string, string, string, string, string, number,
                ];
                // Real MySQL strict mode VARCHAR(255) + UNIQUE KEY uq_lib_content(grid_name, content_hash)
                if (title.length > 255) {
                    throw new Error('Data too long for column title');
                }
                for (const existing of entries.values()) {
                    if (existing.grid_name === gridName && existing.content_hash === contentHash) {
                        throw Object.assign(new Error('Duplicate entry for uq_lib_content'), { code: 'ER_DUP_ENTRY', errno: 1062 });
                    }
                }
                entries.set(entryId, {
                    entry_id: entryId,
                    grid_name: gridName,
                    contributor_civic_did: contributorDid,
                    content_hash: contentHash,
                    title,
                    body,
                    category,
                    citation_count: 0,
                    status: 'published',
                    pinned: 0,
                    contributed_tick: tick,
                });
                return [{ affectedRows: 1 } as ResultSetHeader, {}];
            }

            if (/^INSERT IGNORE INTO lore_commons/i.test(sql) || /^UPDATE lore_commons/i.test(sql)) {
                return [{ affectedRows: 1 } as ResultSetHeader, {}];
            }

            if (/^SELECT contributor_civic_did FROM library_entries WHERE grid_name = \? AND content_hash = \?/i.test(sql)) {
                const [gridName, contentHash] = params as [string, string];
                const found = [...entries.values()].filter((e) => e.grid_name === gridName && e.content_hash === contentHash);
                return [found.map((e) => ({ contributor_civic_did: e.contributor_civic_did })) as RowDataPacket[], {}];
            }

            if (/^UPDATE library_entries SET citation_count = citation_count \+ 1/i.test(sql)) {
                const [gridName, contentHash, citingDid] = params as [string, string, string | undefined];
                let affected = 0;
                for (const e of entries.values()) {
                    if (e.grid_name === gridName && e.content_hash === contentHash && (!citingDid || e.contributor_civic_did !== citingDid)) {
                        e.citation_count++;
                        affected++;
                    }
                }
                return [{ affectedRows: affected } as ResultSetHeader, {}];
            }

            if (/^SELECT 1 FROM library_curators/i.test(sql)) {
                const [, civicDid] = params as [string, string];
                return [activeCurators.has(civicDid) ? ([{ '1': 1 }] as unknown as RowDataPacket[]) : [], {}];
            }

            if (/^SELECT entry_id FROM library_entries WHERE grid_name = \? AND entry_id = \?/i.test(sql)
                || /^SELECT 1 FROM library_entries WHERE grid_name = \? AND entry_id = \?/i.test(sql)) {
                const [gridName, entryId] = params as [string, string];
                const e = entries.get(entryId);
                return [e && e.grid_name === gridName ? ([{ entry_id: e.entry_id, '1': 1 }] as unknown as RowDataPacket[]) : [], {}];
            }

            if (/^UPDATE library_entries SET pinned = 1 WHERE grid_name = \? AND entry_id = \?/i.test(sql)) {
                const [gridName, entryId] = params as [string, string];
                const e = entries.get(entryId);
                if (!e || e.grid_name !== gridName) return [{ affectedRows: 0 } as ResultSetHeader, {}];
                e.pinned = 1;
                return [{ affectedRows: 1 } as ResultSetHeader, {}];
            }

            if (/^UPDATE library_entries SET status = 'flagged' WHERE grid_name = \? AND entry_id = \?/i.test(sql)) {
                const [gridName, entryId] = params as [string, string];
                const e = entries.get(entryId);
                if (!e || e.grid_name !== gridName) return [{ affectedRows: 0 } as ResultSetHeader, {}];
                e.status = 'flagged';
                return [{ affectedRows: 1 } as ResultSetHeader, {}];
            }

            if (/^UPDATE library_entries SET category = \? WHERE grid_name = \? AND entry_id = \?/i.test(sql)) {
                const [cat, gridName, entryId] = params as [string, string, string];
                const e = entries.get(entryId);
                if (!e || e.grid_name !== gridName) return [{ affectedRows: 0 } as ResultSetHeader, {}];
                e.category = cat;
                return [{ affectedRows: 1 } as ResultSetHeader, {}];
            }

            if (/^INSERT INTO library_entry_links/i.test(sql)) {
                const [gridName, entryId, relatedEntryId] = params as [string, string, string];
                links.push({ grid_name: gridName, entry_id: entryId, related_entry_id: relatedEntryId });
                return [{ affectedRows: 1 } as ResultSetHeader, {}];
            }

            if (/^SELECT entry_id, title, category, contributor_civic_did, citation_count, contributed_tick, content_hash FROM library_entries/i.test(sql)) {
                const gridName = String(params[0]);
                const hasSearch = /title LIKE \?/i.test(sql);
                const likeParam = hasSearch ? String(params[params.length - 3]) : null;
                lastLikeParam = likeParam;
                const rows = [...entries.values()].filter((e) => {
                    if (e.grid_name !== gridName || e.status !== 'published') return false;
                    if (likeParam !== null && !evalEscapedLike(e.title, likeParam)) return false;
                    return true;
                });
                return [rows as unknown as RowDataPacket[], {}];
            }

            return [[], {}];
        },
    } as unknown as Pool;

    return { pool, entries, links, getLastLikeParam: () => lastLikeParam };
}

describe('P-LIB-BOUND-01 — Library contribute pre-hash bounds, cite anti-self/existence, curate existence/link & LIKE escaping', () => {
    const ALICE = 'did:civic:noesis:alice';
    const BOB = 'did:civic:noesis:bob';
    const MISSING_UUID = '00000000-0000-4000-8000-000000000099';
    const MISSING_HASH = 'f'.repeat(64);

    type LibBoundStep =
        | { kind: 'contribute'; actor: string; titleLen: number; bodyLen: number }
        | { kind: 'citeKnown'; actor: string; idx: number }
        | { kind: 'citeMissing'; actor: string }
        | { kind: 'curatePin'; idx: number; missing: boolean }
        | { kind: 'curateLink'; idxA: number; selfLink: boolean; missingRelated: boolean }
        | { kind: 'searchWildcard'; needle: string };

    const libBoundStepArb: fc.Arbitrary<LibBoundStep> = fc.oneof(
        fc.record({
            kind: fc.constant('contribute' as const),
            actor: fc.constantFrom(ALICE, BOB),
            titleLen: fc.constantFrom(0, 1, 40, 255, 256, 300),
            bodyLen: fc.constantFrom(0, 1, 120, 65_536, 65_537),
        }),
        fc.record({
            kind: fc.constant('citeKnown' as const),
            actor: fc.constantFrom(ALICE, BOB),
            idx: fc.integer({ min: 0, max: 3 }),
        }),
        fc.record({
            kind: fc.constant('citeMissing' as const),
            actor: fc.constantFrom(ALICE, BOB),
        }),
        fc.record({
            kind: fc.constant('curatePin' as const),
            idx: fc.integer({ min: 0, max: 3 }),
            missing: fc.boolean(),
        }),
        fc.record({
            kind: fc.constant('curateLink' as const),
            idxA: fc.integer({ min: 0, max: 3 }),
            selfLink: fc.boolean(),
            missingRelated: fc.boolean(),
        }),
        fc.record({
            kind: fc.constant('searchWildcard' as const),
            needle: fc.constantFrom('%', '_', '100%', 'a_b', 'x\\y'),
        }),
    );

    for (const seed of SEEDS) {
        it(`[seed=${seed}] P-LIB-BOUND-01: enforces stored-title hash equality, blocks phantom & self citations, validates curate targets, and escapes LIKE wildcards`, async () => {
            await fc.assert(
                fc.asyncProperty(
                    fc.array(libBoundStepArb, { minLength: 2, maxLength: 10 }),
                    async (steps) => {
                        const fake = makeFakeLibraryPool(new Set([ALICE]));
                        const audit = new AuditChain();
                        let nowTick = 10;
                        let callerDid = ALICE;

                        const services = {
                            gridName: 'genesis',
                            currentTick: () => nowTick,
                            pool: fake.pool,
                            audit,
                        } as unknown as GridServices;

                        const app = Fastify({ logger: false });
                        app.addHook('onRequest', async (req) => {
                            req.didContext = { did: callerDid, tier: 'civic_member' };
                        });
                        registerLibraryRoutes(app, services);

                        const createdIds: string[] = [];
                        let expectedCitations = 0;
                        let expectedCurateAudits = 0;

                        // Seed one baseline entry with plain alphanumeric title to test wildcard isolation
                        callerDid = ALICE;
                        const seedRes = await app.inject({
                            method: 'POST',
                            url: '/api/v1/library/contribute',
                            payload: { title: 'PlainAlphaTitle', body: 'Baseline body.', category: 'observation' },
                        });
                        expect(seedRes.statusCode).toBe(201);
                        createdIds.push(String(seedRes.json().entry_id));

                        try {
                            let stepSeq = 0;
                            for (const s of steps) {
                                stepSeq++;
                                // Advance epoch by 35 ticks so K=3 epoch quota does not mask validation tests
                                nowTick += 35;

                                if (s.kind === 'contribute') {
                                    callerDid = s.actor;
                                    const title = s.titleLen === 0 ? '   ' : 'T'.repeat(s.titleLen);
                                    const uniqChar = String.fromCharCode(65 + (stepSeq % 26));
                                    const body = s.bodyLen === 0
                                        ? '  '
                                        : s.bodyLen === 1
                                            ? uniqChar
                                            : `${stepSeq}${'B'.repeat(s.bodyLen)}`.slice(0, s.bodyLen);
                                    const res = await app.inject({
                                        method: 'POST',
                                        url: '/api/v1/library/contribute',
                                        payload: { title, body, category: 'observation' },
                                    });

                                    if (s.titleLen === 0 || s.titleLen > 255 || s.bodyLen === 0 || s.bodyLen > 65_536) {
                                        expect(res.statusCode).toBe(400);
                                        if (s.titleLen > 255) expect(res.json().error).toBe('title_too_long');
                                        else if (s.bodyLen > 65_536 && s.titleLen > 0) expect(res.json().error).toBe('body_too_long');
                                    } else {
                                        expect(res.statusCode).toBe(201);
                                        const eid = String(res.json().entry_id);
                                        createdIds.push(eid);
                                        const stored = fake.entries.get(eid)!;
                                        expect(stored.title).toBe(title);
                                        expect(sha256Hex(`${stored.title}\n${stored.body}`)).toBe(stored.content_hash);
                                    }
                                } else if (s.kind === 'citeKnown') {
                                    callerDid = s.actor;
                                    const targetId = createdIds[s.idx % createdIds.length]!;
                                    const target = fake.entries.get(targetId)!;
                                    const beforeCount = target.citation_count;
                                    const res = await app.inject({
                                        method: 'POST',
                                        url: '/api/v1/library/cite',
                                        payload: { content_hash: target.content_hash },
                                    });

                                    if (target.contributor_civic_did === s.actor) {
                                        expect(res.statusCode).toBe(409);
                                        expect(res.json().error).toBe('self_citation_forbidden');
                                        expect(target.citation_count).toBe(beforeCount);
                                    } else {
                                        expect(res.statusCode).toBe(200);
                                        expect(target.citation_count).toBe(beforeCount + 1);
                                        expectedCitations++;
                                    }
                                } else if (s.kind === 'citeMissing') {
                                    callerDid = s.actor;
                                    const res = await app.inject({
                                        method: 'POST',
                                        url: '/api/v1/library/cite',
                                        payload: { content_hash: MISSING_HASH },
                                    });
                                    expect(res.statusCode).toBe(404);
                                    expect(res.json().error).toBe('entry_not_found');
                                } else if (s.kind === 'curatePin') {
                                    callerDid = ALICE;
                                    const eid = s.missing ? MISSING_UUID : createdIds[s.idx % createdIds.length]!;
                                    const res = await app.inject({
                                        method: 'POST',
                                        url: `/api/v1/library/curate/${eid}`,
                                        payload: { action: 'pin' },
                                    });
                                    if (s.missing) {
                                        expect(res.statusCode).toBe(404);
                                    } else {
                                        expect(res.statusCode).toBe(200);
                                        expectedCurateAudits++;
                                    }
                                } else if (s.kind === 'curateLink') {
                                    callerDid = ALICE;
                                    const eid = createdIds[s.idxA % createdIds.length]!;
                                    const relId = s.selfLink
                                        ? eid
                                        : s.missingRelated
                                            ? MISSING_UUID
                                            : createdIds[(s.idxA + 1) % createdIds.length]!;
                                    const res = await app.inject({
                                        method: 'POST',
                                        url: `/api/v1/library/curate/${eid}`,
                                        payload: { action: 'link', related_entry_id: relId },
                                    });
                                    if (relId === eid) {
                                        expect(res.statusCode).toBe(400);
                                    } else if (s.missingRelated) {
                                        expect(res.statusCode).toBe(404);
                                    } else {
                                        expect(res.statusCode).toBe(200);
                                        expectedCurateAudits++;
                                    }
                                } else {
                                    const store = new LibraryStore(fake.pool, audit);
                                    const rows = await store.listEntries({
                                        gridName: 'genesis',
                                        search: s.needle,
                                        limit: 50,
                                        offset: 0,
                                    });
                                    // PlainAlphaTitle contains no %, _, or \, so escaped wildcard search MUST NOT match it!
                                    expect(rows.some((r) => r.title === 'PlainAlphaTitle')).toBe(false);
                                }

                                // Global invariants after every step
                                for (const e of fake.entries.values()) {
                                    expect(e.title.length).toBeLessThanOrEqual(255);
                                    expect(e.body.length).toBeLessThanOrEqual(65_536);
                                    expect(sha256Hex(`${e.title}\n${e.body}`)).toBe(e.content_hash);
                                }
                                expect(audit.query({ eventType: 'lore.cited' }).length).toBe(expectedCitations);
                                expect(audit.query({ eventType: 'library.entry_curated' }).length).toBe(expectedCurateAudits);
                            }
                        } finally {
                            await app.close();
                        }
                    },
                ),
                { seed, numRuns: NUM_RUNS },
            );
        });
    }
});

// ═══════════════════════════════════════════════════════════════════════════
// 5. P-GROUPMEM-01 — GroupStore Grid-Ownership & Voluntary-Only Self-Leave
// ═══════════════════════════════════════════════════════════════════════════

function makeMultiGridGroupPool() {
    const groups = new Map<string, { group_id: string; grid_name: string; status: 'active' | 'dissolved' }>([
        ['genesis:group:aegis', { group_id: 'genesis:group:aegis', grid_name: 'genesis', status: 'active' }],
        ['genesis:group:closed', { group_id: 'genesis:group:closed', grid_name: 'genesis', status: 'dissolved' }],
        ['mars:group:olympus', { group_id: 'mars:group:olympus', grid_name: 'mars', status: 'active' }],
    ]);
    const members = new Map<string, { group_id: string; member_civic_did: string; role: GroupRole; joined_at_tick: number; status: 'active' | 'departed' }>();
    const projects = new Map<string, { project_id: string; group_id: string; grid_name: string; title: string; status: string }>();
    const mKey = (g: string, d: string) => `${g}|${d}`;

    const pool = {
        query: async (sqlRaw: string, params: unknown[] = []) => {
            const sql = sqlRaw.replace(/\s+/g, ' ').trim();

            if (/^SELECT 1 FROM civic_groups WHERE group_id = \? AND grid_name = \? AND status = 'active'/i.test(sql)) {
                const [groupId, gridName] = params as [string, string];
                const g = groups.get(groupId);
                return [g && g.grid_name === gridName && g.status === 'active' ? ([{ '1': 1 }] as unknown as RowDataPacket[]) : [], {}];
            }

            if (/^SELECT role, status FROM civic_group_members WHERE group_id = \? AND member_civic_did = \?/i.test(sql)
                || /^SELECT role FROM civic_group_members WHERE group_id = \? AND member_civic_did = \?/i.test(sql)) {
                const [groupId, did] = params as [string, string];
                const row = members.get(mKey(groupId, did));
                return [row ? ([{ role: row.role, status: row.status }] as unknown as RowDataPacket[]) : [], {}];
            }

            if (/^INSERT INTO civic_group_members/i.test(sql)) {
                const [groupId, did, role, tick, checkGroupId, checkGridName] = params as [
                    string, string, GroupRole, number, string | undefined, string | undefined,
                ];
                if (/FROM civic_groups/i.test(sql)) {
                    const g = groups.get(checkGroupId ?? '');
                    if (!g || g.grid_name !== checkGridName || g.status !== 'active') {
                        return [{ affectedRows: 0 } as ResultSetHeader, {}];
                    }
                }
                const k = mKey(groupId, did);
                const existing = members.get(k);
                if (existing) {
                    existing.joined_at_tick = tick;
                    existing.status = 'active';
                    return [{ affectedRows: 2 } as ResultSetHeader, {}];
                }
                members.set(k, {
                    group_id: groupId,
                    member_civic_did: did,
                    role,
                    joined_at_tick: tick,
                    status: 'active',
                });
                return [{ affectedRows: 1 } as ResultSetHeader, {}];
            }

            if (/^UPDATE civic_group_members SET status = 'departed'/i.test(sql)) {
                const [groupId, did, gridName] = params as [string, string, string | undefined];
                const requireActive = /status = 'active'/i.test(sql);
                const requireGrid = /civic_groups/i.test(sql);
                if (requireGrid) {
                    const g = groups.get(groupId);
                    if (!g || g.grid_name !== gridName) {
                        return [{ affectedRows: 0 } as ResultSetHeader, {}];
                    }
                }
                const row = members.get(mKey(groupId, did));
                if (!row || (requireActive && row.status !== 'active')) {
                    return [{ affectedRows: 0 } as ResultSetHeader, {}];
                }
                row.status = 'departed';
                return [{ affectedRows: 1 } as ResultSetHeader, {}];
            }

            if (/^SELECT \* FROM civic_group_members/i.test(sql)) {
                const [groupId, gridName] = params as [string, string | undefined];
                const requireGrid = /civic_groups/i.test(sql);
                if (requireGrid) {
                    const g = groups.get(groupId);
                    if (!g || g.grid_name !== gridName) {
                        return [[], {}];
                    }
                }
                const out = [...members.values()].filter((r) => r.group_id === groupId && r.status === 'active');
                return [out as unknown as RowDataPacket[], {}];
            }

            if (/^INSERT INTO civic_group_projects/i.test(sql)) {
                const [projectId, groupId, gridName, title, , checkGroupId, checkGridName] = params as [
                    string, string, string, string, number, string | undefined, string | undefined,
                ];
                if (/FROM civic_groups/i.test(sql)) {
                    const g = groups.get(checkGroupId ?? '');
                    if (!g || g.grid_name !== checkGridName || g.status !== 'active') {
                        return [{ affectedRows: 0 } as ResultSetHeader, {}];
                    }
                }
                projects.set(projectId, { project_id: projectId, group_id: groupId, grid_name: gridName, title, status: 'active' });
                return [{ affectedRows: 1 } as ResultSetHeader, {}];
            }

            throw new Error(`Unexpected SQL in P-GROUPMEM-01 fake pool: ${sql}`);
        },
    } as unknown as Pool;

    return { pool, groups, members, projects };
}

describe('P-GROUPMEM-01 — GroupStore grid-ownership & active-row guards + NousRunner voluntary-only self-leave', () => {
    const MEMBERS = ['did:noesis:m1', 'did:noesis:m2'] as const;
    const GROUP_IDS = ['genesis:group:aegis', 'genesis:group:closed', 'mars:group:olympus'] as const;

    type GroupOp =
        | { kind: 'join'; grid: 'genesis' | 'mars'; groupId: string; member: string; role: 'member' | 'affiliate' }
        | { kind: 'storeLeave'; grid: 'genesis' | 'mars'; groupId: string; member: string; reason: 'voluntary' | 'removed' }
        | { kind: 'runnerLeave'; groupId: string; member: string; reason: 'voluntary' | 'removed' | 'forged' }
        | { kind: 'startProject'; grid: 'genesis' | 'mars'; groupId: string };

    const groupOpArb: fc.Arbitrary<GroupOp> = fc.oneof(
        fc.record({
            kind: fc.constant('join' as const),
            grid: fc.constantFrom('genesis' as const, 'mars' as const),
            groupId: fc.constantFrom(...GROUP_IDS),
            member: fc.constantFrom(...MEMBERS),
            role: fc.constantFrom('member' as const, 'affiliate' as const),
        }),
        fc.record({
            kind: fc.constant('storeLeave' as const),
            grid: fc.constantFrom('genesis' as const, 'mars' as const),
            groupId: fc.constantFrom(...GROUP_IDS),
            member: fc.constantFrom(...MEMBERS),
            reason: fc.constantFrom('voluntary' as const, 'removed' as const),
        }),
        fc.record({
            kind: fc.constant('runnerLeave' as const),
            groupId: fc.constantFrom(...GROUP_IDS),
            member: fc.constantFrom(...MEMBERS),
            reason: fc.constantFrom('voluntary' as const, 'removed' as const, 'forged' as const),
        }),
        fc.record({
            kind: fc.constant('startProject' as const),
            grid: fc.constantFrom('genesis' as const, 'mars' as const),
            groupId: fc.constantFrom(...GROUP_IDS),
        }),
    );

    for (const seed of SEEDS) {
        it(`[seed=${seed}] P-GROUPMEM-01: enforces grid ownership, suppresses duplicate active join audits, rejects non-active leaves, and restricts NousRunner leave_group to voluntary`, async () => {
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
            try {
                await fc.assert(
                    fc.asyncProperty(
                        fc.array(groupOpArb, { minLength: 1, maxLength: 14 }),
                        async (ops) => {
                            const fake = makeMultiGridGroupPool();
                            const genesisStore = new GroupStore(fake.pool, 'genesis');
                            const marsStore = new GroupStore(fake.pool, 'mars');
                            const audit = new AuditChain();

                            const registry = new NousRegistry();
                            const space = new SpatialMap();
                            space.addRegion({ id: 'agora', name: 'Agora', description: 'x', regionType: 'public', capacity: 10, properties: {} });
                            for (const m of MEMBERS) {
                                registry.spawn({ name: m, did: m, publicKey: `pk-${m}`, region: 'agora' }, 'genesis.noesis', 0, 100);
                            }
                            Reviewer.resetForTesting();
                            const reviewer = new Reviewer(audit, registry);
                            const economy = new EconomyManager({ initialSupply: 100, minTransfer: 1, maxTransfer: 1000 });

                            const runners = new Map(
                                MEMBERS.map((m) => [
                                    m,
                                    new NousRunner({
                                        nousDid: m,
                                        nousName: m,
                                        bridge: makeStubBridge(),
                                        space,
                                        audit,
                                        registry,
                                        economy,
                                        reviewer,
                                        groupStore: genesisStore,
                                    }),
                                ]),
                            );

                            let tick = 1;
                            let projSeq = 0;

                            for (const op of ops) {
                                tick++;
                                const store = op.kind === 'runnerLeave'
                                    ? genesisStore
                                    : op.grid === 'genesis' ? genesisStore : marsStore;
                                const storeGrid = op.kind === 'runnerLeave' ? 'genesis' : op.grid;
                                const groupMeta = fake.groups.get(op.groupId);
                                const groupValidForStore = Boolean(groupMeta && groupMeta.grid_name === storeGrid && groupMeta.status === 'active');

                                if (op.kind === 'join') {
                                    const existing = fake.members.get(`${op.groupId}|${op.member}`);
                                    const joinsBefore = audit.query({ eventType: 'group.member_joined' }).length;

                                    if (!groupValidForStore) {
                                        await expect(
                                            store.joinGroup(audit, { groupId: op.groupId, memberCivicDid: op.member, role: op.role, tick }),
                                        ).rejects.toThrow();
                                        expect(audit.query({ eventType: 'group.member_joined' }).length).toBe(joinsBefore);
                                    } else if (existing && op.role === 'member' && existing.role === 'affiliate') {
                                        await expect(
                                            store.joinGroup(audit, { groupId: op.groupId, memberCivicDid: op.member, role: op.role, tick }),
                                        ).rejects.toThrow('group_role_upgrade_forbidden');
                                        expect(audit.query({ eventType: 'group.member_joined' }).length).toBe(joinsBefore);
                                    } else if (existing?.status === 'active') {
                                        const res = await store.joinGroup(audit, { groupId: op.groupId, memberCivicDid: op.member, role: op.role, tick });
                                        expect(res).toBeNull();
                                        // ZERO duplicate group.member_joined when already active!
                                        expect(audit.query({ eventType: 'group.member_joined' }).length).toBe(joinsBefore);
                                    } else {
                                        const res = await store.joinGroup(audit, { groupId: op.groupId, memberCivicDid: op.member, role: op.role, tick });
                                        expect(res).not.toBeNull();
                                        expect(audit.query({ eventType: 'group.member_joined' }).length).toBe(joinsBefore + 1);
                                    }
                                } else if (op.kind === 'storeLeave') {
                                    const existing = fake.members.get(`${op.groupId}|${op.member}`);
                                    const leavesBefore = audit.query({ eventType: 'group.member_left' }).length;
                                    const canLeave = Boolean(groupMeta && groupMeta.grid_name === storeGrid && existing?.status === 'active');

                                    if (!canLeave) {
                                        await expect(
                                            store.leaveGroup(audit, { groupId: op.groupId, memberCivicDid: op.member, reason: op.reason, tick }),
                                        ).rejects.toThrow('member_not_active');
                                        expect(audit.query({ eventType: 'group.member_left' }).length).toBe(leavesBefore);
                                    } else {
                                        await store.leaveGroup(audit, { groupId: op.groupId, memberCivicDid: op.member, reason: op.reason, tick });
                                        expect(audit.query({ eventType: 'group.member_left' }).length).toBe(leavesBefore + 1);
                                    }
                                } else if (op.kind === 'runnerLeave') {
                                    const leavesBefore = audit.query({ eventType: 'group.member_left' }).length;
                                    const wasActive = fake.members.get(`${op.groupId}|${op.member}`)?.status === 'active';
                                    const runner = runners.get(op.member)!;
                                    await runner.executeActions([
                                        {
                                            action_type: 'leave_group',
                                            channel: '',
                                            text: '',
                                            metadata: { group_id: op.groupId, reason: op.reason },
                                        } as unknown as BrainAction,
                                    ], tick);

                                    const afterLeaves = audit.query({ eventType: 'group.member_left' });
                                    if (op.reason !== 'voluntary') {
                                        // Self-acting Brain can NEVER forge disciplinary 'removed'!
                                        expect(afterLeaves.length).toBe(leavesBefore);
                                    } else if (groupMeta?.grid_name === 'genesis' && groupMeta.status === 'active' && wasActive) {
                                        expect(afterLeaves.length).toBe(leavesBefore + 1);
                                        expect(afterLeaves[afterLeaves.length - 1]!.payload['reason']).toBe('voluntary');
                                    } else {
                                        expect(afterLeaves.length).toBe(leavesBefore);
                                    }
                                } else {
                                    const startedBefore = audit.query({ eventType: 'group.project_started' }).length;
                                    const pid = `00000000-0000-4000-8000-${String(++projSeq).padStart(12, '0')}`;
                                    if (!groupValidForStore) {
                                        await expect(
                                            store.startProject(audit, { groupId: op.groupId, projectId: pid, title: 'Proj', tick }),
                                        ).rejects.toThrow('group_not_active');
                                        expect(audit.query({ eventType: 'group.project_started' }).length).toBe(startedBefore);
                                    } else {
                                        await store.startProject(audit, { groupId: op.groupId, projectId: pid, title: 'Proj', tick });
                                        expect(audit.query({ eventType: 'group.project_started' }).length).toBe(startedBefore + 1);
                                    }
                                }

                                // Cross-grid listMembers isolation: genesisStore never sees mars:group:olympus members, and vice versa
                                expect(await genesisStore.listMembers('mars:group:olympus')).toEqual([]);
                                expect(await marsStore.listMembers('genesis:group:aegis')).toEqual([]);

                                // Exact audit parity invariant: activeMembers === joins - leaves
                                const activeCount = [...fake.members.values()].filter((r) => r.status === 'active').length;
                                const joinAudits = audit.query({ eventType: 'group.member_joined' }).length;
                                const leaveAudits = audit.query({ eventType: 'group.member_left' }).length;
                                expect(activeCount).toBe(joinAudits - leaveAudits);
                            }
                        },
                    ),
                    { seed, numRuns: NUM_RUNS },
                );
            } finally {
                warnSpy.mockRestore();
            }
        });
    }
});
