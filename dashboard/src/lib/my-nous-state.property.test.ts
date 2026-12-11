/**
 * P-MYNOUS-01 (verification/PROPERTIES.md): My Nous agrees with Portal Home on owned Nous and
 * filed registrations, and preserves legacy human_owner records. Generated inputs, seed printed.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { classifyMyNous, type LegacyNousRecord } from './my-nous-state';
import type { OverviewNous, OverviewRegistration } from './api/portal-overview';

const rawSeed = process.env.PBT_SEED ?? process.env.FC_SEED;
const SEED = rawSeed ? Number(rawSeed) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.PBT_RUNS ? Number(process.env.PBT_RUNS) : 2_000;
console.log(`[my-nous-state] seed=${SEED} runs=${RUNS}`);

const overviewNousArb: fc.Arbitrary<OverviewNous> = fc.record({
    nous_did: fc.stringMatching(/^did:noesis:nous:[a-z0-9]{1,12}$/),
    grid_id: fc.constant('genesis'),
    civic_status: fc.constantFrom('active', 'pending', 'suspended', 'none'),
    presence: fc.option(fc.constantFrom('awake', 'resting', 'offline'), { nil: null }),
    last_seen_tick: fc.option(fc.integer({ min: 0, max: 100_000 }), { nil: null }),
    balance_wei: fc.nat({ max: 100_000 }).map(String),
});

const regArb: fc.Arbitrary<OverviewRegistration> = fc.record({
    request_id: fc.stringMatching(/^reg-[a-z0-9]{1,8}$/),
    nous_did: fc.stringMatching(/^did:noesis:nous:[a-z0-9]{1,12}$/),
    nous_type: fc.constantFrom('A', 'B'),
    target_grid: fc.constant('genesis'),
    status: fc.constantFrom('requested', 'polis_pending', 'approved', 'rejected'),
    reason_code: fc.option(fc.constantFrom('invalid_key', 'charter_mismatch'), { nil: null }),
    filed_tick: fc.integer({ min: 0, max: 100_000 }),
});

const legacyArb: fc.Arbitrary<LegacyNousRecord> = fc.record({
    did: fc.stringMatching(/^did:noesis:nous:[a-z0-9]{1,12}$/),
    name: fc.string({ minLength: 1, maxLength: 16 }),
    region: fc.constantFrom('agora', 'genesis'),
    personality_seed: fc.option(fc.constantFrom('Explorer', 'Scholar', 'Type A'), { nil: null }),
    spawned_at_tick: fc.integer({ min: 0, max: 100_000 }),
    ousia: fc.nat({ max: 10_000 }).map(String),
});

describe('P-MYNOUS-01 classifyMyNous properties', () => {
    it('empty iff owned, legacy, and registrations are all absent; owned always wins over legacy/pending', () => {
        fc.assert(
            fc.property(
                fc.array(overviewNousArb, { maxLength: 5 }),
                fc.option(legacyArb, { nil: null }),
                fc.array(regArb, { maxLength: 5 }),
                (nous, legacy, registrations) => {
                    const view = classifyMyNous({ nous, registrations }, legacy);

                    // empty_iff
                    const expectEmpty = nous.length === 0 && legacy === null && registrations.length === 0;
                    expect(view.kind === 'empty').toBe(expectEmpty);

                    // owned_wins
                    if (nous.length > 0) {
                        expect(view.kind).toBe('owned');
                        if (view.kind === 'owned') {
                            expect(view.nous).toEqual(nous);
                            expect(view.registrations).toEqual(registrations);
                        }
                    } else if (legacy !== null) {
                        // legacy_preserved
                        expect(view.kind).toBe('legacy');
                        if (view.kind === 'legacy') {
                            expect(view.nous).toEqual(legacy);
                        }
                    } else if (registrations.length > 0) {
                        // pending_not_empty
                        expect(view.kind).toBe('pending');
                        if (view.kind === 'pending') {
                            expect(view.registrations).toEqual(registrations);
                        }
                    }
                },
            ),
            { seed: SEED, numRuns: RUNS },
        );
    });

    it('handles null/undefined overview cleanly without crashing', () => {
        fc.assert(
            fc.property(fc.option(legacyArb, { nil: null }), (legacy) => {
                const view = classifyMyNous(null, legacy);
                expect(view.kind).toBe(legacy ? 'legacy' : 'empty');
            }),
            { seed: SEED, numRuns: RUNS },
        );
    });
});
