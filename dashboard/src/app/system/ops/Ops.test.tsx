/** Server (/system/ops/server): two-tab read-only view of GET /api/v1/operator/ops/status, plus /system/ops/releases redirect. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { SWRConfig } from 'swr';

const redirectMock = vi.fn((url: string) => { throw new Error(`NEXT_REDIRECT:${url}`); });
let search = new URLSearchParams();

vi.mock('next/navigation', () => ({
    usePathname: () => '/system/ops/server',
    useRouter: () => ({ push: vi.fn() }),
    useSearchParams: () => search,
    redirect: (url: string) => redirectMock(url),
}));
vi.mock('@/lib/system-redirect', () => ({ goSignIn: vi.fn() }));

import ReleasesPage from './releases/page';
import ServerPage from './server/page';

const snapshot = (over: Record<string, unknown> = {}) => ({
    version: 1,
    generated_at_ms: Date.now(),
    git: { commit: '454554e8aabbccddeeff00112233445566778899', branch: 'main', committed_at_ms: Date.UTC(2026, 11, 7, 3, 0), subject: 'Merge pull request #382' },
    containers: [
        { name: 'noesis-grid', service: 'grid', image: 'noesiis-grid', state: 'running', status: 'Up 2 hours (healthy)', created_at: '2026-12-07 03:55:12 +0000 UTC' },
        { name: 'noesis-coturn', service: 'coturn', image: 'coturn/coturn', state: 'exited', status: 'Exited (0) 3 days ago', created_at: 'not a time' },
    ],
    disk: { mount: '/', size_bytes: 48_000_000_000, used_bytes: 38_400_000_000, free_bytes: 9_600_000_000, used_pct: 80 },
    memory: { total_bytes: 8_000_000_000, available_bytes: 2_000_000_000 },
    docker: [{ type: 'Images', total: '120', active: '9', size: '26.5GB', reclaimable: '13.2GB (49%)' }],
    backup: { at_ms: Date.now() - 3_600_000, file: 'noesis-20261207-0310.sql.gz', bytes: 52_000_000, ok: true, kept: 14, retention: 14 },
    releases: { brain: { tag: 'brain-v0.1.61', published_at: '2026-12-07T05:47:16Z' }, app: { tag: 'nous-app-v0.1.60', published_at: '2026-12-07T06:35:36Z' } },
    ...over,
});

let answer: { status: number; body: unknown };
beforeEach(() => {
    redirectMock.mockClear();
    search = new URLSearchParams();
    answer = { status: 200, body: { available: true, snapshot: snapshot() } };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        expect(String(url)).toMatch(/\/api\/v1\/operator\/ops\/status$/);
        return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'content-type': 'application/json' } });
    }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const wrap = (el: React.ReactElement) => render(<SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>{el}</SWRConfig>);

describe('Server — Releases tab & legacy redirect', () => {
    it('redirects /system/ops/releases to /system/ops/server?tab=releases', () => {
        expect(() => ReleasesPage()).toThrow('NEXT_REDIRECT:/system/ops/server?tab=releases');
        expect(redirectMock).toHaveBeenCalledWith('/system/ops/server?tab=releases');
    });

    it('shows the commit, each container and the latest release tags on ?tab=releases', async () => {
        search = new URLSearchParams('tab=releases');
        wrap(<ServerPage />);
        expect(await screen.findByText('454554e8aabb')).toBeTruthy();
        expect(screen.getByText('Merge pull request #382')).toBeTruthy();
        const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1).map((r) => r.textContent ?? '');
        expect(rows.find((r) => r.includes('grid'))).toContain('running');
        expect(rows.find((r) => r.includes('coturn'))).toContain('not a time');
        expect(screen.getByRole('link', { name: /brain-v0\.1\.61/ }).getAttribute('href')).toBe('https://github.com/ASKKPOP/Noesis/releases/tag/brain-v0.1.61');
        expect(screen.getByRole('link', { name: /nous-app-v0\.1\.60/ })).toBeTruthy();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('says when there is no snapshot, or it is out of date', async () => {
        search = new URLSearchParams('tab=releases');
        answer = { status: 200, body: { available: false, reason: 'missing' } };
        wrap(<ServerPage />);
        expect(await screen.findByText('No status snapshot on the server yet')).toBeTruthy();
        cleanup();
        answer = { status: 200, body: { available: true, snapshot: snapshot({ generated_at_ms: Date.now() - 60 * 60_000, releases: null }) } };
        wrap(<ServerPage />);
        expect((await screen.findByRole('alert')).textContent).toContain('scheduled job may have stopped');
        expect(screen.getByText(/Release tags are not in this snapshot/)).toBeTruthy();
    });
});

describe('Server — Server & backups tab', () => {
    it('shows disk, memory, Docker space and the last backup by default', async () => {
        wrap(<ServerPage />);
        expect(await screen.findByText('80%')).toBeTruthy();
        expect(screen.getByText(/9\.60 GB free of 48\.0 GB/)).toBeTruthy();
        expect(screen.getByText('2.00 GB')).toBeTruthy();
        expect(screen.getByText('noesis-20261207-0310.sql.gz')).toBeTruthy();
        expect(screen.getByText('52.0 MB')).toBeTruthy();
        expect(screen.getByText('13.2GB (49%)')).toBeTruthy();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('flags a failed backup, and a missing one for more than a day', async () => {
        answer = { status: 200, body: { available: true, snapshot: snapshot({ backup: { at_ms: Date.now() - 3_600_000, file: '', bytes: 0, ok: false, kept: 13, retention: 14 } }) } };
        wrap(<ServerPage />);
        expect((await screen.findByRole('alert')).textContent).toContain('failed. The 13 older backups are kept.');
        cleanup();
        answer = { status: 200, body: { available: true, snapshot: snapshot({ backup: { at_ms: Date.now() - 30 * 3_600_000, file: 'noesis-20261205-0310.sql.gz', bytes: 1, ok: true, kept: 14, retention: 14 } }) } };
        wrap(<ServerPage />);
        expect((await screen.findByRole('alert')).textContent).toContain('The nightly job may have stopped.');
    });

    it('the Grid not answering is not "no snapshot"', async () => {
        answer = { status: 503, body: { error: 'x' } };
        wrap(<ServerPage />);
        expect(await screen.findByText('The server status is not available right now')).toBeTruthy();
    });
});
