/** The System users page: a super user adds and removes administrators of the system site. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import SystemUsersView from './SystemUsersView';
import SystemUsersPage from './page';
import { addSystemOperator, listSystemOperators, removeSystemOperator, type SystemOperator } from '@/lib/api/system-operators';

function jsonResp(body: unknown, status = 200): Response {
    return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

const ENV: SystemOperator = { operator_id: 'op-env', tier: 5, source: 'env', email: 'root@noesiis.com', did_hash: 'h1', added_at_ms: null, added_by_operator_id: null };
const DB: SystemOperator = { operator_id: 'op-db', tier: 2, source: 'db', email: 'ana@example.com', did_hash: 'h2', added_at_ms: Date.UTC(2026, 11, 6), added_by_operator_id: 'op-env' };
const NOMAIL: SystemOperator = { ...DB, operator_id: 'op-x', email: null, tier: 4, added_at_ms: null };

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const okList = (rows: SystemOperator[]) => vi.fn(async () => ({ ok: true as const, data: rows }));

function rows(): HTMLElement[] { return within(screen.getByRole('table')).getAllByRole('row').slice(1); }

function fill(email = 'new@example.com', tier = '3', note = 'New reviewer, asked in person') {
    fireEvent.change(screen.getByLabelText('System user: email'), { target: { value: email } });
    fireEvent.change(screen.getByLabelText('System user: permission'), { target: { value: tier } });
    fireEvent.change(screen.getByLabelText('System user: note'), { target: { value: note } });
}

describe('SystemUsersView', () => {
    it('lists each system user with permission, source and since-date', async () => {
        render(<SystemUsersView list={okList([ENV, DB, NOMAIL])} />);
        await waitFor(() => expect(rows()).toHaveLength(3));
        const [env, db, nomail] = rows().map((r) => r.textContent ?? '');
        expect(env).toContain('root@noesiis.com'); expect(env).toContain('H5 Sovereign'); expect(env).toContain('Super user (fixed)'); expect(env).toContain('—');
        expect(db).toContain('ana@example.com'); expect(db).toContain('H2 Reviewer'); expect(db).toContain('Added'); expect(db).toContain('2026-12-06');
        expect(nomail).toContain('—'); expect(nomail).toContain('H4 Driver');
    });

    it('offers Remove only on rows added here', async () => {
        render(<SystemUsersView list={okList([ENV, DB])} />);
        await waitFor(() => expect(rows()).toHaveLength(2));
        expect(within(rows()[0]).queryByRole('button', { name: 'Remove' })).toBeNull();
        expect(within(rows()[1]).getByRole('button', { name: 'Remove' })).toBeTruthy();
    });

    it('does nothing when the Remove question is cancelled', async () => {
        vi.spyOn(window, 'confirm').mockReturnValue(false);
        const remove = vi.fn(removeSystemOperator);
        const list = okList([ENV, DB]);
        render(<SystemUsersView list={list} remove={remove} />);
        await waitFor(() => expect(rows()).toHaveLength(2));
        fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
        expect(window.confirm).toHaveBeenCalledOnce();
        expect(remove).not.toHaveBeenCalled();
        expect(list).toHaveBeenCalledOnce();
    });

    it('removes after a yes, with DELETE and the session, then reloads', async () => {
        vi.spyOn(window, 'confirm').mockReturnValue(true);
        const fetchMock = vi.fn(async () => jsonResp({ ok: true }));
        vi.stubGlobal('fetch', fetchMock);
        const list = vi.fn().mockResolvedValueOnce({ ok: true, data: [ENV, DB] }).mockResolvedValueOnce({ ok: true, data: [ENV] });
        render(<SystemUsersView list={list} />);
        await waitFor(() => expect(rows()).toHaveLength(2));
        fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
        await waitFor(() => expect(rows()).toHaveLength(1));
        const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toMatch(/\/api\/v1\/portal-manager\/system-operators\/op-db$/);
        expect(init.method).toBe('DELETE');
        expect(init.credentials).toBe('include');
        expect(init.body).toBeUndefined();
        expect(new Headers(init.headers).has('content-type')).toBe(false);
    });

    it('adds with POST {email, tier, note}, reloads the list and clears the form', async () => {
        const fetchMock = vi.fn(async () => jsonResp({ ok: true, operator_id: 'op-new', tier: 3 }));
        vi.stubGlobal('fetch', fetchMock);
        const NEW: SystemOperator = { ...DB, operator_id: 'op-new', email: 'new@example.com', tier: 3 };
        const list = vi.fn().mockResolvedValueOnce({ ok: true, data: [ENV] }).mockResolvedValueOnce({ ok: true, data: [ENV, NEW] });
        render(<SystemUsersView list={list} add={addSystemOperator} />);
        await waitFor(() => expect(rows()).toHaveLength(1));
        expect((screen.getByLabelText('System user: permission') as HTMLSelectElement).value).toBe('5');
        const btn = screen.getByRole('button', { name: 'Add system user' }) as HTMLButtonElement;
        expect(btn.disabled).toBe(true);
        fill();
        fireEvent.click(btn);
        await waitFor(() => expect(rows()).toHaveLength(2));
        expect(screen.getByRole('status').textContent).toContain('H3 Partner');
        const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toMatch(/\/api\/v1\/portal-manager\/system-operators$/);
        expect(init.method).toBe('POST');
        expect(init.credentials).toBe('include');
        expect(JSON.parse(init.body as string)).toEqual({ email: 'new@example.com', tier: 3, note: 'New reviewer, asked in person' });
        expect((screen.getByLabelText('System user: email') as HTMLInputElement).value).toBe('');
        expect((screen.getByLabelText('System user: permission') as HTMLSelectElement).value).toBe('5');
        expect((screen.getByLabelText('System user: note') as HTMLTextAreaElement).value).toBe('');
    });

    it('says in plain words why the Grid refused an add', async () => {
        for (const [code, status, words] of [
            ['no_account_for_email', 404, 'No noesiis.com account has this email. Ask them to sign up on noesiis.com first.'],
            ['already_operator', 409, 'a system user already'],
            ['super_user', 409, 'a super user already'],
            ['super_user_required', 403, 'Only a super user'],
        ] as const) {
            vi.stubGlobal('fetch', vi.fn(async () => jsonResp({ error: code }, status)));
            render(<SystemUsersView list={okList([ENV])} />);
            await waitFor(() => expect(rows()).toHaveLength(1));
            fill();
            fireEvent.click(screen.getByRole('button', { name: 'Add system user' }));
            expect((await screen.findByRole('alert')).textContent).toContain(words);
            cleanup();
        }
    });

    it('shows the refusal in place of the table when the viewer is not a super user', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => jsonResp({ error: 'super_user_required' }, 403)));
        render(<SystemUsersView list={listSystemOperators} />);
        expect((await screen.findByTestId('list-refused')).textContent).toBe('Only a super user can add or remove system users.');
        expect(screen.queryByRole('table')).toBeNull();
    });

    it('is the System users page', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => jsonResp({ operators: [ENV] })));
        render(<SystemUsersPage />);
        expect(await screen.findByText('root@noesiis.com')).toBeTruthy();
        expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('System users');
    });
});
