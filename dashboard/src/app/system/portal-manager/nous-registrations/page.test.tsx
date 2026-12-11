/**
 * Reviewer panel — lists the queue from the Grid and sends the pre-screen decision.
 * Audit 2026-12-10 C1: Waiting tab by default, ?request= focus, Nous link, pass confirm,
 * reason picked in the reject dialog with no default (P-REGQUEUE-01, P-REGQUEUE-02).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { renderPage } from '@/test/system-grid';

const search = { current: '' };
vi.mock('next/navigation', () => ({
    usePathname: () => '/system/portal-manager/nous-registrations',
    useRouter: () => ({ push: vi.fn() }),
    useSearchParams: () => new URLSearchParams(search.current),
}));

import NousRegistrationReviewPage from './page';

function jsonResp(body: unknown, status = 200): Response {
    return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const ROW = {
    request_id: 'r1', nous_did: 'did:noesis:hermes', type: 'A', status: 'requested', reason_code: null,
    filed_tick: 1200, registrant_did_hash: 'ab'.repeat(32), registrant_is_operator: true, founding_nous: true, own_filing: false,
};

beforeEach(() => { search.current = ''; });
afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

describe('NousRegistrationReviewPage', () => {
    it('shows a filing with what the reviewer needs to judge it, the Nous ID linking to its page', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => jsonResp({ registrations: [ROW] })));
        renderPage(<NousRegistrationReviewPage />);
        const row = await screen.findByTestId('review-r1');
        expect(row.textContent).toContain('did:noesis:hermes');
        expect(row.textContent).toContain('Waiting for pre-screen');
        expect(row.textContent).toContain('owner is a Grid operator');
        expect(row.textContent).toContain('founding Nous');
        expect(within(row).getByRole('link', { name: 'did:noesis:hermes' }).getAttribute('href')).toBe('/system/grid/nous/did%3Anoesis%3Ahermes');
    });

    it('opens on the Waiting tab: decided filings are behind their own tabs', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => jsonResp({ registrations: [
            ROW, { ...ROW, request_id: 'r2', nous_did: 'did:noesis:sophia', status: 'approved' },
        ] })));
        renderPage(<NousRegistrationReviewPage />);
        await screen.findByTestId('review-r1');
        expect(screen.queryByTestId('review-r2')).toBeNull();
        expect(screen.getByRole('tab', { name: 'Waiting (1)' }).getAttribute('aria-selected')).toBe('true');
        fireEvent.click(screen.getByRole('tab', { name: 'Approved (1)' }));
        expect(await screen.findByTestId('review-r2')).toBeTruthy();
        expect(screen.queryByTestId('review-r1')).toBeNull();
    });

    it('opens on the filing a notification links to, on its tab', async () => {
        search.current = 'request=r2';
        vi.stubGlobal('fetch', vi.fn(async () => jsonResp({ registrations: [
            ROW, { ...ROW, request_id: 'r2', nous_did: 'did:noesis:sophia', status: 'rejected', reason_code: 'prescreen_sybil' },
        ] })));
        renderPage(<NousRegistrationReviewPage />);
        const row = await screen.findByTestId('review-r2');
        expect(row.getAttribute('aria-current')).toBe('true');
        expect(screen.getByRole('tab', { name: 'Rejected (1)' }).getAttribute('aria-selected')).toBe('true');
    });

    it('a pass asks first, then sends { pass: true } and reports the Polis outcome', async () => {
        const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
            if (init?.method === 'POST') return jsonResp({ status: 'approved' }, 201);
            return jsonResp({ registrations: [fetchMock.mock.calls.some((c) => c[1]?.method === 'POST') ? { ...ROW, status: 'approved' } : ROW] });
        });
        vi.stubGlobal('fetch', fetchMock);
        renderPage(<NousRegistrationReviewPage />);
        fireEvent.click(await screen.findByRole('button', { name: 'Pass pre-screen' }));
        expect(fetchMock.mock.calls.some((c) => c[1]?.method === 'POST')).toBe(false);
        const dialog = screen.getByRole('dialog', { name: 'Pass the pre-screen?' });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Pass pre-screen' }));

        await waitFor(() => expect(screen.getByRole('status').textContent).toContain('charter rules approved it'));
        const post = fetchMock.mock.calls.find((c) => c[1]?.method === 'POST')!;
        expect(post[0]).toMatch(/nous-registrations\/r1\/prescreen$/);
        expect(JSON.parse(post[1]!.body as string)).toEqual({ pass: true });
    });

    it('a rejection waits for a picked reason, then sends it', async () => {
        const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
            init?.method === 'POST' ? jsonResp({ status: 'rejected', reason_code: 'prescreen_sybil' }, 201) : jsonResp({ registrations: [ROW] }));
        vi.stubGlobal('fetch', fetchMock);
        renderPage(<NousRegistrationReviewPage />);
        fireEvent.click(await screen.findByRole('button', { name: 'Reject' }));
        const dialog = screen.getByRole('dialog', { name: 'Reject this registration?' });
        const send = within(dialog).getByRole('button', { name: 'Reject' }) as HTMLButtonElement;
        expect(send.disabled).toBe(true);
        expect(within(dialog).getAllByRole('radio').some((r) => (r as HTMLInputElement).checked)).toBe(false);
        fireEvent.click(within(dialog).getByLabelText('Looks like a duplicate identity'));
        expect(send.disabled).toBe(false);
        fireEvent.click(send);

        await waitFor(() => expect(screen.getByRole('status').textContent).toContain('rejected at the pre-screen'));
        const post = fetchMock.mock.calls.find((c) => c[1]?.method === 'POST')!;
        expect(JSON.parse(post[1]!.body as string)).toEqual({ pass: false, reason: 'prescreen_sybil' });
    });

    it('offers no decision on a filing the reviewer made themselves', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => jsonResp({ registrations: [{ ...ROW, own_filing: true }] })));
        renderPage(<NousRegistrationReviewPage />);
        const row = await screen.findByTestId('review-r1');
        expect(row.textContent).toContain('Another reviewer has to decide it');
        expect(screen.queryByRole('button', { name: 'Pass pre-screen' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Reject' })).toBeNull();
    });

    it('says why when the Grid refuses the queue', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => jsonResp({ error: 'not_operator' }, 403)));
        renderPage(<NousRegistrationReviewPage />);
        expect((await screen.findByRole('alert')).textContent).toContain('Only a Grid operator');
    });
});
