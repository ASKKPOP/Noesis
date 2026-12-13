/**
 * Society Wire Protocol (SWP) — Envelope Validation & Replay Security Tests
 */

import { describe, it, expect } from 'vitest';
import {
    createEnvelope,
    validateEnvelope,
    ReplayCache,
    MAX_TTL_MS,
    MAX_CLOCK_SKEW_MS,
    type SwpEnvelope,
} from '../../src/swp.js';
import { generateIdentity, deepCanonicalJson, sign } from '../../src/identity.js';

function signCustomEnvelope(
    identity: ReturnType<typeof generateIdentity>,
    overrides: Partial<Omit<SwpEnvelope, 'sig'>>
): SwpEnvelope {
    const base = createEnvelope(identity, 'chat.msg', 'room-1', { text: 'hello' });
    const { sig: _sig, ...withoutSig } = base;
    const patched: Omit<SwpEnvelope, 'sig'> = { ...withoutSig, ...overrides };
    const sig = sign(identity, deepCanonicalJson(patched));
    return { ...patched, sig };
}

describe('SWP validateEnvelope security guards', () => {
    const alice = generateIdentity('Alice');

    it('accepts a valid signed envelope within TTL and clock skew', () => {
        const env = createEnvelope(alice, 'chat.msg', 'room-1', { text: 'valid' });
        const cache = new ReplayCache();
        const res = validateEnvelope(env, { replayCache: cache, now: env.ts + 1_000 });
        expect(res.valid).toBe(true);
    });

    it('rejects replayed envelopes via ReplayCache', () => {
        const env = createEnvelope(alice, 'chat.msg', 'room-1', { text: 'once' });
        const cache = new ReplayCache();
        expect(validateEnvelope(env, { replayCache: cache, now: env.ts }).valid).toBe(true);
        const replay = validateEnvelope(env, { replayCache: cache, now: env.ts + 100 });
        expect(replay.valid).toBe(false);
        expect(replay.code).toBe('replay_detected');
    });

    it('rejects NaN, Infinity, undefined, zero, negative, and unbounded TTL values', () => {
        const now = Date.now();
        const badTtls: number[] = [
            Number.NaN,
            Number.POSITIVE_INFINITY,
            Number.NEGATIVE_INFINITY,
            0,
            -1_000,
            MAX_TTL_MS + 1,
            Number.MAX_SAFE_INTEGER,
        ];

        for (const ttl of badTtls) {
            const env = signCustomEnvelope(alice, { ts: now, ttl });
            const res = validateEnvelope(env, { skipReplayCheck: true, now });
            expect(res.valid).toBe(false);
            expect(res.code).toBe('invalid_envelope');
        }

        const missingTtl = createEnvelope(alice, 'chat.msg', 'room-1', { text: 'x' });
        const mutable: Record<string, unknown> = { ...missingTtl };
        delete mutable.ttl;
        const res = validateEnvelope(mutable as SwpEnvelope, { skipReplayCheck: true, now });
        expect(res.valid).toBe(false);
        expect(res.code).toBe('invalid_envelope');
    });

    it('rejects NaN, Infinity, missing, and far-future timestamps', () => {
        const now = Date.now();
        for (const ts of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
            const env = signCustomEnvelope(alice, { ts, ttl: 60_000 });
            const res = validateEnvelope(env, { skipReplayCheck: true, now });
            expect(res.valid).toBe(false);
            expect(res.code).toBe('invalid_envelope');
        }

        const futureEnv = signCustomEnvelope(alice, {
            ts: now + MAX_CLOCK_SKEW_MS + 1,
            ttl: 60_000,
        });
        const futureRes = validateEnvelope(futureEnv, { skipReplayCheck: true, now });
        expect(futureRes.valid).toBe(false);
        expect(futureRes.code).toBe('expired');

        // Within allowed clock skew succeeds
        const skewedEnv = signCustomEnvelope(alice, {
            ts: now + MAX_CLOCK_SKEW_MS,
            ttl: 60_000,
        });
        expect(validateEnvelope(skewedEnv, { skipReplayCheck: true, now }).valid).toBe(true);
    });

    it('rejects expired envelopes (now - ts > ttl)', () => {
        const now = Date.now();
        const env = signCustomEnvelope(alice, { ts: now - 10_001, ttl: 10_000 });
        const res = validateEnvelope(env, { skipReplayCheck: true, now });
        expect(res.valid).toBe(false);
        expect(res.code).toBe('expired');
    });

    it('rejects empty or missing envelope.id and envelope.from.did', () => {
        const now = Date.now();
        const emptyId = signCustomEnvelope(alice, { id: '   ', ts: now, ttl: 60_000 });
        expect(validateEnvelope(emptyId, { skipReplayCheck: true, now }).code).toBe('invalid_envelope');

        const emptyDid = signCustomEnvelope(alice, {
            from: { did: '', name: 'Alice' },
            ts: now,
            ttl: 60_000,
        });
        expect(validateEnvelope(emptyDid, { skipReplayCheck: true, now }).code).toBe('invalid_envelope');
    });
});
