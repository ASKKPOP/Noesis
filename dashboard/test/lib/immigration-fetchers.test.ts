/**
 * D-V3-48: the shared Grid fetchers tell the border's refusal (401 `immigration_required`) apart from every
 * other failure, and send credentials so a pass holder's `noesis_pass` cookie reaches api.<domain>.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchRoster, fetchShops, fetchTrades } from '@/lib/api/economy';
import { fetchGroupDetail, fetchGroups } from '@/lib/api/groups';
import { fetchNousState } from '@/lib/api/introspect';
import { fetchGraph, fetchRelationshipsH1 } from '@/lib/api/relationships';
import { fetchLoreEntries, fetchNorms, fetchSkillLineage } from '@/lib/api/culture';
import { isImmigrationRequiredError } from '@/lib/immigration-refusal';
import { safeGridRead } from '@/lib/server-grid-fetch';
import { postMessage, readThread } from '@/lib/api/conversation';

const json = (body: unknown, status: number) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const REFUSAL = () => json({ error: 'immigration_required', border: '/api/v1/immigration/admit' }, 401);
const OTHER_401 = () => json({ error: 'portal_session_required' }, 401);

function stub(res: () => Response) {
    const f = vi.fn(async (_url: string, _init?: RequestInit) => res());
    vi.stubGlobal('fetch', f);
    return f;
}
afterEach(() => vi.unstubAllGlobals());

describe('result-style fetchers', () => {
    const fetchers: [string, () => Promise<{ ok: boolean; error?: { kind: string } }>][] = [
        ['fetchRoster', () => fetchRoster('http://g')],
        ['fetchTrades', () => fetchTrades('http://g')],
        ['fetchShops', () => fetchShops('http://g')],
        ['fetchGroups', () => fetchGroups()],
        ['fetchGroupDetail', () => fetchGroupDetail('g1')],
        ['fetchNousState', () => fetchNousState('did:noesis:a', 'http://g')],
    ];
    for (const [name, run] of fetchers) {
        it(`${name}: the refusal → kind immigration_required, with credentials`, async () => {
            const f = stub(REFUSAL);
            const r = await run();
            expect(r.ok).toBe(false);
            expect(r.error?.kind).toBe('immigration_required');
            expect(f.mock.calls[0]?.[1]?.credentials).toBe('include');
        });
        it(`${name}: any other 401 → not immigration_required (unchanged)`, async () => {
            stub(OTHER_401);
            const r = await run();
            expect(r.ok).toBe(false);
            expect(r.error?.kind).not.toBe('immigration_required');
        });
    }
});

describe('throwing fetchers (SWR)', () => {
    const fetchers: [string, () => Promise<unknown>][] = [
        ['fetchRelationshipsH1', () => fetchRelationshipsH1('did:noesis:a')],
        ['fetchGraph', () => fetchGraph()],
        ['fetchNorms', () => fetchNorms()],
        ['fetchSkillLineage', () => fetchSkillLineage()],
        ['fetchLoreEntries', () => fetchLoreEntries()],
    ];
    for (const [name, run] of fetchers) {
        it(`${name}: the refusal → ImmigrationRequiredError, with credentials`, async () => {
            const f = stub(REFUSAL);
            const err = await run().then(() => null, (e: unknown) => e);
            expect(isImmigrationRequiredError(err)).toBe(true);
            expect(f.mock.calls[0]?.[1]?.credentials).toBe('include');
        });
        it(`${name}: any other 401 → a plain error (unchanged)`, async () => {
            stub(OTHER_401);
            const err = await run().then(() => null, (e: unknown) => e);
            expect(err).toBeInstanceOf(Error);
            expect(isImmigrationRequiredError(err)).toBe(false);
        });
    }
});

describe('safeGridRead', () => {
    it('refusal → refused; 200 JSON → ok; other 401 → failed; network → failed', async () => {
        stub(REFUSAL);
        expect(await safeGridRead('http://g/x')).toEqual({ state: 'refused' });
        stub(() => json({ a: 1 }, 200));
        expect(await safeGridRead('http://g/x')).toEqual({ state: 'ok', data: { a: 1 } });
        stub(OTHER_401);
        expect(await safeGridRead('http://g/x')).toEqual({ state: 'failed' });
        vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('down'); }));
        expect(await safeGridRead('http://g/x')).toEqual({ state: 'failed' });
    });
});

describe('conversation (portal/chat)', () => {
    it('readThread (the polling read): refusal → refused; other 401 → an empty thread', async () => {
        stub(REFUSAL);
        expect(await readThread('did:noesis:sophia')).toEqual({ refused: true });
        stub(OTHER_401);
        expect(await readThread('did:noesis:sophia')).toEqual({ refused: false, messages: [] });
    });
    it('postMessage (the send): refusal → refused; other 401 → not saved, not refused', async () => {
        stub(REFUSAL);
        expect(await postMessage('did:noesis:sophia', 'hi')).toEqual({ ok: false, refused: true });
        stub(OTHER_401);
        expect(await postMessage('did:noesis:sophia', 'hi')).toEqual({ ok: false });
    });
});
