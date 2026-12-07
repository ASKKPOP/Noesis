/**
 * The operator actions on the Grid pages, and who may take each (D-V3-36: the Grid Manager runs the
 * service and has no governance power, so these are the only buttons the Grid pages carry).
 *
 * P-SYSGRID-01  A page offers an action exactly when the signed-in system user's tier is a whole
 *               number 1..5 at or above the tier the Grid route itself requires.
 * P-SYSGRID-02  A higher tier never loses an action a lower one has.
 *
 * The tiers are the routes' own checks (grid/src/api/operator/*.ts, `tier < N` → 403 tier_too_low);
 * grid-actions.test.ts reads those files and fails when a route's check and this table part.
 */

export type GridAction = 'clock' | 'visibility' | 'memory_query' | 'replay_export';

export const ACTION_MIN_TIER: Readonly<Record<GridAction, 2 | 3 | 5>> = {
    /** POST /api/v1/operator/clock/pause|resume (H3 Partner). */
    clock: 3,
    /** POST /api/v1/operator/grid/visibility (H5 Sovereign: the Grid's creator). */
    visibility: 5,
    /** POST /api/v1/operator/nous/:did/memory/query (H2 Reviewer). */
    memory_query: 2,
    /** POST /api/v1/operator/replay/export (H5 Sovereign). */
    replay_export: 5,
};

/** P-SYSGRID-01. `me` is the shell's whoami (null outside the shell). */
export function canAct(me: { tier: number } | null | undefined, action: GridAction): boolean {
    const tier = me?.tier;
    return typeof tier === 'number' && Number.isInteger(tier) && tier >= 1 && tier <= 5 && tier >= ACTION_MIN_TIER[action];
}
