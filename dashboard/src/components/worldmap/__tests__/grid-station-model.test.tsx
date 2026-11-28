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

function mockFetch(body: unknown, ok = true) {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok, status: ok ? 200 : 404, json: async () => body })));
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
        expect(screen.getByText('0 · 1 sold empty')).toBeTruthy(); // wing D: nothing built, one parcel sold empty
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
            { id: 'genesis:residential:0001', crew_parcel: 'A-01-d1', status: 'available', price_wei: 400, zone_kind: 'home' },
            { id: 'genesis:business:0001', crew_parcel: 'B-01-d1', status: 'owned', price_wei: 900, zone_kind: 'business' },
        ] };
        vi.stubGlobal('fetch', vi.fn(async (u: string) => ({ ok: true, status: 200, json: async () => (u.includes('/api/v1/civic/parcels') ? feed : data) })));
        render(<Model />);
        await screen.findByText(/779 checks/);
        fromViewer({ source: 'noesis-grid-viewer', type: 'ready', grid: 'genesis', commit: COMMIT, parcels: ['A-01-d1', 'B-01-d1'] });
        expect(await screen.findByRole('button', { name: /A-01-d1 · ready-built · for sale · 400/ })).toBeTruthy();
        expect(screen.getByRole('button', { name: /B-01-d1 · business · owned/ })).toBeTruthy();
        expect(fetch).toHaveBeenCalledWith('https://api.example/api/v1/civic/parcels', { cache: 'no-store' });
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
