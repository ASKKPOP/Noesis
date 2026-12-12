/**
 * InsideGridNotice — audit 2026-12-10 C8 (P-IMMINLINE-01): "Show your DID" directly from any gated
 * page, with the 3D Immigration Center link (/map) optional.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { InsideGridNotice } from './InsideGridNotice';

function jsonResp(body: unknown, status = 200): Response {
    return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

describe('InsideGridNotice (audit C8)', () => {
    it('offers "Show your DID" inline while keeping the 3D map link optional', () => {
        render(<InsideGridNotice />);
        expect(screen.getByRole('button', { name: 'Show your DID' })).toBeTruthy();
        expect(screen.getByRole('link').getAttribute('href')).toBe('/map');
    });

    it('posts portal_session proof with credentials and reloads once admitted', async () => {
        const onAdmitted = vi.fn();
        const fetchMock = vi.fn(async () => jsonResp({ status: 'visitor', expires_at: Date.now() + 60_000 }, 200));
        vi.stubGlobal('fetch', fetchMock);
        render(<InsideGridNotice onAdmitted={onAdmitted} />);

        fireEvent.click(screen.getByRole('button', { name: 'Show your DID' }));
        await waitFor(() => expect(onAdmitted).toHaveBeenCalledTimes(1));

        const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toMatch(/\/api\/v1\/immigration\/admit$/);
        expect(init.method).toBe('POST');
        expect(init.credentials).toBe('include');
        expect(JSON.parse(init.body as string)).toEqual({ proof: { kind: 'portal_session' } });
    });

    it('offers a direct Portal sign-in link when not signed in', async () => {
        const onAdmitted = vi.fn();
        vi.stubGlobal('fetch', vi.fn(async () => jsonResp({ error: 'portal_session_required' }, 401)));
        render(<InsideGridNotice onAdmitted={onAdmitted} />);

        fireEvent.click(screen.getByRole('button', { name: 'Show your DID' }));
        const link = await screen.findByRole('link', { name: 'Sign in at the Portal' });
        expect(link.getAttribute('href')).toBe('/portal/auth/login');
        expect(onAdmitted).not.toHaveBeenCalled();
    });

    it('shows plain refusal words without reloading when the border refuses', async () => {
        const onAdmitted = vi.fn();
        vi.stubGlobal('fetch', vi.fn(async () => jsonResp({ status: 'refused', reason: 'frozen' }, 403)));
        render(<InsideGridNotice onAdmitted={onAdmitted} />);

        fireEvent.click(screen.getByRole('button', { name: 'Show your DID' }));
        const status = await screen.findByTestId('inside-grid-admit-status');
        expect(status.textContent).toContain('cannot enter Genesis at this time');
        expect(status.textContent?.toLowerCase()).not.toContain('frozen');
        expect(onAdmitted).not.toHaveBeenCalled();
    });
});
