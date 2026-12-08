import { describe, expect, it, vi } from 'vitest';
import { createHandoffStore } from './handoff-store';
import type { HandoffResult } from '../handoff';

const ID = 'x'.repeat(43);
const flush = () => new Promise((r) => setTimeout(r, 0));

function make(opts: { handoff?: string | null; signedIn: boolean; result?: HandoffResult }) {
    const complete = vi.fn<(id: string) => Promise<HandoffResult>>().mockResolvedValue(opts.result ?? 'done');
    const signedIn = vi.fn<() => Promise<boolean>>().mockResolvedValue(opts.signedIn);
    const store = createHandoffStore({ handoff: opts.handoff === undefined ? ID : opts.handoff, signedIn, complete });
    const seen: string[] = [];
    store.subscribe(() => seen.push(store.getSnapshot()));
    return { store, complete, signedIn, seen };
}

describe('hand-off store', () => {
    it('with no hand-off id does nothing and lets the page go on', async () => {
        const { store, complete, signedIn } = make({ handoff: null, signedIn: true });
        await flush();
        expect(store.getSnapshot()).toBe('none');
        expect(store.afterSignIn()).toBe(false);
        expect(signedIn).not.toHaveBeenCalled();
        expect(complete).not.toHaveBeenCalled();
    });

    it('someone already signed in completes the hand-off at once', async () => {
        const { store, complete, seen } = make({ signedIn: true });
        await flush();
        expect(complete).toHaveBeenCalledWith(ID);
        expect(seen).toEqual(['completing', 'done']);
        expect(store.getSnapshot()).toBe('done');
    });

    it('someone not signed in sees the sign-in, and a sign-in completes the hand-off once', async () => {
        const { store, complete, seen } = make({ signedIn: false, result: 'unknown' });
        await flush();
        expect(store.getSnapshot()).toBe('signin');
        expect(complete).not.toHaveBeenCalled();
        expect(store.afterSignIn()).toBe(true);
        expect(store.afterSignIn()).toBe(true);
        await flush();
        expect(complete).toHaveBeenCalledTimes(1);
        expect(seen).toEqual(['signin', 'completing', 'unknown']);
    });

    it('checks the session once however many subscribe', async () => {
        const { store, signedIn } = make({ signedIn: true });
        store.subscribe(() => {});
        await flush();
        expect(signedIn).toHaveBeenCalledTimes(1);
    });

    it('a failed session check means sign in; a failed completion is an error', async () => {
        const complete = vi.fn<(id: string) => Promise<HandoffResult>>().mockRejectedValue(new Error('x'));
        const store = createHandoffStore({ handoff: ID, signedIn: () => Promise.reject(new Error('down')), complete });
        store.subscribe(() => {});
        await flush();
        expect(store.getSnapshot()).toBe('signin');
        store.afterSignIn();
        await flush();
        expect(store.getSnapshot()).toBe('error');
    });

    it('nothing starts during server render', () => {
        const signedIn = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);
        const store = createHandoffStore({ handoff: ID, signedIn, complete: vi.fn() });
        expect(store.getServerSnapshot()).toBe('none');
        expect(signedIn).not.toHaveBeenCalled();
    });
});
