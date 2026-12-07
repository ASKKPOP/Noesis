/** /system/grid — Status & clock: overview, regions, clock (H3) and visibility (H5) switches. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { AS_OF, expectSessionOnly, installGrid, list, pending, renderPage } from '@/test/system-grid';

const me = vi.hoisted(() => ({ current: null as null | { tier: number } }));
vi.mock('@/components/system/SystemShell', async (orig) => ({ ...(await orig<object>()), useSystemUser: () => me.current }));
vi.mock('next/navigation', () => ({ usePathname: () => '/system/grid', useRouter: () => ({ push: vi.fn() }) }));

import GridStatusPage from './page';

const OVERVIEW = {
    grid: { name: 'genesis', tick: 4321, epoch: 7, paused: false, uptime_s: 3700 },
    counts: { nous: 3, humans: 12, citizens: 9, open_registrations: 2, open_inspections: 0, open_tickets: 1, laws: 4, open_bills: null },
    as_of_ms: AS_OF,
};
const REGIONS = [{ id: 'r1', name: 'Agora', description: 'the square', region_type: 'civic', capacity: 10, nous_count: 3 }];
const GRIDS = { grids: [{ grid_id: 'genesis', name: 'Genesis', visibility: 'public' }] };

function grid(overrides: Record<string, unknown> = {}) {
    return installGrid({
        '/api/v1/grid-manager/overview': { status: 200, body: OVERVIEW },
        '/api/v1/grid-manager/regions': list(REGIONS),
        '/api/v1/portal/grids': { status: 200, body: GRIDS },
        '/api/v1/operator/clock/pause': { status: 200, body: { ok: true, paused: true } },
        '/api/v1/operator/grid/visibility': { status: 200, body: { ok: true, grid_id: 'genesis', visibility: 'private', changed: true } },
        ...overrides,
    });
}

afterEach(() => { vi.unstubAllGlobals(); me.current = null; });

describe('Status & clock', () => {
    it('says it is reading while the Grid has not answered', () => {
        installGrid({ '/api/v1/grid-manager/overview': pending });
        renderPage(<GridStatusPage />);
        expect(screen.getByText('Reading the Grid…')).toBeTruthy();
    });

    it('offers a retry when the Grid refuses', async () => {
        const calls = grid({ '/api/v1/grid-manager/overview': { status: 500, body: { error: 'boom' } } });
        renderPage(<GridStatusPage />);
        expect(await screen.findByText('Could not read this from the Grid')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
        await waitFor(() => expect(calls.filter((c) => c.path.startsWith('/api/v1/grid-manager/overview')).length).toBe(2));
    });

    it('shows the clock, the counts (— for a store not wired), the regions and the as-of time', async () => {
        const calls = grid();
        me.current = { tier: 1 };
        renderPage(<GridStatusPage />);
        expect(await screen.findByText('4,321')).toBeTruthy();
        expect(screen.getByText('Running')).toBeTruthy();
        expect(screen.getByText('1 h 1 min')).toBeTruthy();
        expect(screen.getByText('— bills open')).toBeTruthy();
        expect(await screen.findByText('Agora')).toBeTruthy();
        expect(screen.getByTestId('as-of').textContent).toMatch(/^As of /);
        expect(await screen.findByText('Public')).toBeTruthy();
        expectSessionOnly(calls);
    });

    it('shows no switch to an H2', async () => {
        grid();
        me.current = { tier: 2 };
        renderPage(<GridStatusPage />);
        await screen.findByText('Public');
        expect(screen.queryByRole('button', { name: /clock/ })).toBeNull();
        expect(screen.queryByRole('button', { name: /Make it/ })).toBeNull();
    });

    it('lets an H3 pause the clock after confirming, and posts to the pause route only', async () => {
        const calls = grid();
        me.current = { tier: 3 };
        renderPage(<GridStatusPage />);
        fireEvent.click(await screen.findByRole('button', { name: 'Pause the clock' }));
        const dialog = screen.getByRole('dialog', { name: 'Pause the clock?' });
        expect(calls.some((c) => c.method === 'POST')).toBe(false);
        fireEvent.click(within(dialog).getByRole('button', { name: 'Pause' }));
        await waitFor(() => expect(calls.filter((c) => c.method === 'POST').map((c) => c.path)).toEqual(['/api/v1/operator/clock/pause']));
        expect(screen.queryByRole('dialog')).toBeNull();
        expectSessionOnly(calls);
        expect(screen.queryByRole('button', { name: /Make it/ })).toBeNull();
    });

    it('offers Resume when the clock is paused, and Cancel sends nothing', async () => {
        const calls = grid({ '/api/v1/grid-manager/overview': { status: 200, body: { ...OVERVIEW, grid: { ...OVERVIEW.grid, paused: true } } } });
        me.current = { tier: 4 };
        renderPage(<GridStatusPage />);
        fireEvent.click(await screen.findByRole('button', { name: 'Resume the clock' }));
        fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(calls.some((c) => c.method === 'POST')).toBe(false);
    });

    it('lets only an H5 change the visibility, posting {visibility: private}', async () => {
        const calls = grid();
        me.current = { tier: 5 };
        renderPage(<GridStatusPage />);
        fireEvent.click(await screen.findByRole('button', { name: 'Make it private' }));
        fireEvent.click(within(screen.getByRole('dialog', { name: 'Make the Grid private?' })).getByRole('button', { name: 'Make it private' }));
        await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.path).toBe('/api/v1/operator/grid/visibility'));
        expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ visibility: 'private' });
        expectSessionOnly(calls);
    });
});
