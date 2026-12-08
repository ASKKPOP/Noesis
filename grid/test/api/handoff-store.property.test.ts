/**
 * The Nous app sign-in hand-off store (handoff-store.ts) against an independent model, over random
 * sequences of start / complete / take / clock advances:
 *
 *   - every id matches HANDOFF_ID_RE;
 *   - a ready id is taken at most once, and its claims come back exactly as completed;
 *   - nothing is readable or completable at or after its expiry (5 minutes from start);
 *   - complete on a taken or expired id is 'unknown'; complete on a ready id is 'done';
 *   - start prunes: after it, size() counts only live rows.
 *
 * FC_SEED repeats a run (printed either way); FC_RUNS sets the cases (default 1000).
 */
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { createHandoffStore } from '../../src/api/portal/handoff-store.js';
import { HANDOFF_ID_RE } from '../../src/util/id-patterns.js';
import type { SessionClaims } from '../../src/api/portal/session-store.js';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.FC_RUNS ? Number(process.env.FC_RUNS) : 1000;
console.log(`[handoff store properties] seed=${SEED} runs=${RUNS}`);

const TTL_MS = 5 * 60_000;

const CLAIMS: SessionClaims[] = [
    { did: 'did:noesis:human:0xaa', eth_address: '0xaa', grid_name: 'genesis', region: 'agora', created_at: '2026-12-01T00:00:00.000Z' },
    { did: 'did:noesis:human:email:1', eth_address: null, grid_name: 'genesis', region: 'agora', created_at: '2026-12-02T00:00:00.000Z', email: 'a@b.c' },
];

type Op =
    | { kind: 'start' }
    | { kind: 'complete'; pick: number; claims: number }
    | { kind: 'take'; pick: number }
    | { kind: 'advance'; ms: number };

const op: fc.Arbitrary<Op> = fc.oneof(
    { weight: 3, arbitrary: fc.constant({ kind: 'start' as const }) },
    { weight: 4, arbitrary: fc.record({ kind: fc.constant('complete' as const), pick: fc.nat(), claims: fc.nat({ max: CLAIMS.length - 1 }) }) },
    { weight: 5, arbitrary: fc.record({ kind: fc.constant('take' as const), pick: fc.nat() }) },
    {
        weight: 2,
        arbitrary: fc.record({
            kind: fc.constant('advance' as const),
            ms: fc.oneof(fc.integer({ min: 0, max: 2 * TTL_MS }), fc.constantFrom(1, TTL_MS - 1, TTL_MS)),
        }),
    },
);

/** The model: each started id, when it started, and what happened to it. */
interface ModelRow { startedAt: number; state: 'pending' | 'ready' | 'taken'; claims?: SessionClaims }

describe('handoff store', () => {
    it('matches the model over random sequences', () => {
        fc.assert(
            fc.property(fc.array(op, { maxLength: 60 }), fc.integer({ min: 0, max: 2 ** 40 }), (ops, t0) => {
                let t = t0;
                const store = createHandoffStore(() => t, TTL_MS);
                const model = new Map<string, ModelRow>();
                const ids: string[] = [];
                const expired = (r: ModelRow) => t >= r.startedAt + TTL_MS;
                // Some picks name an id that was never started (pick beyond the list).
                const idAt = (pick: number) => ids.length > 0 && pick % (ids.length + 1) < ids.length
                    ? ids[pick % (ids.length + 1)]!
                    : 'A'.repeat(43);

                for (const o of ops) {
                    if (o.kind === 'advance') {
                        t += o.ms;
                    } else if (o.kind === 'start') {
                        const id = store.start();
                        expect(id).toMatch(HANDOFF_ID_RE);
                        expect(model.has(id)).toBe(false);
                        ids.push(id);
                        model.set(id, { startedAt: t, state: 'pending' });
                        const live = [...model.values()].filter((r) => r.state !== 'taken' && !expired(r)).length;
                        expect(store.size()).toBe(live);
                    } else if (o.kind === 'complete') {
                        const id = idAt(o.pick);
                        const r = model.get(id);
                        const got = store.complete(id, CLAIMS[o.claims]!);
                        if (!r || r.state === 'taken' || expired(r)) {
                            expect(got).toBe('unknown');
                        } else if (r.state === 'ready') {
                            expect(got).toBe('done');
                        } else {
                            expect(got).toBe('ok');
                            r.state = 'ready';
                            r.claims = CLAIMS[o.claims]!;
                        }
                    } else {
                        const id = idAt(o.pick);
                        const r = model.get(id);
                        const got = store.take(id);
                        if (!r || r.state === 'taken' || expired(r)) {
                            expect(got).toEqual({ status: 'unknown' });
                        } else if (r.state === 'pending') {
                            expect(got).toEqual({ status: 'pending' });
                        } else {
                            expect(got).toEqual({ status: 'ready', claims: r.claims });
                            r.state = 'taken';
                        }
                    }
                }
            }),
            { seed: SEED, numRuns: RUNS },
        );
    });

    it('a ready id is gone exactly at its expiry, not a millisecond before', () => {
        let t = 1_000;
        const store = createHandoffStore(() => t, TTL_MS);
        const a = store.start();
        const b = store.start();
        expect(store.complete(a, CLAIMS[0]!)).toBe('ok');
        expect(store.complete(b, CLAIMS[1]!)).toBe('ok');
        t += TTL_MS - 1;
        expect(store.take(a)).toEqual({ status: 'ready', claims: CLAIMS[0] });
        t += 1;
        expect(store.take(b)).toEqual({ status: 'unknown' });
        expect(store.complete(b, CLAIMS[1]!)).toBe('unknown');
    });
});
