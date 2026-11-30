import { describe, expect, it, vi } from 'vitest';
import { createGoogleSignInStore } from './google-signin-store';

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('google sign-in store', () => {
    it('starts the hand-off once, on the first subscriber, and moves on to next on success', async () => {
        const complete = vi.fn().mockResolvedValue(true);
        const goTo = vi.fn();
        const s = createGoogleSignInStore({ complete, goTo, search: () => '?next=%2Fportal%2Fpolis' });
        expect(s.getSnapshot()).toBe('pending');
        const un1 = s.subscribe(() => {});
        s.subscribe(() => {});
        await flush();
        expect(complete).toHaveBeenCalledTimes(1);
        expect(s.getSnapshot()).toBe('done');
        expect(goTo).toHaveBeenCalledWith('/portal/polis');
        un1();
    });

    it('a refusal or an error shows failed and goes nowhere', async () => {
        for (const complete of [vi.fn().mockResolvedValue(false), vi.fn().mockRejectedValue(new Error('x'))]) {
            const goTo = vi.fn();
            const s = createGoogleSignInStore({ complete, goTo, search: () => '' });
            const seen: string[] = [];
            s.subscribe(() => seen.push(s.getSnapshot()));
            await flush();
            expect(s.getSnapshot()).toBe('failed');
            expect(seen).toEqual(['failed']);
            expect(goTo).not.toHaveBeenCalled();
        }
    });

    it('nothing starts during server render', () => {
        const complete = vi.fn().mockResolvedValue(true);
        const s = createGoogleSignInStore({ complete, goTo: vi.fn(), search: () => '' });
        expect(s.getServerSnapshot()).toBe('pending');
        expect(complete).not.toHaveBeenCalled();
    });
});
