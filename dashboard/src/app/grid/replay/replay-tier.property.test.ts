/**
 * Property-based tests for /grid/replay tier resolution & route-exit auto-downgrade
 * (P-REPLAYTIER-01, P-REPLAYTIER-02).
 *
 * Exercises the real functions in `./replay-tier` and the real `AgencyStore` class
 * in `@/lib/stores/agency-store` across generated inputs and generated stateful
 * Mount / SetStoreTier / PageHide / Unmount action sequences.
 */

import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { HumanAgencyTier } from '@/lib/protocol/agency-types';
import { AgencyStore } from '@/lib/stores/agency-store';
import {
    effectiveReplayTier,
    installReplayExitDowngrade,
    isReplayAllowed,
    isReplayExportAllowed,
    type PageHideEventTarget,
} from './replay-tier';

const SEED = process.env.PBT_SEED ? Number(process.env.PBT_SEED) : undefined;
const RUNS = process.env.PBT_RUNS ? Number(process.env.PBT_RUNS) : 2000;

const ALL_TIERS: readonly HumanAgencyTier[] = ['H1', 'H2', 'H3', 'H4', 'H5'];
const STORE_TIERS: readonly HumanAgencyTier[] = ['H1', 'H2', 'H3', 'H4'];

const tierArb = fc.constantFrom(...ALL_TIERS);
const storeTierArb = fc.constantFrom(...STORE_TIERS);
const propTierArb = fc.option(tierArb, { nil: undefined });

class FakeWindowTarget implements PageHideEventTarget {
    private readonly handlers = new Set<() => void>();

    addEventListener(type: 'pagehide', listener: () => void): void {
        if (type === 'pagehide') this.handlers.add(listener);
    }

    removeEventListener(type: 'pagehide', listener: () => void): void {
        if (type === 'pagehide') this.handlers.delete(listener);
    }

    dispatchPageHide(): void {
        for (const fn of [...this.handlers]) fn();
    }

    get listenerCount(): number {
        return this.handlers.size;
    }
}

type ReplayAction =
    | { kind: 'mount'; propTier: HumanAgencyTier | undefined }
    | { kind: 'setStore'; tier: HumanAgencyTier }
    | { kind: 'unmount' }
    | { kind: 'pagehide' };

const actionArb: fc.Arbitrary<ReplayAction> = fc.oneof(
    fc.record({ kind: fc.constant('mount' as const), propTier: propTierArb }),
    fc.record({ kind: fc.constant('setStore' as const), tier: storeTierArb }),
    fc.constant({ kind: 'unmount' as const }),
    fc.constant({ kind: 'pagehide' as const }),
);

describe('P-REPLAYTIER-01 & P-REPLAYTIER-02 — /grid/replay tier gate & exit auto-downgrade', () => {
    const seed = SEED ?? 1307130501;
    // Print seed per V-6.
    console.log(`[replay-tier properties] seed=${seed} runs=${RUNS}`);

    it('P-REPLAYTIER-01: effectiveReplayTier, isReplayAllowed, and isReplayExportAllowed match the H3+/H5 tier boundary', () => {
        fc.assert(
            fc.property(propTierArb, tierArb, (propTier, storeTier) => {
                const eff = effectiveReplayTier(propTier, storeTier);
                expect(eff).toBe(propTier === undefined ? storeTier : propTier);

                const allowed = isReplayAllowed(eff);
                expect(allowed).toBe(eff === 'H3' || eff === 'H4' || eff === 'H5');

                const exportAllowed = isReplayExportAllowed(eff);
                expect(exportAllowed).toBe(eff === 'H5');
                if (exportAllowed) {
                    expect(allowed).toBe(true);
                }
            }),
            { numRuns: RUNS, seed },
        );
    });

    it('P-REPLAYTIER-01 & P-REPLAYTIER-02: stateful sequences over AgencyStore + installReplayExitDowngrade preserve live gating and H1 reset on unmount & pagehide', () => {
        fc.assert(
            fc.property(fc.array(actionArb, { minLength: 1, maxLength: 30 }), (actions) => {
                const store = new AgencyStore();
                const win = new FakeWindowTarget();
                let mounted = false;
                let propOverride: HumanAgencyTier | undefined = undefined;
                let cleanup: (() => void) | null = null;

                for (const act of actions) {
                    if (act.kind === 'mount') {
                        if (!mounted) {
                            mounted = true;
                            propOverride = act.propTier;
                            cleanup = installReplayExitDowngrade(win, () => {
                                store.setTier('H1');
                            });
                            expect(win.listenerCount).toBe(1);
                        }
                    } else if (act.kind === 'setStore') {
                        store.setTier(act.tier);
                    } else if (act.kind === 'unmount') {
                        if (mounted) {
                            cleanup?.();
                            cleanup = null;
                            mounted = false;
                            propOverride = undefined;
                            // P-REPLAYTIER-02: unmount resets store to H1 and removes listener.
                            expect(store.getSnapshot()).toBe('H1');
                            expect(win.listenerCount).toBe(0);
                        }
                    } else if (act.kind === 'pagehide') {
                        if (mounted) {
                            // Browser fires pagehide on hard navigation, then page unloads.
                            win.dispatchPageHide();
                            expect(store.getSnapshot()).toBe('H1');
                            cleanup?.();
                            cleanup = null;
                            mounted = false;
                            propOverride = undefined;
                            expect(store.getSnapshot()).toBe('H1');
                            expect(win.listenerCount).toBe(0);
                        }
                    }

                    // P-REPLAYTIER-01 invariant after every step:
                    if (mounted) {
                        const eff = effectiveReplayTier(propOverride, store.getSnapshot());
                        if (propOverride === undefined) {
                            expect(eff).toBe(store.getSnapshot());
                            expect(isReplayAllowed(eff)).toBe(
                                store.getSnapshot() === 'H3' || store.getSnapshot() === 'H4',
                            );
                        } else {
                            expect(eff).toBe(propOverride);
                        }
                    }
                }

                if (mounted) {
                    cleanup?.();
                    expect(store.getSnapshot()).toBe('H1');
                    expect(win.listenerCount).toBe(0);
                }
            }),
            { numRuns: RUNS, seed },
        );
    });
});
