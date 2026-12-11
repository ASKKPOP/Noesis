/**
 * Audit B3 component tests for /portal/notifications (Portal Inbox, P-INBOX-01).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { SWRConfig } from 'swr';
import NotificationsPage from './page';

function renderFresh() {
    return render(
        <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
            <NotificationsPage />
        </SWRConfig>,
    );
}

afterEach(() => vi.unstubAllGlobals());

describe('/portal/notifications (audit B3, P-INBOX-01)', () => {
    it('shows real Nous registration decisions and expands support ticket replies', async () => {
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
                            status: 'rejected',
                            reason_code: 'invalid_key',
                            filed_tick: 1200,
                        }],
                    }),
                };
            }
            if (url.endsWith('/support/tickets')) {
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        tickets: [{
                            id: 'tkt-42',
                            subject: 'Brain key',
                            status: 'answered',
                            created_at: '2026-12-10T10:00:00.000Z',
                            created_at_ms: 1796896800000,
                            reply_count: 1,
                            last_activity_ms: 1796897400000,
                        }],
                    }),
                };
            }
            if (url.includes('/support/tickets/tkt-42')) {
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        ticket: {
                            id: 'tkt-42',
                            subject: 'Brain key',
                            message: 'Please review my key code.',
                            status: 'answered',
                            created_at_ms: 1796896800000,
                            last_activity_ms: 1796897400000,
                        },
                        replies: [{
                            id: 'rep-1',
                            author: 'operator',
                            body: 'Approved on Genesis.',
                            created_at_ms: 1796897400000,
                        }],
                    }),
                };
            }
            return { ok: false, status: 404, json: async () => ({}) };
        }));

        renderFresh();
        expect(await screen.findByText(/Nous registration · did:noesis:hermes/)).toBeTruthy();
        expect(screen.getByText(/Rejected — invalid key/)).toBeTruthy();
        expect(screen.getByText(/Support · Brain key/)).toBeTruthy();
        expect(screen.getByText(/answered · 1 reply/)).toBeTruthy();

        fireEvent.click(screen.getByRole('button', { name: 'View thread' }));
        expect(await screen.findByText(/Please review my key code\./)).toBeTruthy();
        expect(screen.getByText(/Approved on Genesis\./)).toBeTruthy();
    });

    it('shows empty state when there are no registrations and no support tickets', async () => {
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            if (url.includes('/me/overview')) {
                return {
                    ok: true, status: 200,
                    json: async () => ({ human_did: 'h1', nous: [], grids: [], wallet: { total_wei: '0', by_grid: [] }, registrations: [] }),
                };
            }
            return { ok: true, status: 200, json: async () => ({ tickets: [] }) };
        }));

        renderFresh();
        expect(await screen.findByText(/No registration updates or support tickets yet\./)).toBeTruthy();
    });

    it('prompts sign-in when both endpoints answer 401', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 401, json: async () => ({}) })));
        renderFresh();
        expect(await screen.findByText(/Sign in to view your Inbox\./)).toBeTruthy();
    });
});
