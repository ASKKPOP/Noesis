/** The Support inbox and one ticket: list, filter, paging, ?ticket=, thread, reply bounds, 409, close and reopen. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SWRConfig } from 'swr';

const push = vi.fn();
const redirectMock = vi.fn((url: string) => { throw new Error(`NEXT_REDIRECT:${url}`); });
let search = new URLSearchParams();
let params: Record<string, string> = {};
vi.mock('next/navigation', () => ({
    usePathname: () => '/system/support', useRouter: () => ({ push }), useSearchParams: () => search, useParams: () => params,
    redirect: (url: string) => redirectMock(url),
}));
vi.mock('@/lib/system-redirect', () => ({ goSignIn: vi.fn() }));

import SupportPage from './page';
import TicketPage from './[id]/page';
import SupportInbox from './SupportInbox';

const T = (i: number, status: 'open' | 'closed' = 'open') => ({
    id: `t${i}`, human_did: `did:noesis:human:0x${String(i).padStart(40, '0')}`, subject: `Subject ${i}`, message: `Message ${i}`,
    status, created_at_ms: i, reply_count: i % 3, last_activity_ms: 100 - i,
});
const THREAD = {
    ticket: T(1),
    replies: [
        { id: 'r1', author: 'operator', author_id: 'op-9', body: 'We are looking.', created_at_ms: 5 },
        { id: 'r2', author: 'user', author_id: 'did:noesis:human:0x1', body: 'Thanks!', created_at_ms: 6 },
    ],
};

let calls: { method: string; url: string; body: unknown }[];
let replies: Record<string, { status: number; body: unknown }>;
beforeEach(() => {
    push.mockReset();
    redirectMock.mockClear();
    search = new URLSearchParams();
    params = {};
    calls = [];
    replies = {
        'GET status=open&limit=25&offset=0': { status: 200, body: { items: [T(1), T(2)], total: 30 } },
        'GET status=open&limit=25&offset=25': { status: 200, body: { items: [T(26)], total: 30 } },
        'GET status=closed&limit=25&offset=0': { status: 200, body: { items: [T(3, 'closed')], total: 1 } },
        'GET /support/tickets/t1': { status: 200, body: THREAD },
        'GET /support/tickets/t9': { status: 200, body: { ticket: T(9, 'closed'), replies: [] } },
        'POST /support/tickets/t1/replies': { status: 200, body: { reply: { id: 'r3', author: 'operator', author_id: 'op-1', body: 'Fixed.', created_at_ms: 7 } } },
        'POST /support/tickets/t1/close': { status: 200, body: { ticket: T(1, 'closed') } },
        'POST /support/tickets/t9/reopen': { status: 200, body: { ticket: T(9) } },
    };
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? 'GET';
        calls.push({ method, url: String(url), body: init?.body ? JSON.parse(String(init.body)) : undefined });
        const key = Object.keys(replies).find((k) => k.startsWith(`${method} `) && String(url).endsWith(k.slice(method.length + 1)));
        const r = key ? replies[key]! : { status: 404, body: { error: 'ticket_not_found' } };
        return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
    }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const wrap = (el: React.ReactElement) => render(<SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>{el}</SWRConfig>);
const rows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1);

describe('Support inbox (audit C3)', () => {
    it('links the sender to their person page without opening the ticket', async () => {
        wrap(<SupportInbox />);
        await waitFor(() => expect(rows()).toHaveLength(2));
        const from = within(rows()[0]!).getByRole('link');
        expect(from.getAttribute('href')).toBe(`/system/grid/people/${encodeURIComponent(T(1).human_did)}`);
        fireEvent.click(from);
        expect(push).not.toHaveBeenCalled();
    });

    it('closes an open ticket from the inbox, without opening it', async () => {
        wrap(<SupportInbox />);
        await waitFor(() => expect(rows()).toHaveLength(2));
        fireEvent.click(within(rows()[0]!).getByRole('button', { name: 'Close Subject 1' }));
        await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/support/tickets/t1/close'))).toBe(true));
        expect(push).not.toHaveBeenCalled();
    });

    it('offers no Close on a closed ticket', async () => {
        wrap(<SupportInbox />);
        await waitFor(() => expect(rows()).toHaveLength(2));
        fireEvent.click(screen.getByRole('button', { name: 'Closed' }));
        await waitFor(() => expect(rows()[0]!.textContent).toContain('Subject 3'));
        expect(within(rows()[0]!).queryByRole('button', { name: /^Close/ })).toBeNull();
    });
});

describe('Support inbox', () => {
    it('lists open tickets first, 25 a page, and opens a row', async () => {
        wrap(<SupportPage />);
        await waitFor(() => expect(rows()).toHaveLength(2));
        expect(calls[0]!.url).toMatch(/\/api\/v1\/operator\/support\/tickets\?status=open&limit=25&offset=0$/);
        expect(rows()[0]!.textContent).toContain('Subject 1');
        expect(rows()[0]!.textContent).toContain('Open');
        expect(screen.getByText('30 tickets')).toBeTruthy();
        fireEvent.click(rows()[1]!);
        expect(push).toHaveBeenCalledWith('/system/support/t2');
    });

    it('pages with offset and filters by status (back to the first page)', async () => {
        wrap(<SupportInbox />);
        await waitFor(() => expect(rows()).toHaveLength(2));
        fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
        await waitFor(() => expect(rows()).toHaveLength(1));
        expect(screen.getByText('26–30 of 30')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Closed' }));
        await waitFor(() => expect(rows()[0]!.textContent).toContain('Subject 3'));
        expect(calls.at(-1)!.url).toMatch(/status=closed&limit=25&offset=0$/);
    });

    it('legacy ?ticket=<id> redirects to the canonical /system/support/<id> URL', () => {
        search = new URLSearchParams('ticket=t1');
        expect(() => wrap(<SupportPage />)).toThrow('NEXT_REDIRECT:/system/support/t1');
        expect(redirectMock).toHaveBeenCalledWith('/system/support/t1');
    });
});

describe('One ticket', () => {
    it('shows the message and the answers in order, by who wrote them', async () => {
        params = { id: 't1' };
        wrap(<TicketPage />);
        const conv = await screen.findByLabelText('Conversation');
        const texts = within(conv).getAllByRole('article').map((a) => a.textContent ?? '');
        expect(texts).toHaveLength(3);
        expect(texts[0]).toContain('Message 1');
        expect(texts[1]).toContain('A system user');
        expect(texts[1]).toContain('We are looking.');
        expect(texts[2]).toContain('The person who asked');
    });

    it('takes a reply of 1 to 4,000 characters (trimmed), with a counter', async () => {
        params = { id: 't1' };
        wrap(<TicketPage />);
        const box = await screen.findByLabelText('Reply');
        const send = screen.getByRole('button', { name: 'Send reply' }) as HTMLButtonElement;
        expect(send.disabled).toBe(true);
        fireEvent.change(box, { target: { value: '   ' } });
        expect(send.disabled).toBe(true);
        fireEvent.change(box, { target: { value: 'x'.repeat(4001) } });
        expect(send.disabled).toBe(true);
        expect(screen.getByTestId('reply-counter').textContent).toContain('4,001 / 4,000 · 1 too many');
        fireEvent.change(box, { target: { value: `  ${'x'.repeat(4000)}  ` } });
        expect(send.disabled).toBe(false);
        fireEvent.change(box, { target: { value: '  Fixed.  ' } });
        fireEvent.click(send);
        await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
        expect(calls.find((c) => c.method === 'POST')).toMatchObject({ url: expect.stringMatching(/\/tickets\/t1\/replies$/), body: { body: 'Fixed.' } });
        await waitFor(() => expect((screen.getByLabelText('Reply') as HTMLTextAreaElement).value).toBe(''));
    });

    it('a reply to a ticket closed meanwhile (409) is explained', async () => {
        replies['POST /support/tickets/t1/replies'] = { status: 409, body: { error: 'ticket_closed' } };
        params = { id: 't1' };
        wrap(<TicketPage />);
        fireEvent.change(await screen.findByLabelText('Reply'), { target: { value: 'hello' } });
        fireEvent.click(screen.getByRole('button', { name: 'Send reply' }));
        expect((await screen.findByRole('alert')).textContent).toContain('This ticket was closed, so it takes no reply. Reopen it to answer.');
        expect((screen.getByLabelText('Reply') as HTMLTextAreaElement).value).toBe('hello');
    });

    it('closes only after the confirmation', async () => {
        params = { id: 't1' };
        wrap(<TicketPage />);
        fireEvent.click(await screen.findByRole('button', { name: 'Close ticket' }));
        const dialog = screen.getByRole('dialog', { name: 'Close this ticket?' });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
        expect(calls.some((c) => c.method === 'POST')).toBe(false);
        fireEvent.click(screen.getByRole('button', { name: 'Close ticket' }));
        fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close ticket' }));
        await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/tickets/t1/close'))).toBe(true));
    });

    it('a closed ticket has no reply box and can be reopened', async () => {
        params = { id: 't9' };
        wrap(<TicketPage />);
        expect(await screen.findByText('This ticket is closed. Reopen it to answer again.')).toBeTruthy();
        expect(screen.queryByLabelText('Reply')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Reopen ticket' }));
        fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Reopen ticket' }));
        await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/tickets/t9/reopen'))).toBe(true));
    });

    it('an unknown ticket says so', async () => {
        params = { id: 'nope' };
        wrap(<TicketPage />);
        expect(await screen.findByText('There is no such ticket')).toBeTruthy();
    });
});
