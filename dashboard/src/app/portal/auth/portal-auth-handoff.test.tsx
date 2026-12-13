/**
 * Component tests for PortalAuthPage hand-off confirmation gate and system-host block
 * (P-HANDOFF-01, P-HANDOFF-02).
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComponentType } from 'react';
import { useHumanAuthStore } from '@/lib/stores/human-auth-store';

const pushMock = vi.fn();

vi.mock('next/navigation', () => ({
    useRouter: () => ({ push: pushMock }),
}));

vi.mock('next/dynamic', async () => {
    const { createElement } = await import('react');
    return {
        default: (loader: () => Promise<{ default: ComponentType }>) => {
            let Loaded: ComponentType | null = null;
            void loader().then((m) => { Loaded = m.default; });
            return function MockDynamic() {
                return Loaded ? createElement(Loaded) : null;
            };
        },
    };
});

vi.mock('@/components/portal/CyberGrid', () => ({
    default: () => null,
}));

vi.mock('wagmi', () => ({
    useAccount: () => ({ address: undefined, isConnected: false, chain: undefined }),
    useSignMessage: () => ({ signMessageAsync: vi.fn() }),
    useConnect: () => ({ connect: vi.fn(), isPending: false }),
    useDisconnect: () => ({ disconnect: vi.fn() }),
}));

vi.mock('wagmi/connectors', () => ({
    injected: () => ({}),
}));

vi.mock('next-auth/react', () => ({
    signIn: vi.fn(),
}));

import PortalAuthPage from './page';

const VALID_ID = 'A'.repeat(20) + 'b9_-' + 'z'.repeat(19);

function setLocation(hostname: string, search: string) {
    Object.defineProperty(window, 'location', {
        configurable: true,
        value: {
            hostname,
            search,
            href: `https://${hostname}/portal/auth${search}`,
        },
    });
}

describe('PortalAuthPage hand-off confirmation gate (P-HANDOFF-01..02)', () => {
    beforeEach(() => {
        pushMock.mockReset();
        useHumanAuthStore.setState({ currentUser: null });
    });

    afterEach(() => {
        cleanup();
        vi.unstubAllGlobals();
    });

    it('shows explicit confirmation card when already signed in and only completes on button click (P-HANDOFF-01)', async () => {
        setLocation('portal.noesis.example', `?handoff=${VALID_ID}`);
        const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input) => {
            const url = String(input);
            if (url.endsWith('/api/v1/portal/auth/me')) {
                return new Response(JSON.stringify({
                    did: 'did:noesis:human:1',
                    eth_address: '0x1234',
                    region: 'us-west',
                    created_at: null,
                    onboarded: true,
                }), { status: 200 });
            }
            if (url.endsWith('/api/v1/portal/auth/handoff/complete')) {
                return new Response(null, { status: 204 });
            }
            return new Response(null, { status: 404 });
        });
        vi.stubGlobal('fetch', fetchMock);

        render(<PortalAuthPage />);

        const confirmBtn = await screen.findByRole('button', { name: 'Connect Nous app' });
        expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();

        // Must NOT have auto-completed on mount
        const completeCallsBefore = fetchMock.mock.calls.filter(([u]) => String(u).includes('/handoff/complete'));
        expect(completeCallsBefore).toHaveLength(0);

        fireEvent.click(confirmBtn);

        await waitFor(() => {
            const completeCallsAfter = fetchMock.mock.calls.filter(([u]) => String(u).includes('/handoff/complete'));
            expect(completeCallsAfter).toHaveLength(1);
        });
        expect(await screen.findByText('Signed in. You can return to the Nous app.')).toBeTruthy();
    });

    it('cancelling the confirmation card never calls handoff/complete (P-HANDOFF-01)', async () => {
        setLocation('portal.noesis.example', `?handoff=${VALID_ID}`);
        const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input) => {
            const url = String(input);
            if (url.endsWith('/api/v1/portal/auth/me')) {
                return new Response(JSON.stringify({
                    did: 'did:noesis:human:1',
                    eth_address: '0x1234',
                    region: 'us-west',
                    created_at: null,
                    onboarded: true,
                }), { status: 200 });
            }
            return new Response(null, { status: 204 });
        });
        vi.stubGlobal('fetch', fetchMock);

        render(<PortalAuthPage />);

        const cancelBtn = await screen.findByRole('button', { name: 'Cancel' });
        fireEvent.click(cancelBtn);

        expect(await screen.findByText('Sign-in hand-off to the Nous app was cancelled.')).toBeTruthy();
        const completeCalls = fetchMock.mock.calls.filter(([u]) => String(u).includes('/handoff/complete'));
        expect(completeCalls).toHaveLength(0);
    });

    it('disables hand-off completely on system.<domain> so operators cannot be phished (P-HANDOFF-02)', async () => {
        setLocation('system.noesis.example', `?handoff=${VALID_ID}`);
        const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 200 }));
        vi.stubGlobal('fetch', fetchMock);

        render(<PortalAuthPage />);

        expect(await screen.findByText('Operator sign-in')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Connect Nous app' })).toBeNull();
        expect(fetchMock).not.toHaveBeenCalled();
    });
});
