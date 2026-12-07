/** /system/grid/people — people list. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { AS_OF, expectSessionOnly, installGrid, list, pending, renderPage } from '@/test/system-grid';
import GridPeoplePage from './page';

afterEach(() => vi.unstubAllGlobals());

describe('People', () => {
    it('reads, then lists each person without any email', async () => {
        installGrid({ '/api/v1/grid-manager/humans': pending });
        const first = renderPage(<GridPeoplePage />);
        expect(screen.getByText('Reading the Grid…')).toBeTruthy();
        first.unmount();
        const calls = installGrid({ '/api/v1/grid-manager/humans': list([{ did: 'did:noesis:human:a', eth_address: '0xabc', region: 'agora', created_at_ms: AS_OF }]) });
        renderPage(<GridPeoplePage />);
        expect(await screen.findByText('did:noesis:human:a')).toBeTruthy();
        expect(screen.getByText('0xabc')).toBeTruthy();
        expect(document.body.textContent).not.toMatch(/@/);
        expectSessionOnly(calls);
    });

    it('shows the empty and the refused states', async () => {
        installGrid({ '/api/v1/grid-manager/humans': list([]) });
        const r = renderPage(<GridPeoplePage />);
        expect(await screen.findByText('No people yet')).toBeTruthy();
        r.unmount();
        installGrid({ '/api/v1/grid-manager/humans': { status: 400, body: { error: 'unsupported_filter_type' } } });
        renderPage(<GridPeoplePage />);
        expect(await screen.findByText('This list cannot be filtered that way.')).toBeTruthy();
    });
});
