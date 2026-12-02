/**
 * The map side panel's bar (P-MAPBAR-01): how much of a whole each part is, for a stacked bar like
 * the Nous app's Chat panel. Pure; the drawing is in side-kit.tsx.
 */

/** Each value's share of the total, from 0 to 1. A value that is not a finite number above 0
 * counts as 0; when nothing is above 0 every share is 0. Otherwise the shares add up to 1. */
export function shares(values: readonly number[]): number[] {
    const clean = values.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
    // Scaled to the largest first, so values near the float limit cannot add up to Infinity.
    const max = Math.max(0, ...clean);
    if (max === 0) return clean.map(() => 0);
    const scaled = clean.map((v) => v / max);
    const total = scaled.reduce((a, b) => a + b, 0);
    return scaled.map((v) => v / total);
}

/** `share` as a percent with one decimal ("67.2%"). */
export function percent(share: number): string {
    return `${(Math.round(share * 1000) / 10).toFixed(1)}%`;
}

/** Colours for the parts of a bar, in order. A zone's colour is its place in the list, never its
 * name: a Polis may rename, add and remove zones (D-V3-40). */
export const PALETTE = ['#5b8def', '#c96442', '#4fae7a', '#a77bdb', '#3fb6b2', '#d6a24a', '#8d96aa', '#d9688f'] as const;

export function colour(i: number): string {
    return PALETTE[((i % PALETTE.length) + PALETTE.length) % PALETTE.length];
}
