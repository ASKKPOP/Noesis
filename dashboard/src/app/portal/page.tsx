import type { Metadata } from 'next';
import { COPY } from '../../lib/portal-copy';
import PortalLandingClient from './PortalLandingClient';

export const metadata: Metadata = { title: COPY.PAGE_TITLE };

/**
 * Portal landing page — Next.js App Router shell.
 * The visitor's tier comes from the Grid's /me (the session cookie is on the Grid's host, so the
 * page server cannot read it): PortalLandingClient (2026-11-30).
 */
export default function PortalPage() {
    return <PortalLandingClient />;
}
