'use client';
/**
 * The Portal front page with the visitor's real tier: anonymous → "Sign up", signed in but not
 * a citizen → "Apply for Civic-DID" (/apply/genesis), citizen → no call to action. Until the
 * Grid answers, nothing is offered (no button that would send a signed-in person back to sign-in).
 */
import { useSyncExternalStore } from 'react';
import PortalLandingView from './PortalLandingView';
import { portalSessionStore } from '../../lib/stores/portal-session-store';

export default function PortalLandingClient(): React.ReactElement {
    const s = useSyncExternalStore(portalSessionStore.subscribe, portalSessionStore.getSnapshot, portalSessionStore.getServerSnapshot);
    return <PortalLandingView tier={s.known ? s.tier : 'civic_member'} displayName={s.displayName} pending={!s.known} />;
}
