'use client';

/**
 * Grid Station View, as built (D-V3-46): the Grid drawn from the Grid Builder Crew's landed model —
 * spine, hub (gravity generator), spokes, wings, parcels and their interiors. The outside is drawn by
 * Bevy (viz-rs, D-V3-45) from the same published model (crew-layout.ts); the crew's own three.js
 * viewer, embedded same-origin from /grids/, draws the rooms and is the fallback for the outside
 * whenever Bevy cannot run (crew-view.ts). Beside the view, in a browser, the side panel (MapSidebar.tsx)
 * mirrors the Nous app's map panel and holds every map control; inside the app the app draws that panel
 * (D-APP-11). A parcel — clicked in Bevy or picked in the panel — opens in the viewer.
 */

import dynamic from 'next/dynamic';
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { gridStationStore, type GridStationSnapshot } from '@/lib/stores/grid-station-store';
import { borderStore } from '@/lib/stores/border-store';
import { startLang, statusText } from './border-panel';
import { connectApp, inApp } from './app-bridge';
import { translator } from './map-i18n';
import { INITIAL_BORDER } from './border-state';
import { GRID_ID, INITIAL_MAP_STATE } from './grid-model';
import { INITIAL_OUTSIDE } from './crew-view';
import MapPanControls from './MapPanControls';
import MapSidebar from './MapSidebar';

/** Where the crew's viewer and data are served: same origin on noesiis.com (/grids/). */
const GRIDS_BASE = (process.env.NEXT_PUBLIC_GRIDS_BASE ?? '/grids').replace(/\/+$/, '');

const ProjectBoard = dynamic(() => import('@/app/portal/projects/ProjectBoard'), { ssr: false });
function showBoard(el: HTMLDialogElement | null) {
    if (el && !el.open) el.showModal();
}

const SERVER_SNAPSHOT: GridStationSnapshot = { load: { kind: 'loading' }, map: INITIAL_MAP_STATE, sales: null, occupants: null, outside: INITIAL_OUTSIDE, camera: 'dock', labels: true, quality: 'high', grid: 'genesis', border: INITIAL_BORDER, rooms: [], inside: 'closed', viewKey: 0 };
/** The Grid API (the parcel registry: owners and prices). */
const GRID_ORIGIN = process.env.NEXT_PUBLIC_GRID_ORIGIN ?? '';

export default function GridStationModel({ grid = 'genesis' }: { grid?: string }): React.ReactElement {
    const id = GRID_ID.test(grid) ? grid : 'genesis';
    const store = gridStationStore(id, GRIDS_BASE, GRID_ORIGIN);
    const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, () => SERVER_SNAPSHOT);
    // ref callbacks, not effects: the store learns which window is the viewer's and where Bevy draws
    const frameRef = useCallback((el: HTMLIFrameElement | null) => store.setFrame(el?.contentWindow ?? null), [store]);
    const bevyRef = store.setBevyHost;
    const bevyOn = store.showsBevy(snap);

    // D-APP-11: inside the Nous app, the app draws the side panel; the page sends it the state and takes its commands.
    const app = useMemo(() => inApp(), []);
    const appRef = useCallback((el: HTMLDivElement | null) => {
        if (!el || !app) return;
        const lang = startLang();
        const t = translator(lang);
        return connectApp({ grid: store, border: borderStore(GRID_ORIGIN) }, id, (b) => statusText(b.state, t, b.info.kind === 'ok' ? b.info.data.grid : id, lang), GRID_ORIGIN);
    }, [app, store, id]);

    return (
        <div style={S.page} ref={appRef}>
            <div className="map-view" style={S.view}>
                <iframe
                    key={snap.viewKey /* the inside opened or closed: the viewer reloads and reads (or loses) the inside file */}
                    ref={frameRef}
                    title={`Grid ${id}: 3D view of the station as built`}
                    src={`${GRIDS_BASE}/?grid=${id}&embed=1${app ? '&app=1' : ''}`}
                    onLoad={store.viewerLoaded}
                    style={{ ...S.frame, visibility: bevyOn ? 'hidden' : 'visible' }}
                    data-testid="grid-frame"
                />
                {/* laid out (not shown) while Bevy starts, so its canvas has a size to draw its first frames in */}
                <div ref={bevyRef} style={{ ...S.bevy, display: snap.outside.renderer === 'three' ? 'none' : 'block', visibility: bevyOn ? 'visible' : 'hidden' }} data-testid="grid-bevy" data-renderer={snap.outside.renderer} />
                {/* in the app the arrows stay over the view (its panel has none); in a browser they are in the side panel */}
                {app && snap.load.kind === 'ok' && snap.map.inside === null && <MapPanControls onPress={store.panPress} onRelease={store.panRelease} onStep={store.pan} />}
            </div>
            {snap.boardOpen && (
                <dialog ref={showBoard} onClose={store.closeBoard} aria-label="Research projects"
                    className="portal-theme" style={{ margin: 'auto 0 auto auto', width: 'min(980px, 100%)', height: '100dvh', maxHeight: '100dvh', maxWidth: '100%', padding: 0, border: 0 }}>
                    <button type="button" onClick={store.closeBoard} style={{ margin: 14, color: 'var(--terracotta)' }}>← Back to Genesis</button>
                    <ProjectBoard />
                </dialog>
            )}
            {!app && <MapSidebar store={store} border={borderStore(GRID_ORIGIN)} snap={snap} grid={id} gridOrigin={GRID_ORIGIN} />}
        </div>
    );
}


const S: Record<string, React.CSSProperties> = {
    page: { display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', minHeight: '100vh', background: '#05070d', color: '#e8ecf4', font: '14px/1.5 "DM Sans", "Inter Tight", sans-serif' },
    view: { flex: '1 1 560px', minWidth: 0, height: '100vh', minHeight: '60vh', position: 'sticky', top: 0, background: '#000' },
    bevy: { position: 'absolute', inset: 0, background: '#000' },
    frame: { border: 0, width: '100%', height: '100%', minHeight: '60vh', display: 'block', background: '#000' },
};
