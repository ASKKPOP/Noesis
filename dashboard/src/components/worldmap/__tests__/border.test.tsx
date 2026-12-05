/**
 * D-V3-48 Task E2 — the map's first stop: the Immigration Center panel, and the inside opening only past
 * the border (P-IMMMAP-01). Both worlds: the crew's split publish (`genesis.json` holds only the open
 * Immigration Center, `genesis.inside.json` the rest, served only with a pass) and a one-file publish from
 * before the split (no inside file: 404). Review Focus 1: a pass that ends mid-visit returns the person to
 * the Center panel, never a blank view.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetGridStationStores } from '@/lib/stores/grid-station-store';
import GridStationModel from '../GridStationModel';

const COMMIT = 'c63378a2fc569e027925b75635486247ec24c795';
const PARCELS = [
    { id: 'A-01-d1', address: { wing: 'A', section: 1, deck: 1 }, zone: 'residential', offer: 'ready_built' },
    { id: 'B-01-d1', address: { wing: 'B', section: 1, deck: 1 }, zone: 'business' },
];
const WINGS = [{ id: 'A', zone: 'residential' }, { id: 'B', zone: 'business' }];
const ALL_INTERIORS = [{ parcel: 'immigration', items: [{}] }, { parcel: 'A-01-d1', items: [{}] }, { parcel: 'B-01-d1', items: [{}, {}] }];
const head = { version: 1, grid: 'genesis', commit: COMMIT, publishedAt: '2026-11-29T20:00:00.000Z' };
/** The split publish (crew PR 28): the open file keeps only the Immigration Center's interior. */
const OPEN = { ...head, model: { wings: WINGS, parcels: PARCELS, interiors: [ALL_INTERIORS[0]] }, checker: { total: 812, failed: 0 } };
const INSIDE = { ...head, model: { interiors: ALL_INTERIORS.slice(1) } };
/** A one-file publish from before the split. */
const ONE_FILE = { ...OPEN, model: { ...OPEN.model, interiors: ALL_INTERIORS } };
const INFO = {
    grid: 'Genesis', polis: 'Genesis Polis', description: 'The first Grid.', visibility: 'public',
    laws: [{ title: 'Land Act' }], zones: [{ zone_id: 'z1', label: 'Residential', kind: 'home' }],
    land: { parcels: 52, owned: 3, built: 40, for_sale: 9 }, nous_count: 7, unavailable: [],
};

type Answer = { status: number; body?: unknown };
type World = { open: unknown; inside: Answer; check: Answer; admit: Answer; search?: Answer; feed?: Answer };

function serve(w: World) {
    const calls: { url: string; init?: RequestInit }[] = [];
    const reply = (a: Answer) => ({ ok: a.status >= 200 && a.status < 300, status: a.status, json: async () => a.body ?? null });
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, init });
        if (url.endsWith('/grids/data/genesis.json')) return reply({ status: 200, body: w.open });
        if (url.endsWith('/grids/data/genesis.inside.json')) return reply(w.inside);
        if (url.includes('/api/v1/immigration/pass/check')) return reply(w.check);
        if (url.includes('/api/v1/immigration/admit')) return reply(w.admit);
        if (url.includes('/api/v1/immigration/info')) return reply({ status: 200, body: INFO });
        if (url.includes('/api/v1/immigration/search')) return reply(w.search ?? { status: 503 });
        if (url.includes('/api/v1/civic/parcels')) return reply(w.feed ?? { status: 404 });
        return reply({ status: 404 });
    }));
    return calls;
}

const frame = () => screen.getByTestId('grid-frame') as HTMLIFrameElement;
const panel = () => screen.getByTestId('border-panel');
const ready = (parcels: string[]) => act(() => {
    window.dispatchEvent(new MessageEvent('message', {
        data: { source: 'noesis-grid-viewer', type: 'ready', grid: 'genesis', commit: COMMIT, parcels },
        origin: window.location.origin,
        source: frame().contentWindow,
    }));
});
const roomButton = (id: string) => screen.queryByRole('option', { name: new RegExp(`^${id} ·`) });
const VISITOR = (ms: number): Answer => ({ status: 200, body: { status: 'visitor', expires_at: Date.now() + ms } });

afterEach(() => {
    cleanup();
    resetGridStationStores();
    vi.unstubAllGlobals();
});

describe('the Immigration Center is the first stop', () => {
    it('opens at the Center: info wall, search, "Show your DID"; no room, no inside file asked for', async () => {
        const calls = serve({ open: OPEN, inside: { status: 401 }, check: { status: 401 }, admit: { status: 401 } });
        render(<GridStationModel />);
        await screen.findByTestId('wings');
        expect(panel().dataset.border).toBe('center');
        expect(await within(panel()).findByText('Genesis Polis')).toBeTruthy();
        expect(within(panel()).getByText('Land Act')).toBeTruthy();
        expect(within(panel()).getByText('52 parcels · 40 built · 9 for sale')).toBeTruthy();
        expect(within(panel()).getByRole('button', { name: 'Show your DID' })).toBeTruthy();
        expect(within(panel()).getByText('Rooms open once you have passed the border.')).toBeTruthy();
        // the viewer lists every room it has; the map opens none of them
        ready(['immigration', 'A-01-d1', 'B-01-d1']);
        expect(roomButton('A-01-d1')).toBeNull();
        expect(screen.queryByText('Look inside')).toBeNull();
        expect(screen.getAllByText('—')).toHaveLength(2); // built counts wait for the border
        expect(calls.some((c) => c.url.includes('.inside.json'))).toBe(false);
        // the first stop is the arrival dock
        expect(screen.queryByRole('button', { name: 'Arrival dock' })).toBeNull(); // camera buttons are Bevy's; three.js here
    });

    it('search terminal: shows what the Center found, or that nothing was', async () => {
        const calls = serve({ open: OPEN, inside: { status: 401 }, check: { status: 401 }, admit: { status: 401 }, search: { status: 200, body: { q: 'land', laws: [{ title: 'Land Act' }], zones: [], nous: [{ name: 'Sophia' }], unavailable: [] } } });
        render(<GridStationModel />);
        const box = await screen.findByRole('searchbox');
        fireEvent.change(box, { target: { value: 'land' } });
        fireEvent.submit(box.closest('form')!);
        const hits = await screen.findByTestId('border-search');
        expect(hits.textContent).toContain('Land Act');
        expect(hits.textContent).toContain('Sophia');
        expect(calls.some((c) => c.url.endsWith('/api/v1/immigration/search?q=land'))).toBe(true);
    });
});

describe('Show your DID → the inside opens (split publish)', () => {
    it('visitor: the pass time is shown, the inside file is read, its rooms listed, the viewer reloaded', async () => {
        const calls = serve({ open: OPEN, inside: { status: 200, body: INSIDE }, check: { status: 401 }, admit: VISITOR(3_600_000) });
        render(<GridStationModel />);
        await screen.findByTestId('wings');
        const before = frame();
        fireEvent.click(await within(panel()).findByRole('button', { name: 'Show your DID' }));
        expect((await screen.findByTestId('border-status')).textContent).toMatch(/^Welcome, visitor — your pass lasts until /);
        const admit = calls.find((c) => c.url.endsWith('/api/v1/immigration/admit'))!;
        expect(admit.init?.method).toBe('POST');
        expect(admit.init?.credentials).toBe('include');
        expect(JSON.parse(String(admit.init?.body))).toEqual({ proof: { kind: 'portal_session' } });
        await waitFor(() => expect(frame()).not.toBe(before)); // reloaded: it now reads the inside file itself
        ready(['immigration', 'A-01-d1', 'B-01-d1']);
        expect(await screen.findByRole('option', { name: /^A-01-d1 · ready-built/ })).toBeTruthy();
        expect(roomButton('B-01-d1')).toBeTruthy();
        // the wing summary counts the rooms from the inside file
        await waitFor(() => expect(screen.queryAllByText('—')).toHaveLength(0));
        expect(calls.find((c) => c.url.endsWith('.inside.json'))?.init?.credentials).toBe('same-origin');
        expect(within(panel()).queryByRole('button', { name: 'Show your DID' })).toBeNull();
        expect(within(panel()).getByRole('link', { name: 'Apply to join Genesis' }).getAttribute('href')).toBe('/apply/genesis');
    });

    it('citizen: "Citizen — welcome home"', async () => {
        serve({ open: OPEN, inside: { status: 200, body: INSIDE }, check: { status: 401 }, admit: { status: 200, body: { status: 'citizen' } } });
        render(<GridStationModel />);
        fireEvent.click(await within(await screen.findByTestId('border-panel')).findByRole('button', { name: 'Show your DID' }));
        expect((await screen.findByTestId('border-status')).textContent).toBe('Citizen — welcome home');
    });

    it('a pass already held (pass/check 204 on arrival) opens the inside without asking again', async () => {
        const calls = serve({ open: OPEN, inside: { status: 200, body: INSIDE }, check: { status: 204 }, admit: { status: 500 } });
        render(<GridStationModel />);
        expect((await screen.findByTestId('border-status')).textContent).toBe('Welcome, visitor — you hold a pass for this Grid.');
        ready(['immigration', 'A-01-d1']);
        expect(await screen.findByRole('option', { name: /^A-01-d1 ·/ })).toBeTruthy();
        expect(calls.some((c) => c.url.includes('/admit'))).toBe(false);
    });

    it('an inside file of another build is not joined: the rooms note says so; nothing half-matched', async () => {
        serve({ open: OPEN, inside: { status: 200, body: { ...INSIDE, commit: 'f'.repeat(40) } }, check: { status: 204 }, admit: { status: 500 } });
        render(<GridStationModel />);
        expect(await within(await screen.findByTestId('border-panel')).findByText('The rooms could not be loaded just now.')).toBeTruthy();
        expect(screen.getAllByText('0')).toHaveLength(2); // nothing from the other build is counted
    });
});

describe('refusals, in plain words', () => {
    it('no Portal session: sign in first', async () => {
        serve({ open: OPEN, inside: { status: 401 }, check: { status: 401 }, admit: { status: 401, body: { error: 'portal_session_required' } } });
        render(<GridStationModel />);
        fireEvent.click(await within(await screen.findByTestId('border-panel')).findByRole('button', { name: 'Show your DID' }));
        expect((await screen.findByTestId('border-status')).textContent).toMatch(/^Sign in at the Portal first/);
        expect(screen.getByRole('link', { name: 'Sign in at the Portal' }).getAttribute('href')).toBe('/portal/auth');
    });

    it('frozen or exiled: never which sanction, nor that there is one', async () => {
        for (const [status, reason] of [[409, 'frozen'], [403, 'exiled']] as const) {
            serve({ open: OPEN, inside: { status: 401 }, check: { status: 401 }, admit: { status, body: { status: 'refused', reason } } });
            render(<GridStationModel />);
            fireEvent.click(await within(await screen.findByTestId('border-panel')).findByRole('button', { name: 'Show your DID' }));
            const text = (await screen.findByTestId('border-status')).textContent ?? '';
            expect(text).toBe('This DID cannot enter Genesis at this time.');
            expect(text).not.toMatch(/froz|exil|sanction|police/i);
            expect(screen.getByTestId('border-panel').dataset.border).toBe('refused');
            expect(within(screen.getByTestId('border-panel')).getByRole('button', { name: 'Show your DID' })).toBeTruthy(); // may try again
            cleanup();
            resetGridStationStores();
        }
    });

    it('a 200 that is not the border\'s answer is not a pass (fail-closed)', async () => {
        serve({ open: OPEN, inside: { status: 200, body: INSIDE }, check: { status: 401 }, admit: { status: 200, body: { status: 'visitor' } } });
        render(<GridStationModel />);
        fireEvent.click(await within(await screen.findByTestId('border-panel')).findByRole('button', { name: 'Show your DID' }));
        expect((await screen.findByTestId('border-status')).textContent).toMatch(/^The border could not be reached/);
        ready(['A-01-d1']);
        expect(roomButton('A-01-d1')).toBeNull();
    });
});

describe('Review Focus 1: a pass that ends mid-visit → back to the Center panel, never a blank view', () => {
    it('the pass time runs out', async () => {
        const calls = serve({ open: OPEN, inside: { status: 200, body: INSIDE }, check: { status: 401 }, admit: VISITOR(400) });
        render(<GridStationModel />);
        fireEvent.click(await within(await screen.findByTestId('border-panel')).findByRole('button', { name: 'Show your DID' }));
        await screen.findByText(/^Welcome, visitor/);
        ready(['immigration', 'A-01-d1']);
        expect(await screen.findByRole('option', { name: /^A-01-d1 ·/ })).toBeTruthy();
        const inFrame = frame();
        // …the pass ends
        await waitFor(() => expect(screen.getByTestId('border-panel').dataset.border).toBe('center'), { timeout: 3000 });
        expect(screen.getByTestId('border-status').textContent).toBe('Your pass has ended. Show your DID again to go inside.');
        expect(within(panel()).getByRole('button', { name: 'Show your DID' })).toBeTruthy();
        expect(roomButton('A-01-d1')).toBeNull();
        // not blank: the summary, the panel and a (reloaded) view of the station are all there
        expect(screen.getAllByText('812 · 0 failed').length).toBeGreaterThan(0);
        expect(frame()).not.toBe(inFrame);
        expect(frame().getAttribute('src')).toBe('/grids/?grid=genesis&embed=1');
        expect(screen.getAllByText('—')).toHaveLength(2);
        expect(calls.filter((c) => c.url.endsWith('.inside.json'))).toHaveLength(1);
    });

    it('the minute re-check says the pass is gone (revoked, frozen since)', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
            const w: World = { open: OPEN, inside: { status: 200, body: INSIDE }, check: { status: 204 }, admit: { status: 500 } };
            serve(w);
            render(<GridStationModel />);
            await screen.findByText('Welcome, visitor — you hold a pass for this Grid.');
            w.check = { status: 401 };
            await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
            await waitFor(() => expect(panel().dataset.border).toBe('center'));
            expect(screen.getByTestId('border-status').textContent).toBe('Your pass has ended. Show your DID again to go inside.');
        } finally {
            vi.useRealTimers();
        }
    });

    it('the web server refuses the inside file (401): back to the Center', async () => {
        serve({ open: OPEN, inside: { status: 401 }, check: { status: 204 }, admit: { status: 500 } });
        render(<GridStationModel />);
        await waitFor(() => expect(screen.getByTestId('border-panel').dataset.border).toBe('center'));
        await waitFor(() => expect(screen.getByTestId('border-status').textContent).toBe('Your pass has ended. Show your DID again to go inside.'));
        ready(['A-01-d1']);
        expect(roomButton('A-01-d1')).toBeNull();
    });
});

describe('the parcel registry feed is an inside route', () => {
    it('not read before the border; read with the pass after; its 401 sends the person back to the Center', async () => {
        vi.stubEnv('NEXT_PUBLIC_GRID_ORIGIN', 'https://api.example');
        vi.resetModules();
        try {
            const { default: Model } = await import('../GridStationModel');
            const { resetGridStationStores: reset } = await import('@/lib/stores/grid-station-store');
            const calls = serve({ open: OPEN, inside: { status: 200, body: INSIDE }, check: { status: 401 }, admit: VISITOR(3_600_000), feed: { status: 401, body: { error: 'immigration_required', border: '/api/v1/immigration/admit' } } });
            const feedCalls = () => calls.filter((c) => c.url === 'https://api.example/api/v1/civic/parcels');
            render(<Model />);
            await screen.findByTestId('wings');
            await screen.findByText(/Prices, owners and who is inside are shown past the border\./);
            expect(feedCalls()).toHaveLength(0);
            // the feed answers 401 (enforce mode, the pass refused since)
            fireEvent.click(within(screen.getByTestId('border-panel')).getByRole('button', { name: 'Show your DID' }));
            await waitFor(() => expect(feedCalls()).toHaveLength(1));
            expect(feedCalls()[0].init?.credentials).toBe('include');
            await waitFor(() => expect(screen.getByTestId('border-panel').dataset.border).toBe('center'));
            expect(screen.getByTestId('border-status').textContent).toBe('Your pass has ended. Show your DID again to go inside.');
            cleanup();
            reset();
        } finally {
            vi.unstubAllEnvs();
        }
    });
});

describe('a one-file publish (before the split): as today, past the border', () => {
    it('no inside file (404): the rooms come from genesis.json once the border lets the person in', async () => {
        serve({ open: ONE_FILE, inside: { status: 404 }, check: { status: 401 }, admit: VISITOR(3_600_000) });
        render(<GridStationModel />);
        await screen.findByTestId('wings');
        ready(['immigration', 'A-01-d1', 'B-01-d1']);
        expect(roomButton('A-01-d1')).toBeNull(); // even though genesis.json holds it: not before the border
        fireEvent.click(within(panel()).getByRole('button', { name: 'Show your DID' }));
        await screen.findByText(/^Welcome, visitor/);
        ready(['immigration', 'A-01-d1', 'B-01-d1']);
        expect(await screen.findByRole('option', { name: /^B-01-d1 · business/ })).toBeTruthy();
        expect(screen.queryByText('The rooms could not be loaded just now.')).toBeNull();
        await waitFor(() => expect(screen.getAllByText('1')).toHaveLength(4)); // wings A and B: 1 parcel, 1 built each
    });
});
