/** /system/grid/nous — the Nous list: paging, search, URL ?q sync (P-SYSGRID-05), empty, not kept, refused. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { AS_OF, expectSessionOnly, installGrid, list, pending, renderPage } from '@/test/system-grid';

const search = { current: '' };
vi.mock('next/navigation', () => ({
    usePathname: () => '/system/grid/nous',
    useRouter: () => ({ push: vi.fn() }),
    useSearchParams: () => new URLSearchParams(search.current),
}));

import GridNousPage from './page';

const nous = (i: number) => ({
    did: `did:noesis:nous:n${i}`, name: `Nous ${i}`, region: 'agora', status: i === 2 ? 'exiled' : 'active', lifecycle_phase: 'adult',
    reputation: 0.5, balance_wei: 1000 * i, spawned_at_tick: i, last_active_tick: 100 + i, deleted_at_tick: null,
    human_owner: null, quarantined: i === 1, hidden: false,
});

beforeEach(() => { search.current = ''; });
afterEach(() => vi.unstubAllGlobals());

describe('Nous', () => {
    it('reads while waiting', () => {
        installGrid({ '/api/v1/grid-manager/nous': pending });
        renderPage(<GridNousPage />);
        expect(screen.getByText('Reading the Grid…')).toBeTruthy();
    });

    it('lists each Nous with a link to its page, its status and the as-of time', async () => {
        const calls = installGrid({ '/api/v1/grid-manager/nous': list([nous(1), nous(2)]) });
        renderPage(<GridNousPage />);
        const link = await screen.findByRole('link', { name: 'Nous 1' });
        expect(link.getAttribute('href')).toBe('/system/grid/nous/did%3Anoesis%3Anous%3An1');
        expect(screen.getByText('exiled').getAttribute('data-tone')).toBe('bad');
        expect(screen.getByText('quarantined')).toBeTruthy();
        expect(screen.getByText('2,000 wei')).toBeTruthy();
        expect(screen.getByTestId('as-of')).toBeTruthy();
        expect(calls[0].path).toBe('/api/v1/grid-manager/nous?limit=50&offset=0');
        expectSessionOnly(calls);
    });

    it('sends the search as q and starts at the top', async () => {
        const calls = installGrid({ '/api/v1/grid-manager/nous': list([]) });
        renderPage(<GridNousPage />);
        await screen.findByText('No Nous yet');
        fireEvent.change(screen.getByLabelText('Search by name, ID, region or status'), { target: { value: '  soph ' } });
        fireEvent.click(screen.getByRole('button', { name: 'Search' }));
        await waitFor(() => expect(calls.at(-1)?.path).toBe('/api/v1/grid-manager/nous?limit=50&offset=0&q=soph'));
        expect(await screen.findByText('No Nous match “soph”')).toBeTruthy();
    });

    it('pages on the Grid: next asks for offset 50', async () => {
        const items = Array.from({ length: 50 }, (_, i) => nous(i + 10));
        const calls = installGrid({ '/api/v1/grid-manager/nous': { status: 200, body: { items, total: 120, as_of_ms: AS_OF } } });
        renderPage(<GridNousPage />);
        const pager = await screen.findByRole('navigation', { name: 'Pages' });
        expect(within(pager).getByText('1–50 of 120')).toBeTruthy();
        fireEvent.click(within(pager).getByRole('button', { name: 'Next page' }));
        await waitFor(() => expect(calls.at(-1)?.path).toBe('/api/v1/grid-manager/nous?limit=50&offset=50'));
    });

    it('says so when this Grid keeps no Nous registry', async () => {
        installGrid({ '/api/v1/grid-manager/nous': list([], { available: false }) });
        renderPage(<GridNousPage />);
        expect(await screen.findByText('This Grid does not keep Nous here')).toBeTruthy();
    });

    it('explains a refusal', async () => {
        installGrid({ '/api/v1/grid-manager/nous': { status: 403, body: { error: 'system_user_required' } } });
        renderPage(<GridNousPage />);
        expect(await screen.findByText('Your account may not read this.')).toBeTruthy();
    });

    it('reads ?q from the URL on initial load and prefills the search box (B1 / P-SYSGRID-05)', async () => {
        search.current = 'q=did%3Anoesis%3Ahermes';
        const calls = installGrid({ '/api/v1/grid-manager/nous': list([nous(1)]) });
        renderPage(<GridNousPage />);
        await screen.findByRole('link', { name: 'Nous 1' });
        expect(calls[0].path).toBe('/api/v1/grid-manager/nous?limit=50&offset=0&q=did%3Anoesis%3Ahermes');
        expect((screen.getByLabelText('Search by name, ID, region or status') as HTMLInputElement).value).toBe('did:noesis:hermes');
    });

    it('updates search, input text, and resets offset when URL ?q changes while mounted', async () => {
        search.current = 'q=did%3Anoesis%3Ahermes';
        const items = Array.from({ length: 50 }, (_, i) => nous(i + 10));
        const calls = installGrid({ '/api/v1/grid-manager/nous': { status: 200, body: { items, total: 120, as_of_ms: AS_OF } } });
        const { rerender } = renderPage(<GridNousPage />);
        const pager = await screen.findByRole('navigation', { name: 'Pages' });
        fireEvent.click(within(pager).getByRole('button', { name: 'Next page' }));
        await waitFor(() => expect(calls.at(-1)?.path).toBe('/api/v1/grid-manager/nous?limit=50&offset=50&q=did%3Anoesis%3Ahermes'));

        // Top-bar navigation changes ?q to another DID while staying on /system/grid/nous
        search.current = 'q=did%3Anoesis%3Asophia';
        rerender(<GridNousPage />);
        await waitFor(() => expect(calls.at(-1)?.path).toBe('/api/v1/grid-manager/nous?limit=50&offset=0&q=did%3Anoesis%3Asophia'));
        expect((screen.getByLabelText('Search by name, ID, region or status') as HTMLInputElement).value).toBe('did:noesis:sophia');
    });

    it('keeps a manual search when URL ?q stays unchanged', async () => {
        search.current = 'q=did%3Anoesis%3Ahermes';
        const calls = installGrid({ '/api/v1/grid-manager/nous': list([]) });
        renderPage(<GridNousPage />);
        await screen.findByText('No Nous match “did:noesis:hermes”');
        fireEvent.change(screen.getByLabelText('Search by name, ID, region or status'), { target: { value: 'themis' } });
        fireEvent.click(screen.getByRole('button', { name: 'Search' }));
        await waitFor(() => expect(calls.at(-1)?.path).toBe('/api/v1/grid-manager/nous?limit=50&offset=0&q=themis'));
        expect(await screen.findByText('No Nous match “themis”')).toBeTruthy();
    });
});
