/** The Portal administrator's Brain keys page (D-PQC-08). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import BrainKeysView from './BrainKeysView';
import { allowPqRebind } from '@/lib/api/brain-pq-rebind';

function jsonResp(body: unknown, status = 200): Response {
    return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const DID = 'did:noesis:nous:sophia';
const CODE = `${'x'.repeat(43)}.${'k'.repeat(43)}`;

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function fill(note = 'Owner asked by email, signed in') {
    fireEvent.change(screen.getByLabelText('Nous ID'), { target: { value: DID } });
    fireEvent.change(screen.getByLabelText('Key code'), { target: { value: CODE } });
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: note } });
}

describe('BrainKeysView', () => {
    it('needs the Nous ID, the key code and a note before it sends', () => {
        render(<BrainKeysView />);
        const btn = screen.getByRole('button', { name: 'Allow this key' }) as HTMLButtonElement;
        expect(btn.disabled).toBe(true);
        fill('');
        expect(btn.disabled).toBe(true);
        fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'checked' } });
        expect(btn.disabled).toBe(false);
    });

    it('sends {brain_did, key_code, note} with the session and shows which key the Brain will bind', async () => {
        const fetchMock = vi.fn(async () => jsonResp({ ok: true, brain_did: DID, old_kid: 'OLD', new_kid: 'NEW' }));
        vi.stubGlobal('fetch', fetchMock);
        render(<BrainKeysView allow={allowPqRebind} />);
        fill();
        fireEvent.click(screen.getByRole('button', { name: 'Allow this key' }));
        await waitFor(() => expect(screen.getByRole('status').textContent).toContain('binds key NEW'));
        const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toMatch(/\/api\/v1\/portal-manager\/brain-tokens\/allow-pq-rebind$/);
        expect(init.method).toBe('POST');
        expect(init.credentials).toBe('include');
        expect(JSON.parse(init.body as string)).toEqual({ brain_did: DID, key_code: CODE, note: 'Owner asked by email, signed in' });
        expect((screen.getByLabelText('Key code') as HTMLInputElement).value).toBe('');
    });

    it('says in plain words why the Grid refused', async () => {
        for (const [code, words] of [
            ['not_operator', 'Only a Portal administrator'],
            ['key_code_not_this_brain', 'belongs to another Brain'],
            ['same_pq_key', 'already bound'],
            ['no_pq_key_bound', 'no ML-DSA key bound yet'],
        ] as const) {
            vi.stubGlobal('fetch', vi.fn(async () => jsonResp({ error: code }, code === 'not_operator' ? 403 : 409)));
            render(<BrainKeysView />);
            fill();
            fireEvent.click(screen.getByRole('button', { name: 'Allow this key' }));
            expect((await screen.findByRole('alert')).textContent).toContain(words);
            cleanup();
        }
    });
});
