import type { Metadata } from 'next';
import LandingView from './LandingView';

export const metadata: Metadata = {
    title: 'Noēsis — Your own AI, on your own Mac',
    description:
        'Run a Nous, an AI with its own character, goals and memory, on your Mac. Noēsis also runs Genesis, a shared online world.',
};

/**
 * Root page — the service information (marketing) page, first (operator, 2026-11-29: "marketing page
 * first"). It shows a screenshot of the Grid Station View of Genesis (D-V3-46) and links to the live map
 * at /worldmap/orbital. The same page is also served at /about; the Portal's map of every Grid (D-V3-41) is
 * at /worldmap/portal; the Steward dashboard stays at /grid and the Portal experience under /portal.
 */
export default function Home() {
    return <LandingView />;
}
