/**
 * Tests for grid-operator-actions — specifically exportReplay border 401 handling
 * (Wave-D2: do not redirect to sign-in on 401 immigration_required; still redirect
 * on genuine 401 unauthorized / non-JSON 401).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const goSignIn = vi.fn();
vi.mock('./system-redirect', () => ({ goSignIn: () => goSignIn() }));

import { exportReplay } from './grid-operator-actions';

const jsonResp = (body: unknown, status: number): Response =>
    ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;

afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    goSignIn.mockReset();
});

describe('exportReplay', () => {
    it('does NOT call goSignIn on 401 immigration_required and returns the border refusal', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => jsonResp({ error: 'immigration_required', border: '/map' }, 401)),
        );

        const result = await exportReplay(0, 10);

        expect(result).toEqual({ ok: false, status: 401, error: 'immigration_required' });
        expect(goSignIn).not.toHaveBeenCalled();
    });

    it('calls goSignIn on genuine 401 unauthorized', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => jsonResp({ error: 'unauthorized' }, 401)),
        );

        const result = await exportReplay(0, 10);

        expect(result).toEqual({ ok: false, status: 401, error: 'unauthorized' });
        expect(goSignIn).toHaveBeenCalledOnce();
    });

    it('calls goSignIn on non-JSON 401 and falls back to http_401', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => ({
                ok: false,
                status: 401,
                json: async () => {
                    throw new SyntaxError('unexpected token');
                },
            }) as unknown as Response),
        );

        const result = await exportReplay(0, 10);

        expect(result).toEqual({ ok: false, status: 401, error: 'http_401' });
        expect(goSignIn).toHaveBeenCalledOnce();
    });

    it('sends POST with credentials=include and returns tarball blob on 200', async () => {
        vi.stubEnv('NEXT_PUBLIC_GRID_ORIGIN', 'http://grid.test');
        const tarBlob = new Blob(['tar-bytes'], { type: 'application/x-tar' });
        const fetchMock = vi.fn(async () => ({
            ok: true,
            status: 200,
            blob: async () => tarBlob,
        }) as unknown as Response);
        vi.stubGlobal('fetch', fetchMock);

        const result = await exportReplay(5, 25);

        expect(result).toEqual({ ok: true, data: { blob: tarBlob, filename: 'replay-5-25.tar' } });
        expect(goSignIn).not.toHaveBeenCalled();
        const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe('http://grid.test/api/v1/operator/replay/export');
        expect(init.method).toBe('POST');
        expect(init.credentials).toBe('include');
        expect(JSON.parse(init.body as string)).toEqual({ start_tick: 5, end_tick: 25 });
    });

    it('returns status 0 network error without calling goSignIn on fetch failure', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));

        const result = await exportReplay(0, 10);

        expect(result).toEqual({ ok: false, status: 0, error: 'network' });
        expect(goSignIn).not.toHaveBeenCalled();
    });
});
