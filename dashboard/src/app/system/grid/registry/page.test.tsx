/** /system/grid/registry — Civic-DIDs and businesses. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { AS_OF, installGrid, part, renderPage } from '@/test/system-grid';
import GridRegistryPage from './page';

afterEach(() => vi.unstubAllGlobals());

describe('Registry', () => {
    it('lists both registries, marks a list cut at the Grid\'s cap, and searches both', async () => {
        const calls = installGrid({
            '/api/v1/grid-manager/registry': {
                status: 200, body: {
                    civic: part([{ civic_did: 'did:noesis:civic:c1', status: 'revoked', issued_at_tick: 3, revoked_at_tick: 9 }], { truncated: true }),
                    business: part([{ business_did: 'did:noesis:biz:b1', civic_did: 'did:noesis:civic:c2', business_name: 'Bakery', category: 'food', status: 'active', issued_at_tick: 4, dissolved_at_tick: null }]),
                    as_of_ms: AS_OF,
                },
            },
        });
        renderPage(<GridRegistryPage />);
        expect(await screen.findByText('did:noesis:civic:c1')).toBeTruthy();
        expect(screen.getByText('revoked').getAttribute('data-tone')).toBe('bad');
        expect(screen.getByText(/read only its newest records/)).toBeTruthy();
        expect(screen.getByText('Bakery')).toBeTruthy();
        fireEvent.change(screen.getByLabelText('Search DIDs, business names or status'), { target: { value: 'bak' } });
        fireEvent.click(screen.getByRole('button', { name: 'Search' }));
        await waitFor(() => expect(calls.at(-1)?.path).toBe('/api/v1/grid-manager/registry?limit=50&offset=0&q=bak'));
    });
});
