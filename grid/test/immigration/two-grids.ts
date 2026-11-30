/**
 * Two in-process Grids for the foreign-passport tests (design §5.3: proven against a second test
 * Grid because no second real Grid runs yet). Same route code, different names. Only I/O is
 * replaced: the civic registry is an in-memory table, and `fetch` is routed to the Grid's own
 * Fastify instance by `inject` (no sockets).
 */
import Fastify, { type FastifyInstance } from 'fastify';
import { registerPortalCrossGridRoutes } from '../../src/api/routes/portal-cross-grid.js';
import type { GridServices } from '../../src/api/server.js';
import type { ForeignConfirmer } from '../../src/immigration/foreign.js';

export interface CivicRow { status: 'active' | 'revoked'; frozen: unknown }

/** An in-memory civic_did_registry keyed by (grid_name, existence_did), as the real store is. */
export class MemCivicStore {
    readonly rows = new Map<string, CivicRow>();
    failing = false;
    private key(grid: string, did: string): string { return `${grid}\u0000${did}`; }
    join(grid: string, did: string): void { this.rows.set(this.key(grid, did), { status: 'active', frozen: 0 }); }
    /** Set the raw `frozen` column (1 = frozen; the real column may surprise: null, '1', 2…). */
    setFrozen(grid: string, did: string, frozen: unknown): void {
        const r = this.rows.get(this.key(grid, did));
        if (r) r.frozen = frozen;
    }
    revoke(grid: string, did: string): void {
        const r = this.rows.get(this.key(grid, did));
        if (r) r.status = 'revoked';
    }
    /** CivicDidStore.getCitizenshipRow: the raw columns, unconverted. */
    async getCitizenshipRow(grid: string, did: string): Promise<{ grid_name: unknown; status: unknown; frozen: unknown } | null> {
        if (this.failing) throw new Error('db down');
        const r = this.rows.get(this.key(grid, did));
        return r ? { grid_name: grid, status: r.status, frozen: r.frozen } : null;
    }
}

export function makeGrid(gridName: string, store: MemCivicStore, foreignConfirmer?: ForeignConfirmer): FastifyInstance {
    const services = { gridName, civicDidStore: store, foreignConfirmer } as unknown as GridServices;
    const app = Fastify({ logger: false });
    registerPortalCrossGridRoutes(app, services);
    return app;
}

/** A `fetch` that reaches in-process Grids by base URL. Unknown hosts reject like a refused socket. */
export function inProcessFetch(grids: Record<string, FastifyInstance>): typeof fetch {
    return (async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
        const app = grids[url.origin];
        if (!app) throw new TypeError('fetch failed: ECONNREFUSED');
        if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
        const res = await app.inject({ method: (init?.method ?? 'GET') as 'GET', url: url.pathname + url.search });
        return new Response(res.body, { status: res.statusCode, headers: { 'content-type': String(res.headers['content-type'] ?? 'application/json') } });
    }) as typeof fetch;
}
