'use client';

/**
 * Grid Station View, as built (D-V3-46): the Grid drawn from the Grid Builder Crew's landed model —
 * spine, hub (gravity generator), spokes, wings, parcels and their interiors. The outside is drawn by
 * Bevy (viz-rs, D-V3-45) from the same published model (crew-layout.ts); the crew's own three.js
 * viewer, embedded same-origin from /grids/, draws the rooms and is the fallback for the outside
 * whenever Bevy cannot run (crew-view.ts). This component adds the per-wing summary and the parcel
 * list with each room's sale status from the Grid's parcel registry, and opens a parcel — clicked in
 * Bevy or in the list — in the viewer. Occupants are still shown on the ring view (/worldmap/ring).
 */

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { gridStationStore, type GridStationSnapshot } from '@/lib/stores/grid-station-store';
import { borderStore } from '@/lib/stores/border-store';
import BorderPanel, { startLang, statusText } from './border-panel';
import { cameraLabel, connectApp, inApp } from './app-bridge';
import { translator } from './map-i18n';
import { INITIAL_BORDER, insideOpen } from './border-state';
import { GRID_ID, INITIAL_MAP_STATE, occupantText, saleText, wingSummary } from './grid-model';
import { bevyShown, INITIAL_OUTSIDE } from './crew-view';
import { CAMERA_PRESETS, type CameraPreset } from './orbital-bevy';
import { CREW_GRIDS, formingText, gridLabel } from './crew-grids';
import { Bar, INK, Section } from './side-kit';
import MapPanControls from './MapPanControls';
import { colour } from './side-bar';

/** Where the crew's viewer and data are served: same origin on noesiis.com (/grids/). */
const GRIDS_BASE = (process.env.NEXT_PUBLIC_GRIDS_BASE ?? '/grids').replace(/\/+$/, '');

const SERVER_SNAPSHOT: GridStationSnapshot = { load: { kind: 'loading' }, map: INITIAL_MAP_STATE, sales: null, occupants: null, outside: INITIAL_OUTSIDE, camera: 'dock', labels: true, grid: 'genesis', border: INITIAL_BORDER, rooms: [], inside: 'closed', viewKey: 0 };
/** The Grid API (the parcel registry: owners and prices). */
const GRID_ORIGIN = process.env.NEXT_PUBLIC_GRID_ORIGIN ?? '';

export default function GridStationModel({ grid = 'genesis' }: { grid?: string }): React.ReactElement {
    const id = GRID_ID.test(grid) ? grid : 'genesis';
    const store = gridStationStore(id, GRIDS_BASE, GRID_ORIGIN);
    const { load, map, sales, occupants, outside, camera, labels, grid: aim, border, rooms, inside, viewKey } = useSyncExternalStore(store.subscribe, store.getSnapshot, () => SERVER_SNAPSHOT);
    const passed = insideOpen(border);
    // ref callbacks, not effects: the store learns which window is the viewer's and where Bevy draws
    const frameRef = useCallback((el: HTMLIFrameElement | null) => store.setFrame(el?.contentWindow ?? null), [store]);
    const bevyRef = store.setBevyHost;
    const bevyOn = bevyShown(outside);
    const open = (parcel: string | null) => store.enter(parcel);

    const wings = useMemo(() => (load.kind === 'ok' ? wingSummary(load.data.model) : []), [load]);
    // D-APP-11: inside the Nous app, the app draws this panel; the page sends it the state and takes its commands.
    const app = useMemo(() => inApp(), []);
    const appRef = useCallback((el: HTMLDivElement | null) => {
        if (!el || !app) return;
        const lang = startLang();
        const t = translator(lang);
        return connectApp({ grid: store, border: borderStore(GRID_ORIGIN) }, id, (b) => statusText(b.state, t, b.info.kind === 'ok' ? b.info.data.grid : id, lang), GRID_ORIGIN);
    }, [app, store, id]);
    const enterable = new Set(rooms); // P-IMMMAP-01: rooms open only past the border

    return (
        <div style={S.page} ref={appRef}>
            <div style={S.view}>
                <iframe
                    key={viewKey /* the inside opened or closed: the viewer reloads and reads (or loses) the inside file */}
                    ref={frameRef}
                    title={`Grid ${id}: 3D view of the station as built`}
                    src={`${GRIDS_BASE}/?grid=${id}&embed=1`}
                    style={{ ...S.frame, visibility: bevyOn ? 'hidden' : 'visible' }}
                    data-testid="grid-frame"
                />
                {/* laid out (not shown) while Bevy starts, so its canvas has a size to draw its first frames in */}
                <div ref={bevyRef} style={{ ...S.bevy, display: outside.renderer === 'three' ? 'none' : 'block', visibility: bevyOn ? 'visible' : 'hidden' }} data-testid="grid-bevy" data-renderer={outside.renderer} />
                {/* the arrows pan the outside (map-pan.ts): not while a room is open */}
                {load.kind === 'ok' && map.inside === null && <MapPanControls onPress={store.panPress} onRelease={store.panRelease} onStep={store.pan} />}
            </div>
            {!app && <aside style={S.side} aria-label="Grid summary">
                <div style={S.head}>
                    <h1 style={S.h1}>Grid {id}</h1>
                    <span style={{ ...S.dot, background: load.kind === 'ok' ? INK.ok : load.kind === 'loading' ? INK.off : INK.warn }} aria-hidden />
                </div>
                <BorderPanel store={borderStore(GRID_ORIGIN)} grid={id} inside={inside} />
                {load.kind === 'loading' && <p style={S.meta}>Loading the Grid…</p>}
                {load.kind === 'none' && <p style={S.meta} role="status">{load.why}</p>}
                {load.kind === 'ok' && (
                    <>
                        <Section title="Wings" testId="wings">
                            <p style={S.meta}>
                                As built by the crew · commit {load.data.commit.slice(0, 7)} · {load.data.checker.total} checks,{' '}
                                {load.data.checker.failed} failed
                            </p>
                            <Bar legend={false} label={`${wings.length} wings`} parts={wings.map((w) => ({ name: w.id, value: w.parcels }))} />
                            <div style={S.wingHead}><span>Wing</span><span>Zone</span><span style={S.right}>Parcels</span><span style={S.right}>Built</span></div>
                            {wings.map((w, i) => (
                                <div key={w.id} style={S.wing}>
                                    <span style={S.wingId}><span style={{ ...S.swatch, background: colour(i) }} aria-hidden />{w.id}</span>
                                    <span>{w.zone}</span>
                                    <span style={S.right}>{w.parcels}</span>
                                    <span style={S.right}>{!passed ? '—' : w.buildYourself ? `${w.built} · ${w.buildYourself} sold empty` : w.built}</span>
                                </div>
                            ))}
                        </Section>
                        {passed && <Section title="Look inside">
                        <div style={S.row}>
                            <button type="button" style={map.inside === null ? S.on : S.btn} onClick={() => open(null)}>Overview</button>
                        </div>
                        <div style={S.list}>
                            {load.data.model.parcels
                                .filter(p => enterable.has(p.id))
                                .map(p => (
                                    <button
                                        key={p.id}
                                        type="button"
                                        style={map.inside === p.id ? S.on : S.btn}
                                        aria-pressed={map.inside === p.id}
                                        onClick={() => open(p.id)}
                                    >
                                        {p.id} · {p.offer ? p.offer.replace('_', '-') : p.zone}
                                        {sales?.has(p.id) ? ` · ${saleText(sales.get(p.id))}` : ''}
                                        {occupantText(occupants?.get(p.id)) ? ` · ${occupantText(occupants?.get(p.id))}` : ''}
                                    </button>
                                ))}
                        </div></Section>}
                        {!map.grid && <p style={S.meta}>The 3D view is starting…</p>}
                    </>
                )}
                {map.error && <p style={S.meta} role="status">View: {map.error}</p>}
                {bevyOn && load.kind === 'ok' && (
                    <>
                        <Section title="Camera">
                        <div style={S.row}>
                            {CAMERA_PRESETS.filter((k) => k !== 'wing' || load.data.model.wings.length > 0).map((k) => (
                                <button key={k} type="button" style={aim === 'genesis' && camera === k ? S.on : S.btn} aria-pressed={aim === 'genesis' && camera === k} onClick={() => store.cameraPreset(k)}>
                                    {cameraLabel(k, load.data.model.wings[0]?.id)}
                                </button>
                            ))}
                        </div>
                        </Section>
                        <Section title="Grids">
                        <div style={S.row}>
                            {CREW_GRIDS.map((g) => (
                                <button key={g} type="button" style={aim === g ? S.on : S.btn} aria-pressed={aim === g} onClick={() => store.goToGrid(g)}>
                                    {gridLabel(g)}
                                </button>
                            ))}
                        </div>
                        {formingText(aim) && <p style={S.meta} role="status" data-testid="forming-grid">{formingText(aim)}</p>}
                        </Section>
                        <Section title="View">
                        <div style={S.row}>
                            <button type="button" style={labels ? S.on : S.btn} aria-pressed={labels} onClick={store.toggleLabels}>Labels</button>
                        </div>
                        </Section>
                    </>
                )}
                {outside.picked && bevyOn && (
                    <p style={S.meta} role="status">
                        {outside.picked}: {enterable.has(outside.picked) ? 'opening its room…' : 'no room built here yet.'}
                    </p>
                )}
                {outside.renderer === 'three' && (
                    <p style={S.meta} data-testid="all-grids">
                        <a href="/worldmap/portal" style={S.a}>All Grids →</a>
                    </p>
                )}
                {outside.renderer === 'bevy' ? (
                    <p style={S.meta} data-testid="map-controls">
                        Drag to turn · right-drag or Shift-drag to move · scroll to zoom · arrows (on screen or the arrow keys) move the map
                    </p>
                ) : (
                    <p style={S.meta} data-testid="map-controls">
                        Arrows (on screen or the arrow keys) move the map
                    </p>
                )}
                <p style={S.meta} data-testid="grid-renderer">
                    Outside drawn by {outside.renderer === 'bevy' ? 'Bevy' : outside.renderer === 'three' ? 'the crew viewer (three.js)' : 'the crew viewer while Bevy starts'}; rooms by the crew viewer.
                </p>
                <p style={S.meta}>
                    {!passed
                        ? 'Prices, owners and who is inside are shown past the border.'
                        : sales
                        ? 'Prices, owners and who is inside: the Grid’s parcel registry, live (each Genesis parcel is one of these rooms).'
                        : 'The Grid’s parcel registry (prices, owners, who is inside) could not be read just now.'}{' '}
                    The earlier <a href="/worldmap/ring" style={S.a}>ring view</a> is still there.
                </p>
            </aside>}
        </div>
    );
}


const S: Record<string, React.CSSProperties> = {
    page: { display: 'flex', flexWrap: 'wrap', minHeight: '100vh', background: '#05070d', color: '#e8ecf4', font: '14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' },
    view: { flex: '1 1 640px', minWidth: 0, minHeight: '60vh', position: 'relative' },
    bevy: { position: 'absolute', inset: 0, background: '#000' },
    frame: { border: 0, width: '100%', height: '100%', minHeight: '60vh', display: 'block', background: '#03050a' },
    side: { flex: '0 1 340px', padding: '18px 18px 24px', borderLeft: '1px solid #1f2738', overflowY: 'auto', maxHeight: '100vh', background: '#070b14' },
    head: { display: 'flex', alignItems: 'center', gap: 10, margin: '0 0 4px' },
    h1: { fontSize: 20, margin: 0, flex: '1 1 auto' },
    dot: { width: 8, height: 8, borderRadius: '50%' },
    wingHead: { display: 'grid', gridTemplateColumns: '64px 1fr 60px 1fr', gap: 6, fontSize: 11.5, color: '#8d96aa', padding: '4px 0', borderBottom: '1px solid #1f2738' },
    wing: { display: 'grid', gridTemplateColumns: '64px 1fr 60px 1fr', gap: 6, fontSize: 13, padding: '5px 0', borderBottom: '1px solid #141b29' },
    wingId: { display: 'flex', alignItems: 'center', gap: 6 },
    swatch: { width: 10, height: 10, borderRadius: 2, flex: '0 0 10px' },
    right: { textAlign: 'right' },
    meta: { fontSize: 12.5, color: '#8d96aa', margin: '6px 0' },
    row: { display: 'flex', gap: 6, flexWrap: 'wrap' },
    list: { display: 'flex', flexDirection: 'column', gap: 4, marginTop: 6 },
    btn: { font: 'inherit', fontSize: 12.5, textAlign: 'left', padding: '5px 9px', borderRadius: 7, border: '1px solid #1f2738', background: '#121a2b', color: '#e8ecf4', cursor: 'pointer' },
    on: { font: 'inherit', fontSize: 12.5, textAlign: 'left', padding: '5px 9px', borderRadius: 7, border: '1px solid #6fc3dd', background: '#10303a', color: '#e8ecf4', cursor: 'pointer' },
    a: { color: '#6fc3dd' },
};
