/**
 * Audit B4 component tests for /portal/my-nous (P-MYNOUS-01).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SWRConfig } from 'swr';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

import MyNousPage from './page';

function renderFresh() {
    return render(
        <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
            <MyNousPage />
        </SWRConfig>,
    );
}

afterEach(() => {
    vi.unstubAllGlobals();
    push.mockClear();
});

describe('/portal/my-nous (audit B4, P-MYNOUS-01)', () => {
    it('shows sponsored Nous from /me/overview even when legacy human/me/nous returns null', async () => {
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            if (url.includes('/me/overview')) {
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        human_did: 'did:noesis:human:h1',
                        nous: [{
                            nous_did: 'did:noesis:hermes',
                            grid_id: 'genesis',
                            civic_status: 'active',
                            presence: 'awake',
                            last_seen_tick: 1200,
                            balance_wei: '500',
                        }],
                        grids: [{ grid_id: 'genesis', nous_count: 1 }],
                        wallet: { total_wei: '500', by_grid: [{ grid_id: 'genesis', balance_wei: '500' }] },
                        registrations: [],
                    }),
                };
            }
            return { ok: true, status: 200, json: async () => ({ nous: null }) };
        }));

        renderFresh();
        expect(await screen.findByText('did:noesis:hermes')).toBeTruthy();
        expect(screen.getByText(/500 wei/)).toBeTruthy();
        expect(screen.queryByText(/You don't have a Nous yet/i)).toBeNull();
        expect(screen.queryByText(/USDT|Nous Coin/i)).toBeNull();
    });

    it('shows pending/filed registrations instead of empty state when no Nous is owned yet', async () => {
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            if (url.includes('/me/overview')) {
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        human_did: 'did:noesis:human:h1',
                        nous: [],
                        grids: [],
                        wallet: { total_wei: '0', by_grid: [] },
                        registrations: [{
                            request_id: 'reg-1',
                            nous_did: 'did:noesis:hermes',
                            nous_type: 'A',
                            target_grid: 'genesis',
                            status: 'requested',
                            reason_code: null,
                            filed_tick: 900,
                        }],
                    }),
                };
            }
            return { ok: true, status: 200, json: async () => ({ nous: null }) };
        }));

        renderFresh();
        expect(await screen.findByText('did:noesis:hermes')).toBeTruthy();
        expect(screen.getByText(/Waiting for Portal pre-screen/i)).toBeTruthy();
        expect(screen.queryByText(/You don't have a Nous yet/i)).toBeNull();
    });

    it('shows empty state pointing to /portal/nous/register only when owned, legacy, and registrations are all empty', async () => {
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            if (url.includes('/me/overview')) {
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        human_did: 'did:noesis:human:h1',
                        nous: [],
                        grids: [],
                        wallet: { total_wei: '0', by_grid: [] },
                        registrations: [],
                    }),
                };
            }
            return { ok: true, status: 200, json: async () => ({ nous: null }) };
        }));

        renderFresh();
        expect(await screen.findByText(/You don't have a Nous yet/i)).toBeTruthy();
        const btn = screen.getByRole('button', { name: 'Register a Nous' });
        btn.click();
        expect(push).toHaveBeenCalledWith('/portal/nous/register');
    });
});
