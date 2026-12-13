import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

const header = '"Balancing Authority","UTC Time at End of Hour","Demand (MW)"\n';
const sample = header + 'CISO,11/29/2026 12:00:00 AM,123\nCISO,12/13/2026 12:00:00 AM,456\n';

async function routeAt(date: string, fetcher: typeof fetch) {
    vi.resetModules();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(date));
    vi.stubGlobal('fetch', fetcher);
    return (await import('./route')).GET;
}

it('shares one bounded official fetch and returns only public readings', async () => {
    const fetcher = vi.fn(async () => new Response(sample));
    const get = await routeAt('2026-12-13T12:00:00Z', fetcher);
    const [first, second] = await Promise.all([get(), get()]);
    expect(first.status).toBe(200);
    const body = await first.json();
    expect(await second.json()).toEqual(body);
    expect(body).toMatchObject({ startUtc: '2026-11-29T00:00:00Z', isSimulation: false });
    expect(body.values).toHaveLength(336);
    expect(body.values[0]).toBe(123);
    expect(body.values[1]).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith(
        'https://www.eia.gov/electricity/gridmonitor/sixMonthFiles/EIA930_BALANCE_2026_Jul_Dec.csv',
        expect.objectContaining({ redirect: 'error', cache: 'no-store' }),
    );
});

it('uses the previous half-year at the start of January and suppresses immediate retries', async () => {
    const fetcher = vi.fn(async () => new Response('Unavailable', { status: 503 }));
    const get = await routeAt('2027-01-04T01:00:00Z', fetcher);
    expect((await get()).status).toBe(502);
    expect(await (await get()).json()).toEqual({ error: 'eia_unavailable' });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0]).toEqual([
        'https://www.eia.gov/electricity/gridmonitor/sixMonthFiles/EIA930_BALANCE_2026_Jul_Dec.csv',
        expect.any(Object),
    ]);
    vi.advanceTimersByTime(60001);
    await get();
    expect(fetcher).toHaveBeenCalledTimes(2);
});

it('returns a retryable failure when the upstream body errors mid-stream', async () => {
    const fetcher = vi.fn(async () => new Response(new ReadableStream({
        pull(controller) { controller.error(new Error('EIA disconnected')); },
    })));
    const get = await routeAt('2026-12-13T12:00:00Z', fetcher);
    expect((await get()).status).toBe(502);
});
