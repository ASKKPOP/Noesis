/**
 * Pure tier-resolution and route-exit auto-downgrade helpers for /grid/replay.
 *
 * Phase 13 (REPLAY-05 / D-13-05, D-13-07 / T-10-09, T-13-05-01).
 * Verified under Triple Verification properties P-REPLAYTIER-01 and P-REPLAYTIER-02:
 *   - TLA+:  verification/tla/ReplayTier.tla
 *   - Lean:  verification/lean/Verification/ReplayTier.lean
 *   - PBT:   dashboard/src/app/grid/replay/replay-tier.property.test.ts
 *
 * Wall-clock discipline (D-13-04): zero wall-clock or timer APIs.
 */

import type { HumanAgencyTier } from '@/lib/protocol/agency-types';

export interface PageHideEventTarget {
    addEventListener(type: 'pagehide', listener: () => void): void;
    removeEventListener(type: 'pagehide', listener: () => void): void;
}

/**
 * P-REPLAYTIER-01: explicit `propTier` wins when supplied (unit/component fixtures);
 * otherwise the live `agencyStore` snapshot governs the surface.
 */
export function effectiveReplayTier(
    propTier: HumanAgencyTier | undefined,
    storeTier: HumanAgencyTier,
): HumanAgencyTier {
    return propTier ?? storeTier;
}

/** P-REPLAYTIER-01: /grid/replay opens its scrubber and panels iff effective tier is H3, H4, or H5. */
export function isReplayAllowed(tier: HumanAgencyTier): boolean {
    return tier === 'H3' || tier === 'H4' || tier === 'H5';
}

/** P-REPLAYTIER-01: audit-slice export is enabled iff effective tier is H5. */
export function isReplayExportAllowed(tier: HumanAgencyTier): boolean {
    return tier === 'H5';
}

/**
 * P-REPLAYTIER-02 (D-13-07 / T-13-05-01): installs a `pagehide` handler for hard
 * navigation / tab unload and returns the React effect cleanup function so both
 * client-side unmount and full-page navigation reset `agencyStore` to `'H1'`.
 */
export function installReplayExitDowngrade(
    target: PageHideEventTarget | undefined,
    downgradeToH1: () => void,
): () => void {
    const onPageHide = (): void => {
        downgradeToH1();
    };
    target?.addEventListener('pagehide', onPageHide);
    return (): void => {
        target?.removeEventListener('pagehide', onPageHide);
        downgradeToH1();
    };
}
