/**
 * The Portal front page's session, as a store (house rule: no useEffect — read through
 * useSyncExternalStore). The first subscriber asks the Grid once who is signed in.
 */
import { tierFromMe, type MeAnswer } from '../portal-session-tier';
import type { VisitorTier } from '../visitor-tier-type';

export type SessionView = { tier: VisitorTier; displayName?: string; known: boolean };
const UNKNOWN: SessionView = { tier: 'anonymous', known: false };

export function createPortalSessionStore(fetchMe: () => Promise<MeAnswer | null>) {
    let view: SessionView = UNKNOWN;
    let started = false;
    const listeners = new Set<() => void>();
    return {
        subscribe(listener: () => void): () => void {
            listeners.add(listener);
            if (!started) {
                started = true;
                fetchMe()
                    .catch(() => null)
                    .then((me) => {
                        view = { ...tierFromMe(me), known: true };
                        for (const l of listeners) l();
                    });
            }
            return () => { listeners.delete(listener); };
        },
        getSnapshot: (): SessionView => view,
        getServerSnapshot: (): SessionView => UNKNOWN,
    };
}

const GRID = process.env.NEXT_PUBLIC_GRID_ORIGIN ?? 'http://localhost:8080';

export const portalSessionStore = createPortalSessionStore(async () => {
    const res = await fetch(`${GRID}/api/v1/portal/auth/me`, { credentials: 'include', cache: 'no-store' });
    const body = res.ok ? await res.json().catch(() => null) : null;
    return { status: res.status, body };
});
