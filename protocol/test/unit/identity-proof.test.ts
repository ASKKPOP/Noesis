/**
 * ZKP Identity Proof — Unit Tests
 *
 * Tests Schnorr PoK generation, verification, expiration, tamper detection.
 */

import { describe, it, expect } from 'vitest';
import { EventEmitter } from 'events';
import { sha512 } from '@noble/hashes/sha512';
import { toString as uint8ToString } from 'uint8arrays';
import {
    createIdentityProof,
    verifyIdentityProof,
    serializeIdentityProof,
    deserializeIdentityProof,
    MAX_PROOF_TTL_MS,
    MAX_CLOCK_SKEW_MS,
    type IdentityProof,
} from '../../src/identity-proof.js';
import { generateIdentity } from '../../src/identity.js';
import { createEnvelope, serializeEnvelope } from '../../src/swp.js';
import { RoomManager } from '../../src/rooms.js';
import type { P2PNode } from '../../src/p2p.js';
import type { Storage } from '../../src/storage.js';

describe('ZKP Identity Proofs (Schnorr PoK)', () => {
    const alice = generateIdentity('Alice');
    const bob = generateIdentity('Bob');
    const roomId = 'test-room-123';

    it('creates a valid identity proof', () => {
        const proof = createIdentityProof(alice, roomId);

        expect(proof.did).toBe(alice.did);
        expect(proof.roomId).toBe(roomId);
        expect(proof.challenge).toBeTruthy();
        expect(proof.proof).toBeTruthy();
        expect(proof.nonce).toBeTruthy();
        expect(proof.timestamp).toBeGreaterThan(0);
        expect(proof.expiresAt).toBeGreaterThan(proof.timestamp);
    });

    it('verifies a freshly created proof', () => {
        const proof = createIdentityProof(alice, roomId);
        const result = verifyIdentityProof(proof);

        expect(result.valid).toBe(true);
        expect(result.did).toBe(alice.did);
        expect(result.reason).toBeUndefined();
    });

    it('rejects a proof with tampered DID', () => {
        const proof = createIdentityProof(alice, roomId);
        proof.did = bob.did; // Tamper

        const result = verifyIdentityProof(proof);
        expect(result.valid).toBe(false);
        expect(result.reason).toContain('challenge mismatch');
    });

    it('rejects a proof with tampered challenge', () => {
        const proof = createIdentityProof(alice, roomId);
        // Change the first hex char to a different one ('f' → '0', anything else → 'f').
        proof.challenge = (proof.challenge[0] === 'f' ? '0' : 'f') + proof.challenge.slice(1);

        const result = verifyIdentityProof(proof);
        expect(result.valid).toBe(false);
    });

    it('rejects a proof with tampered signature', () => {
        const proof = createIdentityProof(alice, roomId);
        // Tamper with the base64 signature
        const sigBytes = Buffer.from(proof.proof, 'base64');
        sigBytes[0] = sigBytes[0] ^ 0xff;
        proof.proof = sigBytes.toString('base64');

        const result = verifyIdentityProof(proof);
        expect(result.valid).toBe(false);
        expect(result.reason).toContain('signature');
    });

    it('rejects an expired proof', () => {
        const proof = createIdentityProof(alice, roomId, 1); // 1ms TTL
        // Wait for expiration
        proof.expiresAt = Date.now() - 1000;

        const result = verifyIdentityProof(proof);
        expect(result.valid).toBe(false);
        expect(result.reason).toBe('proof expired');
    });

    it('different identities produce different proofs for same room', () => {
        const proofAlice = createIdentityProof(alice, roomId);
        const proofBob = createIdentityProof(bob, roomId);

        expect(proofAlice.did).not.toBe(proofBob.did);
        expect(proofAlice.proof).not.toBe(proofBob.proof);

        // Both should verify
        expect(verifyIdentityProof(proofAlice).valid).toBe(true);
        expect(verifyIdentityProof(proofBob).valid).toBe(true);
    });

    it('serialization round-trip preserves proof', () => {
        const proof = createIdentityProof(alice, roomId);
        const serialized = serializeIdentityProof(proof);
        const deserialized = deserializeIdentityProof(serialized);

        expect(deserialized).toEqual(proof);
        expect(verifyIdentityProof(deserialized).valid).toBe(true);
    });

    it('proof for different rooms are independent', () => {
        const proof1 = createIdentityProof(alice, 'room-1');
        const proof2 = createIdentityProof(alice, 'room-2');

        expect(proof1.challenge).not.toBe(proof2.challenge);
        expect(verifyIdentityProof(proof1).valid).toBe(true);
        expect(verifyIdentityProof(proof2).valid).toBe(true);

        // Cross-room tampering fails
        proof1.roomId = 'room-2';
        expect(verifyIdentityProof(proof1).valid).toBe(false);
    });

    it('rejects proof with invalid DID format', () => {
        const proof = createIdentityProof(alice, roomId);
        // Keep challenge consistent with invalid DID
        const tamperedProof = { ...proof, did: 'invalid-did' };
        // Recompute challenge would not match
        const result = verifyIdentityProof(tamperedProof);
        expect(result.valid).toBe(false);
    });

    it('rejects proof when expiresAt is extended (signed challenge binds expiresAt)', () => {
        const proof = createIdentityProof(alice, roomId, 1_000);
        const extended: IdentityProof = {
            ...proof,
            expiresAt: proof.timestamp + 60_000,
        };
        const result = verifyIdentityProof(extended, proof.timestamp + 500);
        expect(result.valid).toBe(false);
        expect(result.reason).toBe('challenge mismatch');

        // Even if an attacker recomputes the challenge hash, the Ed25519 signature must still fail
        const recomputedChallenge = uint8ToString(
            sha512(
                new TextEncoder().encode(
                    `${extended.did}|${extended.roomId}|${extended.timestamp}|${extended.expiresAt}|${extended.nonce}`
                )
            ),
            'base16'
        );
        const forgedResult = verifyIdentityProof(
            { ...extended, challenge: recomputedChallenge },
            proof.timestamp + 500
        );
        expect(forgedResult.valid).toBe(false);
        expect(forgedResult.reason).toContain('signature');
    });

    it('rejects proofs with non-finite, inverted, excessive TTL, or far-future timestamps', () => {
        const base = createIdentityProof(alice, roomId);

        expect(verifyIdentityProof({ ...base, expiresAt: Number.NaN }).valid).toBe(false);
        expect(verifyIdentityProof({ ...base, timestamp: Number.POSITIVE_INFINITY }).valid).toBe(false);
        expect(verifyIdentityProof({ ...base, expiresAt: Number.POSITIVE_INFINITY }).valid).toBe(false);

        const nonPositiveTtl = createIdentityProof(alice, roomId, 0);
        expect(verifyIdentityProof(nonPositiveTtl, nonPositiveTtl.timestamp - 10).valid).toBe(false);

        const oversizedTtl = createIdentityProof(alice, roomId, MAX_PROOF_TTL_MS + 1);
        expect(verifyIdentityProof(oversizedTtl, oversizedTtl.timestamp).valid).toBe(false);

        const futureProof = createIdentityProof(alice, roomId, 60_000);
        const pastNow = futureProof.timestamp - MAX_CLOCK_SKEW_MS - 1;
        expect(verifyIdentityProof(futureProof, pastNow).valid).toBe(false);
    });

    it('RoomManager rejects cross-room and sender-mismatched identity proofs', async () => {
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
        const rejected: Array<{ roomId: string; did: string; reason?: string }> = [];
        const verified: Array<{ roomId: string; did: string }> = [];
        manager.on('identity:rejected', (e: { roomId: string; did: string; reason?: string }) =>
            rejected.push(e)
        );
        manager.on('identity:verified', (e: { roomId: string; did: string }) =>
            verified.push(e)
        );

        try {
            await manager.joinRoom('room-B');
            // 1. Cross-room replay: Alice's valid proof for room-A sent inside room-B envelope
            const proofForRoomA = createIdentityProof(alice, 'room-A');
            const crossRoomEnv = createEnvelope(alice, 'identity.proof', 'room-B', proofForRoomA);
            p2pMock.emit('message', '/society/1.0/room/room-B/chat', serializeEnvelope(crossRoomEnv), 'peer-alice');

            expect(manager.isVerifiedPeer('room-B', alice.did)).toBe(false);
            expect(rejected).toHaveLength(1);
            expect(rejected[0].reason).toContain('roomId');

            // 2. Sender mismatch: Alice's valid proof for room-B sent by Bob's envelope
            const aliceProofForRoomB = createIdentityProof(alice, 'room-B');
            const spoofedSenderEnv = createEnvelope(bob, 'identity.proof', 'room-B', aliceProofForRoomB);
            p2pMock.emit('message', '/society/1.0/room/room-B/chat', serializeEnvelope(spoofedSenderEnv), 'peer-bob');

            expect(manager.isVerifiedPeer('room-B', alice.did)).toBe(false);
            expect(rejected).toHaveLength(2);
            expect(rejected[1].reason).toContain('sender');

            // 3. Matching roomId and sender DID succeeds
            const validEnv = createEnvelope(alice, 'identity.proof', 'room-B', aliceProofForRoomB);
            p2pMock.emit('message', '/society/1.0/room/room-B/chat', serializeEnvelope(validEnv), 'peer-alice');

            expect(manager.isVerifiedPeer('room-B', alice.did)).toBe(true);
            expect(verified).toEqual([{ roomId: 'room-B', did: alice.did }]);
        } finally {
            manager.destroy();
        }
    });
});
