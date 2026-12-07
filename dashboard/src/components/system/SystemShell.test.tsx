import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SWRConfig } from 'swr';
import type { ReactNode } from 'react';

let pathname = '/system/portal-manager/nous-registrations';
const push = vi.fn();
vi.mock('next/navigation', () => ({ usePathname: () => pathname, useRouter: () => ({ push }) }));
const goSignIn = vi.fn();
vi.mock('@/lib/system-redirect', () => ({ goSignIn: () => goSignIn() }));

import { SystemShell } from './SystemShell';

const ME = { operator_id: 'op-1', did: 'did:noesis:human:op1', email: 'ana.lee@example.com', tier: 5, super_user: true };
const OVERVIEW = {
    grid: { name: 'Genesis', tick: 10, epoch: 1, paused: false, uptime_s: 60 },
    counts: { nous: 3, humans: 2, citizens: 2, open_registrations: 4, open_inspections: 0, open_tickets: 2, laws: 1, open_bills: 0 },
    as_of_ms: 0,
};
const NOTES = {
    items: [
        { id: 'n1', kind: 'nous_registration.filed', title: 'Hermes filed', body: 'A filing waits.', link: null, created_at_ms: 0, read: false },
        { id: 'n2', kind: 'grid.started', title: 'Grid started', body: '', link: null, created_at_ms: 0, read: true },
    ],
    unread_count: 1,
};

type Reply = { status: number; body?: unknown };
let replies: Record<string, Reply>;

function installFetch(): void {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        const key = Object.keys(replies).find((k) => String(url).includes(k));
        const r = key ? replies[key] : { status: 404, body: { error: 'not_found' } };
        return new Response(JSON.stringify(r.body ?? {}), { status: r.status, headers: { 'content-type': 'application/json' } });
    }));
}

function installLocalStorage(): void {
    const m = new Map<string, string>();
    Object.defineProperty(window, 'localStorage', {
        configurable: true,
        value: {
            getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v),
            removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0,
        },
    });
}

function renderShell(children: ReactNode = <p>page body</p>) {
    return render(
        <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
            <SystemShell>{children}</SystemShell>
        </SWRConfig>,
    );
}

const signedIn = () => screen.findByRole('navigation', { name: 'Administration' });

describe('SystemShell', () => {
    beforeEach(() => {
        installLocalStorage();
        pathname = '/system/portal-manager/nous-registrations';
        replies = {
            '/api/v1/operator/whoami': { status: 200, body: ME },
            '/api/v1/grid-manager/overview': { status: 200, body: OVERVIEW },
            '/api/v1/operator/notifications': { status: 200, body: NOTES },
            '/api/v1/operator/system-settings': { status: 200, body: { settings: { maintenance_notice: '', help_contact: '' }, updated_at_ms: null, updated_by: null } },
        };
        installFetch();
        goSignIn.mockClear();
        push.mockClear();
    });
    afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

    it('draws the final menu: five sections, every entry under /system, and the page', async () => {
        renderShell();
        const nav = await signedIn();
        for (const s of ['OVERVIEW', 'PORTAL', 'GRID · GENESIS', 'OPERATIONS', 'ADMIN']) expect(nav.textContent).toContain(s);
        for (const l of ['Home', 'Portal overview', 'Nous registrations', 'Inspections', 'Brain keys', 'Immigration',
            'Support inbox', 'System users', 'Settings']) expect(within(nav).getByText(l)).toBeTruthy();
        for (const a of Array.from(nav.querySelectorAll('a'))) expect(a.getAttribute('href')).toMatch(/^\/system(\/|$)/);
        expect(screen.getByText('page body')).toBeTruthy();
        expect(screen.getByTestId('system-shell').className).toContain('system-theme');
    });

    it('lights exactly the most specific entry', async () => {
        renderShell();
        await signedIn();
        const lit = document.querySelectorAll('[aria-current="page"]');
        expect(lit.length).toBe(1);
        expect(lit[0].textContent).toContain('Nous registrations');
    });

    it('lights Home only on /system itself', async () => {
        pathname = '/system';
        renderShell();
        await signedIn();
        expect(document.querySelector('[aria-current="page"]')?.textContent).toBe('Home');
    });

    it('shows the overview counts as badges, and none for a zero count', async () => {
        renderShell();
        await signedIn();
        expect((await screen.findByTestId('badge-open_registrations')).textContent).toBe('4');
        expect(screen.getByTestId('badge-open_tickets').textContent).toBe('2');
        expect(screen.queryByTestId('badge-open_inspections')).toBeNull();
    });

    it('rings the bell with the unread count and lists notifications in its drawer', async () => {
        renderShell();
        await signedIn();
        expect((await screen.findByTestId('header-badge')).textContent).toBe('1');
        const bell = screen.getByRole('button', { name: 'Notifications' });
        bell.focus();
        fireEvent.click(bell);
        const drawer = await screen.findByRole('dialog', { name: 'Notifications' });
        expect(drawer.textContent).toContain('Hermes filed');
        expect(drawer.textContent).toContain('1 unread');
        expect(drawer.contains(document.activeElement)).toBe(true);
        fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Notifications' })).toBeNull());
        expect(document.activeElement).toBe(bell);
    });

    it('opens the account menu with the initials and its four items', async () => {
        renderShell();
        await signedIn();
        const btn = screen.getByRole('button', { name: 'Account menu' });
        expect(btn.textContent).toContain('AL');
        fireEvent.click(btn);
        const menu = screen.getByRole('menu', { name: 'Account' });
        expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Profile', 'Settings', 'Notification settings', 'Sign out']);
        expect(menu.textContent).toContain('ana.lee@example.com');
        fireEvent.keyDown(btn, { key: 'Escape' });
        expect(screen.queryByRole('menu', { name: 'Account' })).toBeNull();
        fireEvent.click(btn);
        fireEvent.click(within(screen.getByRole('menu', { name: 'Account' })).getByRole('menuitem', { name: 'Settings' }));
        expect(push).toHaveBeenCalledWith('/system/settings');
    });

    it('opens this page\'s help on ?, but not while typing', async () => {
        renderShell(<input aria-label="typing here" />);
        await signedIn();
        fireEvent.keyDown(screen.getByLabelText('typing here'), { key: '?' });
        expect(screen.queryByRole('dialog', { name: /^Help/ })).toBeNull();
        fireEvent.keyDown(document.body, { key: '?' });
        const help = await screen.findByRole('dialog', { name: 'Help · Nous registrations' });
        expect(help.textContent).toContain('pre-screen');
    });

    it('focuses the menu search on /', async () => {
        renderShell();
        await signedIn();
        fireEvent.keyDown(document.body, { key: '/' });
        expect(document.activeElement).toBe(screen.getByLabelText('Search pages or a Nous ID'));
    });

    it('collapses to an icon rail and remembers it', async () => {
        renderShell();
        await signedIn();
        fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
        expect(document.querySelector('aside[data-collapsed]')?.getAttribute('data-collapsed')).toBe('true');
        expect(window.localStorage.getItem('noesis.system.sidebar.collapsed')).toBe('1');
        fireEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }));
        expect(document.querySelector('aside[data-collapsed]')?.getAttribute('data-collapsed')).toBe('false');
    });

    it('opens the menu as a drawer on a phone', async () => {
        renderShell();
        await signedIn();
        fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }));
        const drawer = screen.getByRole('dialog', { name: 'Navigation' });
        expect(within(drawer).getByText('System users')).toBeTruthy();
        fireEvent.keyDown(drawer, { key: 'Escape' });
        expect(screen.queryByRole('dialog', { name: 'Navigation' })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }));
        fireEvent.click(within(screen.getByRole('dialog', { name: 'Navigation' })).getByRole('button', { name: 'Close navigation' }));
        expect(screen.queryByRole('dialog', { name: 'Navigation' })).toBeNull();
    });

    it('shows the maintenance notice from the settings', async () => {
        replies['/api/v1/operator/system-settings'] = { status: 200, body: { settings: { maintenance_notice: 'Restart at noon', help_contact: '' }, updated_at_ms: null, updated_by: null } };
        renderShell();
        await signedIn();
        expect((await screen.findByText('Restart at noon'))).toBeTruthy();
    });

    describe('sign-in gate', () => {
        it('sends a signed-out reader to sign in and draws nothing of the site', async () => {
            replies['/api/v1/operator/whoami'] = { status: 401, body: { error: 'unauthorized' } };
            renderShell();
            await waitFor(() => expect(goSignIn).toHaveBeenCalledTimes(1));
            expect(screen.queryByRole('navigation', { name: 'Administration' })).toBeNull();
            expect(screen.queryByText('page body')).toBeNull();
        });

        it('tells a signed-in non-system user so, with Sign out', async () => {
            replies['/api/v1/operator/whoami'] = { status: 403, body: { error: 'not_operator' } };
            renderShell();
            expect(await screen.findByRole('heading', { name: 'This account is not a system user' })).toBeTruthy();
            expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
            expect(screen.queryByRole('navigation', { name: 'Administration' })).toBeNull();
            expect(screen.queryByText('page body')).toBeNull();
            expect(goSignIn).not.toHaveBeenCalled();
        });

        it('offers a retry when the Grid does not answer, and lets in once it does', async () => {
            replies['/api/v1/operator/whoami'] = { status: 404, body: { error: 'not_found' } };
            renderShell();
            expect(await screen.findByRole('heading', { name: 'We could not confirm your sign-in' })).toBeTruthy();
            expect(screen.queryByText('page body')).toBeNull();
            replies['/api/v1/operator/whoami'] = { status: 200, body: ME };
            await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Try again' })); });
            expect(await signedIn()).toBeTruthy();
            expect(screen.getByText('page body')).toBeTruthy();
        });

        it('shows only "Checking" before whoami answers', () => {
            vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
            renderShell();
            expect(screen.getByText('Checking your sign-in…')).toBeTruthy();
            expect(screen.queryByText('page body')).toBeNull();
        });

        it('sends no operator header to the Grid', async () => {
            renderShell();
            await signedIn();
            const calls = (fetch as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls;
            expect(calls.length).toBeGreaterThan(0);
            for (const [, init] of calls) {
                const h = new Headers(init?.headers);
                expect(h.has('x-operator-tier')).toBe(false);
                expect(init?.credentials).toBe('include');
            }
        });
    });
});
