/** /system/grid/justice — officers, cases, exiles, paged together. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { AS_OF, installGrid, part, renderPage } from '@/test/system-grid';
import GridJusticePage from './page';

afterEach(() => vi.unstubAllGlobals());

describe('Justice', () => {
    it('shows each list, a part the Grid does not keep, and one pager over the longest list', async () => {
        const officers = Array.from({ length: 50 }, (_, i) => ({ officer_civic_did: `did:noesis:civic:o${i}`, law_id: 'law-police', appointed_at_tick: i }));
        const calls = installGrid({
            '/api/v1/grid-manager/justice': {
                status: 200, body: {
                    officers: { items: officers, total: 75 },
                    cases: part([{ case_no: 'ab12cd34', kind: 'theft', stage: 'voting', jury_size: 5, votes_cast: 2, vote_deadline: 9 }]),
                    exiles: { items: [], total: 0, available: false },
                    as_of_ms: AS_OF,
                },
            },
        });
        renderPage(<GridJusticePage />);
        expect(await screen.findByText('did:noesis:civic:o0')).toBeTruthy();
        expect(screen.getByText('ab12cd34')).toBeTruthy();
        expect(screen.getByText('2 / 5')).toBeTruthy();
        expect(screen.getByText('This Grid does not keep exiles here')).toBeTruthy();
        const pager = screen.getByRole('navigation', { name: 'Pages' });
        expect(within(pager).getByText('1–50 of 75')).toBeTruthy();
        fireEvent.click(within(pager).getByRole('button', { name: 'Next page' }));
        await waitFor(() => expect(calls.at(-1)?.path).toBe('/api/v1/grid-manager/justice?limit=50&offset=50'));
        expect(screen.queryByRole('button', { name: /sanction|pardon|exile|ban/i })).toBeNull();
    });
});
