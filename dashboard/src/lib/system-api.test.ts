/** systemFetch: the admin site's one way to the Grid. */
import { afterEach, describe, expect, it, vi } from 'vitest';

const goSignIn = vi.fn();
vi.mock('./system-redirect', () => ({ goSignIn: () => goSignIn() }));

import { systemFetch } from './system-api';

const resp = (body: unknown, status = 200): Response =>
    ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); goSignIn.mockReset(); });

describe('systemFetch', () => {
    it('calls the Grid origin with the session cookie and no operator header', async () => {
        vi.stubEnv('NEXT_PUBLIC_GRID_ORIGIN', 'http://grid.test');
        const f = vi.fn(async () => resp({ a: 1 }));
        vi.stubGlobal('fetch', f);
        expect(await systemFetch('/api/v1/operator/whoami')).toEqual({ ok: true, data: { a: 1 } });
        const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe('http://grid.test/api/v1/operator/whoami');
        expect(init.credentials).toBe('include');
        const headers = init.headers as Record<string, string>;
        expect(Object.keys(headers).some((h) => h.toLowerCase().startsWith('x-operator'))).toBe(false);
    });

    it('sends a JSON body with its content type', async () => {
        const f = vi.fn(async () => resp({ ok: true }));
        vi.stubGlobal('fetch', f);
        await systemFetch('/x', { method: 'PUT', json: { settings: { maintenance_notice: 'hi' } } });
        const [, init] = f.mock.calls[0] as unknown as [string, RequestInit];
        expect(init.method).toBe('PUT');
        expect((init.headers as Record<string, string>)['content-type']).toBe('application/json');
        expect(JSON.parse(init.body as string)).toEqual({ settings: { maintenance_notice: 'hi' } });
    });

    it('returns the Grid error code and status on a refusal', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => resp({ error: 'not_super_user' }, 403)));
        expect(await systemFetch('/x')).toEqual({ ok: false, status: 403, error: 'not_super_user' });
        vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, json: async () => { throw new Error('html'); } }) as unknown as Response));
        expect(await systemFetch('/x')).toEqual({ ok: false, status: 404, error: 'http_404' });
        expect(goSignIn).not.toHaveBeenCalled();
    });

    it('a 401 sends the browser to sign in', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => resp({ error: 'portal_session_required' }, 401)));
        expect(await systemFetch('/x')).toEqual({ ok: false, status: 401, error: 'portal_session_required' });
        expect(goSignIn).toHaveBeenCalledOnce();
    });

    it("the border's 401 and a kept 401 do not", async () => {
        vi.stubGlobal('fetch', vi.fn(async () => resp({ error: 'immigration_required' }, 401)));
        await systemFetch('/x');
        vi.stubGlobal('fetch', vi.fn(async () => resp({ error: 'portal_session_required' }, 401)));
        await systemFetch('/x', { keepUnauthorized: true });
        expect(goSignIn).not.toHaveBeenCalled();
    });

    it('no answer is status 0; an abort is thrown', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
        expect(await systemFetch('/x')).toEqual({ ok: false, status: 0, error: 'network' });
        vi.stubGlobal('fetch', vi.fn(async () => { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }));
        await expect(systemFetch('/x')).rejects.toThrow('aborted');
    });
});
