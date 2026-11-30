import { describe, expect, it, vi } from 'vitest';
import { completeGoogleSignIn, nextFrom } from './google-signin-complete';

const json = (body: unknown, ok = true) => ({ ok, json: async () => body }) as unknown as Response;

describe('completeGoogleSignIn', () => {
    it('posts the Google ID token to the Grid with credentials and succeeds on 200', async () => {
        const f = vi.fn()
            .mockResolvedValueOnce(json({ googleIdToken: 'tok' }))
            .mockResolvedValueOnce(json({ did: 'did:noesis:human:email:x' }));
        await expect(completeGoogleSignIn(f as unknown as typeof fetch)).resolves.toBe(true);
        const [url, init] = f.mock.calls[1]!;
        expect(String(url)).toMatch(/\/portal\/auth\/oauth\/google$/);
        expect(init).toMatchObject({ method: 'POST', credentials: 'include' });
        expect(JSON.parse(String(init.body))).toEqual({ id_token: 'tok' });
    });

    it('fails when the Grid refuses (401)', async () => {
        const f = vi.fn().mockResolvedValueOnce(json({ googleIdToken: 'tok' })).mockResolvedValueOnce(json({}, false));
        await expect(completeGoogleSignIn(f as unknown as typeof fetch)).resolves.toBe(false);
    });

    it('fails without calling the Grid when there is no Google token', async () => {
        for (const session of [null, {}, { googleIdToken: '' }, { googleIdToken: 3 }]) {
            const f = vi.fn().mockResolvedValueOnce(json(session));
            await expect(completeGoogleSignIn(f as unknown as typeof fetch)).resolves.toBe(false);
            expect(f).toHaveBeenCalledTimes(1);
        }
    });
});

describe('nextFrom', () => {
    it('keeps a Portal path, refuses anything else', () => {
        expect(nextFrom('?next=%2Fportal%2Fpolis')).toBe('/portal/polis');
        expect(nextFrom('')).toBe('/portal');
        expect(nextFrom('?next=https%3A%2F%2Fevil.example')).toBe('/portal');
        expect(nextFrom('?next=%2F%2Fevil.example')).toBe('/portal');
    });
});
