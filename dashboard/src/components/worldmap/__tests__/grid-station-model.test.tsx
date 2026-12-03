import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetGridStationStores } from '@/lib/stores/grid-station-store';
import GridStationModel from '../GridStationModel';

const COMMIT = 'c63378a2fc569e027925b75635486247ec24c795';
const data = {
    version: 1,
    grid: 'genesis',
    commit: COMMIT,
    publishedAt: '2026-11-28T20:00:00.000Z',
    model: {
        wings: [{ id: 'A', zone: 'residential' }, { id: 'B', zone: 'business' }, { id: 'D', zone: 'residential' }],
        parcels: [
            { id: 'A-01-d1', address: { wing: 'A', section: 1, deck: 1 }, zone: 'residential', offer: 'ready_built' },
            { id: 'B-01-d1', address: { wing: 'B', section: 1, deck: 1 }, zone: 'business' },
            { id: 'D-01-d1', address: { wing: 'D', section: 1, deck: 1 }, zone: 'residential', offer: 'build_yourself' },
        ],
        interiors: [{ parcel: 'A-01-d1', items: [{}] }, { parcel: 'B-01-d1', items: [{}, {}] }],
    },
    checker: { total: 779, failed: 0 },
};

/**
 * The border (D-V3-48) answers as for a person who already holds a pass (pass/check 204), and the crew
 * published one file (no inside file: 404), so these tests see the map as before the split, past the border.
 * The border itself is border.test.tsx.
 */
function route(u: string, body: unknown, ok = true, other?: (u: string) => unknown) {
    if (u.includes('/api/v1/immigration/pass/check')) return { ok: true, status: 204, json: async () => null };
    if (u.includes('.inside.json')) return { ok: false, status: 404, json: async () => ({}) };
    if (u.includes('/api/v1/immigration/')) return { ok: false, status: 503, json: async () => ({}) };
    const o = other?.(u);
    if (o !== undefined) return { ok: true, status: 200, json: async () => o };
    return { ok, status: ok ? 200 : 404, json: async () => body };
}
function mockFetch(body: unknown, ok = true) {
    vi.stubGlobal('fetch', vi.fn(async (u: string) => route(u, body, ok)));
}
const frame = () => screen.getByTestId('grid-frame') as HTMLIFrameElement;
function fromViewer(msg: unknown, origin = window.location.origin, source: MessageEventSource | null = frame().contentWindow) {
    act(() => {
        window.dispatchEvent(new MessageEvent('message', { data: msg, origin, source }));
    });
}

afterEach(() => {
    cleanup();
    resetGridStationStores();
    vi.unstubAllGlobals();
});

describe('GridStationModel', () => {
    it('embeds the crew viewer same-origin and shows the published wing summary', async () => {
        mockFetch(data);
        render(<GridStationModel grid="genesis" />);
        expect(frame().getAttribute('src')).toBe('/grids/?grid=genesis&embed=1');
        await screen.findByText(/779 checks, 0 failed/);
        expect(screen.getByText('business')).toBeTruthy();
        expect(await screen.findByText('0 · 1 sold empty')).toBeTruthy(); // wing D: nothing built, one parcel sold empty
        expect(fetch).toHaveBeenCalledWith('/grids/data/genesis.json', { cache: 'no-store' });
    });

    it('lists only parcels the viewer can enter, opens one on click, and shows what the viewer reports', async () => {
        mockFetch(data);
        render(<GridStationModel />);
        await screen.findByText(/779 checks/);
        const post = vi.spyOn(frame().contentWindow!, 'postMessage');
        fromViewer({ source: 'noesis-grid-viewer', type: 'ready', grid: 'genesis', commit: COMMIT, parcels: ['A-01-d1', 'B-01-d1', 'D-01-d1'] });
        const btn = await screen.findByRole('button', { name: /B-01-d1 · business/ });
        fireEvent.click(btn);
        expect(post).toHaveBeenCalledWith({ source: 'noesis-grid-map', type: 'enter', parcel: 'B-01-d1' }, window.location.origin);
        fromViewer({ source: 'noesis-grid-viewer', type: 'state', grid: 'genesis', commit: COMMIT, inside: 'B-01-d1' });
        await waitFor(() => expect(btn.getAttribute('aria-pressed')).toBe('true'));
        fireEvent.click(screen.getByRole('button', { name: 'Overview' }));
        expect(post).toHaveBeenLastCalledWith({ source: 'noesis-grid-map', type: 'overview' }, window.location.origin);
    });

    it('shows the parcel registry\'s sale status per room when the Grid API is set', async () => {
        vi.stubEnv('NEXT_PUBLIC_GRID_ORIGIN', 'https://api.example');
        vi.resetModules();
        const { default: Model } = await import('../GridStationModel');
        const feed = { parcels: [
            { id: 'genesis:residential:0001', crew_parcel: 'A-01-d1', status: 'available', price_wei: 400, zone_kind: 'home', occupant_count: 0 },
            { id: 'genesis:business:0001', crew_parcel: 'B-01-d1', status: 'owned', price_wei: 900, zone_kind: 'business', occupant_count: 3 },
        ] };
        vi.stubGlobal('fetch', vi.fn(async (u: string) => route(u, data, true, (x) => (x.includes('/api/v1/civic/parcels') ? feed : undefined))));
        render(<Model />);
        await screen.findByText(/779 checks/);
        fromViewer({ source: 'noesis-grid-viewer', type: 'ready', grid: 'genesis', commit: COMMIT, parcels: ['A-01-d1', 'B-01-d1'] });
        expect(await screen.findByRole('button', { name: /A-01-d1 · ready-built · for sale · 400/ })).toBeTruthy();
        expect(screen.getByRole('button', { name: /B-01-d1 · business · owned · 3 inside/ })).toBeTruthy();
        expect(screen.getByRole('button', { name: /A-01-d1 · ready-built · for sale · 400$/ })).toBeTruthy(); // nobody inside: no count
        expect(fetch).toHaveBeenCalledWith('https://api.example/api/v1/civic/parcels', { cache: 'no-store', credentials: 'include' }); // an inside route: with the pass
        vi.unstubAllEnvs();
    });

    it('ignores messages from another origin or another window', async () => {
        mockFetch(data);
        render(<GridStationModel />);
        await screen.findByText(/779 checks/);
        const ready = { source: 'noesis-grid-viewer', type: 'ready', grid: 'genesis', commit: COMMIT, parcels: ['A-01-d1'] };
        fromViewer(ready, 'https://evil.example');
        fromViewer(ready, window.location.origin, window);
        expect(screen.queryByRole('button', { name: /A-01-d1/ })).toBeNull();
        expect(screen.getByText('The 3D view is starting…')).toBeTruthy();
    });

    it('says so when the Grid is not published or the data is malformed, and shows nothing partial', async () => {
        mockFetch({}, false);
        render(<GridStationModel grid="nowhere" />);
        await screen.findByText('Grid nowhere has not been published yet.');
        cleanup();
        resetGridStationStores();
        mockFetch({ ...data, version: 2 });
        render(<GridStationModel />);
        await screen.findByText(/not in a format this map reads/);
        expect(screen.queryByText('business')).toBeNull();
    });
});

describe('GridStationModel — the outside in Bevy (D-V3-45)', () => {
    // a fake viz-rs module (jsdom has no WebGL2 and no /viz/ bundle); the real mount code runs
    async function withBevy() {
        // one fresh module registry, so the page and the fake share one orbital-bevy (another test resets modules)
        vi.resetModules();
        const { __testing } = await import('../orbital-bevy');
        const { default: Model } = await import('../GridStationModel');
        const fs = await import('node:fs');
        const path = await import('node:path');
        const genesis = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../../../viz-rs/fixtures/genesis.json'), 'utf8'));
        const calls: string[] = [];
        const cbs: { onReady(): void; onCrewPick(id: unknown): void; onFatal(why: string): void; onCrewReady(ok: unknown): void; onCrewGrid(name: unknown): void }[] = [];
        const mod = {
            default: async () => undefined,
            start: (_s: string, c: object) => { calls.push('start'); cbs.push(c as (typeof cbs)[number]); },
            set_crew_model: (j: string) => calls.push(`crew:${JSON.parse(j).parcels.length}`),
            crew_select: () => calls.push('crew.select'),
            crew_camera: (n: string) => calls.push(`camera:${n}`),
            crew_labels: (on: boolean) => calls.push(`labels:${on}`),
            crew_grid: (n: string) => calls.push(`grid:${n}`),
            crew_pan: (dx: number, dy: number) => calls.push(`pan:${dx},${dy}`),
            crew_close: () => calls.push('crew.close'),
            set_paused: (p: boolean) => calls.push(`paused:${p}`),
        };
        __testing.use({ module: async () => mod as never, webgl2: true });
        mockFetch(genesis);
        return { Model, genesis, calls, last: () => cbs[cbs.length - 1] };
    }

    it('draws the outside in Bevy once it has a frame, hides the viewer, and opens a clicked parcel in the viewer', async () => {
        const { Model, genesis, calls, last } = await withBevy();
        render(<Model />);
        await screen.findByText(/checks/);
        await waitFor(() => expect(calls).toContain('start'));
        expect(frame().style.visibility).toBe('visible'); // the viewer shows while Bevy starts
        const post = vi.spyOn(frame().contentWindow!, 'postMessage');
        act(() => last().onReady());
        await waitFor(() => expect(calls).toContain('crew:52'));
        expect(screen.getByTestId('grid-bevy').dataset.renderer).toBe('starting'); // not before the crew view drew
        act(() => last().onCrewReady(true));
        await waitFor(() => expect(screen.getByTestId('grid-bevy').dataset.renderer).toBe('bevy'));
        expect(frame().style.visibility).toBe('hidden');
        // regression: the viewer kept rendering behind Bevy; now its loop is paused
        expect(post).toHaveBeenLastCalledWith({ source: 'noesis-grid-map', type: 'pause', paused: true }, window.location.origin);
        post.mockClear();
        expect(screen.getByTestId('grid-renderer').textContent).toMatch(/by Bevy/);
        // D-V3-48: the first stop is the arrival dock (the Immigration Center)
        expect(calls).toContain('camera:dock');
        expect(screen.getByRole('button', { name: 'Arrival dock' }).getAttribute('aria-pressed')).toBe('true');
        // the viewer's camera presets, driving Bevy
        fireEvent.click(screen.getByRole('button', { name: 'With Earth' }));
        expect(calls.at(-1)).toBe('camera:earth');
        expect(screen.getByRole('button', { name: 'With Earth' }).getAttribute('aria-pressed')).toBe('true');
        expect(screen.getByRole('button', { name: 'Close to wing A' })).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Overview' , pressed: false }));
        expect(calls.at(-1)).toBe('camera:overview');
        // time is real time: no speed buttons (operator, 2026-11-28)
        for (const name of ['Real time', '60×', '600×']) expect(screen.queryByRole('button', { name })).toBeNull();
        // the viewer's label button, driving Bevy the same way
        expect(screen.getByRole('button', { name: 'Labels' }).getAttribute('aria-pressed')).toBe('true');
        fireEvent.click(screen.getByRole('button', { name: 'Labels' }));
        expect(calls.at(-1)).toBe('labels:false');
        expect(screen.getByRole('button', { name: 'Labels' }).getAttribute('aria-pressed')).toBe('false');
        fireEvent.click(screen.getByRole('button', { name: 'Labels' }));
        expect(calls.at(-1)).toBe('labels:true');
        // the Grid buttons: Moon and Mars are forming Grids, awaiting charter; Genesis is the overview again
        expect(screen.getByRole('button', { name: 'Genesis' }).getAttribute('aria-pressed')).toBe('true');
        expect(screen.queryByTestId('forming-grid')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Moon' }));
        expect(calls.at(-1)).toBe('grid:moon');
        expect(screen.getByRole('button', { name: 'Moon' }).getAttribute('aria-pressed')).toBe('true');
        expect(screen.getByTestId('forming-grid').textContent).toBe('Moon Grid — empty, awaiting charter. No Polis yet; nothing is built.');
        for (const name of ['Overview', 'Along the spine', 'With Earth']) {
            for (const b of screen.getAllByRole('button', { name })) expect(b.getAttribute('aria-pressed')).not.toBe('true'); // not at Genesis now
        }
        fireEvent.click(screen.getByRole('button', { name: 'Genesis' }));
        expect(calls.at(-1)).toBe('camera:overview');
        expect(screen.queryByTestId('forming-grid')).toBeNull();
        // a click on Mars in Bevy: empty space (no room), then the Grid; the page does not move the camera again
        const before = calls.length;
        act(() => { last().onCrewPick(null); last().onCrewGrid('mars'); });
        expect(calls.length).toBe(before);
        expect(screen.getByTestId('forming-grid').textContent).toBe('Mars Grid — empty, awaiting charter. No Polis yet; nothing is built.');
        expect(screen.getByRole('button', { name: 'Mars' }).getAttribute('aria-pressed')).toBe('true');
        act(() => last().onCrewGrid('venus')); // not a Grid: nothing changes
        expect(screen.getByRole('button', { name: 'Mars' }).getAttribute('aria-pressed')).toBe('true');
        expect(screen.queryByTestId('all-grids')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Genesis' }));

        fromViewer({ source: 'noesis-grid-viewer', type: 'ready', grid: 'genesis', commit: genesis.commit, parcels: ['A-01-d1'] });
        // a (re)loaded viewer is told again to pause
        expect(post).toHaveBeenLastCalledWith({ source: 'noesis-grid-map', type: 'pause', paused: true }, window.location.origin);
        post.mockClear();
        act(() => last().onCrewPick('A-02-d1')); // no room there: nothing opens
        expect(post).not.toHaveBeenCalled();
        await screen.findByText(/A-02-d1: no room built here yet/);
        act(() => last().onCrewPick('A-01-d1'));
        expect(post).toHaveBeenCalledWith({ source: 'noesis-grid-map', type: 'enter', parcel: 'A-01-d1' }, window.location.origin);
        // the viewer opens the room: it shows, Bevy hides and stops drawing
        fromViewer({ source: 'noesis-grid-viewer', type: 'state', grid: 'genesis', commit: genesis.commit, inside: 'A-01-d1' });
        await waitFor(() => expect(frame().style.visibility).toBe('visible'));
        expect(calls.at(-1)).toBe('paused:true');
        expect(post).toHaveBeenLastCalledWith({ source: 'noesis-grid-map', type: 'pause', paused: false }, window.location.origin);
        expect(screen.queryByText(/opening its room/)).toBeNull();
        fromViewer({ source: 'noesis-grid-viewer', type: 'state', grid: 'genesis', commit: genesis.commit, inside: null });
        await waitFor(() => expect(frame().style.visibility).toBe('hidden'));
        cleanup();
        expect(calls.slice(-2)).toEqual(['crew.close', 'paused:true']);
    });

    it('the map arrows (buttons and arrow keys) pan whichever renderer draws, and only the map (P-MAPCTL-03)', async () => {
        const { Model, genesis, calls, last } = await withBevy();
        render(<Model />);
        await screen.findByText(/checks/);
        await waitFor(() => expect(calls).toContain('start'));
        act(() => last().onReady());
        act(() => last().onCrewReady(true));
        await waitFor(() => expect(screen.getByTestId('grid-bevy').dataset.renderer).toBe('bevy'));
        const pans = () => calls.filter((c) => c.startsWith('pan:'));
        // the four buttons: one step each, the world following the drag (← drags right, ↑ drags down)
        for (const [d, want] of [['left', 'pan:40,0'], ['right', 'pan:-40,0'], ['up', 'pan:0,40'], ['down', 'pan:0,-40']] as const) {
            const b = screen.getByRole('button', { name: `Move the map ${d}` });
            fireEvent.pointerDown(b, { button: 0, pointerId: 1 });
            fireEvent.pointerUp(b, { button: 0, pointerId: 1 });
            expect(pans().at(-1)).toBe(want);
        }
        expect(pans()).toHaveLength(4);
        // Enter or Space on a focused button (a click with no pointer) is one step
        fireEvent.click(screen.getByRole('button', { name: 'Move the map left' }), { detail: 0 });
        expect(pans()).toHaveLength(5);
        // the arrow keys, anywhere on the page; the page does not scroll
        const ev = new KeyboardEvent('keydown', { key: 'ArrowUp', cancelable: true, bubbles: true });
        act(() => { window.dispatchEvent(ev); window.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowUp' })); });
        expect(ev.defaultPrevented).toBe(true);
        expect(pans().at(-1)).toBe('pan:0,40');
        // not while typing, not with a modifier, not another key
        const input = document.createElement('input');
        document.body.appendChild(input);
        act(() => {
            input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', metaKey: true }));
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
        });
        input.remove();
        expect(pans()).toHaveLength(6);
        // a room open in the viewer: no arrows
        fromViewer({ source: 'noesis-grid-viewer', type: 'ready', grid: 'genesis', commit: genesis.commit, parcels: ['A-01-d1'] });
        fromViewer({ source: 'noesis-grid-viewer', type: 'state', grid: 'genesis', commit: genesis.commit, inside: 'A-01-d1' });
        await waitFor(() => expect(screen.queryByTestId('map-pan')).toBeNull());
        fromViewer({ source: 'noesis-grid-viewer', type: 'state', grid: 'genesis', commit: genesis.commit, inside: null });
        await screen.findByTestId('map-pan');
        // Bevy stops: the same arrows drive the crew viewer's own pan (three.js, same origin)
        const info = vi.spyOn(console, 'info').mockImplementation(() => {});
        act(() => last().onFatal('panicked'));
        await waitFor(() => expect(screen.getByTestId('grid-bevy').dataset.renderer).toBe('three'));
        info.mockRestore();
        const panBy = vi.fn();
        (frame().contentWindow as unknown as { __gridScene: unknown }).__gridScene = { controls: { panBy } };
        const n = pans().length;
        const right = screen.getByRole('button', { name: 'Move the map right' });
        fireEvent.pointerDown(right, { button: 0, pointerId: 2 });
        fireEvent.pointerUp(right, { button: 0, pointerId: 2 });
        act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' })); window.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowDown' })); });
        expect(panBy.mock.calls).toEqual([[-40, 0], [0, -40]]);
        expect(pans()).toHaveLength(n); // Bevy is not told
        expect(screen.getByTestId('map-controls').textContent).toMatch(/Arrows/);
    });

    it('keeps the three.js viewer when Bevy stops', async () => {
        const { Model, calls, last } = await withBevy();
        render(<Model />);
        await screen.findByText(/checks/);
        await waitFor(() => expect(calls).toContain('start'));
        act(() => last().onReady());
        act(() => last().onCrewReady(true));
        await waitFor(() => expect(frame().style.visibility).toBe('hidden'));
        const post = vi.spyOn(frame().contentWindow!, 'postMessage');
        const info = vi.spyOn(console, 'info').mockImplementation(() => {});
        act(() => last().onFatal('panicked'));
        // the fallback says why, once
        expect(info).toHaveBeenCalledTimes(1);
        expect(info).toHaveBeenCalledWith('[grid-station] three.js fallback: the Bevy app stopped (panicked)');
        info.mockRestore();
        expect(post).toHaveBeenLastCalledWith({ source: 'noesis-grid-map', type: 'pause', paused: false }, window.location.origin);
        await waitFor(() => expect(frame().style.visibility).toBe('visible'));
        expect(screen.getByTestId('grid-bevy').dataset.renderer).toBe('three');
        expect(screen.getByTestId('grid-renderer').textContent).toMatch(/three\.js/);
        // the viewer does not draw Moon or Mars: no Grid buttons, a link to all Grids instead
        for (const name of ['Genesis', 'Moon', 'Mars']) expect(screen.queryByRole('button', { name })).toBeNull();
        expect(screen.getByRole('link', { name: 'All Grids →' }).getAttribute('href')).toBe('/worldmap/portal');
    });

    it('regression: leaving while Bevy loads and coming back still draws in Bevy (a superseded or abandoned mount is not a failure)', async () => {
        const { Model, calls, last } = await withBevy();
        const first = render(<Model />);
        await screen.findByText(/checks/);
        await waitFor(() => expect(calls.filter((c) => c === 'start')).toHaveLength(1));
        first.unmount(); // e.g. the ring view link, while the WASM loads
        render(<Model />);
        await waitFor(() => expect(calls.filter((c) => c === 'start')).toHaveLength(2));
        act(() => last().onReady());
        await waitFor(() => expect(calls).toContain('crew:52'));
        act(() => last().onCrewReady(true));
        await waitFor(() => expect(screen.getByTestId('grid-bevy').dataset.renderer).toBe('bevy'));
    });
});

