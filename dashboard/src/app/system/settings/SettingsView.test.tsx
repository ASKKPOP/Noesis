/** Settings (/system/settings): profile, preferences, sessions, and the super-user-only System section. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SWRConfig } from 'swr';

vi.mock('next/navigation', () => ({ usePathname: () => '/system/settings', useRouter: () => ({ push: vi.fn() }), useParams: () => ({}) }));
vi.mock('@/lib/system-redirect', () => ({ goSignIn: vi.fn() }));

import SettingsView from './SettingsView';
import type { Whoami } from '@/lib/system-api';

const SUPER: Whoami = { operator_id: 'op-1', did: 'did:noesis:human:0xabc', email: 'root@example.test', tier: 5, super_user: true };
const PLAIN: Whoami = { ...SUPER, operator_id: 'op-2', email: 'ana@example.test', tier: 2, super_user: false };

type Reply = { status: number; body?: unknown };
let replies: Record<string, Reply>;
let calls: { method: string; url: string; body: unknown }[];

function installFetch(): void {
    calls = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? 'GET';
        calls.push({ method, url: String(url), body: init?.body ? JSON.parse(String(init.body)) : undefined });
        const key = Object.keys(replies).filter((k) => { const [m, p] = k.split(' '); return m === method && String(url).includes(p!); })
            .sort((a, b) => b.length - a.length)[0];
        const r = key ? replies[key]! : { status: 404, body: { error: 'not_found' } };
        return new Response(JSON.stringify(r.body ?? {}), { status: r.status, headers: { 'content-type': 'application/json' } });
    }));
}

const view = (me: Whoami, tab: string | null) => render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}><SettingsView me={me} tab={tab} /></SWRConfig>,
);
const sections = () => within(screen.getByRole('navigation', { name: 'Settings sections' })).getAllByRole('link').map((a) => a.textContent);

beforeEach(() => {
    replies = {
        'GET /api/v1/operator/me/preferences': { status: 200, body: { muted_kinds: ['support.ticket_opened'], timezone: 'Europe/Berlin' } },
        'PUT /api/v1/operator/me/preferences': { status: 200, body: { muted_kinds: ['grid.started'], timezone: 'Asia/Seoul' } },
        'GET /api/v1/operator/sessions': { status: 200, body: { items: [
            { id: 'aaaaaaaaaaaa', created_at_ms: Date.UTC(2026, 11, 6), expires_at_ms: Date.UTC(2026, 11, 20), current: true },
            { id: 'bbbbbbbbbbbb', created_at_ms: null, expires_at_ms: Date.UTC(2026, 11, 13), current: false },
        ] } },
        'POST /api/v1/operator/sessions/bbbbbbbbbbbb/revoke': { status: 200, body: { ok: true } },
        'POST /api/v1/operator/sessions/revoke-others': { status: 200, body: { ok: true, revoked: 1 } },
        'GET /api/v1/operator/system-settings': { status: 200, body: { settings: { maintenance_notice: '', help_contact: 'Ask in #ops' }, updated_at_ms: null, updated_by: null } },
        'PUT /api/v1/operator/system-settings': { status: 200, body: { settings: { maintenance_notice: 'Down at 9', help_contact: 'Ask in #ops' }, updated_at_ms: 1, updated_by: 'op-1' } },
    };
    installFetch();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('SettingsView', () => {
    it('shows the profile, and the System section to a super user only', () => {
        view(SUPER, null);
        expect(sections()).toEqual(['Profile', 'Preferences', 'Sessions', 'System']);
        expect(screen.getByText('root@example.test')).toBeTruthy();
        expect(screen.getByText('H5 Sovereign')).toBeTruthy();
        expect(screen.getByText('did:noesis:human:0xabc')).toBeTruthy();
        cleanup();
        view(PLAIN, 'system');
        expect(sections()).toEqual(['Profile', 'Preferences', 'Sessions']);
        expect(screen.getByText('ana@example.test')).toBeTruthy(); // falls back to Profile
        expect(screen.queryByLabelText('Maintenance notice')).toBeNull();
        expect(calls.some((c) => c.url.includes('/system-settings'))).toBe(false);
    });

    it('the account menu\'s "Notification settings" opens Preferences', async () => {
        view(PLAIN, 'notifications');
        expect(await screen.findByLabelText('Time zone')).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Preferences' }).getAttribute('aria-current')).toBe('page');
    });

    it('saves muted kinds (registry order) and the time zone with PUT', async () => {
        view(PLAIN, 'preferences');
        const support = await screen.findByLabelText('Show: Support ticket opened') as HTMLInputElement;
        expect(support.checked).toBe(false);
        expect((screen.getByLabelText('Time zone') as HTMLSelectElement).value).toBe('Europe/Berlin');
        fireEvent.click(support);
        fireEvent.click(screen.getByLabelText('Show: Grid started'));
        fireEvent.change(screen.getByLabelText('Time zone'), { target: { value: 'Asia/Seoul' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save preferences' }));
        await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
        expect(calls.find((c) => c.method === 'PUT')).toMatchObject({ url: expect.stringContaining('/api/v1/operator/me/preferences'), body: { muted_kinds: ['grid.started'], timezone: 'Asia/Seoul' } });
    });

    it('says why a preferences save was refused', async () => {
        replies['PUT /api/v1/operator/me/preferences'] = { status: 400, body: { error: 'invalid_timezone' } };
        view(PLAIN, 'preferences');
        fireEvent.click(await screen.findByRole('button', { name: 'Save preferences' }));
        expect((await screen.findByRole('alert')).textContent).toContain('That time zone is not one the Grid knows.');
    });

    it('lists sessions, marks this browser, and ends another after a confirmation', async () => {
        view(PLAIN, 'sessions');
        const rows = (await screen.findAllByRole('row')).slice(1);
        expect(rows).toHaveLength(2);
        expect(within(rows[0]!).getByText('This browser')).toBeTruthy();
        expect(within(rows[0]!).getByRole('button', { name: 'Sign out' })).toBeTruthy();
        fireEvent.click(within(rows[1]!).getByRole('button', { name: 'End session' }));
        const dialog = screen.getByRole('dialog', { name: 'End this session?' });
        expect(calls.some((c) => c.method === 'POST')).toBe(false);
        fireEvent.click(within(dialog).getByRole('button', { name: 'End session' }));
        await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/api/v1/operator/sessions/bbbbbbbbbbbb/revoke'))).toBe(true));
        await waitFor(() => expect(calls.filter((c) => c.method === 'GET' && c.url.endsWith('/sessions')).length).toBe(2));
    });

    it('signs out the other sessions; a refused revoke is explained', async () => {
        view(PLAIN, 'sessions');
        fireEvent.click(await screen.findByRole('button', { name: 'Sign out other sessions' }));
        fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Sign them out' }));
        await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/revoke-others'))).toBe(true));

        replies['POST /api/v1/operator/sessions/bbbbbbbbbbbb/revoke'] = { status: 404, body: { error: 'session_not_found' } };
        const rows = screen.getAllByRole('row').slice(1);
        fireEvent.click(within(rows[1]!).getByRole('button', { name: 'End session' }));
        fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'End session' }));
        expect((await screen.findByRole('alert')).textContent).toContain('That session has already ended.');
    });

    it('a super user changes the system settings with PUT; the counter follows; a refusal is explained', async () => {
        view(SUPER, 'system');
        const notice = await screen.findByLabelText('Maintenance notice') as HTMLTextAreaElement;
        expect(notice.maxLength).toBe(280);
        const save = screen.getByRole('button', { name: 'Save system settings' }) as HTMLButtonElement;
        expect(save.disabled).toBe(true);
        fireEvent.change(notice, { target: { value: 'Down at 9' } });
        expect(screen.getByText('9 / 280')).toBeTruthy();
        expect(save.disabled).toBe(false);
        fireEvent.click(save);
        await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
        expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({ settings: { maintenance_notice: 'Down at 9', help_contact: 'Ask in #ops' } });

        cleanup();
        replies['PUT /api/v1/operator/system-settings'] = { status: 403, body: { error: 'super_user_required' } };
        view(SUPER, 'system');
        fireEvent.change(await screen.findByLabelText('Help contact'), { target: { value: 'x' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save system settings' }));
        expect((await screen.findByRole('alert')).textContent).toContain('Only a super user can change the system settings.');
    });
});
