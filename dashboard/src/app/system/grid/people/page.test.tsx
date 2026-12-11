/** /system/grid/people — people list. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { AS_OF, expectSessionOnly, installGrid, list, pending, renderPage } from '@/test/system-grid';

const search = { current: '' };
vi.mock('next/navigation', () => ({
    usePathname: () => '/system/grid/people',
    useRouter: () => ({ push: vi.fn() }),
    useSearchParams: () => new URLSearchParams(search.current),
}));

import GridPeoplePage from './page';

beforeEach(() => { search.current = ''; });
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

    it('audit C3/C4: each person links to their page, and the list searches what the URL names (?q)', async () => {
        search.current = 'q=0xabc';
        const calls = installGrid({ '/api/v1/grid-manager/humans': list([{ did: 'did:noesis:human:a', eth_address: '0xabc', region: 'agora', created_at_ms: AS_OF }]) });
        renderPage(<GridPeoplePage />);
        const link = await screen.findByRole('link', { name: 'did:noesis:human:a' });
        expect(link.getAttribute('href')).toBe('/system/grid/people/did%3Anoesis%3Ahuman%3Aa');
        expect(calls[0].path).toContain('q=0xabc');
    });
});
