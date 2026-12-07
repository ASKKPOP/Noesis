/** The Portal administrator's first-Brain form on the Brain keys page (D-SEC-13). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import FirstKeyView from './FirstKeyView';
import BrainKeysPage from './page';
import { allowFirstKey } from '@/lib/api/brain-first-key';

function jsonResp(body: unknown, status = 200): Response {
    return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const DID = 'did:noesis:nous:themis';
const CODE = `${'x'.repeat(43)}.${'k'.repeat(43)}`;

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function fill(note = 'Owner asked in person, signed in') {
    fireEvent.change(screen.getByLabelText('First Brain: Nous ID'), { target: { value: DID } });
    fireEvent.change(screen.getByLabelText('First Brain: key code'), { target: { value: CODE } });
    fireEvent.change(screen.getByLabelText('First Brain: note'), { target: { value: note } });
}

describe('FirstKeyView', () => {
    it('needs the Nous ID, the key code and a note before it sends', () => {
        render(<FirstKeyView />);
        const btn = screen.getByRole('button', { name: 'Allow this first key' }) as HTMLButtonElement;
        expect(btn.disabled).toBe(true);
        fill('  ');
        expect(btn.disabled).toBe(true);
        fireEvent.change(screen.getByLabelText('First Brain: note'), { target: { value: 'checked' } });
        expect(btn.disabled).toBe(false);
    });

    it('sends {brain_did, key_code, note} with the session and names the keys that may come in', async () => {
        const fetchMock = vi.fn(async () => jsonResp({ ok: true, brain_did: DID, key_kid: 'EDKID', pq_kid: 'PQKID' }));
        vi.stubGlobal('fetch', fetchMock);
        render(<FirstKeyView allow={allowFirstKey} />);
        fill();
        fireEvent.click(screen.getByRole('button', { name: 'Allow this first key' }));
        await waitFor(() => expect(screen.getByRole('status').textContent).toContain('only key PQKID can bind'));
        expect(screen.getByRole('status').textContent).toContain('Only key EDKID can register');
        const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toMatch(/\/api\/v1\/portal-manager\/brain-tokens\/allow-first-key$/);
        expect(init.method).toBe('POST');
        expect(init.credentials).toBe('include');
        expect(JSON.parse(init.body as string)).toEqual({ brain_did: DID, key_code: CODE, note: 'Owner asked in person, signed in' });
        expect((screen.getByLabelText('First Brain: key code') as HTMLInputElement).value).toBe('');
    });

    it('says when a key code has no post-quantum part', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => jsonResp({ ok: true, brain_did: DID, key_kid: 'EDKID', pq_kid: null })));
        render(<FirstKeyView />);
        fill();
        fireEvent.click(screen.getByRole('button', { name: 'Allow this first key' }));
        expect((await screen.findByRole('status')).textContent).toContain('only as safe as Ed25519');
    });

    it('says in plain words why the Grid refused', async () => {
        for (const [code, status, words] of [
            ['not_operator', 403, 'Only a Portal administrator'],
            ['brain_key_enrolled', 409, 'nothing to allow'],
            ['brain_already_registered', 409, 'Let a Brain back in'],
            ['brain_key_derivable', 403, 'can never be a Brain key'],
            ['civic_did_not_active', 409, 'not an active citizen'],
            ['invalid_key_code', 400, 'one part, or two parts'],
        ] as const) {
            vi.stubGlobal('fetch', vi.fn(async () => jsonResp({ error: code }, status)));
            render(<FirstKeyView />);
            fill();
            fireEvent.click(screen.getByRole('button', { name: 'Allow this first key' }));
            expect((await screen.findByRole('alert')).textContent).toContain(words);
            cleanup();
        }
    });

    it('is on the Brain keys page next to the lost-key form', () => {
        render(<BrainKeysPage />);
        expect(screen.getByRole('button', { name: 'Allow this key' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Allow this first key' })).toBeTruthy();
    });
});
