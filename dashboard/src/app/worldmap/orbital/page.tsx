'use client';

/**
 * /worldmap/orbital (and /map) — the Grid Station View of Genesis as the Grid Builder Crew built it
 * (D-V3-46, supersedes the ring layout of D-V3-44): spine, hub, spokes, wings, parcels and interiors.
 * The earlier ring view, which draws the live parcel registry, is at /worldmap/ring.
 */

import dynamic from 'next/dynamic';

const GridStationModel = dynamic(() => import('@/components/worldmap/GridStationModel'), { ssr: false });

export default function OrbitalWorldmapPage(): React.ReactElement {
    return <GridStationModel grid="genesis" />;
}
