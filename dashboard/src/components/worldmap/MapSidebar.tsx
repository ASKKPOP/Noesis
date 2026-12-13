'use client';

/**
 * The map's right side panel in a browser (D-APP-11): the same sections, in the same order, as the panel the
 * Nous for Mac app draws beside the map (apps/nous-mac/Sources/NousMac/MapPanel.swift) — View, Grid, Immigration
 * Center, Population, Build status, Wings, Laws and Police, and View with the map's controls (camera, Grids,
 * parcel, labels, quality, arrows). Inside the app this panel is not drawn: the app draws its own from the same
 * facts (appMapState). The crew viewer's own control panel is hidden while it is embedded here.
 */

import { useCallback, useState, useSyncExternalStore } from 'react';
import type { GridStationSnapshot, GridStationStore } from '@/lib/stores/grid-station-store';
import type { BorderStore } from '@/lib/stores/border-store';
import BorderPanel from './border-panel';
import { appMapState, cameraLabel, NO_FACTS, watchFacts } from './app-bridge';
import type { CivicFacts } from './civic-facts';
import { BOARD_ROOM } from './board-intent';
import { insideOpen } from './border-state';
import { bevyShown } from './crew-view';
import { cameraPresets } from './orbital-bevy';
import { CREW_GRIDS, formingText, gridLabel } from './crew-grids';
import { occupantText, saleText, wingSummary } from './grid-model';
import { Bar, INK, Row, Section } from './side-kit';
import { colour } from './side-bar';
import MapPanControls from './MapPanControls';

/** "3 minutes ago", from an ISO time; "—" when it is not one. */
export function landedText(iso: string | null, now: number = Date.now()): string {
    const t = iso ? Date.parse(iso) : NaN;
    if (!Number.isFinite(t)) return '—';
    const s = Math.round((t - now) / 1000);
    const f = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
    const a = Math.abs(s);
    if (a < 60) return f.format(s, 'second');
    if (a < 3600) return f.format(Math.round(s / 60), 'minute');
    if (a < 86_400) return f.format(Math.round(s / 3600), 'hour');
    return f.format(Math.round(s / 86_400), 'day');
}

const SEVERITY: Record<string, string> = { info: '#5b8def', warning: '#d6a24a', minor: '#d6a24a', major: INK.warn, critical: INK.warn };

export default function MapSidebar({ store, border, snap, grid, gridOrigin }: { store: GridStationStore; border: BorderStore; snap: GridStationSnapshot; grid: string; gridOrigin: string }): React.ReactElement {
    const b = useSyncExternalStore(border.subscribe, border.getSnapshot, border.getSnapshot);
    const [facts, setFacts] = useState<CivicFacts>(NO_FACTS);
    // a ref callback, not an effect: the facts are read while the panel is on the page
    const factsRef = useCallback((el: HTMLElement | null) => (el ? watchFacts(border, gridOrigin, setFacts) : undefined), [border, gridOrigin]);

    const { load, map, sales, occupants, outside, camera, labels, quality, grid: aim, rooms, inside } = snap;
    const st = appMapState(snap, b, grid, '', facts);
    const passed = insideOpen(snap.border);
    const ok = load.kind === 'ok' ? load.data : null;
    const bevyOn = bevyShown(outside);
    const wingId = ok?.model.wings[0]?.id;
    const cameras = ok ? cameraPresets(ok.model.wings.map((w) => w.id), bevyOn) : [];
    const wings = ok ? wingSummary(ok.model) : [];
    const pop = facts.population;
    const build = st.build;
    const parcels = build.parcels ?? 0;
    const built = build.built ?? 0;
    const lawTitles = st.border.laws.join(' · ');

    return (
        <aside ref={factsRef} className="map-sidebar" style={S.side} aria-label="Map panel" data-testid="map-sidebar">
            {/* a narrow window: the panel goes under the map, full width, and scrolls with the page */}
            <style>{NARROW}</style>
            <Section title="View" testId="side-view-switch">
                <div style={S.row}>
                    <span style={S.on} aria-current="page"><span aria-hidden>✓ </span>3D station</span>
                    <a href={`/grids/map?grid=${encodeURIComponent(grid)}`} style={S.btn}>2D guide map</a>
                </div>
            </Section>

            <Section title={`Grid ${grid}`} testId="side-grid">
                <Row
                    label={ok ? 'As built by the crew' : load.kind === 'loading' ? 'Loading the Grid…' : 'Not loaded'}
                    value={st.commit ?? undefined}
                    dot={ok ? INK.ok : load.kind === 'loading' ? INK.off : INK.warn}
                />
                {st.checks && <Row label="Checks" value={`${st.checks.total} · ${st.checks.failed} failed`} dot={st.checks.failed === 0 ? INK.ok : INK.warn} />}
                {st.why && <p style={S.meta} role="status">{st.why}</p>}
            </Section>

            <BorderPanel store={border} grid={grid} inside={inside} />

            <Section title="Population" testId="side-population">
                {pop === null ? (
                    <p style={S.meta}>The Grid’s census could not be read just now.</p>
                ) : (
                    <>
                        <Row label="Citizens" value={pop.citizens ?? '—'} />
                        <Row label="Nous registered" value={pop.nousRegistered ?? '—'} />
                        <Row label="Nous in the world now" value={pop.nousNow ?? '—'} dot={(pop.nousNow ?? 0) > 0 ? INK.ok : INK.off} />
                        {pop.approved !== null && <Row label="Citizenship approved" value={pop.approved} />}
                        <p style={S.meta}>Citizens are people with a Civic-DID; Nous are the minds that live and work here.</p>
                    </>
                )}
            </Section>

            {ok && (
                <Section title="Build status" testId="side-build">
                    <Row label="Last land" value={landedText(build.landedAt)} />
                    <Row label="Checks" value={`${build.checks} · ${build.failed} failed`} dot={build.failed === 0 ? INK.ok : INK.warn} />
                    {parcels > 0 && (
                        <>
                            <Row label="Rooms built" value={`${built} of ${parcels}`} />
                            <Bar legend={false} label={`${built} of ${parcels} rooms built`} parts={[{ name: 'built', value: built }, { name: 'empty', value: Math.max(0, parcels - built) }]} />
                            <Row label="For sale" value={build.forSale ?? '—'} />
                        </>
                    )}
                    <p style={S.meta}>The Grid Builder Crew lands work in passes; every part is checked before it lands (commit {build.commit}).</p>
                </Section>
            )}

            {ok && (
                <Section title="Wings" testId="wings">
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
                    <p style={S.meta}>Parcels, then rooms built{passed ? '' : ' (shown past the border)'}.</p>
                </Section>
            )}

            <Section title="Laws and Police" testId="side-laws">
                {facts.laws === null && (
                    <p style={S.meta}>{passed ? 'The law book could not be read just now.' : `The law book opens past the border.${lawTitles ? ` In force: ${lawTitles}.` : ''}`}</p>
                )}
                {(facts.laws ?? []).map((law) => (
                    <div key={law.id} style={S.law}>
                        <div style={S.lawHead}>
                            <strong>{law.title}</strong>
                            {law.severity && <span style={{ ...S.badge, borderColor: SEVERITY[law.severity] ?? INK.dim, color: SEVERITY[law.severity] ?? INK.dim }}>{law.severity}</span>}
                        </div>
                        {law.description && <p style={S.lawText}>{law.description}</p>}
                        {([['When', law.when], ['Then', law.then], ['If broken', law.sanction]] as const).map(([k, v]) => (
                            <div key={k} style={S.lawLine}><span style={S.lawKey}>{k}</span><span>{v}</span></div>
                        ))}
                    </div>
                ))}
                {facts.police && (
                    <>
                        <Row label="Police" value={`${facts.police.complaints} complaints · ${facts.police.sanctions} sanctions`} dot={facts.police.sanctions === 0 ? INK.ok : INK.warn} />
                        <p style={S.meta}>The Police take complaints and apply the sanction a law names; every step is on the Grid’s audit chain.</p>
                    </>
                )}
                <p style={S.small}>“When” and “Then” say what the Grid enforces, read from the law itself.</p>
            </Section>

            {ok && (
                <Section title="View" testId="side-view">
                    {cameras.length > 0 && map.inside === null && (
                        <>
                            <h3 style={S.h3}>Camera</h3>
                            <div style={S.row}>
                                {cameras.map((k) => {
                                    const on = aim === 'genesis' && camera === k;
                                    return (
                                        <button key={k} type="button" style={on ? S.on : S.btn} aria-pressed={on} onClick={() => store.cameraPreset(k)}>
                                            {on && <span aria-hidden>✓ </span>}{cameraLabel(k, wingId)}
                                        </button>
                                    );
                                })}
                            </div>
                        </>
                    )}
                    {bevyOn && (
                        <>
                            <h3 style={S.h3}>Grids</h3>
                            <div style={S.row}>
                                {CREW_GRIDS.map((g) => (
                                    <button key={g} type="button" style={aim === g ? S.on : S.btn} aria-pressed={aim === g} onClick={() => store.goToGrid(g)}>
                                        {aim === g && <span aria-hidden>✓ </span>}{gridLabel(g)}
                                    </button>
                                ))}
                            </div>
                            {formingText(aim) && <p style={S.meta} role="status" data-testid="forming-grid">{formingText(aim)}</p>}
                        </>
                    )}
                    {rooms.length > 0 && (
                        <>
                            <h3 style={S.h3}>Parcel</h3>
                            <select
                                aria-label="Look inside a parcel"
                                data-testid="parcel-pick"
                                style={S.select}
                                value={map.inside !== null && rooms.includes(map.inside) ? map.inside : ''}
                                onChange={(e) => store.enter(e.target.value === '' ? null : e.target.value)}
                            >
                                <option value="">{map.inside === null ? 'Look inside a parcel…' : 'Back to the overview'}</option>
                                {grid === 'genesis' && passed && rooms.includes(BOARD_ROOM) && (
                                    <option value={BOARD_ROOM}>Commons Archive · {BOARD_ROOM} · Projects</option>
                                )}
                                {ok.model.parcels.filter((p) => rooms.includes(p.id)).map((p) => (
                                    <option key={p.id} value={p.id}>
                                        {[p.id, p.offer ? p.offer.replace('_', '-') : p.zone, sales?.has(p.id) ? saleText(sales.get(p.id)) : '', occupantText(occupants?.get(p.id))].filter(Boolean).join(' · ')}
                                    </option>
                                ))}
                            </select>
                        </>
                    )}
                    <h3 style={S.h3}>Show</h3>
                    <div style={S.row}>
                        <button type="button" style={labels ? S.on : S.btn} aria-pressed={labels} onClick={store.toggleLabels}>Labels</button>
                        <button type="button" style={quality === 'high' ? S.on : S.btn} aria-pressed={quality === 'high'} onClick={() => store.setQuality('high')}>High quality</button>
                        <button type="button" style={quality === 'light' ? S.on : S.btn} aria-pressed={quality === 'light'} onClick={() => store.setQuality('light')}>Light</button>
                    </div>
                    {map.inside === null && <MapPanControls inline onPress={store.panPress} onRelease={store.panRelease} onStep={store.pan} />}
                    <p style={S.meta} data-testid="map-controls">
                        {map.inside !== null
                            ? 'Inside a parcel: drag to look around. Choose “Back to the overview” to leave it.'
                            : bevyOn
                            ? 'Drag to turn the view; right-drag or Shift-drag to move it; scroll to zoom; the arrows (here or the arrow keys) move the map. Click anything to see its details.'
                            : 'Drag to turn the view; right-drag, Shift-drag, two-finger scroll or the arrows (here or the arrow keys) to move it; mouse wheel, pinch or +/− to zoom. Click anything to see its details.'}
                    </p>
                </Section>
            )}

            {map.error && <p style={S.meta} role="status">View: {map.error}</p>}
            {ok && !map.grid && <p style={S.meta}>The 3D view is starting…</p>}
            {outside.picked && bevyOn && (
                <p style={S.meta} role="status">
                    {outside.picked}:{' '}
                    {rooms.includes(outside.picked)
                        ? 'opening its room…'
                        : !passed
                        ? 'what is inside is shown past the border.' // the inside (and so what is built) is not shown before it
                        : 'no room built here yet.'}
                </p>
            )}
            {outside.renderer === 'three' && (
                <p style={S.meta} data-testid="all-grids"><a href="/worldmap/portal" style={S.a}>All Grids →</a></p>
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
        </aside>
    );
}

// the map is no longer pinned either, or it would cover the panel scrolled up under it
const NARROW = '@media (max-width: 900px){.map-sidebar{position:static!important;height:auto!important;flex:1 1 100%!important;width:100%!important;border-left:0!important;border-top:1px solid #1f2738}.map-view{position:relative!important;height:70vh!important}}';

const button: React.CSSProperties = { font: 'inherit', fontSize: 12.5, textAlign: 'left', padding: '5px 9px', borderRadius: 7, border: '1px solid #1f2738', background: '#121a2b', color: '#e8ecf4', cursor: 'pointer', textDecoration: 'none', display: 'inline-block' };

const S: Record<string, React.CSSProperties> = {
    // the app's panel is 300 pt wide; a browser gets a little more, and the panel scrolls on its own beside the map
    side: { flex: '0 0 320px', width: 320, maxWidth: '100%', padding: '4px 18px 24px', borderLeft: `1px solid ${INK.line}`, overflowY: 'auto', height: '100vh', position: 'sticky', top: 0, background: '#070b14', boxSizing: 'border-box' },
    h3: { fontSize: 12, fontWeight: 600, color: INK.dim, margin: '10px 0 6px' },
    meta: { fontSize: 12.5, color: INK.dim, margin: '6px 0' },
    small: { fontSize: 11.5, color: INK.off, margin: '8px 0 4px' },
    row: { display: 'flex', gap: 6, flexWrap: 'wrap' },
    btn: button,
    on: { ...button, border: '1px solid #6fc3dd', background: '#10303a' },
    select: { ...button, width: '100%' },
    wingHead: { display: 'grid', gridTemplateColumns: '48px 1fr 52px 1fr', gap: 6, fontSize: 11.5, color: INK.dim, padding: '4px 0', borderBottom: `1px solid ${INK.line}` },
    wing: { display: 'grid', gridTemplateColumns: '48px 1fr 52px 1fr', gap: 6, fontSize: 13, padding: '5px 0', borderBottom: '1px solid #141b29' },
    wingId: { display: 'flex', alignItems: 'center', gap: 6 },
    swatch: { width: 10, height: 10, borderRadius: 2, flex: '0 0 10px' },
    right: { textAlign: 'right' },
    law: { padding: 10, borderRadius: 8, background: 'rgba(141,150,170,0.08)', margin: '6px 0', fontSize: 13 },
    lawHead: { display: 'flex', alignItems: 'baseline', gap: 8, justifyContent: 'space-between' },
    lawText: { fontSize: 12.5, margin: '4px 0' },
    lawLine: { display: 'flex', gap: 6, fontSize: 12.5, margin: '2px 0' },
    lawKey: { color: INK.dim, fontWeight: 600, flex: '0 0 62px' },
    badge: { fontSize: 11, border: '1px solid', borderRadius: 999, padding: '0 7px' },
    a: { color: '#6fc3dd' },
};
