/**
 * Property tests for the border panel's state (components/worldmap/border-state.ts) and the store that feeds it
 * (lib/stores/border-store.ts), generated inputs only. P-IMMMAP-01 — verification/PROPERTIES.md; Lean model:
 * verification/lean/Verification/ImmigrationMap.lean. The stateful test drives the real BorderStore with a fake
 * Grid (fetch) and a fake clock (its timers) through generated sequences of arrivals, "Show your DID", the
 * border's answers, pass/check re-checks, time passing and refused inside reads.
 * Seed: FC_SEED, else random; printed. Cases: PBT_RUNS, else 1000.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
    admitState,
    borderStep,
    INITIAL_BORDER,
    insideOpen,
    OPEN_ROOMS,
    REFUSAL_REASONS,
    roomsOpen,
    type BorderEvent,
    type BorderState,
} from '@/components/worldmap/border-state';
import { BorderStore, RECHECK_MS, TICK_MS, type Timers } from '@/lib/stores/border-store';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.PBT_RUNS ? Number(process.env.PBT_RUNS) : 1000;
console.log(`[border-state properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };

const T0 = 1_800_000_000_000;
const now = fc.integer({ min: T0 - 1000, max: T0 + 10_000 });
const reason = fc.oneof(fc.constantFrom(...REFUSAL_REASONS), fc.constant('sanctioned'), fc.string({ maxLength: 8 }));
/** The admit answers B2 gives, and malformed ones a broken or hostile server might. */
const admitAnswer = fc.oneof(
    fc.record({ status: fc.constant(200), body: fc.constant({ status: 'citizen' }) }),
    fc.record({ status: fc.constant(200), body: fc.record({ status: fc.constant('visitor'), expires_at: fc.oneof(now, fc.constant(Number.NaN), fc.constant('soon')) }) }),
    fc.record({ status: fc.constantFrom(401, 403, 409, 503), body: fc.record({ status: fc.constant('refused'), reason }) }),
    fc.record({ status: fc.constant(401), body: fc.constant({ error: 'portal_session_required' }) }),
    fc.record({ status: fc.constantFrom(0, 200, 204, 302, 404, 500), body: fc.oneof(fc.constant(null), fc.anything()) }),
);
const event: fc.Arbitrary<BorderEvent> = fc.oneof(
    fc.constant({ type: 'show' as const }),
    fc.tuple(admitAnswer, now).map(([a, n]) => ({ type: 'admit' as const, status: a.status, body: a.body, now: n })),
    fc.constantFrom('pass', 'none', 'error').map((result) => ({ type: 'probe' as const, result: result as 'pass' | 'none' | 'error' })),
    now.map((n) => ({ type: 'tick' as const, now: n })),
    fc.constant({ type: 'inside_refused' as const }),
);
const state: fc.Arbitrary<BorderState> = fc.oneof(
    fc.constantFrom<BorderState>(INITIAL_BORDER, { at: 'center', note: 'expired' }, { at: 'center', note: 'error' }, { at: 'checking' }, { at: 'signin' }, { at: 'citizen' }),
    fc.constantFrom(...REFUSAL_REASONS).map((r): BorderState => ({ at: 'refused', reason: r })),
    fc.oneof(now, fc.constant(null)).map((e): BorderState => ({ at: 'visitor', expiresAt: e })),
);
const AT = ['center', 'checking', 'signin', 'refused', 'visitor', 'citizen'];

/** The Grid's own word that opens the inside (an admit success while checking, or pass/check 204 at the Center). */
function isOpeningWord(s: BorderState, e: BorderEvent): boolean {
    if (e.type === 'probe') return e.result === 'pass' && s.at === 'center';
    if (e.type !== 'admit' || s.at !== 'checking' || e.status !== 200) return false;
    const b = e.body as { status?: unknown; expires_at?: unknown } | null;
    if (!b || typeof b !== 'object') return false;
    return b.status === 'citizen' || (b.status === 'visitor' && typeof b.expires_at === 'number' && Number.isFinite(b.expires_at) && b.expires_at > e.now);
}
/** A "no" while inside: the pass ran out, pass/check refused or failed, an inside read was refused. */
function isClosingWord(s: BorderState, e: BorderEvent): boolean {
    if (e.type === 'inside_refused') return true;
    if (e.type === 'probe') return e.result !== 'pass';
    return e.type === 'tick' && s.at === 'visitor' && s.expiresAt !== null && e.now >= s.expiresAt;
}

describe('border step function (P-IMMMAP-01)', () => {
    it('the inside opens only on the Grid\'s word; any "no" while inside returns to the Center; never a state outside the six', () => {
        fc.assert(
            fc.property(state, fc.array(event, { maxLength: 40 }), (s0, evs) => {
                let s = s0;
                for (const e of evs) {
                    const n = borderStep(s, e);
                    expect(AT).toContain(n.at);
                    if (insideOpen(n) && !insideOpen(s)) expect(isOpeningWord(s, e)).toBe(true);
                    if (insideOpen(s) && isClosingWord(s, e)) {
                        expect(n.at).toBe('center');
                        expect(insideOpen(n)).toBe(false);
                    }
                    // a fresh visitor pass is never already over
                    if (n.at === 'visitor' && n.expiresAt !== null && n !== s && e.type === 'admit') expect(n.expiresAt).toBeGreaterThan(e.now);
                    s = n;
                }
            }),
            opts,
        );
    });

    it('an opening word does open (from the states it is given in)', () => {
        fc.assert(
            fc.property(now, fc.integer({ min: 1, max: 86_400_000 }), (n, ttl) => {
                expect(insideOpen(borderStep({ at: 'checking' }, { type: 'admit', status: 200, body: { status: 'visitor', expires_at: n + ttl }, now: n }))).toBe(true);
                expect(borderStep({ at: 'checking' }, { type: 'admit', status: 200, body: { status: 'citizen' }, now: n })).toEqual({ at: 'citizen' });
                expect(borderStep(INITIAL_BORDER, { type: 'probe', result: 'pass' })).toEqual({ at: 'visitor', expiresAt: null });
            }),
            opts,
        );
    });

    it('admitState never opens on anything but exactly B2\'s two success answers', () => {
        fc.assert(
            fc.property(fc.integer({ min: 0, max: 599 }), fc.anything(), now, (status, body, n) => {
                const s = admitState(status, body, n);
                if (insideOpen(s)) {
                    expect(status).toBe(200);
                    expect(isOpeningWord({ at: 'checking' }, { type: 'admit', status, body, now: n })).toBe(true);
                }
                if (s.at === 'refused') expect(REFUSAL_REASONS).toContain(s.reason);
            }),
            opts,
        );
    });

    it('rooms: every listed room while inside, only the open ones (the Center) otherwise', () => {
        const room = fc.oneof(fc.constantFrom('immigration', 'A-01-d1', 'B-02-d1', 'power-plant'), fc.stringMatching(/^[A-Za-z0-9._-]{1,12}$/));
        fc.assert(
            fc.property(state, fc.array(room, { maxLength: 12 }), (s, rooms) => {
                const r = roomsOpen(s, rooms);
                for (const x of r) expect(rooms).toContain(x);
                if (insideOpen(s)) expect(r).toEqual(rooms);
                else for (const x of r) expect(OPEN_ROOMS).toContain(x);
            }),
            opts,
        );
    });
});

// ---- stateful: the real store, a fake Grid and a fake clock ----

type Act =
    | { a: 'Show' }
    | { a: 'AdmitAnswer'; status: number; body: unknown; ttl: number }
    | { a: 'Recheck'; status: number }
    | { a: 'Advance'; ms: number }
    | { a: 'InsideRefused' }
    | { a: 'Leave' }
    | { a: 'Return'; status: number };
const act: fc.Arbitrary<Act> = fc.oneof(
    fc.constant({ a: 'Show' as const }),
    fc.record({
        a: fc.constant('AdmitAnswer' as const),
        status: fc.constantFrom(200, 200, 200, 401, 403, 409, 503, 500),
        body: fc.oneof(fc.constant({ status: 'citizen' }), fc.constant({ status: 'visitor' }), fc.constant({ status: 'refused', reason: 'frozen' }), fc.constant({ error: 'portal_session_required' }), fc.constant(null)),
        ttl: fc.integer({ min: -5_000, max: 200_000 }),
    }),
    fc.record({ a: fc.constant('Recheck' as const), status: fc.constantFrom(204, 401, 500, 0) }),
    fc.record({ a: fc.constant('Advance' as const), ms: fc.integer({ min: 0, max: 90_000 }) }),
    fc.constant({ a: 'InsideRefused' as const }),
    fc.constant({ a: 'Leave' as const }),
    fc.record({ a: fc.constant('Return' as const), status: fc.constantFrom(204, 401, 500) }),
);

const flush = async (): Promise<void> => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

/** A clock the test moves: each interval fires at its own times, the answers it starts settled before the next. */
class FakeClock implements Timers {
    t = T0;
    private next = 1;
    readonly intervals = new Map<number, { every: number; at: number; fn: () => void }>();
    setInterval(fn: () => void, ms: number): unknown { const id = this.next++; this.intervals.set(id, { every: ms, at: this.t + ms, fn }); return id; }
    clearInterval(id: unknown): void { this.intervals.delete(id as number); }
    async advance(ms: number): Promise<void> {
        const end = this.t + ms;
        for (;;) {
            const due = [...this.intervals.entries()].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
            if (!due) break;
            const [, x] = due;
            this.t = x.at;
            x.at += x.every;
            x.fn();
            await flush();
        }
        this.t = end;
    }
}

describe('border store (stateful, P-IMMMAP-01)', () => {
    // regression (found by this test, seed 181152311): the border's answer came after the person had left
    // the page, and the store armed its re-check anyway: a timer running with no one there.
    it('regression: an answer after leaving starts no clock; returning starts it', async () => {
        const clock = new FakeClock();
        let reply: ((s: number) => void) | null = null;
        const fetchFn = (async (url: string) => {
            if (url.endsWith('/admit')) { const st = await new Promise<number>((r) => { reply = r; }); return { ok: true, status: st, json: async () => ({ status: 'citizen' }) }; }
            return { ok: false, status: 401, json: async () => null };
        }) as unknown as typeof fetch;
        const store = new BorderStore('', fetchFn, () => clock.t, clock);
        const unsub = store.subscribe(() => {});
        await flush();
        store.show();
        unsub();
        (reply as unknown as (s: number) => void)(200);
        await flush();
        expect(store.getSnapshot().state).toEqual({ at: 'citizen' });
        expect(clock.intervals.size).toBe(0);
        store.subscribe(() => {});
        expect(clock.intervals.size).toBe(1);
    });

    it('any sequence: the inside opens only on the Grid\'s word; a pass that ends, a refused re-check or inside read returns to the Center; the clock runs only while inside', async () => {
        await fc.assert(
            fc.asyncProperty(fc.array(act, { minLength: 1, maxLength: 30 }), async (acts) => {
                const clock = new FakeClock();
                let admitReply: ((r: { status: number; body: unknown }) => void) | null = null;
                let checkStatus = 401;
                const fetchFn = (async (url: string) => {
                    if (url.endsWith('/api/v1/immigration/admit')) {
                        const r = await new Promise<{ status: number; body: unknown }>((res) => { admitReply = res; });
                        return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body };
                    }
                    if (url.endsWith('/api/v1/immigration/pass/check')) {
                        if (checkStatus === 0) throw new Error('network');
                        return { ok: checkStatus === 204, status: checkStatus, json: async () => null };
                    }
                    return { ok: false, status: 503, json: async () => ({}) };
                }) as unknown as typeof fetch;
                const store = new BorderStore('https://api.example', fetchFn, () => clock.t, clock);
                let unsub: (() => void) | null = store.subscribe(() => {});
                await flush();
                expect(insideOpen(store.getSnapshot().state)).toBe(false); // arrival: pass/check 401

                for (const x of acts) {
                    const before = store.getSnapshot().state;
                    const t0 = clock.t;
                    let word = false; // the Grid said "in" during this action
                    switch (x.a) {
                        case 'Show': store.show(); break;
                        case 'AdmitAnswer': {
                            if (!admitReply) break;
                            const body = x.body && (x.body as { status?: string }).status === 'visitor' ? { status: 'visitor', expires_at: clock.t + x.ttl } : x.body;
                            const reply = admitReply as (r: { status: number; body: unknown }) => void;
                            admitReply = null;
                            word = isOpeningWord(before, { type: 'admit', status: x.status, body, now: clock.t });
                            reply({ status: x.status, body });
                            break;
                        }
                        case 'Recheck': checkStatus = x.status; await clock.advance(RECHECK_MS); break;
                        case 'Advance': await clock.advance(x.ms); break;
                        case 'InsideRefused': store.insideRefused(); break;
                        case 'Leave': if (unsub) { unsub(); unsub = null; } break;
                        case 'Return':
                            if (!unsub) { checkStatus = x.status; unsub = store.subscribe(() => {}); word = x.status === 204; }
                            break;
                    }
                    await flush();
                    const s = store.getSnapshot().state;
                    expect(AT).toContain(s.at);
                    // P-IMMMAP-01: opens only on the Grid's word
                    if (insideOpen(s) && !insideOpen(before)) expect(word).toBe(true);
                    // a refused inside read, or a re-check that is not 204, while inside: back at the Center
                    if (insideOpen(before) && x.a === 'InsideRefused') expect(s.at).toBe('center');
                    if (insideOpen(before) && unsub && x.a === 'Recheck' && x.status !== 204 && clock.intervals.size === 0) expect(s.at).toBe('center');
                    if (insideOpen(before) && unsub && x.a === 'Recheck' && x.status !== 204) expect(insideOpen(s)).toBe(false);
                    // a pass that has ended is noticed within one tick while the page is open
                    if (unsub && s.at === 'visitor' && s.expiresAt !== null) expect(clock.t).toBeLessThan(s.expiresAt + TICK_MS);
                    if (unsub && before.at === 'visitor' && before.expiresAt !== null && clock.t >= before.expiresAt + TICK_MS && x.a === 'Advance') expect(s.at).toBe('center');
                    // the clock runs exactly while inside and on the page, one at a time
                    expect(clock.intervals.size).toBe(unsub && insideOpen(s) ? 1 : 0);
                    for (const iv of clock.intervals.values()) expect(iv.every).toBe(TICK_MS);
                    expect(clock.t).toBeGreaterThanOrEqual(t0);
                }
                unsub?.();
            }),
            opts,
        );
    }, 120_000);
});

// ---- stateful: the Grid Station store under a changing border ----

describe('grid station store under the border (stateful, P-IMMMAP-01)', () => {
    const COMMIT = 'c63378a2fc569e027925b75635486247ec24c795';
    const ROOMS = ['immigration', 'A-01-d1', 'B-01-d1', 'power-plant'];
    const OPEN_FILE = {
        version: 1, grid: 'genesis', commit: COMMIT, publishedAt: '2026-11-29T20:00:00.000Z',
        model: {
            wings: [{ id: 'A', zone: 'residential' }],
            parcels: [{ id: 'A-01-d1', address: { wing: 'A', section: 1, deck: 1 }, zone: 'residential' }, { id: 'B-01-d1', address: { wing: 'A', section: 2, deck: 1 }, zone: 'residential' }],
            interiors: [{ parcel: 'immigration', items: [] }],
        },
        checker: { total: 1, failed: 0 },
    };
    const INSIDE_FILE = { version: 1, grid: 'genesis', commit: COMMIT, publishedAt: OPEN_FILE.publishedAt, model: { interiors: [{ parcel: 'A-01-d1', items: [] }, { parcel: 'B-01-d1', items: [] }] } };
    type GAct =
        | { a: 'Border'; s: BorderState }
        | { a: 'Ready'; parcels: string[] }
        | { a: 'State'; inside: string | null }
        | { a: 'Enter'; room: string | null }
        | { a: 'InsideAnswer'; status: 200 | 401 | 404 | 500 };
    const gact: fc.Arbitrary<GAct> = fc.oneof(
        state.map((s) => ({ a: 'Border' as const, s })),
        fc.subarray(ROOMS).map((parcels) => ({ a: 'Ready' as const, parcels })),
        fc.oneof(fc.constantFrom(...ROOMS), fc.constant(null)).map((inside) => ({ a: 'State' as const, inside })),
        fc.oneof(fc.constantFrom(...ROOMS), fc.constant(null)).map((room) => ({ a: 'Enter' as const, room })),
        fc.constantFrom(200, 401, 404, 500).map((status) => ({ a: 'InsideAnswer' as const, status: status as 200 | 401 | 404 | 500 })),
    );

    it('rooms are always roomsOpen(border, the viewer\'s list); an enter is posted only for one of them; the inside file is asked for only while inside, and its refusal closes the border', async () => {
        const { GridStationStore } = await import('@/lib/stores/grid-station-store');
        await fc.assert(
            fc.asyncProperty(fc.array(gact, { maxLength: 30 }), async (acts) => {
                document.body.innerHTML = '';
                const iframe = document.createElement('iframe');
                document.body.appendChild(iframe);
                const win = iframe.contentWindow!;
                const posts: { type?: string; parcel?: string }[] = [];
                win.postMessage = ((m: { type?: string; parcel?: string }) => { posts.push(m); }) as typeof win.postMessage;
                // a border the test moves; insideRefused moves it as the real one does
                let bs: BorderState = INITIAL_BORDER;
                const ls = new Set<() => void>();
                const border = {
                    subscribe: (l: () => void) => { ls.add(l); return () => { ls.delete(l); }; },
                    getSnapshot: () => ({ state: bs, info: { kind: 'idle' as const }, search: { kind: 'idle' as const } }),
                    insideRefused: () => { bs = borderStep(bs, { type: 'inside_refused' }); for (const l of ls) l(); },
                };
                const insideAsks: ((status: number) => void)[] = [];
                const fetchFn = (async (url: string) => {
                    if (url.endsWith('/genesis.inside.json')) {
                        const st = await new Promise<number>((r) => { insideAsks.push(r); });
                        return { ok: st === 200, status: st, json: async () => INSIDE_FILE };
                    }
                    return { ok: true, status: 200, json: async () => OPEN_FILE };
                }) as unknown as typeof fetch;
                const mount = (() => new Promise(() => {})) as never; // Bevy never mounts here: the viewer draws
                const store = new GridStationStore('genesis', '/grids', '', fetchFn, mount, border);
                const unsub = store.subscribe(() => {});
                store.setFrame(win);
                await flush();
                const send = (data: unknown): void => { window.dispatchEvent(new MessageEvent('message', { data, origin: window.location.origin, source: win })); };
                let asked = 0;
                for (const x of acts) {
                    const before = store.getSnapshot();
                    const p0 = posts.length;
                    const wasOpen = insideOpen(bs);
                    switch (x.a) {
                        case 'Border': bs = x.s; for (const l of ls) l(); break;
                        case 'Ready': send({ source: 'noesis-grid-viewer', type: 'ready', grid: 'genesis', commit: COMMIT, parcels: x.parcels }); break;
                        case 'State': send({ source: 'noesis-grid-viewer', type: 'state', grid: 'genesis', commit: COMMIT, inside: x.inside }); break;
                        case 'Enter': store.enter(x.room); break;
                        case 'InsideAnswer': { const r = insideAsks.shift(); if (r) r(x.status); break; }
                    }
                    await flush();
                    const s = store.getSnapshot();
                    expect(s.border).toBe(bs);
                    expect(s.rooms).toEqual(roomsOpen(bs, s.map.parcels));
                    expect(s.outside.enterable).toEqual(s.rooms);
                    // an enter only for a room the map may open now; "overview" any time
                    for (const m of posts.slice(p0).filter((q) => q.type === 'enter')) expect(before.rooms).toContain(m.parcel);
                    // the inside file: asked for once per opening, never while outside
                    const opened = !wasOpen && insideOpen(bs) && x.a === 'Border';
                    if (opened) asked++;
                    expect(insideAsks.length).toBeLessThanOrEqual(asked);
                    // the viewer is reloaded on every opening and closing
                    if (insideOpen(before.border) !== insideOpen(s.border)) expect(s.viewKey).toBe(before.viewKey + 1);
                    else expect(s.viewKey).toBe(before.viewKey);
                    // inside rooms counted only while inside
                    if (!insideOpen(s.border) && s.load.kind === 'ok') expect(s.load.data.model.interiors.map((i) => i.parcel)).toEqual(['immigration']);
                    if (!insideOpen(s.border)) expect(['closed']).toContain(s.inside);
                    // a refused inside file (401) is a closed border
                    if (x.a === 'InsideAnswer' && x.status === 401 && wasOpen && insideAsks.length === 0 && before.inside === 'loading') expect(insideOpen(bs)).toBe(false);
                }
                unsub();
            }),
            opts,
        );
    }, 120_000);
});
