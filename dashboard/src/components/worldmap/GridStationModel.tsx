'use client';

/**
 * Grid Station View, as built (D-V3-46): the Grid drawn from the Grid Builder Crew's landed model —
 * spine, hub (gravity generator), spokes, wings, parcels and their interiors. The 3D view is the
 * crew's viewer, embedded same-origin from /grids/ (one drawing of the Grid); this component adds the
 * per-wing summary and the parcel list, and opens a parcel in the view. Ownership, prices and
 * occupants are not shown here: the Grid's parcel registry is not yet keyed by these parcels (see the
 * ring view at /worldmap/ring for the live registry).
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import {
    applyViewerEvent,
    enterMessage,
    GRID_ID,
    INITIAL_MAP_STATE,
    parseGridData,
    wingSummary,
    type GridData,
    type MapState,
} from './grid-model';

/** Where the crew's viewer and data are served: same origin on noesiis.com (/grids/). */
const GRIDS_BASE = (process.env.NEXT_PUBLIC_GRIDS_BASE ?? '/grids').replace(/\/+$/, '');

type Load = { kind: 'loading' } | { kind: 'ok'; data: GridData } | { kind: 'none'; why: string };

export default function GridStationModel({ grid = 'genesis' }: { grid?: string }): React.ReactElement {
    const id = GRID_ID.test(grid) ? grid : 'genesis';
    const frame = useRef<HTMLIFrameElement>(null);
    const [load, setLoad] = useState<Load>({ kind: 'loading' });
    const [map, setMap] = useState<MapState>(INITIAL_MAP_STATE);

    useEffect(() => {
        let live = true;
        fetch(`${GRIDS_BASE}/data/${id}.json`, { cache: 'no-store' })
            .then(r => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
            .then(j => {
                if (!live) return;
                const d = parseGridData(j);
                setLoad(d ? { kind: 'ok', data: d } : { kind: 'none', why: 'The published Grid data is not in a format this map reads.' });
            })
            .catch(() => live && setLoad({ kind: 'none', why: `Grid ${id} has not been published yet.` }));
        return () => {
            live = false;
        };
    }, [id]);

    useEffect(() => {
        const own = window.location.origin;
        const on = (e: MessageEvent) =>
            setMap(s => applyViewerEvent(s, { origin: e.origin, fromViewer: e.source === frame.current?.contentWindow, data: e.data }, own));
        window.addEventListener('message', on);
        return () => window.removeEventListener('message', on);
    }, []);

    const open = (parcel: string | null) =>
        frame.current?.contentWindow?.postMessage(enterMessage(parcel), window.location.origin);

    const wings = useMemo(() => (load.kind === 'ok' ? wingSummary(load.data.model) : []), [load]);
    const enterable = new Set(map.parcels);

    return (
        <div style={S.page}>
            <div style={S.view}>
                <iframe
                    ref={frame}
                    title={`Grid ${id}: 3D view of the station as built`}
                    src={`${GRIDS_BASE}/?grid=${id}&embed=1`}
                    style={S.frame}
                    data-testid="grid-frame"
                />
            </div>
            <aside style={S.side} aria-label="Grid summary">
                <h1 style={S.h1}>Grid {id}</h1>
                {load.kind === 'loading' && <p style={S.meta}>Loading the Grid…</p>}
                {load.kind === 'none' && <p style={S.meta} role="status">{load.why}</p>}
                {load.kind === 'ok' && (
                    <>
                        <p style={S.meta}>
                            As built by the crew · commit {load.data.commit.slice(0, 7)} · {load.data.checker.total} checks,{' '}
                            {load.data.checker.failed} failed
                        </p>
                        <table style={S.table}>
                            <thead>
                                <tr><th style={S.th}>Wing</th><th style={S.th}>Zone</th><th style={S.th}>Parcels</th><th style={S.th}>Built</th></tr>
                            </thead>
                            <tbody>
                                {wings.map(w => (
                                    <tr key={w.id}>
                                        <td style={S.td}>{w.id}</td>
                                        <td style={S.td}>{w.zone}</td>
                                        <td style={S.td}>{w.parcels}</td>
                                        <td style={S.td}>{w.buildYourself ? `${w.built} · ${w.buildYourself} sold empty` : w.built}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                        <h2 style={S.h2}>Look inside</h2>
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
                                    </button>
                                ))}
                        </div>
                        {!map.grid && <p style={S.meta}>The 3D view is starting…</p>}
                    </>
                )}
                {map.error && <p style={S.meta} role="status">View: {map.error}</p>}
                <p style={S.meta}>
                    Owners, prices and occupants live in the Grid's parcel registry, still shown on the{' '}
                    <a href="/worldmap/ring" style={S.a}>ring view</a>.
                </p>
            </aside>
        </div>
    );
}

const S: Record<string, React.CSSProperties> = {
    page: { display: 'flex', flexWrap: 'wrap', minHeight: '100vh', background: '#05070d', color: '#e8ecf4', font: '14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' },
    view: { flex: '1 1 640px', minWidth: 0, minHeight: '60vh' },
    frame: { border: 0, width: '100%', height: '100%', minHeight: '60vh', display: 'block', background: '#03050a' },
    side: { flex: '0 1 320px', padding: '16px', borderLeft: '1px solid #1f2738', overflowY: 'auto', maxHeight: '100vh' },
    h1: { fontSize: 20, margin: '0 0 4px' },
    h2: { fontSize: 13, textTransform: 'uppercase', letterSpacing: '.06em', color: '#8d96aa', margin: '16px 0 6px' },
    meta: { fontSize: 12.5, color: '#8d96aa', margin: '6px 0' },
    table: { borderCollapse: 'collapse', width: '100%', fontSize: 13 },
    th: { textAlign: 'left', padding: '5px 6px', borderBottom: '1px solid #1f2738', color: '#8d96aa', fontSize: 11.5 },
    td: { padding: '5px 6px', borderBottom: '1px solid #1f2738' },
    row: { display: 'flex', gap: 6, flexWrap: 'wrap' },
    list: { display: 'flex', flexDirection: 'column', gap: 4, marginTop: 6 },
    btn: { font: 'inherit', fontSize: 12.5, textAlign: 'left', padding: '5px 9px', borderRadius: 7, border: '1px solid #1f2738', background: '#121a2b', color: '#e8ecf4', cursor: 'pointer' },
    on: { font: 'inherit', fontSize: 12.5, textAlign: 'left', padding: '5px 9px', borderRadius: 7, border: '1px solid #6fc3dd', background: '#10303a', color: '#e8ecf4', cursor: 'pointer' },
    a: { color: '#6fc3dd' },
};
