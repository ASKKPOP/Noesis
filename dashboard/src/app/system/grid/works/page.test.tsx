/** /system/grid/works — notices, contracts, built, Work cards; reads ?q (audit C2). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { AS_OF, installGrid, part, renderPage } from '@/test/system-grid';

const search = { current: '' };
vi.mock('next/navigation', () => ({
    usePathname: () => '/system/grid/works',
    useRouter: () => ({ push: vi.fn() }),
    useSearchParams: () => new URLSearchParams(search.current),
}));

import GridWorksPage from './page';

const BODY = {
    notices: part([{ notice_id: 'n1', title: 'Seawall', budget_wei: '5000', zone: 'infrastructure', function_type: 'safety', status: 'open', deadline_tick: 300 }]),
    contracts: part([{ contract_id: 'c1', notice_id: 'n1', winner_did: 'did:noesis:nous:b', award_wei: '4000', status: 'awarded', attested_tick: null, created_at_ms: AS_OF, updated_at_ms: AS_OF }]),
    built: part([]),
    cards: part([{ work_id: 'w1', stage: 'planned', goal: 'Build a kiosk', owner: 'did:noesis:nous:a', owner_kind: 'nous', builder: null, refusals: 0, created_tick: 1, updated_tick: 2 }]),
    as_of_ms: AS_OF,
};

beforeEach(() => { search.current = ''; });
afterEach(() => vi.unstubAllGlobals());

describe('Works', () => {
    it('shows the four lists', async () => {
        installGrid({ '/api/v1/grid-manager/works': { status: 200, body: BODY } });
        renderPage(<GridWorksPage />);
        expect(await screen.findByText('Seawall')).toBeTruthy();
        expect(screen.getByText('5,000 wei')).toBeTruthy();
        expect(screen.getByText('c1')).toBeTruthy();
        expect(screen.getByText('No builds yet')).toBeTruthy();
        expect(screen.getByText('Build a kiosk')).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Inspections' }).getAttribute('href')).toBe('/system/portal-manager/inspections');
    });

    it('searches what the URL names (?q, the Inspections page links a contract here)', async () => {
        search.current = 'q=c1';
        const calls = installGrid({ '/api/v1/grid-manager/works': { status: 200, body: BODY } });
        renderPage(<GridWorksPage />);
        expect(await screen.findByText('Seawall')).toBeTruthy();
        expect(calls[0].path).toContain('q=c1');
        expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('c1');
    });
});
