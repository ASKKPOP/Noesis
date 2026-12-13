import { afterEach, expect, it, vi } from 'vitest';
import { GET } from './route';

afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
});

it('passes public readings through the internal service without forwarding identity', async () => {
    vi.stubEnv('GRID_SERVICE_ORIGIN', 'http://grid:8080');
    vi.stubEnv('NEXT_PUBLIC_GRID_ORIGIN', 'https://api.noesiis.com');
    const result = { values: [400, null], isSimulation: false };
    const fetcher = vi.fn(async () => new Response(JSON.stringify(result), {
        headers: { 'Set-Cookie': 'fixture=test' },
    }));
    vi.stubGlobal('fetch', fetcher);
    const reply = await GET();
    expect(await reply.json()).toEqual(result);
    expect(reply.headers.has('set-cookie')).toBe(false);
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(
        new URL('http://grid:8080/api/v1/research/eia'),
        { cache: 'no-store', redirect: 'error', signal: expect.any(AbortSignal) },
    );
});

it('uses the configured public Grid origin for a standalone Dashboard', async () => {
    vi.stubEnv('GRID_SERVICE_ORIGIN', undefined);
    vi.stubEnv('NEXT_PUBLIC_GRID_ORIGIN', 'https://api.noesiis.com');
    const fetcher = vi.fn(async () => new Response(null, { status: 503 }));
    vi.stubGlobal('fetch', fetcher);
    const reply = await GET();
    expect(reply.status).toBe(502);
    expect(await reply.json()).toEqual({ error: 'eia_unavailable' });
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(
        new URL('https://api.noesiis.com/api/v1/research/eia'),
        { cache: 'no-store', redirect: 'error', signal: expect.any(AbortSignal) },
    );
});

it('keeps network failures private', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('test internal address')));
    const reply = await GET();
    expect(reply.status).toBe(502);
    expect(await reply.json()).toEqual({ error: 'eia_unavailable' });
});
