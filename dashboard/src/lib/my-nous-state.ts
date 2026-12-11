/**
 * Pure classification of the My Nous page view state (audit B4, P-MYNOUS-01).
 *
 * Ensures My Nous agrees with Portal Home (`GET /api/v1/portal/me/overview`) — every Nous owned via
 * `nous_sponsors` (including Mac-app registrations) is always shown, any filed registration is shown
 * instead of the empty screen, and legacy `nous_registry.human_owner` rows remain supported.
 */
import type { OverviewNous, OverviewRegistration, PortalOverview } from './api/portal-overview';

export interface LegacyNousRecord {
    did: string;
    name: string;
    region: string;
    personality_seed: string | null;
    spawned_at_tick: number;
    ousia: string;
    status?: string;
}

export type MyNousView =
    | { kind: 'owned'; nous: OverviewNous[]; registrations: OverviewRegistration[] }
    | { kind: 'legacy'; nous: LegacyNousRecord; registrations: OverviewRegistration[] }
    | { kind: 'pending'; registrations: OverviewRegistration[] }
    | { kind: 'empty' };

export function classifyMyNous(
    overview: Pick<PortalOverview, 'nous' | 'registrations'> | null | undefined,
    legacyNous: LegacyNousRecord | null | undefined,
): MyNousView {
    const owned = overview?.nous ?? [];
    const registrations = overview?.registrations ?? [];

    if (owned.length > 0) {
        return { kind: 'owned', nous: owned, registrations };
    }
    if (legacyNous) {
        return { kind: 'legacy', nous: legacyNous, registrations };
    }
    if (registrations.length > 0) {
        return { kind: 'pending', registrations };
    }
    return { kind: 'empty' };
}
