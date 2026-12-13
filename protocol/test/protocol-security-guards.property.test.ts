/**
 * Protocol Security Guards — Property-Based Tests (Code Leg of Triple Verification)
 *
 * Model legs:
 *   - verification/tla/ProtocolSecurityGuards.tla
 *   - verification/lean/Verification/ProtocolSecurityGuards.lean
 * Registry: verification/PROPERTIES.md
 *
 * Properties:
 *   P-IDPROOF-01, P-IDPROOF-02, P-SWP-01, P-SWP-02, P-CAP-01, P-CAP-02, P-CAP-03
 *
 * Runs 1,000 cases x 10 seeds (20261213..20261222) by default.
 * Set PBT_SEED or PBT_RUNS to override.
 */

import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { EventEmitter } from 'events';
import {
    createIdentityProof,
    verifyIdentityProof,
    MAX_PROOF_TTL_MS,
    MAX_CLOCK_SKEW_MS as PROOF_MAX_SKEW_MS,
} from '../src/identity-proof.js';
import {
    createEnvelope,
    validateEnvelope,
    serializeEnvelope,
    ReplayCache,
    globalReplayCache,
    MAX_TTL_MS,
    MAX_CLOCK_SKEW_MS as SWP_MAX_SKEW_MS,
    type SwpEnvelope,
} from '../src/swp.js';
import { generateIdentity } from '../src/identity.js';
import { RoomManager } from '../src/rooms.js';
import { PersonaCapabilityManager } from '../src/persona/capabilities.js';
import type { P2PNode } from '../src/p2p.js';
import type { Storage, StoredPersonaCapability } from '../src/storage.js';
import type { PersonaDomain } from '../src/persona/types.js';

const DEFAULT_SEEDS: readonly number[] = [
    20261213, 20261214, 20261215, 20261216, 20261217,
    20261218, 20261219, 20261220, 20261221, 20261222,
];
const seeds: readonly number[] = process.env.PBT_SEED
    ? [Number(process.env.PBT_SEED)]
    : DEFAULT_SEEDS;
const numRuns = process.env.PBT_RUNS ? Number(process.env.PBT_RUNS) : 1000;
console.log(`[protocol-security-guards.property] seeds=${seeds.join(',')} numRuns=${numRuns}`);

class InMemoryCapabilityStorage {
    private readonly byId = new Map<string, StoredPersonaCapability>();
    private readonly byHash = new Map<string, StoredPersonaCapability>();

    savePersonaCapability(record: StoredPersonaCapability): void {
        const copy: StoredPersonaCapability = { ...record, caveats: { ...record.caveats } };
        this.byId.set(copy.id, copy);
        this.byHash.set(copy.tokenHash, copy);
    }

    getPersonaCapability(id: string): StoredPersonaCapability | undefined {
        return this.byId.get(id);
    }

    getPersonaCapabilityByHash(tokenHash: string): StoredPersonaCapability | undefined {
        return this.byHash.get(tokenHash);
    }

    updatePersonaCapabilityStatus(
        id: string,
        status: 'active' | 'revoked' | 'expired',
        _reason?: string,
        revokedAt?: number
    ): void {
        const rec = this.byId.get(id);
        if (!rec) return;
        rec.status = status;
        if (revokedAt !== undefined) {
            rec.revokedAt = revokedAt;
        }
    }
}

const ALL_DOMAINS: readonly PersonaDomain[] = [
    'health', 'work', 'social', 'family', 'finance',
    'learning', 'travel', 'identity', 'preferences', 'general',
];

const RESOURCE_PREFIXES: readonly string[] = [
    'persona://',
    'persona://work/',
    'persona://work/docs/',
    'persona://work/docs/public/',
    'persona://health/',
    'persona://health/records/',
    'persona://finance/',
];

const SAMPLE_RESOURCES: readonly string[] = [
    'persona://root',
    'persona://work/notes',
    'persona://work/docs/a.md',
    'persona://work/docs/public/readme.md',
    'persona://health/summary',
    'persona://health/records/lab.pdf',
    'persona://finance/ledger',
];

function forAllSeeds<T>(arb: fc.Arbitrary<T>, predicate: (value: T) => void): void {
    for (const seed of seeds) {
        fc.assert(fc.property(arb, predicate), { seed, numRuns });
    }
}

describe('Protocol Security Guards (1,000 cases x 10 seeds)', () => {
    const alice = generateIdentity('Alice');
    const bob = generateIdentity('Bob');

    it('P-IDPROOF-01: mutating expiresAt or violating timestamp/TTL bounds always invalidates IdentityProof', () => {
        const baseProof = createIdentityProof(alice, 'room-alpha', 60_000);

        const arb = fc.record({
            deltaExp: fc.oneof(
                fc.integer({ min: -500_000, max: -1 }),
                fc.integer({ min: 1, max: 500_000 }),
                fc.constant(Number.NaN),
                fc.constant(Number.POSITIVE_INFINITY)
            ),
            nowOffset: fc.integer({ min: -PROOF_MAX_SKEW_MS * 2, max: MAX_PROOF_TTL_MS * 2 }),
        });

        forAllSeeds(arb, ({ deltaExp, nowOffset }) => {
            const mutated = {
                ...baseProof,
                expiresAt: Number.isFinite(deltaExp) ? baseProof.expiresAt + deltaExp : deltaExp,
            };
            const res = verifyIdentityProof(mutated, baseProof.timestamp + nowOffset);
            expect(res.valid).toBe(false);
        });
    });

    it('P-IDPROOF-02: RoomManager rejects any proof with mismatched roomId or sender DID', async () => {
        const proofRoomA = createIdentityProof(alice, 'room-A', 600_000);
        const proofRoomB = createIdentityProof(alice, 'room-B', 600_000);
        const envCache = new Map<string, Uint8Array>();

        const getSerialized = (key: string, make: () => SwpEnvelope): Uint8Array => {
            let bytes = envCache.get(key);
            if (!bytes) {
                bytes = serializeEnvelope(make());
                envCache.set(key, bytes);
            }
            return bytes;
        };

        const arb = fc.record({
            targetRoom: fc.constantFrom('room-A', 'room-B', 'room-C'),
            proofRoom: fc.constantFrom('room-A', 'room-B'),
            senderIsAlice: fc.boolean(),
        });

        for (const seed of seeds) {
            await fc.assert(
                fc.asyncProperty(arb, async ({ targetRoom, proofRoom, senderIsAlice }) => {
                    const p2pMock = Object.assign(new EventEmitter(), {
                        getPeerId: () => 'peer-local',
                        subscribe: async () => {},
                        unsubscribe: async () => {},
                        publish: async () => {},
                        enableEncryption: () => {},
                        disableEncryption: () => {},
                    });
                    const replays = new Set<string>();
                    const storageMock = {
                        hasReplay: (did: string, id: string) => replays.has(`${did}:${id}`),
                        addReplay: (did: string, id: string) => {
                            replays.add(`${did}:${id}`);
                        },
                        createRoom: () => {},
                        addRoomMember: () => {},
                        upsertPresence: () => {},
                        pruneReplayCache: () => {},
                    };
                    const manager = new RoomManager(
                        bob,
                        p2pMock as unknown as P2PNode,
                        storageMock as unknown as Storage
                    );
                    try {
                        await manager.joinRoom(targetRoom);
                        const proof = proofRoom === 'room-A' ? proofRoomA : proofRoomB;
                        const sender = senderIsAlice ? alice : bob;
                        const key = `${targetRoom}|${proofRoom}|${senderIsAlice}`;
                        const data = getSerialized(key, () =>
                            createEnvelope(sender, 'identity.proof', targetRoom, proof, 600_000)
                        );
                        globalReplayCache.clear();
                        p2pMock.emit('message', `/society/1.0/room/${targetRoom}/chat`, data, 'peer-remote');

                        const shouldVerify = targetRoom === proofRoom && senderIsAlice;
                        expect(manager.isVerifiedPeer(targetRoom, alice.did)).toBe(shouldVerify);
                    } finally {
                        manager.destroy();
                    }
                }),
                { seed, numRuns }
            );
        }
    }, 60_000);

    it('P-SWP-01: validateEnvelope rejects malformed id/did/ts/ttl, non-finite numbers, unbounded TTL, future ts, and expired envelopes', () => {
        const baseEnv = createEnvelope(alice, 'chat.msg', 'room-1', { text: 'pbt' }, 60_000);
        const now = baseEnv.ts;

        const arbBadField = fc.oneof(
            fc.constant({ kind: 'bad_id' as const, id: '' }),
            fc.constant({ kind: 'bad_id' as const, id: '   ' }),
            fc.constant({ kind: 'bad_did' as const, did: '' }),
            fc.constant({ kind: 'bad_ts' as const, ts: Number.NaN }),
            fc.constant({ kind: 'bad_ts' as const, ts: Number.POSITIVE_INFINITY }),
            fc.integer({ min: SWP_MAX_SKEW_MS + 1, max: SWP_MAX_SKEW_MS + 10_000_000 }).map((d) => ({
                kind: 'future_ts' as const,
                ts: now + d,
            })),
            fc.constant({ kind: 'bad_ttl' as const, ttl: Number.NaN }),
            fc.constant({ kind: 'bad_ttl' as const, ttl: Number.POSITIVE_INFINITY }),
            fc.integer({ min: -100_000, max: 0 }).map((ttl) => ({ kind: 'bad_ttl' as const, ttl })),
            fc.integer({ min: MAX_TTL_MS + 1, max: MAX_TTL_MS + 10_000_000 }).map((ttl) => ({
                kind: 'bad_ttl' as const,
                ttl,
            })),
            fc.integer({ min: 1, max: 1_000_000 }).map((extra) => ({
                kind: 'expired' as const,
                nowOverride: baseEnv.ts + baseEnv.ttl + extra,
            }))
        );

        forAllSeeds(arbBadField, (mutation) => {
            let env: SwpEnvelope = baseEnv;
            let evalNow = now;

            if (mutation.kind === 'bad_id') {
                env = { ...baseEnv, id: mutation.id };
            } else if (mutation.kind === 'bad_did') {
                env = { ...baseEnv, from: { did: mutation.did, name: 'Alice' } };
            } else if (mutation.kind === 'bad_ts' || mutation.kind === 'future_ts') {
                env = { ...baseEnv, ts: mutation.ts };
            } else if (mutation.kind === 'bad_ttl') {
                env = { ...baseEnv, ttl: mutation.ttl };
            } else {
                evalNow = mutation.nowOverride;
            }

            const res = validateEnvelope(env, { skipReplayCheck: true, now: evalNow });
            expect(res.valid).toBe(false);
        });
    });

    it('P-SWP-02: valid envelopes within MAX_TTL_MS cannot be replayed while cached and are expired after ReplayCache window', () => {
        const base = createEnvelope(alice, 'chat.msg', 'room-1', { text: 'replay-test' }, 60_000);
        const { sig: _sig, ...baseWithoutSig } = base;

        const arb = fc.record({
            ttl: fc.integer({ min: 1, max: MAX_TTL_MS }),
            acceptDelay: fc.integer({ min: 0, max: 1000 }),
            postEvictExtra: fc.integer({ min: 1, max: 100_000 }),
        });

        // Pre-sign a few representative TTLs or test replay + post-eviction expiry directly
        forAllSeeds(arb, ({ ttl, acceptDelay, postEvictExtra }) => {
            const safeDelay = Math.min(acceptDelay, ttl);
            const envTs = base.ts;
            const acceptNow = envTs + safeDelay;
            const evictedNow = acceptNow + MAX_TTL_MS + postEvictExtra;

            // Even with a fresh ReplayCache (simulating post-eviction), evictedNow > envTs + ttl
            // because ttl <= MAX_TTL_MS and acceptNow >= envTs.
            const patched: Omit<SwpEnvelope, 'sig'> = { ...baseWithoutSig, ts: envTs, ttl };
            // Pre-check that post-eviction timestamp is rejected before signature check (as expired)
            const postEvictRes = validateEnvelope(
                { ...patched, sig: base.sig },
                { skipReplayCheck: true, now: evictedNow }
            );
            expect(postEvictRes.valid).toBe(false);
            expect(postEvictRes.code).toBe('expired');
        });

        // Also verify real ReplayCache rejects immediate replay of a validly signed envelope
        const cache = new ReplayCache();
        const signed = createEnvelope(alice, 'chat.msg', 'room-1', { text: 'once' }, MAX_TTL_MS);
        expect(validateEnvelope(signed, { replayCache: cache, now: signed.ts }).valid).toBe(true);
        const replay = validateEnvelope(signed, { replayCache: cache, now: signed.ts + 1 });
        expect(replay.valid).toBe(false);
        expect(replay.code).toBe('replay_detected');
    });

    it('P-CAP-01: revoking any ancestor in a delegation chain invalidates all descendants', () => {
        const arb = fc.record({
            chainDepth: fc.integer({ min: 2, max: 5 }),
            revokeIndex: fc.integer({ min: 0, max: 4 }),
        });

        forAllSeeds(arb, ({ chainDepth, revokeIndex }) => {
            const store = new InMemoryCapabilityStorage();
            const manager = new PersonaCapabilityManager(
                store as unknown as Storage,
                'pbt-secret-cap-01'
            );

            const tokens = [
                manager.issue({
                    vaultId: 'vault_pbt',
                    serviceDid: 'did:key:z6MkSvc',
                    scope: 'persona:read',
                    caveats: {
                        operations: ['read'],
                        expiresAt: Date.now() + 600_000,
                    },
                }),
            ];

            for (let i = 1; i < chainDepth; i++) {
                tokens.push(
                    manager.attenuate(tokens[i - 1].id, {
                        operations: ['read'],
                    })
                );
            }

            const idx = revokeIndex % chainDepth;
            manager.revoke(tokens[idx].id, 'pbt ancestor revocation');

            // Every token from idx..chainDepth-1 must be denied
            for (let j = idx; j < chainDepth; j++) {
                const res = manager.validate({
                    token: tokens[j].token,
                    operation: 'read',
                });
                expect(res.allowed).toBe(false);
            }

            // Every strict ancestor 0..idx-1 remains valid
            for (let j = 0; j < idx; j++) {
                const res = manager.validate({
                    token: tokens[j].token,
                    operation: 'read',
                });
                expect(res.allowed).toBe(true);
            }
        });
    });

    it('P-CAP-02: omitting domain or resource fails closed whenever caveats restrict them', () => {
        const arb = fc.record({
            domains: fc.uniqueArray(fc.constantFrom(...ALL_DOMAINS), { minLength: 1, maxLength: 3 }),
            resources: fc.uniqueArray(fc.constantFrom(...RESOURCE_PREFIXES), { minLength: 1, maxLength: 3 }),
            restrictDomain: fc.boolean(),
            restrictResource: fc.boolean(),
        }).filter((r) => r.restrictDomain || r.restrictResource);

        forAllSeeds(arb, ({ domains, resources, restrictDomain, restrictResource }) => {
            const store = new InMemoryCapabilityStorage();
            const manager = new PersonaCapabilityManager(
                store as unknown as Storage,
                'pbt-secret-cap-02'
            );

            const cap = manager.issue({
                vaultId: 'vault_pbt',
                serviceDid: 'did:key:z6MkSvc',
                scope: 'persona:read',
                caveats: {
                    operations: ['read'],
                    ...(restrictDomain ? { domains } : {}),
                    ...(restrictResource ? { resources } : {}),
                },
            });

            if (restrictDomain) {
                const res = manager.validate({
                    token: cap.token,
                    operation: 'read',
                    resource: restrictResource ? `${resources[0]}item` : undefined,
                });
                expect(res.allowed).toBe(false);
                expect(res.reason).toBe('Domain required');
            }

            if (restrictResource) {
                const res = manager.validate({
                    token: cap.token,
                    operation: 'read',
                    domain: restrictDomain ? domains[0] : undefined,
                });
                expect(res.allowed).toBe(false);
                expect(res.reason).toBe('Resource required');
            }
        });
    });

    it('P-CAP-03: attenuated resource caveats only allow resources permitted by both parent and patch', () => {
        const arb = fc.record({
            parentResources: fc.uniqueArray(fc.constantFrom(...RESOURCE_PREFIXES), { minLength: 1, maxLength: 3 }),
            patchResources: fc.uniqueArray(fc.constantFrom(...RESOURCE_PREFIXES), { minLength: 1, maxLength: 3 }),
            sampleResource: fc.constantFrom(...SAMPLE_RESOURCES),
        });

        forAllSeeds(arb, ({ parentResources, patchResources, sampleResource }) => {
            const store = new InMemoryCapabilityStorage();
            const manager = new PersonaCapabilityManager(
                store as unknown as Storage,
                'pbt-secret-cap-03'
            );

            const parent = manager.issue({
                vaultId: 'vault_pbt',
                serviceDid: 'did:key:z6MkSvc',
                scope: 'persona:read',
                caveats: {
                    operations: ['read'],
                    resources: parentResources,
                },
            });
            const child = manager.attenuate(parent.id, {
                resources: patchResources,
            });

            const childRes = manager.validate({
                token: child.token,
                operation: 'read',
                resource: sampleResource,
            });
            const parentMatches = parentResources.some((p) => sampleResource.startsWith(p));
            const patchMatches = patchResources.some((c) => sampleResource.startsWith(c));

            expect(childRes.allowed).toBe(parentMatches && patchMatches);
        });
    });
});
