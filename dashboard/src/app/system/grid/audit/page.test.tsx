/** /system/grid/audit — filters, payload drawer, and the H5 replay export. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { AS_OF, expectSessionOnly, installGrid, list, renderPage } from '@/test/system-grid';

const me = vi.hoisted(() => ({ current: null as null | { tier: number } }));
const search = vi.hoisted(() => ({ current: '' }));
vi.mock('@/components/system/SystemShell', async (orig) => ({ ...(await orig<object>()), useSystemUser: () => me.current }));
vi.mock('next/navigation', () => ({
    usePathname: () => '/system/grid/audit', useRouter: () => ({ push: vi.fn() }),
    useSearchParams: () => new URLSearchParams(search.current),
}));

import GridAuditPage from './page';

const EVENT = { id: 41, event_type: 'operator.paused', actor_did: 'op-1', target_did: null, payload: { tier: 'H3', action: 'pause' }, created_at_ms: AS_OF, tick: null };

beforeEach(() => { search.current = ''; });
afterEach(() => { vi.unstubAllGlobals(); me.current = null; });

describe('Audit log', () => {
    it('lists events newest first and opens one with its whole payload', async () => {
        const calls = installGrid({ '/api/v1/grid-manager/audit': list([EVENT]) });
        renderPage(<GridAuditPage />);
        fireEvent.click(await screen.findByText('operator.paused'));
        expect(screen.getByTestId('audit-payload').textContent).toContain('"action": "pause"');
        expect(calls[0].path).toBe('/api/v1/grid-manager/audit?limit=50&offset=0');
        expectSessionOnly(calls);
    });

    it('sends type, actor and time as filters, never q', async () => {
        const calls = installGrid({ '/api/v1/grid-manager/audit': list([]) });
        renderPage(<GridAuditPage />);
        await screen.findByText('No events yet');
        fireEvent.change(screen.getByPlaceholderText('e.g. operator.paused'), { target: { value: ' operator.paused ' } });
        fireEvent.change(screen.getByPlaceholderText('did:noesis:…'), { target: { value: 'op-1' } });
        fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-07T09:00' } });
        fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
        await waitFor(() => expect(calls.at(-1)?.path).toMatch(/^\/api\/v1\/grid-manager\/audit\?limit=50&offset=0&type=operator\.paused&actor=op-1&from_ms=\d+$/));
        expect(calls.some((c) => c.path.includes('q='))).toBe(false);
        expect(await screen.findByText('No events match these filters')).toBeTruthy();
    });

    it('starts filtered by the actor in the address (from a Nous page)', async () => {
        search.current = 'actor=did%3Anoesis%3Anous%3Asophia';
        const calls = installGrid({ '/api/v1/grid-manager/audit': list([]) });
        renderPage(<GridAuditPage />);
        await screen.findByText('No events match these filters');
        expect(calls[0].path).toBe('/api/v1/grid-manager/audit?limit=50&offset=0&actor=did%3Anoesis%3Anous%3Asophia');
    });

    it('shows the replay export only to an H5', async () => {
        installGrid({ '/api/v1/grid-manager/audit': list([EVENT]) });
        me.current = { tier: 4 };
        renderPage(<GridAuditPage />);
        await screen.findByText('operator.paused');
        expect(screen.queryByText('Export a replay')).toBeNull();
    });

    it('lets an H5 export after confirming, posting the range, and downloads the tarball', async () => {
        const calls = installGrid({
            '/api/v1/grid-manager/audit': list([EVENT]),
            '/api/v1/operator/replay/export': { status: 200, body: {} },
        });
        const createUrl = vi.fn(() => 'blob:x');
        vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: vi.fn() }));
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        me.current = { tier: 5 };
        renderPage(<GridAuditPage />);
        const exportBtn = await screen.findByRole('button', { name: 'Export' });
        expect((exportBtn as HTMLButtonElement).disabled).toBe(true);
        fireEvent.change(screen.getByLabelText('From entry'), { target: { value: '10' } });
        fireEvent.change(screen.getByLabelText('To entry'), { target: { value: '5' } });
        expect((exportBtn as HTMLButtonElement).disabled).toBe(true);
        fireEvent.change(screen.getByLabelText('To entry'), { target: { value: '40' } });
        fireEvent.click(exportBtn);
        fireEvent.click(within(screen.getByRole('dialog', { name: 'Export this replay?' })).getByRole('button', { name: 'Export' }));
        await waitFor(() => expect(click).toHaveBeenCalled());
        const post = calls.find((c) => c.method === 'POST');
        expect(post?.path).toBe('/api/v1/operator/replay/export');
        expect(post?.body).toEqual({ start_tick: 10, end_tick: 40 });
        expect(createUrl).toHaveBeenCalled();
        expectSessionOnly(calls);
        click.mockRestore();
    });
});
