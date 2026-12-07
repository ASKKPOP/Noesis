/**
 * Test harness for the Grid · Genesis admin pages: a fetch stub that answers by path, records every
 * call, and a render with a fresh SWR cache. Each test file mocks `useSystemUser` itself (vi.hoisted).
 */
import { render } from '@testing-library/react';
import { SWRConfig } from 'swr';
import type { ReactElement } from 'react';
import { vi } from 'vitest';

export type Reply = { status: number; body?: unknown } | (() => Promise<never>);

export interface Call { url: string; path: string; method: string; body: unknown; init: RequestInit }

/** Stub fetch: the longest key that the request path starts with answers (query ignored unless the key has one). */
export function installGrid(replies: Record<string, Reply>): Call[] {
    const calls: Call[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
        const u = new URL(String(url));
        const path = `${u.pathname}${u.search}`;
        calls.push({ url: String(url), path, method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : undefined, init });
        const key = Object.keys(replies).filter((k) => (k.includes('?') ? path.startsWith(k) : u.pathname === k || path.startsWith(`${k}?`)))
            .sort((a, b) => b.length - a.length)[0];
        const r = key ? replies[key] : { status: 404, body: { error: 'not_found' } };
        if (typeof r === 'function') return r();
        return new Response(JSON.stringify(r.body ?? {}), { status: r.status, headers: { 'content-type': 'application/json' } });
    }));
    return calls;
}

export function renderPage(el: ReactElement) {
    return render(<SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>{el}</SWRConfig>);
}

/** A request that never answers (the loading state). */
export const pending: Reply = () => new Promise<never>(() => {});

export const list = <T,>(items: T[], extra: object = {}) => ({ status: 200, body: { items, total: items.length, as_of_ms: AS_OF, ...extra } });
export const part = <T,>(items: T[], extra: object = {}) => ({ items, total: items.length, ...extra });

export const AS_OF = Date.UTC(2026, 11, 7, 9, 30);

/** No call carried the retired operator header, and every call sent the session cookie. */
export function expectSessionOnly(calls: Call[]): void {
    for (const c of calls) {
        if (c.init.credentials !== 'include') throw new Error(`${c.path} sent without credentials: 'include'`);
        const h = (c.init.headers ?? {}) as Record<string, string>;
        if (Object.keys(h).some((k) => k.toLowerCase().startsWith('x-operator'))) throw new Error(`${c.path} sent an x-operator header`);
    }
}
