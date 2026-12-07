/**
 * The Portal overview's client: three read-only Portal Manager routes, through systemFetch.
 * A refusal maps to a `kind` only; raw error text never reaches the page.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const goSignIn = vi.fn();
vi.mock('../system-redirect', () => ({ goSignIn: () => goSignIn() }));

import { fetchAuditChain, fetchDidIssuance, fetchRegistrations } from './portal-manager';

const resp = (body: unknown, status = 200): Response =>
    ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;

const REG = { grid_name: 'genesis', applications: [], counts: { pending: 1, approved: 2, rejected: 0, total: 3 }, activity: { registrations_total: 3, civic_dids_issued: 2 } };
const DID = { grid_name: 'genesis', issued: [], counts: { active: 2, revoked: 1, total: 3, nous_active: 7 } };
const AUDIT = { integrity: { in_memory_length: 4, persisted_max_id: 4, divergence: 0, divergence_threshold: 10, healthy: true }, recent: [] };

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); goSignIn.mockReset(); });

const CASES = [
    ['registrations', () => fetchRegistrations(), REG],
    ['did-issuance', () => fetchDidIssuance(), DID],
    ['audit-chain', () => fetchAuditChain(), AUDIT],
] as const;

describe.each(CASES)('%s', (path, call, body) => {
    it('reads the route with the session cookie and no operator header', async () => {
        vi.stubEnv('NEXT_PUBLIC_GRID_ORIGIN', 'http://grid.test');
        const f = vi.fn(async () => resp(body));
        vi.stubGlobal('fetch', f);
        expect(await call()).toEqual({ ok: true, data: body });
        const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe(`http://grid.test/api/v1/portal-manager/${path}`);
        expect(init.credentials).toBe('include');
        expect(JSON.stringify(init.headers)).not.toMatch(/x-operator/i);
    });

    it('maps 400 and 403 to unauthorized; 401 also goes to sign in', async () => {
        for (const status of [400, 403, 401]) {
            vi.stubGlobal('fetch', vi.fn(async () => resp({ error: 'x' }, status)));
            expect(await call()).toEqual({ ok: false, error: { kind: 'unauthorized' } });
        }
        expect(goSignIn).toHaveBeenCalledOnce();
    });

    it('splits 503 by the Grid code, and maps no answer to network', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => resp({ error: 'portal_manager_disabled' }, 503)));
        expect(await call()).toEqual({ ok: false, error: { kind: 'console_disabled' } });
        vi.stubGlobal('fetch', vi.fn(async () => resp({ error: 'db_unavailable' }, 503)));
        expect(await call()).toEqual({ ok: false, error: { kind: 'db_unavailable' } });
        vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('boom'); }));
        expect(await call()).toEqual({ ok: false, error: { kind: 'network' } });
    });
});

it('fetchRegistrations adds ?status= for a filter', async () => {
    const f = vi.fn(async () => resp(REG));
    vi.stubGlobal('fetch', f);
    await fetchRegistrations('pending');
    expect((f.mock.calls[0] as unknown as [string])[0]).toMatch(/registrations\?status=pending$/);
});
