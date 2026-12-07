/** /system/grid/nous/[did] — one Nous: record, recent audit, the H2 memory query. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { AS_OF, expectSessionOnly, installGrid, renderPage } from '@/test/system-grid';

const me = vi.hoisted(() => ({ current: null as null | { tier: number } }));
vi.mock('@/components/system/SystemShell', async (orig) => ({ ...(await orig<object>()), useSystemUser: () => me.current }));
vi.mock('next/navigation', () => ({
    usePathname: () => '/system/grid/nous/x', useRouter: () => ({ push: vi.fn() }),
    useParams: () => ({ did: 'did%3Anoesis%3Anous%3Asophia' }),
}));

import GridNousDetailPage from './page';

const DID = 'did:noesis:nous:sophia';
const DETAIL = {
    nous: {
        did: DID, name: 'Sophia', region: 'agora', status: 'active', lifecycle_phase: 'adult', reputation: 0.75, balance_wei: 42,
        spawned_at_tick: 1, last_active_tick: 99, deleted_at_tick: null, human_owner: 'did:noesis:human:h1', quarantined: false, hidden: false,
    },
    audit: {
        items: [{ id: 7, event_type: 'nous.spoke', actor_did: DID, target_did: null, payload: { words: 'hi' }, created_at_ms: AS_OF, tick: 98 }],
        total: 1,
    },
    as_of_ms: AS_OF,
};
const PATH = `/api/v1/grid-manager/nous/${encodeURIComponent(DID)}`;
const MEMORY = `/api/v1/operator/nous/${encodeURIComponent(DID)}/memory/query`;

afterEach(() => { vi.unstubAllGlobals(); me.current = null; });

describe('Nous detail', () => {
    it('shows the record and its recent events; an event opens with its payload', async () => {
        const calls = installGrid({ [PATH]: { status: 200, body: DETAIL } });
        me.current = { tier: 1 };
        renderPage(<GridNousDetailPage />);
        expect(await screen.findByRole('heading', { name: 'Sophia', level: 1 })).toBeTruthy();
        expect(screen.getByText('did:noesis:human:h1')).toBeTruthy();
        expect(calls[0].path).toBe(PATH);
        expect(screen.getByRole('link', { name: 'See all in the audit log' }).getAttribute('href')).toBe(`/system/grid/audit?actor=${encodeURIComponent(DID)}`);
        fireEvent.click(screen.getByText('nous.spoke'));
        expect(screen.getByTestId('audit-payload').textContent).toContain('"words": "hi"');
        expect(screen.queryByLabelText('Memory search')).toBeNull();
        expectSessionOnly(calls);
    });

    it('says when no Nous has this ID', async () => {
        installGrid({ [PATH]: { status: 404, body: { error: 'nous_not_found' } } });
        renderPage(<GridNousDetailPage />);
        expect(await screen.findByText('No Nous on this Grid has this ID')).toBeTruthy();
    });

    it('lets an H2 query the memory, posting only the query and a limit, and shows the entries', async () => {
        const calls = installGrid({
            [PATH]: { status: 200, body: DETAIL },
            [MEMORY]: { status: 200, body: { entries: [{ timestamp: '2026-12-07T09:00:00Z', kind: 'episode', summary: 'Met Hermes at the agora' }] } },
        });
        me.current = { tier: 2 };
        renderPage(<GridNousDetailPage />);
        fireEvent.change(await screen.findByLabelText('Memory search'), { target: { value: ' hermes ' } });
        fireEvent.click(screen.getByRole('button', { name: 'Look' }));
        expect((await screen.findByTestId('memory-entries')).textContent).toContain('Met Hermes at the agora');
        const post = calls.find((c) => c.method === 'POST');
        expect(post?.path).toBe(MEMORY);
        expect(post?.body).toEqual({ query: 'hermes', limit: 20 });
        expectSessionOnly(calls);
    });

    it('says why the memory could not be read', async () => {
        installGrid({ [PATH]: { status: 200, body: DETAIL }, [MEMORY]: { status: 503, body: { error: 'brain_unavailable' } } });
        me.current = { tier: 5 };
        renderPage(<GridNousDetailPage />);
        fireEvent.change(await screen.findByLabelText('Memory search'), { target: { value: 'x' } });
        fireEvent.click(screen.getByRole('button', { name: 'Look' }));
        expect((await screen.findByRole('alert')).textContent).toContain('Brain did not answer');
    });

    it('offers no memory query on a deleted Nous', async () => {
        installGrid({ [PATH]: { status: 200, body: { ...DETAIL, nous: { ...DETAIL.nous, status: 'deleted', deleted_at_tick: 50 } } } });
        me.current = { tier: 5 };
        renderPage(<GridNousDetailPage />);
        await screen.findByText('deleted');
        await waitFor(() => expect(screen.queryByLabelText('Memory search')).toBeNull());
    });
});
