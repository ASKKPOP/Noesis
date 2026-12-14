// @vitest-environment node
/**
 * Wave-I1 Dashboard System-Host OAuth Block, Redirect Confinement,
 * WsClient Single-Socket Lifecycle & Bounded Coalesced Refill — Property-Based Tests
 *
 * Properties verified against the REAL dashboard implementation:
 *   - P-SYSAUTH-03: system.<domain> blocks /api/auth/* and /portal/auth/* OAuth subroutes
 *                   at the edge gate (serving exact /portal/auth only), returns 403
 *                   { error: 'oauth_disabled_on_system_host' } on NextAuth GET/POST without
 *                   invoking NextAuth handlers, and short-circuits completeGoogleSignIn to false.
 *   - P-SYSAUTH-04: afterSignIn and nextFrom enforce host confinement and segment-boundary
 *                   safety (/system | /system/... | /system?... on system.<domain>;
 *                   /portal | /portal/... | /portal?... on non-system hosts; rejecting // and /portalx).
 *   - P-WSTRANSPORT-01: WsClient.connect() is idempotent in connecting/open/reconnecting,
 *                       ignores stale detached socket callbacks, and tears down socket +
 *                       reconnectTimer cleanly on 'bye'.
 *   - P-WSTRANSPORT-02: refillFromDropped validates safe integer bounds, caps backfill span
 *                       to MAX_REFILL_ENTRIES (1_000), stops on zero cursor progress, deduplicates
 *                       IDs strictly in (sinceId, latestId], delivers onEntries once to every
 *                       coalesced caller, and normalizes visitor snake_case tick -> id.
 *
 * Seed: PBT_SEED / FC_SEED (printed). Runs: PBT_RUNS / FC_RUNS (default 1,000).
 */
import fc from 'fast-check';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockNextAuthGet, mockNextAuthPost } = vi.hoisted(() => ({
    mockNextAuthGet: vi.fn(async () => Response.json({ delegated: 'GET' }, { status: 200 })),
    mockNextAuthPost: vi.fn(async () => Response.json({ delegated: 'POST' }, { status: 200 })),
}));

vi.mock('@/auth', () => ({
    handlers: {
        GET: mockNextAuthGet,
        POST: mockNextAuthPost,
    },
}));

import { GET as nextAuthGet, POST as nextAuthPost } from '@/app/api/auth/[...nextauth]/route';
import { middleware } from '@/middleware';
import { afterSignIn, isSystemHost } from './auth-site';
import { completeGoogleSignIn, nextFrom } from './google-signin-complete';
import { normalizeAuditEntry, type AuditEntry } from './protocol/audit-types';
import { systemHostRoute, systemHostServes } from './system-gate';
import { __resetRefillState, refillFromDropped } from './transport/refill';
import { WsClient } from './transport/ws-client';
import { MockWebSocket } from '@/test/mocks/mock-websocket';

const SEED = process.env.PBT_SEED
    ? Number(process.env.PBT_SEED)
    : process.env.FC_SEED
      ? Number(process.env.FC_SEED)
      : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.PBT_RUNS
    ? Number(process.env.PBT_RUNS)
    : process.env.FC_RUNS
      ? Number(process.env.FC_RUNS)
      : 1_000;

console.log(`[wave-i1-dashboard-security] seed=${SEED} runs=${RUNS}`);

// ── Shared Arbitraries ───────────────────────────────────────────────────────

const hostLabel = fc.stringMatching(/^[a-z0-9][a-z0-9-]{0,10}[a-z0-9]$/);
const caseMix = (s: string): fc.Arbitrary<string> =>
    fc
        .array(fc.boolean(), { minLength: s.length, maxLength: s.length })
        .map((flags) => [...s].map((ch, idx) => (flags[idx] ? ch.toUpperCase() : ch)).join(''));

const systemHostnameArb = fc
    .array(hostLabel, { minLength: 1, maxLength: 3 })
    .chain((parts) => caseMix(`system.${parts.join('.')}`));

const systemHostHeaderArb = fc
    .tuple(
        systemHostnameArb,
        fc.option(fc.integer({ min: 1, max: 65535 }), { nil: null }),
    )
    .map(([h, port]) => (port === null ? h : `${h}:${port}`));

const nonSystemHostnameArb = fc
    .oneof(
        fc.constantFrom(
            'noesiis.com',
            'portal.noesiis.com',
            'api.noesiis.com',
            'grid.noesiis.com',
            'localhost',
            'mysystem.noesiis.com',
            'xsystem.com',
            'system',
            'system.',
            'system.x@evil.com',
        ),
        fc
            .array(hostLabel, { minLength: 1, maxLength: 3 })
            .map((parts) => parts.join('.'))
            .filter((h) => !h.toLowerCase().startsWith('system.')),
    )
    .filter((h) => !isSystemHost(h));

const nonSystemHostHeaderArb = fc
    .tuple(
        nonSystemHostnameArb,
        fc.option(fc.integer({ min: 1, max: 65535 }), { nil: null }),
    )
    .map(([h, port]) => (port === null ? h : `${h}:${port}`));

const pathSegArb = fc.oneof(
    fc.stringMatching(/^[a-zA-Z0-9_-]{1,12}$/),
    fc.constantFrom('google', 'apple', 'session', 'signin', 'callback', 'providers', 'csrf', 'dashboard', 'grid'),
);

const oauthSubrouteArb = fc.oneof(
    fc.array(pathSegArb, { minLength: 1, maxLength: 3 }).map((segs) => `/portal/auth/${segs.join('/')}`),
    fc.constant('/api/auth'),
    fc.array(pathSegArb, { minLength: 1, maxLength: 3 }).map((segs) => `/api/auth/${segs.join('/')}`),
);

const systemPathArb = fc.oneof(
    oauthSubrouteArb,
    fc.constantFrom(
        '/',
        '/portal/auth',
        '/portal/auth/',
        '/portal/auth/google',
        '/api/auth',
        '/api/auth/session',
        '/api/auth/signin/google',
        '/system',
        '/system/grid/nous',
        '/_next/static/chunks/app.js',
        '/favicon.ico',
        '/manifest.webmanifest',
        '/portal',
        '/portal/dashboard',
    ),
    fc.array(pathSegArb, { minLength: 1, maxLength: 4 }).map((segs) => `/${segs.join('/')}`),
);

const nextCandidateArb = fc.option(
    fc.oneof(
        fc.constantFrom(
            '/portal',
            '/portal/',
            '/portal/dashboard',
            '/portal?tab=overview',
            '/portalx',
            '/portalx/evil',
            '/portal-evil',
            '/portal@evil.com',
            '/system',
            '/system/',
            '/system/portal-manager',
            '/system?tab=1',
            '/systemx',
            '/system-map',
            '//evil.example',
            '//portal/evil',
            '//system/evil',
            'https://evil.example/portal',
            'javascript:alert(1)',
            '',
            '/',
        ),
        fc.string({ maxLength: 24 }),
        fc.string({ maxLength: 16 }).map((s) => `/portal${s}`),
        fc.string({ maxLength: 16 }).map((s) => `/portal/${s}`),
        fc.string({ maxLength: 16 }).map((s) => `/portal?${s}`),
        fc.string({ maxLength: 16 }).map((s) => `/system${s}`),
        fc.string({ maxLength: 16 }).map((s) => `/system/${s}`),
        fc.string({ maxLength: 16 }).map((s) => `/system?${s}`),
        fc.string({ maxLength: 16 }).map((s) => `//${s}`),
    ),
    { nil: null },
);

const isPortalBoundary = (p: string): boolean =>
    p === '/portal' || p.startsWith('/portal/') || p.startsWith('/portal?');

const isSystemBoundary = (p: string): boolean =>
    p === '/system' || p.startsWith('/system/') || p.startsWith('/system?');

// ── 1. P-SYSAUTH-03: Block OAuth on system.<domain> ──────────────────────────

describe('P-SYSAUTH-03 — Block OAuth on system.<domain> across gate, NextAuth route, and client completion', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('property: systemHostServes and edge middleware serve exact /portal/auth but redirect every /portal/auth/* and /api/auth* on system.<domain>', () => {
        fc.assert(
            fc.property(systemHostHeaderArb, systemPathArb, (hostHeader, pathname) => {
                const expectedServed =
                    pathname === '/system' ||
                    pathname.startsWith('/system/') ||
                    pathname === '/portal/auth' ||
                    pathname.startsWith('/_next/') ||
                    /^\/[^/]+\.[A-Za-z0-9]+$/.test(pathname);

                expect(systemHostServes(pathname)).toBe(expectedServed);
                expect(systemHostRoute(hostHeader, pathname)).toEqual(
                    expectedServed ? { kind: 'pass' } : { kind: 'redirect', to: '/system' },
                );

                // Specifically, /api/auth* and /portal/auth/* subroutes are NEVER served on system.<domain>.
                if (
                    pathname === '/api/auth' ||
                    pathname.startsWith('/api/auth/') ||
                    pathname.startsWith('/portal/auth/')
                ) {
                    expect(systemHostServes(pathname)).toBe(false);
                    const req = new NextRequest(`http://system.noesiis.com${pathname}`, {
                        headers: new Headers({ host: hostHeader, 'x-forwarded-proto': 'https' }),
                    });
                    const res = middleware(req);
                    expect(res.status).toBe(307);
                    const loc = new URL(res.headers.get('location')!);
                    expect(loc.host).toBe('system.noesiis.com');
                    expect(loc.pathname === '/system' || loc.pathname === '/system/').toBe(true);
                    expect(systemHostServes(loc.pathname)).toBe(true);
                }
            }),
            { seed: SEED, numRuns: RUNS },
        );
    });

    it('property: NextAuth GET and POST return 403 oauth_disabled_on_system_host without invoking NextAuth on system.<domain>, and delegate on non-system hosts', async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.boolean(),
                systemHostHeaderArb,
                nonSystemHostHeaderArb,
                fc.constantFrom('GET', 'POST'),
                fc.array(pathSegArb, { minLength: 1, maxLength: 2 }),
                async (useSystem, sysHost, otherHost, method, sub) => {
                    mockNextAuthGet.mockClear();
                    mockNextAuthPost.mockClear();

                    const hostHeader = useSystem ? sysHost : otherHost;
                    const req = new NextRequest(`https://portal.noesiis.com/api/auth/${sub.join('/')}`, {
                        method,
                        headers: new Headers({ host: hostHeader }),
                    });

                    const res = method === 'GET' ? await nextAuthGet(req) : await nextAuthPost(req);
                    if (useSystem) {
                        expect(res.status).toBe(403);
                        expect(await res.json()).toEqual({ error: 'oauth_disabled_on_system_host' });
                        expect(mockNextAuthGet).not.toHaveBeenCalled();
                        expect(mockNextAuthPost).not.toHaveBeenCalled();
                    } else {
                        expect(res.status).toBe(200);
                        expect(await res.json()).toEqual({ delegated: method });
                        if (method === 'GET') {
                            expect(mockNextAuthGet).toHaveBeenCalledTimes(1);
                        } else {
                            expect(mockNextAuthPost).toHaveBeenCalledTimes(1);
                        }
                    }
                },
            ),
            { seed: SEED, numRuns: RUNS },
        );
    });

    it('property: completeGoogleSignIn short-circuits to false with 0 network calls on system.<domain> (preserving operator password_hash)', async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.boolean(),
                systemHostnameArb,
                nonSystemHostnameArb,
                fc.string({ minLength: 1, maxLength: 32 }),
                fc.boolean(),
                async (useSystem, sysHost, otherHost, idToken, gridOk) => {
                    const fetcher = vi.fn<typeof fetch>(async (input) => {
                        const url = String(input);
                        if (url === '/api/auth/session') {
                            return Response.json({ googleIdToken: idToken }, { status: 200 });
                        }
                        return Response.json({ ok: gridOk }, { status: gridOk ? 200 : 401 });
                    });

                    const targetHost = useSystem ? sysHost : otherHost;
                    const result = await completeGoogleSignIn(fetcher, targetHost);

                    if (useSystem) {
                        expect(result).toBe(false);
                        expect(fetcher).not.toHaveBeenCalled();
                    } else {
                        expect(result).toBe(gridOk);
                        expect(fetcher).toHaveBeenCalledTimes(2);
                    }
                },
            ),
            { seed: SEED, numRuns: RUNS },
        );

        // Also verify default window.location.hostname detection when hostname parameter is omitted.
        vi.stubGlobal('window', { location: { hostname: 'SYSTEM.noesiis.com' } });
        const windowFetcher = vi.fn<typeof fetch>();
        expect(await completeGoogleSignIn(windowFetcher)).toBe(false);
        expect(windowFetcher).not.toHaveBeenCalled();
    });
});

// ── 2. P-SYSAUTH-04: Host-Confined & Boundary-Safe afterSignIn / nextFrom ────

describe('P-SYSAUTH-04 — Boundary-safe and host-confined afterSignIn and nextFrom', () => {
    it('property: afterSignIn strictly confines system.<domain> to /system[/...|?...] and non-system hosts to /portal[/...|?...]', () => {
        fc.assert(
            fc.property(
                nextCandidateArb,
                fc.oneof(systemHostnameArb, nonSystemHostnameArb),
                (next, hostname) => {
                    const sys = isSystemHost(hostname);
                    const dest = afterSignIn(next, hostname);

                    expect(dest.startsWith('//')).toBe(false);
                    if (sys) {
                        expect(isSystemBoundary(dest)).toBe(true);
                        expect(isPortalBoundary(dest)).toBe(false);
                        if (next !== null && isSystemBoundary(next)) {
                            expect(dest).toBe(next);
                        } else {
                            expect(dest).toBe('/system');
                        }
                    } else {
                        expect(isPortalBoundary(dest)).toBe(true);
                        expect(isSystemBoundary(dest)).toBe(false);
                        if (next !== null && isPortalBoundary(next)) {
                            expect(dest).toBe(next);
                        } else {
                            expect(dest).toBe('/portal');
                        }
                    }
                },
            ),
            { seed: SEED, numRuns: RUNS },
        );
    });

    it('property: nextFrom accepts only boundary-safe /portal[/...|?...] paths and rejects /portalx, //, /system, and external URLs', () => {
        fc.assert(
            fc.property(nextCandidateArb, (next) => {
                const search = next === null ? '' : `?next=${encodeURIComponent(next)}`;
                const dest = nextFrom(search);
                expect(isPortalBoundary(dest)).toBe(true);
                expect(dest.startsWith('//')).toBe(false);
                if (next !== null && isPortalBoundary(next)) {
                    expect(dest).toBe(next);
                } else {
                    expect(dest).toBe('/portal');
                }
            }),
            { seed: SEED, numRuns: RUNS },
        );
    });
});

// ── 3. P-WSTRANSPORT-01: WsClient Single-Socket & Clean 'bye' Teardown ───────

type WsStepAction =
    | { kind: 'connect' }
    | { kind: 'open'; stale: boolean }
    | { kind: 'visitorEvent'; stale: boolean; tick: number }
    | { kind: 'operatorEvent'; stale: boolean; id: number }
    | { kind: 'bye'; stale: boolean }
    | { kind: 'socketClose'; stale: boolean }
    | { kind: 'timerFire' }
    | { kind: 'clientClose' };

const wsActionArb: fc.Arbitrary<WsStepAction> = fc.oneof(
    fc.constant<WsStepAction>({ kind: 'connect' }),
    fc.boolean().map((stale): WsStepAction => ({ kind: 'open', stale })),
    fc
        .tuple(fc.boolean(), fc.integer({ min: 1, max: 500 }))
        .map(([stale, tick]): WsStepAction => ({ kind: 'visitorEvent', stale, tick })),
    fc
        .tuple(fc.boolean(), fc.integer({ min: 1, max: 500 }))
        .map(([stale, id]): WsStepAction => ({ kind: 'operatorEvent', stale, id })),
    fc.boolean().map((stale): WsStepAction => ({ kind: 'bye', stale })),
    fc.boolean().map((stale): WsStepAction => ({ kind: 'socketClose', stale })),
    fc.constant<WsStepAction>({ kind: 'timerFire' }),
    fc.constant<WsStepAction>({ kind: 'clientClose' }),
);

describe('P-WSTRANSPORT-01 — WsClient single-socket invariant, stale-socket ignore, and clean bye teardown', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('stateful property: across generated lifecycle sequences, liveSockets <= 1, connect() is idempotent, stale callbacks are ignored, and bye/close clear sockets & timers', () => {
        vi.spyOn(Math, 'random').mockReturnValue(0.25);

        fc.assert(
            fc.property(fc.array(wsActionArb, { minLength: 1, maxLength: 25 }), (actions) => {
                vi.clearAllTimers();

                type TrackedSocket = {
                    sock: MockWebSocket;
                    savedHandlers: {
                        onopen: MockWebSocket['onopen'];
                        onmessage: MockWebSocket['onmessage'];
                        onclose: MockWebSocket['onclose'];
                        onerror: MockWebSocket['onerror'];
                    };
                };

                const tracked: TrackedSocket[] = [];
                const client = new WsClient({
                    url: 'ws://localhost:8080/ws/events',
                    wsFactory: (url: string) => {
                        const sock = new MockWebSocket(url);
                        const entry: TrackedSocket = {
                            sock,
                            savedHandlers: {
                                onopen: null,
                                onmessage: null,
                                onclose: null,
                                onerror: null,
                            },
                        };
                        tracked.push(entry);
                        return sock as unknown as WebSocket;
                    },
                });

                const syncSavedHandlers = () => {
                    for (const t of tracked) {
                        if (t.sock.onopen) t.savedHandlers.onopen = t.sock.onopen;
                        if (t.sock.onmessage) t.savedHandlers.onmessage = t.sock.onmessage;
                        if (t.sock.onclose) t.savedHandlers.onclose = t.sock.onclose;
                        if (t.sock.onerror) t.savedHandlers.onerror = t.sock.onerror;
                    }
                };

                const getLiveSockets = () =>
                    tracked.filter((t) => t.sock.readyState !== MockWebSocket.CLOSED);

                const getStaleSocket = (): TrackedSocket | undefined => {
                    const live = getLiveSockets();
                    const active = live[live.length - 1]?.sock;
                    return tracked.find((t) => t.sock !== active);
                };

                for (const act of actions) {
                    syncSavedHandlers();
                    const phaseBefore = client.state.phase;
                    const countBefore = tracked.length;
                    const timersBefore = vi.getTimerCount();
                    const lastSeenBefore = client.state.lastSeenId;

                    switch (act.kind) {
                        case 'connect': {
                            client.connect();
                            if (
                                phaseBefore === 'connecting' ||
                                phaseBefore === 'open' ||
                                phaseBefore === 'reconnecting'
                            ) {
                                // Idempotent: zero new sockets created, existing phase & timer preserved.
                                expect(tracked.length).toBe(countBefore);
                                expect(client.state.phase).toBe(phaseBefore);
                                expect(vi.getTimerCount()).toBe(timersBefore);
                            }
                            break;
                        }
                        case 'open': {
                            if (act.stale) {
                                const stale = getStaleSocket();
                                stale?.savedHandlers.onopen?.({ type: 'open' } as Event);
                                expect(client.state.phase).toBe(phaseBefore);
                            } else {
                                const live = getLiveSockets()[0];
                                if (live && live.sock.readyState === MockWebSocket.CONNECTING) {
                                    live.sock.emitOpen();
                                }
                            }
                            break;
                        }
                        case 'visitorEvent': {
                            const frame = JSON.stringify({
                                type: 'event',
                                entry: {
                                    tick: act.tick,
                                    event_type: 'nous.moved',
                                    actor_did: 'did:noesis:hermes',
                                    payload: {},
                                },
                            });
                            if (act.stale) {
                                const stale = getStaleSocket();
                                stale?.savedHandlers.onmessage?.({
                                    type: 'message',
                                    data: frame,
                                } as MessageEvent);
                                expect(client.state.lastSeenId).toBe(lastSeenBefore);
                            } else {
                                const live = getLiveSockets()[0];
                                if (live && live.sock.readyState === MockWebSocket.OPEN) {
                                    live.sock.emitMessage(frame);
                                    expect(client.state.lastSeenId).toBe(
                                        Math.max(lastSeenBefore, act.tick),
                                    );
                                }
                            }
                            break;
                        }
                        case 'operatorEvent': {
                            const frame = JSON.stringify({
                                type: 'event',
                                entry: {
                                    id: act.id,
                                    eventType: 'tick',
                                    actorDid: 'system',
                                    payload: {},
                                    prevHash: '0'.repeat(64),
                                    eventHash: '1'.repeat(64),
                                    createdAt: 1_700_000_000_000,
                                },
                            });
                            if (act.stale) {
                                const stale = getStaleSocket();
                                stale?.savedHandlers.onmessage?.({
                                    type: 'message',
                                    data: frame,
                                } as MessageEvent);
                                expect(client.state.lastSeenId).toBe(lastSeenBefore);
                            } else {
                                const live = getLiveSockets()[0];
                                if (live && live.sock.readyState === MockWebSocket.OPEN) {
                                    live.sock.emitMessage(frame);
                                    expect(client.state.lastSeenId).toBe(
                                        Math.max(lastSeenBefore, act.id),
                                    );
                                }
                            }
                            break;
                        }
                        case 'bye': {
                            const byeFrame = JSON.stringify({
                                type: 'bye',
                                reason: 'server shutdown',
                            });
                            if (act.stale) {
                                const stale = getStaleSocket();
                                stale?.savedHandlers.onmessage?.({
                                    type: 'message',
                                    data: byeFrame,
                                } as MessageEvent);
                                expect(client.state.phase).toBe(phaseBefore);
                            } else {
                                const live = getLiveSockets()[0];
                                if (live && live.sock.readyState === MockWebSocket.OPEN) {
                                    live.sock.emitMessage(byeFrame);
                                    expect(client.state.phase).toBe('halted');
                                }
                            }
                            break;
                        }
                        case 'socketClose': {
                            if (act.stale) {
                                const stale = getStaleSocket();
                                stale?.savedHandlers.onclose?.({
                                    type: 'close',
                                    code: 1006,
                                    reason: 'stale',
                                    wasClean: false,
                                } as CloseEvent);
                                expect(client.state.phase).toBe(phaseBefore);
                                expect(vi.getTimerCount()).toBe(timersBefore);
                            } else {
                                const live = getLiveSockets()[0];
                                if (live) {
                                    live.sock.emitClose(1006, 'drop');
                                }
                            }
                            break;
                        }
                        case 'timerFire': {
                            if (vi.getTimerCount() > 0) {
                                vi.runOnlyPendingTimers();
                            }
                            break;
                        }
                        case 'clientClose': {
                            client.close();
                            break;
                        }
                    }

                    syncSavedHandlers();

                    // Step invariants (matching TLA+ InvWsTransport01)
                    const liveNow = getLiveSockets();
                    expect(liveNow.length).toBeLessThanOrEqual(1);
                    expect(vi.getTimerCount()).toBeLessThanOrEqual(1);

                    if (client.state.phase === 'halted' || client.state.phase === 'closed') {
                        expect(liveNow.length).toBe(0);
                        expect(vi.getTimerCount()).toBe(0);
                    }
                    if (vi.getTimerCount() > 0) {
                        expect(client.state.phase).toBe('reconnecting');
                        expect(liveNow.length).toBe(0);
                    }
                }

                client.close();
            }),
            { seed: SEED, numRuns: RUNS },
        );
    });
});

// ── 4. P-WSTRANSPORT-02: refillFromDropped & normalizeAuditEntry ─────────────

type ServerBehavior =
    | 'full_window'
    | 'partial_pages_250'
    | 'ignores_offset_fixed_window'
    | 'duplicates_and_out_of_range'
    | 'empty_trail';

describe('P-WSTRANSPORT-02 — refillFromDropped bounded window, zero-progress stop, coalesced callbacks, and visitor tick normalization', () => {
    beforeEach(() => {
        __resetRefillState();
    });

    afterEach(() => {
        __resetRefillState();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('property: invalid, negative, non-integer, unsafe, or non-positive gaps (latestId <= sinceId) return [] with 0 fetch calls', async () => {
        const invalidOrEmptyFrameArb = fc.oneof(
            fc
                .tuple(fc.integer({ min: 0, max: 1_000_000 }), fc.integer({ min: 0, max: 1_000_000 }))
                .map(([a, b]) => ({ sinceId: Math.max(a, b), latestId: Math.min(a, b) })),
            fc.record({
                sinceId: fc.constantFrom(-1, -100, NaN, Infinity, -Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1),
                latestId: fc.integer({ min: 0, max: 10_000 }),
            }),
            fc.record({
                sinceId: fc.integer({ min: 0, max: 10_000 }),
                latestId: fc.constantFrom(-1, -100, NaN, Infinity, -Infinity, 2.25, Number.MAX_SAFE_INTEGER + 1),
            }),
        );

        await fc.assert(
            fc.asyncProperty(invalidOrEmptyFrameArb, async (frame) => {
                const fetchMock = vi.fn<typeof fetch>();
                vi.stubGlobal('fetch', fetchMock);
                const callbackCalls: AuditEntry[][] = [];

                const out = await refillFromDropped(
                    frame,
                    'https://api.noesiis.com',
                    (entries) => callbackCalls.push(entries),
                );

                expect(fetchMock).not.toHaveBeenCalled();
                expect(out).toEqual([]);
                expect(callbackCalls.length).toBeLessThanOrEqual(1);
                if (callbackCalls.length === 1) {
                    expect(callbackCalls[0]).toEqual([]);
                }
            }),
            { seed: SEED, numRuns: RUNS },
        );
    });

    it('property: valid gaps cap backfill to MAX_REFILL_ENTRIES (1_000), stop on zero cursor progress, deduplicate IDs in (sinceId, latestId], and notify EVERY coalesced caller once', async () => {
        const gapSpecArb = fc.record({
            sinceId: fc.integer({ min: 0, max: 50_000 }),
            gap: fc.oneof(
                fc.integer({ min: 1, max: 50 }),
                fc.integer({ min: 51, max: 1_000 }),
                fc.integer({ min: 1_001, max: 250_000 }),
            ),
            behavior: fc.constantFrom<ServerBehavior>(
                'full_window',
                'partial_pages_250',
                'ignores_offset_fixed_window',
                'duplicates_and_out_of_range',
                'empty_trail',
            ),
            useSnakeVisitorShape: fc.boolean(),
            coalescedCallers: fc.integer({ min: 1, max: 5 }),
        });

        await fc.assert(
            fc.asyncProperty(gapSpecArb, async (spec) => {
                __resetRefillState();
                const sinceId = spec.sinceId;
                const latestId = spec.sinceId + spec.gap;
                const windowStart = Math.max(sinceId, latestId - 1_000);

                const makeRow = (id: number): Record<string, unknown> =>
                    spec.useSnakeVisitorShape
                        ? {
                              tick: id,
                              event_type: 'nous.moved',
                              actor_did: 'did:noesis:sophia',
                              payload: { id },
                          }
                        : {
                              id,
                              eventType: 'nous.moved',
                              actorDid: 'did:noesis:sophia',
                              payload: { id },
                              prevHash: 'a'.repeat(64),
                              eventHash: 'b'.repeat(64),
                              createdAt: 1_700_000_000_000,
                          };

                let fetchCalls = 0;
                const fetchMock = vi.fn<typeof fetch>(async (input) => {
                    fetchCalls += 1;
                    if (fetchCalls > 1_005) {
                        throw new Error('Unbounded fetch loop detected');
                    }
                    const parsedUrl = new URL(String(input));
                    const offset = Number(parsedUrl.searchParams.get('offset'));
                    const limit = Number(parsedUrl.searchParams.get('limit'));

                    // Yield one microtask so concurrent callers coalesce on the live inFlight entry.
                    await Promise.resolve();

                    const rows: Record<string, unknown>[] = [];
                    if (spec.behavior === 'empty_trail') {
                        // empty rows
                    } else if (spec.behavior === 'full_window') {
                        const count = Math.min(limit, Math.max(0, latestId - offset));
                        for (let i = 1; i <= count; i += 1) {
                            rows.push(makeRow(offset + i));
                        }
                    } else if (spec.behavior === 'partial_pages_250') {
                        const count = Math.min(250, limit, Math.max(0, latestId - offset));
                        for (let i = 1; i <= count; i += 1) {
                            rows.push(makeRow(offset + i));
                        }
                    } else if (spec.behavior === 'ignores_offset_fixed_window') {
                        // Simulates an endpoint that ignores `offset` and always returns the same trailing slice.
                        const fixedCount = Math.min(300, latestId - windowStart);
                        for (let i = 1; i <= fixedCount; i += 1) {
                            rows.push(makeRow(windowStart + i));
                        }
                    } else {
                        // Duplicates + out-of-range IDs mixed with valid progress
                        rows.push(makeRow(Math.max(0, sinceId)));
                        rows.push(makeRow(latestId + 5));
                        const count = Math.min(400, limit, Math.max(0, latestId - offset));
                        for (let i = 1; i <= count; i += 1) {
                            const r = makeRow(offset + i);
                            rows.push(r);
                            if (i <= 3) rows.push(r); // duplicate in same page
                        }
                    }

                    return {
                        ok: true,
                        status: 200,
                        json: async () => ({ entries: rows, total: latestId }),
                    } as Response;
                });
                vi.stubGlobal('fetch', fetchMock);

                const perCallerDeliveries: AuditEntry[][][] = Array.from(
                    { length: spec.coalescedCallers },
                    () => [],
                );

                const promises = Array.from({ length: spec.coalescedCallers }, (_, idx) =>
                    refillFromDropped(
                        { sinceId, latestId },
                        'https://api.noesiis.com',
                        (entries) => {
                            perCallerDeliveries[idx]!.push(entries);
                        },
                    ),
                );

                const results = await Promise.all(promises);

                // 1. Bounded fetch count even when latestId - sinceId is 250,000 or endpoint ignores offset
                expect(fetchCalls).toBeGreaterThanOrEqual(1);
                expect(fetchCalls).toBeLessThanOrEqual(1_000);
                if (spec.behavior === 'full_window' || spec.behavior === 'empty_trail') {
                    expect(fetchCalls).toBe(1);
                }
                if (spec.behavior === 'ignores_offset_fixed_window') {
                    expect(fetchCalls).toBeLessThanOrEqual(2);
                }

                // 2. Bounded, duplicate-free entries strictly in (windowStart, latestId] ⊆ (sinceId, latestId]
                const primary = results[0]!;
                expect(primary.length).toBeLessThanOrEqual(1_000);
                const seen = new Set<number>();
                for (const entry of primary) {
                    expect(typeof entry.id).toBe('number');
                    expect(entry.id!).toBeGreaterThan(sinceId);
                    expect(entry.id!).toBeGreaterThan(windowStart);
                    expect(entry.id!).toBeLessThanOrEqual(latestId);
                    expect(seen.has(entry.id!)).toBe(false);
                    seen.add(entry.id!);
                }

                // 3. Every coalesced caller resolved to the same entries AND had onEntries invoked ONCE
                for (let idx = 0; idx < spec.coalescedCallers; idx += 1) {
                    expect(results[idx]).toEqual(primary);
                    expect(perCallerDeliveries[idx]).toHaveLength(1);
                    expect(perCallerDeliveries[idx]![0]).toEqual(primary);
                }
            }),
            { seed: SEED, numRuns: RUNS },
        );
    }, 30_000);

    it('property: normalizeAuditEntry maps snake_case visitor tick -> id iff numeric id is absent and event_type is present', () => {
        const rawEntryArb = fc.record({
            hasExplicitId: fc.boolean(),
            explicitId: fc.oneof(
                fc.integer({ min: 0, max: 1_000_000 }),
                fc.constantFrom<unknown>(undefined, null, '42', NaN, Infinity),
            ),
            hasSnakeEventType: fc.boolean(),
            eventTypeStr: fc.string({ maxLength: 24 }),
            hasTick: fc.boolean(),
            tickVal: fc.oneof(
                fc.integer({ min: 0, max: 1_000_000 }),
                fc.constantFrom<unknown>(undefined, null, '99', NaN, Infinity),
            ),
        });

        fc.assert(
            fc.property(rawEntryArb, (spec) => {
                const raw: Record<string, unknown> = {
                    actor_did: 'did:noesis:hermes',
                    payload: {},
                };
                if (spec.hasExplicitId) {
                    raw.id = spec.explicitId;
                }
                if (spec.hasSnakeEventType) {
                    raw.event_type = spec.eventTypeStr;
                } else {
                    raw.eventType = spec.eventTypeStr;
                }
                if (spec.hasTick) {
                    raw.tick = spec.tickVal;
                }

                const normalized = normalizeAuditEntry(raw);
                const validExplicit =
                    spec.hasExplicitId &&
                    typeof spec.explicitId === 'number' &&
                    Number.isFinite(spec.explicitId);
                const validVisitorTick =
                    !validExplicit &&
                    spec.hasSnakeEventType &&
                    spec.hasTick &&
                    typeof spec.tickVal === 'number' &&
                    Number.isFinite(spec.tickVal);

                if (validExplicit) {
                    expect(normalized.id).toBe(spec.explicitId);
                } else if (validVisitorTick) {
                    expect(normalized.id).toBe(spec.tickVal);
                } else {
                    expect(normalized.id).toBeUndefined();
                }
                expect(normalized.eventType).toBe(spec.eventTypeStr);
            }),
            { seed: SEED, numRuns: RUNS },
        );
    });

    // V-6 fixed shrunk counterexample regressions captured from TDD red (seed=20261213)
    it('regression (seed=20261213 shrunk counterexamples): covers all 4 Wave-I1 defects deterministically', async () => {
        // Counterexample 1: ["system.aa", "/portal/auth/google"] (P-SYSAUTH-03)
        expect(systemHostServes('/portal/auth/google')).toBe(false);
        expect(systemHostServes('/api/auth/signin/google')).toBe(false);
        expect(systemHostServes('/portal/auth')).toBe(true);
        expect(systemHostRoute('system.aa', '/portal/auth/google')).toEqual({
            kind: 'redirect',
            to: '/system',
        });

        // Counterexample 2: afterSignIn & nextFrom boundary/host escapes (P-SYSAUTH-04)
        expect(afterSignIn('/portalx', 'portal.noesiis.com')).toBe('/portal');
        expect(afterSignIn('/portal', 'system.noesiis.com')).toBe('/system');
        expect(nextFrom('?next=%2Fportalx')).toBe('/portal');

        // Counterexample 3: [{"sinceId":-1,"latestId":0}] & coalescedCallers=2 (P-WSTRANSPORT-02)
        const fetchSpy = vi.fn<typeof fetch>(async () =>
            Response.json(
                {
                    entries: [{ tick: 1, event_type: 'tick', actor_did: 'system', payload: {} }],
                    total: 1,
                },
                { status: 200 },
            ),
        );
        vi.stubGlobal('fetch', fetchSpy);
        expect(await refillFromDropped({ sinceId: -1, latestId: 0 }, 'https://api.noesiis.com', () => {})).toEqual([]);
        expect(fetchSpy).not.toHaveBeenCalled();

        const cbA = vi.fn();
        const cbB = vi.fn();
        const [resA, resB] = await Promise.all([
            refillFromDropped({ sinceId: 0, latestId: 1 }, 'https://api.noesiis.com', cbA),
            refillFromDropped({ sinceId: 0, latestId: 1 }, 'https://api.noesiis.com', cbB),
        ]);
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        expect(resA).toHaveLength(1);
        expect(resA[0]!.id).toBe(1);
        expect(resB).toEqual(resA);
        expect(cbA).toHaveBeenCalledTimes(1);
        expect(cbB).toHaveBeenCalledTimes(1);

        // Counterexample 4: snake_case visitor tick=0 -> id=0 (P-WSTRANSPORT-02)
        expect(normalizeAuditEntry({ event_type: '', tick: 0 }).id).toBe(0);
    });
});
