/** /system/grid/polis — laws, bills, proposals; one search for all three; no way to legislate. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { installGrid, list, renderPage } from '@/test/system-grid';
import GridPolisPage from './page';

afterEach(() => vi.unstubAllGlobals());

const LAW = { source: 'polis', id: 'law-1', title: 'Quiet hours', status: 'active', severity: null, bill_id: 'b1', enacted_at_tick: 40 };
const BILL = { bill_id: 'b2', title: 'Road tax', category: 'tax', status: 'in_session', author_civic_did: 'did:noesis:civic:x', cosponsor_count: 2, proposal_id: null, created_at_tick: 50 };

describe('Polis & law', () => {
    it('lists laws and bills, says the proposals store is not kept, and offers no way to make law', async () => {
        installGrid({
            '/api/v1/grid-manager/laws': list([LAW]),
            '/api/v1/grid-manager/bills': list([BILL]),
            '/api/v1/grid-manager/proposals': list([], { available: false }),
        });
        renderPage(<GridPolisPage />);
        expect(await screen.findByText('Quiet hours')).toBeTruthy();
        expect(await screen.findByText('Road tax')).toBeTruthy();
        expect(await screen.findByText('This Grid does not keep open proposals here')).toBeTruthy();
        // Only Search and the column sorts: nothing that adds, enacts or repeals.
        expect(screen.getAllByRole('button').filter((b) => b.closest('th') === null).map((b) => b.textContent)).toEqual(['Search']);
    });

    it('sends one search to all three lists', async () => {
        const calls = installGrid({
            '/api/v1/grid-manager/laws': list([]), '/api/v1/grid-manager/bills': list([]), '/api/v1/grid-manager/proposals': list([]),
        });
        renderPage(<GridPolisPage />);
        await screen.findByText('No laws yet');
        fireEvent.change(screen.getByLabelText('Search laws, bills and proposals'), { target: { value: 'tax' } });
        fireEvent.click(screen.getByRole('button', { name: 'Search' }));
        await waitFor(() => {
            for (const r of ['laws', 'bills', 'proposals']) expect(calls.some((c) => c.path === `/api/v1/grid-manager/${r}?limit=50&offset=0&q=tax`)).toBe(true);
        });
    });
});
