/**
 * /portal/help/contact — Contact Support (audit C5 & C7):
 * offers the "Brain key" subject and opens a ticket's full thread on click.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SWRConfig } from 'swr';

const search = { current: '' };
vi.mock('next/navigation', () => ({
    useSearchParams: () => new URLSearchParams(search.current),
}));

import ContactPage from './page';

function jsonResp(body: unknown, status = 200): Response {
    return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

beforeEach(() => { search.current = ''; });
afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

describe('ContactPage (audit C5 & C7)', () => {
    it('pre-selects the Brain key subject from ?subject=Brain%20key and submits it', async () => {
        search.current = 'subject=Brain%20key';
        const calls: Array<{ url: string; method: string; body?: unknown }> = [];
        vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
            const method = init?.method ?? 'GET';
            calls.push({ url, method, body: init?.body ? JSON.parse(init.body as string) : undefined });
            if (method === 'POST') return jsonResp({ id: 't-new', status: 'open' }, 201);
            return jsonResp({ tickets: [] });
        }));

        render(<SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}><ContactPage /></SWRConfig>);
        const select = await screen.findByLabelText('Subject') as HTMLSelectElement;
        expect(select.value).toBe('Brain key');

        fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'did:noesis:nous:hermes code abc.def' } });
        fireEvent.click(screen.getByRole('button', { name: 'Submit Ticket' }));

        await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
        expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
            subject: 'Brain key',
            message: 'did:noesis:nous:hermes code abc.def',
        });
    });

    it('expands a ticket row to show the full thread and support replies (audit C7)', async () => {
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            if (url.endsWith('/api/v1/portal/support/tickets/t1')) {
                return jsonResp({
                    ticket: { id: 't1', subject: 'Brain key', message: 'My key code is xyz', status: 'open' },
                    replies: [{ id: 'r1', author: 'operator', body: 'Allowed — restart your Brain.', created_at_ms: 1000 }],
                });
            }
            return jsonResp({ tickets: [{ id: 't1', subject: 'Brain key', status: 'open', created_at_ms: 500 }] });
        }));

        render(<SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}><ContactPage /></SWRConfig>);
        const row = await screen.findByTestId('ticket-row-t1');
        fireEvent.click(row);

        const thread = await screen.findByTestId('ticket-thread-t1');
        await waitFor(() => expect(thread.textContent).toContain('Allowed — restart your Brain.'));
        expect(thread.textContent).toContain('My key code is xyz');
    });
});
