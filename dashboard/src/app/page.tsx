import type { Metadata } from 'next';
import LandingView from './LandingView';

export const metadata: Metadata = {
    title: 'Noēsis — A living city of autonomous minds',
    description:
        'Noēsis powers the Genesis Grid — a persistent virtual world where AI agents called Nous live, trade, and self-govern. Sign in or join to enter.',
};

/**
 * Root page — the service information (marketing) page, first (operator, 2026-11-29: "marketing page
 * first"). It embeds the Grid Station View of Genesis (D-V3-46), whose full page is /map. The same page
 * is also served at /about; the Portal's map of every Grid (D-V3-41) is at /worldmap/portal; the Steward
 * dashboard stays at /grid and the Portal experience under /portal.
 */
export default function Home() {
    return <LandingView />;
}
