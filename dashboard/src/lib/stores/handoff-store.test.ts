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

    it('someone already signed in lands on confirm and NEVER auto-completes without explicit confirm (P-HANDOFF-01)', async () => {
        const { store, complete, seen } = make({ signedIn: true });
        await flush();
        expect(store.getSnapshot()).toBe('confirm');
        expect(seen).toEqual(['confirm']);
        expect(complete).not.toHaveBeenCalled();
        expect(store.afterSignIn()).toBe(false);
        expect(complete).not.toHaveBeenCalled();

        expect(store.confirm()).toBe(true);
        expect(store.confirm()).toBe(false);
        await flush();
        expect(complete).toHaveBeenCalledTimes(1);
        expect(complete).toHaveBeenCalledWith(ID);
        expect(seen).toEqual(['confirm', 'completing', 'done']);
        expect(store.getSnapshot()).toBe('done');
    });

    it('cancelling from confirm aborts the hand-off permanently and never calls complete (P-HANDOFF-01)', async () => {
        const { store, complete, seen } = make({ signedIn: true });
        await flush();
        expect(store.getSnapshot()).toBe('confirm');
        expect(store.cancel()).toBe(true);
        expect(store.cancel()).toBe(false);
        expect(store.confirm()).toBe(false);
        expect(store.afterSignIn()).toBe(false);
        await flush();
        expect(complete).not.toHaveBeenCalled();
        expect(seen).toEqual(['confirm', 'cancelled']);
        expect(store.getSnapshot()).toBe('cancelled');
    });

    it('confirm and cancel are no-ops when there is no hand-off or user is not signed in', async () => {
        const none = make({ handoff: null, signedIn: true });
        await flush();
        expect(none.store.confirm()).toBe(false);
        expect(none.store.cancel()).toBe(false);
        expect(none.complete).not.toHaveBeenCalled();

        const anon = make({ signedIn: false });
        await flush();
        expect(anon.store.getSnapshot()).toBe('signin');
        expect(anon.store.confirm()).toBe(false);
        expect(anon.store.cancel()).toBe(false);
        expect(anon.complete).not.toHaveBeenCalled();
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
