import { describe, expect, it, vi } from 'vitest';
import { completeHandoff, handoffReturn, parseHandoff, resolveHandoffParam } from './handoff';

const ID = 'A'.repeat(20) + 'b9_-' + 'z'.repeat(19); // 43 base64url characters

describe('parseHandoff', () => {
    it('reads a valid id from ?handoff=', () => {
        expect(ID).toHaveLength(43);
        expect(parseHandoff(`?handoff=${ID}&next=%2Fportal%2Fwallet`)).toBe(ID);
        expect(parseHandoff(`next=%2Fportal&handoff=${ID}`)).toBe(ID);
    });

    it('is null when the id is missing or empty', () => {
        expect(parseHandoff('')).toBeNull();
        expect(parseHandoff('?next=%2Fportal')).toBeNull();
        expect(parseHandoff('?handoff=')).toBeNull();
    });

    it('is null for the wrong length', () => {
        expect(parseHandoff(`?handoff=${ID.slice(1)}`)).toBeNull();
        expect(parseHandoff(`?handoff=${ID}A`)).toBeNull();
    });

    it('is null for characters outside base64url', () => {
        for (const bad of ['+', '/', '=', '.', ' ', '%']) {
            const id = encodeURIComponent(ID.slice(1) + bad);
            expect(parseHandoff(`?handoff=${id}`), bad).toBeNull();
        }
    });
});

describe('resolveHandoffParam (P-HANDOFF-02)', () => {
    it('returns the handoff id on non-system hosts', () => {
        expect(resolveHandoffParam(`?handoff=${ID}`, false)).toBe(ID);
    });

    it('always returns null on system.<domain> hosts even with a valid handoff id', () => {
        expect(resolveHandoffParam(`?handoff=${ID}`, true)).toBeNull();
        expect(resolveHandoffParam(`?handoff=${ID}&next=%2Fsystem`, true)).toBeNull();
    });
});

describe('handoffReturn', () => {
    it('comes back to the sign-in page with the id and the destination, which parse back', () => {
        const back = handoffReturn(ID, '/portal/wallet');
        expect(back).toBe(`/portal/auth?handoff=${ID}&next=%2Fportal%2Fwallet`);
        const q = back.slice(back.indexOf('?'));
        expect(parseHandoff(q)).toBe(ID);
        expect(new URLSearchParams(q).get('next')).toBe('/portal/wallet');
    });
});

describe('completeHandoff', () => {
    const answer = (status: number) => vi.fn<typeof fetch>().mockResolvedValue(new Response(status === 204 ? null : '{}', { status }));

    it('posts the id to the Grid with the browser session', async () => {
        const f = answer(204);
        await completeHandoff('https://api.example', ID, f);
        expect(f).toHaveBeenCalledTimes(1);
        const [url, init] = f.mock.calls[0]!;
        expect(url).toBe('https://api.example/api/v1/portal/auth/handoff/complete');
        expect(init?.method).toBe('POST');
        expect(init?.credentials).toBe('include');
        expect(JSON.parse(String(init?.body))).toEqual({ handoff: ID });
    });

    it('maps each Grid answer', async () => {
        const cases: Array<[number, string]> = [[204, 'done'], [401, 'unauthorized'], [404, 'unknown'], [409, 'already'], [400, 'error'], [500, 'error']];
        for (const [status, want] of cases) {
            expect(await completeHandoff('', ID, answer(status)), String(status)).toBe(want);
        }
    });

    it('is error when the Grid cannot be reached', async () => {
        const f = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));
        expect(await completeHandoff('', ID, f)).toBe('error');
    });
});
