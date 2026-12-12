/**
 * /system/portal-manager/brain-keys & NousBrainKeyPanel — audit 2026-12-10 C5 (P-BRAINKEYUI-01):
 * lists registered Brain tokens and waiting allowances from GET /api/v1/grid-manager/brain-keys,
 * and decides automatically whether allow-first-key or allow-pq-rebind applies.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { AS_OF, installGrid, part, renderPage } from '@/test/system-grid';

const me = vi.hoisted(() => ({ current: { tier: 5 } as null | { tier: number } }));
vi.mock('@/components/system/SystemShell', async (orig) => ({ ...(await orig<object>()), useSystemUser: () => me.current }));
vi.mock('next/navigation', () => ({
    usePathname: () => '/system/portal-manager/brain-keys',
    useRouter: () => ({ push: vi.fn() }),
}));

import BrainKeysPage from './page';
import { NousBrainKeyPanel } from '@/components/system-grid/NousBrainKeyPanel';

const SOPHIA = 'did:noesis:nous:sophia';
const HERMES = 'did:noesis:nous:hermes';
const CODE = `${'x'.repeat(43)}.${'k'.repeat(43)}`;

const BRAIN_KEYS_BODY = {
    tokens: part([
        {
            brain_did: SOPHIA, operator_did: 'did:noesis:human:h1', issued_at_ms: AS_OF, expires_at_ms: null,
            revoked: false, revoked_at_tick: null, has_pq_key: true, has_kem_key: true, pq_rebind_allowed: false,
        },
    ]),
    first_key_allowances: part([{ brain_did: HERMES, pq_pinned: true }]),
    as_of_ms: AS_OF,
};

beforeEach(() => {
    process.env.NEXT_PUBLIC_GRID_ORIGIN = 'http://localhost';
});
afterEach(() => {
    delete process.env.NEXT_PUBLIC_GRID_ORIGIN;
    cleanup();
    vi.unstubAllGlobals();
    me.current = { tier: 5 };
});

describe('BrainKeysPage & NousBrainKeyPanel (audit C5)', () => {
    it('lists registered tokens and waiting allowances with links to each Nous page', async () => {
        installGrid({ '/api/v1/grid-manager/brain-keys': { status: 200, body: BRAIN_KEYS_BODY } });
        renderPage(<BrainKeysPage />);
        const sophiaLink = await screen.findByRole('link', { name: SOPHIA });
        expect(sophiaLink.getAttribute('href')).toBe(`/system/grid/nous/${encodeURIComponent(SOPHIA)}`);
        const hermesLink = screen.getByRole('link', { name: HERMES });
        expect(hermesLink.getAttribute('href')).toBe(`/system/grid/nous/${encodeURIComponent(HERMES)}`);
        expect(screen.getByText('ML-DSA bound')).toBeTruthy();
        expect(screen.getByText('ML-DSA pinned')).toBeTruthy();
    });

    it('automatically routes an unregistered Nous to allow-first-key', async () => {
        const calls = installGrid({
            '/api/v1/grid-manager/brain-keys': { status: 200, body: BRAIN_KEYS_BODY },
            '/api/v1/portal-manager/brain-tokens/allow-first-key': {
                status: 200,
                body: { ok: true, brain_did: HERMES, key_kid: 'KID1', pq_kid: 'PQ1' },
            },
        });
        renderPage(<BrainKeysPage />);
        await screen.findByRole('link', { name: HERMES });

        fireEvent.change(screen.getByLabelText('Nous ID'), { target: { value: HERMES } });
        fireEvent.change(screen.getByLabelText('Key code'), { target: { value: CODE } });
        fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'Brain key ticket #42' } });
        fireEvent.click(screen.getByRole('button', { name: 'Allow first Brain key' }));

        await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Allowed first key KID1'));
        const post = calls.find((c) => c.method === 'POST')!;
        expect(post.path).toBe('/api/v1/portal-manager/brain-tokens/allow-first-key');
        expect(post.body).toEqual({ brain_did: HERMES, key_code: CODE, note: 'Brain key ticket #42' });
    });

    it('automatically routes a registered ML-DSA Brain to allow-pq-rebind', async () => {
        const calls = installGrid({
            '/api/v1/grid-manager/brain-keys': { status: 200, body: BRAIN_KEYS_BODY },
            '/api/v1/portal-manager/brain-tokens/allow-pq-rebind': {
                status: 200,
                body: { ok: true, brain_did: SOPHIA, old_kid: 'OLD', new_kid: 'NEW' },
            },
        });
        renderPage(<NousBrainKeyPanel fixedDid={SOPHIA} canManage />);
        await screen.findByText('ML-DSA key bound');

        fireEvent.change(screen.getByLabelText('Key code'), { target: { value: CODE } });
        fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'Brain key ticket #43' } });
        fireEvent.click(screen.getByRole('button', { name: 'Allow replacement ML-DSA key' }));

        await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Allowed new post-quantum key NEW'));
        const post = calls.find((c) => c.method === 'POST')!;
        expect(post.path).toBe('/api/v1/portal-manager/brain-tokens/allow-pq-rebind');
        expect(post.body).toEqual({ brain_did: SOPHIA, key_code: CODE, note: 'Brain key ticket #43' });
    });
});
