/** /system/grid/people/[did] — one person: account, sponsored Nous, registrations, tickets (audit C3/C4, P-PERSON-01). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import { AS_OF, installGrid, renderPage } from '@/test/system-grid';

const PERSON = 'did:noesis:human:0x00000000000000000000000000000000000000c3';
const params = { current: { did: encodeURIComponent(PERSON) } as Record<string, string> };
vi.mock('next/navigation', () => ({
    usePathname: () => '/system/grid/people/x',
    useRouter: () => ({ push: vi.fn() }),
    useSearchParams: () => new URLSearchParams(),
    useParams: () => params.current,
}));

import GridPersonPage from './page';

afterEach(() => vi.unstubAllGlobals());

const DETAIL = {
    person: { did: PERSON, eth_address: '0x00000000000000000000000000000000000000c3', region: 'agora', created_at_ms: AS_OF },
    nous: ['did:noesis:nous:beta'],
    registrations: [{ request_id: 'r3', nous_did: 'did:noesis:nous:beta', type: 'B', status: 'rejected', reason_code: 'prescreen_sybil', filed_tick: 3 }],
    tickets: [{ id: 't9', subject: 'Brain key', status: 'open', reply_count: 1, last_activity_ms: AS_OF }],
    as_of_ms: AS_OF,
};

describe('Person page', () => {
    it('shows the account, and links each Nous, registration and ticket to its own page', async () => {
        const calls = installGrid({ [`/api/v1/grid-manager/humans/${encodeURIComponent(PERSON)}`]: { status: 200, body: DETAIL } });
        renderPage(<GridPersonPage />);
        expect(await screen.findByText('agora')).toBeTruthy();
        expect(calls[0].path).toBe(`/api/v1/grid-manager/humans/${encodeURIComponent(PERSON)}`);
        const links = screen.getAllByRole('link').map((a) => a.getAttribute('href'));
        expect(links).toContain('/system/grid/nous/did%3Anoesis%3Anous%3Abeta');
        expect(links).toContain('/system/portal-manager/nous-registrations?request=r3');
        expect(links).toContain('/system/support/t9');
        expect(screen.getByText(/Rejected · prescreen sybil/)).toBeTruthy();
        expect(within(screen.getByText('Brain key').closest('li')!).getByText('Open')).toBeTruthy();
    });

    it('says when a part is not available, and when the person is not on this Grid', async () => {
        installGrid({ [`/api/v1/grid-manager/humans/${encodeURIComponent(PERSON)}`]: { status: 200, body: { ...DETAIL, nous: null, registrations: [], tickets: null } } });
        renderPage(<GridPersonPage />);
        expect((await screen.findAllByText('Not available on this Grid.')).length).toBe(2);
        expect(screen.getByText('None.')).toBeTruthy();
    });

    it('a person not on this Grid: not found', async () => {
        installGrid({ [`/api/v1/grid-manager/humans/${encodeURIComponent(PERSON)}`]: { status: 404, body: { error: 'person_not_found' } } });
        renderPage(<GridPersonPage />);
        expect(await screen.findByText('No person on this Grid has this ID')).toBeTruthy();
    });
});
