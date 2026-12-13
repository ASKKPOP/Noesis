import type { FastifyInstance } from 'fastify';
import { afterEach, expect, it, vi } from 'vitest';
import { CATALOG, NOT_FOR_NOUS } from '../../src/api/brain-catalog/index.js';
import { lookupPolicy } from '../../src/api/policy.js';
import { lookupClass } from '../../src/api/route-class.js';
import { AuditChain } from '../../src/audit/chain.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { SpatialMap } from '../../src/space/map.js';

const path = '/api/v1/research/eia';
const officialSource = 'https://www.eia.gov/electricity/gridmonitor/sixMonthFiles/EIA930_BALANCE_2026_Jul_Dec.csv';
const header = '"Balancing Authority","UTC Time at End of Hour","Demand (MW)"\n';
const sample = header + 'CISO,11/29/2026 12:00:00 AM,123\nCISO,12/13/2026 12:00:00 AM,456\n';
let app: FastifyInstance | undefined;

afterEach(async () => {
    await app?.close();
    app = undefined;
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

async function routeAt(date: string, fetcher: typeof fetch) {
    vi.resetModules();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(date));
    vi.stubGlobal('fetch', fetcher);
    vi.stubEnv('GRID_IMMIGRATION_MODE', 'enforce');
    const { buildServer } = await import('../../src/api/server.js');
    app = buildServer({
        clock: new WorldClock({ tickRateMs: 100_000 }),
        space: new SpatialMap(),
        logos: new LogosEngine(),
        audit: new AuditChain(),
        gridName: 'genesis',
    });
    return app;
}

it('declares the public read outside the Grid border and excludes it from model tools', () => {
    const key = `GET ${path}`;
    expect(lookupPolicy('GET', path)).toBe('public');
    expect(lookupClass('GET', path)).toBe('outside');
    expect(CATALOG.some(tool => tool.route === key)).toBe(false);
    expect(NOT_FOR_NOUS[key]).toBeTruthy();
});

it('shares a bounded official fetch and returns only public readings', async () => {
    const fetcher = vi.fn(async () => new Response(sample));
    const server = await routeAt('2026-12-13T12:00:00Z', fetcher);
    const [first, second] = await Promise.all([
        server.inject({ url: path }),
        server.inject({
            url: `${path}?source=https://example.invalid/private`,
            headers: { authorization: 'Bearer caller-token', cookie: 'portal=caller-cookie' },
        }),
    ]);
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    const body = first.json();
    expect(second.json()).toEqual(body);
    expect(body).toEqual({
        startUtc: '2026-11-29T00:00:00Z',
        values: [123, ...Array<null>(335).fill(null)],
        series: 'CISO · EIA-930 demand (MW) · UTC hour ending',
        sourceUrl: officialSource,
        isSimulation: false,
    });
    expect(fetcher.mock.calls).toEqual([[officialSource, {
        redirect: 'error', cache: 'no-store', signal: expect.any(AbortSignal),
    }]]);

    vi.setSystemTime(new Date('2026-12-13T12:59:59Z'));
    expect((await server.inject(path)).json()).toEqual(body);
    expect(fetcher).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date('2026-12-13T13:00:00Z'));
    expect((await server.inject(path)).json()).toEqual(body);
    expect(fetcher).toHaveBeenCalledTimes(2);
});

it('uses the previous half-year at the start of January and suppresses immediate retries', async () => {
    const fetcher = vi.fn(async () => new Response('Unavailable', { status: 503 }));
    const server = await routeAt('2027-01-04T01:00:00Z', fetcher);
    const failure = await server.inject(path);
    expect(failure.statusCode).toBe(502);
    expect(failure.json()).toEqual({ error: 'eia_unavailable' });
    expect((await server.inject(path)).statusCode).toBe(502);
    expect(fetcher.mock.calls).toEqual([[officialSource, expect.any(Object)]]);
    vi.setSystemTime(new Date('2027-01-04T01:01:00Z'));
    await server.inject(path);
    expect(fetcher).toHaveBeenCalledTimes(2);
});

it('returns a retryable failure when the upstream body errors mid-stream', async () => {
    const fetcher = vi.fn(async () => new Response(new ReadableStream({
        pull(controller) { controller.error(new Error('EIA disconnected')); },
    })));
    const server = await routeAt('2026-12-13T12:00:00Z', fetcher);
    expect((await server.inject(path)).statusCode).toBe(502);
});

it('cancels an upstream body that exceeds the CSV line limit', async () => {
    const cancel = vi.fn();
    const fetcher = vi.fn(async () => new Response(new ReadableStream({
        start(controller) {
            controller.enqueue(new TextEncoder().encode(header + 'C'.repeat(65537)));
        },
        cancel,
    })));
    const server = await routeAt('2026-12-13T12:00:00Z', fetcher);
    expect((await server.inject(path)).statusCode).toBe(502);
    expect(cancel).toHaveBeenCalledTimes(1);
});

it('cancels an upstream body that exceeds the total byte limit', async () => {
    const cancel = vi.fn();
    const fetcher = vi.fn(async () => new Response(new ReadableStream({
        start(controller) {
            controller.enqueue(new Uint8Array(64 * 1024 * 1024 + 1));
        },
        cancel,
    })));
    const server = await routeAt('2026-12-13T12:00:00Z', fetcher);
    expect((await server.inject(path)).statusCode).toBe(502);
    expect(cancel).toHaveBeenCalledTimes(1);
});
