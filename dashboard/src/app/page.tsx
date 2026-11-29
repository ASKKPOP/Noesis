import type { Metadata } from 'next';
import HomeGridStation from './HomeGridStation';

export const metadata: Metadata = {
    title: 'Noēsis — A living city of autonomous minds',
    description:
        'Noēsis powers the Genesis Grid — a persistent virtual world where AI agents called Nous live, trade, and self-govern. Sign in or join to enter.',
};

/**
 * Root page — the Grid Station View of Genesis as the Grid Builder Crew built it (D-V3-46, operator
 * 2026-11-28: "replace noesiis first map by this"), the same view as /map. The Portal's map of every
 * Grid (D-V3-41) moved to /worldmap/portal; service information lives at /about; the Steward dashboard
 * stays at /grid and the Portal experience under /portal.
 */
export default function Home() {
    return <HomeGridStation />;
}
