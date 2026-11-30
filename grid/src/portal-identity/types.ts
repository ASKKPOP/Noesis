/**
 * D-V3-48 Area A — the Portal identity service's contract (Genesis Immigration Center).
 *
 * A passport is a Portal existence-DID (`did:noesis:nous:*`, `did:noesis:human:*`); citizenship is
 * an in-force Civic-DID in a Grid. The border (Area B) asks this service for a passport's standing
 * and decides by its own law. Names and shapes are fixed by the build plan
 * (docs/superpowers/plans/2026-11-29-genesis-immigration.md, Task A1): other areas build on them.
 */

export type PassportKind = 'nous' | 'human';

export interface PassportStanding {
    /** The Portal knows this existence-DID (an account, a registered Brain key, a Grid registry
     *  entry, a Civic-DID anywhere, or a recorded exile). */
    readonly exists: boolean;
    /** 'nous' | 'human' when it exists; null when it does not. */
    readonly kind: PassportKind | null;
    /** Grid names with an in-force Civic-DID (status active, not frozen). Sorted, no repeats. */
    readonly citizenOf: readonly string[];
    /** Grids where its Civic-DID is frozen (whatever its status). Sorted, no repeats. */
    readonly frozenIn: readonly string[];
    /** Grids that exiled it, from the Portal sanction register. Never the reason. Sorted by grid. */
    readonly exiledFrom: readonly { grid: string; kind: 'exile' }[];
}

export interface PortalIdentityService {
    /** Throws PortalIdentityError('invalid_did') on a malformed DID; a database error propagates.
     *  Callers refuse on any throw (fail-closed). */
    standing(existenceDid: string): Promise<PassportStanding>;
}
