'use client';

import dynamic from 'next/dynamic';

// WebGL / WASM are client-only — same loader as /worldmap/orbital.
const GridStationModel = dynamic(() => import('@/components/worldmap/GridStationModel'), { ssr: false });

export default function HomeGridStation(): React.ReactElement {
    return <GridStationModel grid="genesis" />;
}
