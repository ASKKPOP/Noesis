import { describe, expect, it, vi } from 'vitest';
import { createPortalSessionStore } from './portal-session-store';

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('portal session store', () => {
    it('asks the Grid once and reports the tier', async () => {
        const fetchMe = vi.fn().mockResolvedValue({ status: 200, body: { email: 'a@b.co', civic_did: null } });
        const s = createPortalSessionStore(fetchMe);
        expect(s.getSnapshot()).toEqual({ tier: 'anonymous', known: false });
        s.subscribe(() => {}); s.subscribe(() => {});
        await flush();
        expect(fetchMe).toHaveBeenCalledTimes(1);
        expect(s.getSnapshot()).toEqual({ tier: 'human_visitor', displayName: 'a', known: true });
    });
    it('a network failure counts as not signed in', async () => {
        const s = createPortalSessionStore(vi.fn().mockRejectedValue(new Error('down')));
        s.subscribe(() => {});
        await flush();
        expect(s.getSnapshot()).toEqual({ tier: 'anonymous', known: true });
    });
});
