/** Notifications (/system/notifications): the full list, unread filter, mark read, mark all read, links. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SWRConfig } from 'swr';

const push = vi.fn();
vi.mock('next/navigation', () => ({ usePathname: () => '/system/notifications', useRouter: () => ({ push }) }));
vi.mock('@/lib/system-redirect', () => ({ goSignIn: vi.fn() }));

import NotificationsView from './NotificationsView';
import NotificationsPage from './page';

const NOTES = {
    items: [
        { id: 'n1', kind: 'support.ticket_opened', title: 'Support ticket opened', body: 'New ticket: Cannot sign in.', link: '/system/support?ticket=t1', created_at_ms: 2, read: false },
        { id: 'n2', kind: 'grid.started', title: 'Grid started', body: 'The Genesis Grid started.', link: null, created_at_ms: 1, read: true },
    ],
    unread_count: 1,
};

let calls: { method: string; url: string }[];
let replies: Record<string, { status: number; body: unknown }>;
beforeEach(() => {
    push.mockReset();
    calls = [];
    replies = {
        'GET /api/v1/operator/notifications?limit=200&unread=1': { status: 200, body: { items: [NOTES.items[0]], unread_count: 1 } },
        'GET /api/v1/operator/notifications?limit=200': { status: 200, body: NOTES },
        'POST /api/v1/operator/notifications/n1/read': { status: 200, body: { ok: true } },
        'POST /api/v1/operator/notifications/read-all': { status: 200, body: { ok: true, marked: 1 } },
    };
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? 'GET';
        calls.push({ method, url: String(url) });
        const key = Object.keys(replies).filter((k) => k.startsWith(`${method} `) && String(url).endsWith(k.slice(method.length + 1)))[0];
        const r = key ? replies[key]! : { status: 404, body: { error: 'not_found' } };
        return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
    }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const view = () => render(<SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}><NotificationsView /></SWRConfig>);
const items = () => within(screen.getByRole('list', { name: 'Notifications' })).getAllByRole('listitem');

describe('NotificationsView', () => {
    it('lists the latest 200, unread ones marked', async () => {
        view();
        await waitFor(() => expect(items()).toHaveLength(2));
        expect(calls[0]!.url).toMatch(/\/api\/v1\/operator\/notifications\?limit=200$/);
        expect(items()[0]!.getAttribute('data-unread')).toBe('true');
        expect(items()[1]!.getAttribute('data-unread')).toBeNull();
        expect(screen.getByRole('button', { name: 'Unread (1)' })).toBeTruthy();
    });

    it('the Unread filter asks the Grid for unread only', async () => {
        view();
        fireEvent.click(await screen.findByRole('button', { name: 'Unread (1)' }));
        await waitFor(() => expect(calls.some((c) => c.url.endsWith('limit=200&unread=1'))).toBe(true));
        await waitFor(() => expect(items()).toHaveLength(1));
    });

    it('opening one marks it read and goes to its page', async () => {
        view();
        await waitFor(() => expect(items()).toHaveLength(2));
        fireEvent.click(within(items()[0]!).getByText('Support ticket opened', { selector: 'span.block' }));
        await waitFor(() => expect(push).toHaveBeenCalledWith('/system/support?ticket=t1'));
        expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/notifications/n1/read'))).toBe(true);
    });

    it('a read one with no link opens nothing and posts nothing', async () => {
        view();
        await waitFor(() => expect(items()).toHaveLength(2));
        fireEvent.click(within(items()[1]!).getByText('Grid started', { selector: 'span.block' }));
        await new Promise((r) => setTimeout(r, 20));
        expect(push).not.toHaveBeenCalled();
        expect(calls.some((c) => c.method === 'POST')).toBe(false);
    });

    it('Mark read and Mark all read post, then reload', async () => {
        view();
        await waitFor(() => expect(items()).toHaveLength(2));
        fireEvent.click(screen.getByRole('button', { name: 'Mark read: Support ticket opened' }));
        await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/n1/read'))).toBe(true));
        fireEvent.click(screen.getByRole('button', { name: 'Mark all read' }));
        await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/read-all'))).toBe(true));
        await waitFor(() => expect(calls.filter((c) => c.method === 'GET').length).toBeGreaterThanOrEqual(3));
    });

    it('says so when there is nothing, or the Grid does not answer', async () => {
        replies['GET /api/v1/operator/notifications?limit=200'] = { status: 200, body: { items: [], unread_count: 0 } };
        view();
        expect(await screen.findByText('No notifications yet')).toBeTruthy();
        expect((screen.getByRole('button', { name: 'Mark all read' }) as HTMLButtonElement).disabled).toBe(true);
        cleanup();
        replies['GET /api/v1/operator/notifications?limit=200'] = { status: 503, body: { error: 'operator_services_unavailable' } };
        render(<SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}><NotificationsPage /></SWRConfig>);
        expect(await screen.findByText('Notifications are not available right now')).toBeTruthy();
    });
});
