/**
 * D-V3-48: every dashboard page that reads an INSIDE Grid route shows the "Inside the Grid" notice when the
 * border refuses it (401 `immigration_required`, enforce mode) — and shows its data exactly as before when the
 * route answers (report mode, or a pass holder). P-IMMPAGES-01 (verification/PROPERTIES.md).
 *
 * Each page runs against a fake Grid (global fetch) answering with real Response objects: either the border's
 * refusal for every inside route, or 200 JSON. Outside routes always answer, so a mixed page (Project Status)
 * still shows its outside data while the inside part shows the notice.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SWRConfig } from 'swr';

vi.mock('@/lib/border-cookies', () => ({ borderCookieHeaders: async () => ({ Cookie: 'noesis_pass=p1' }) }));
let query = 'nous=sophia';
vi.mock('next/navigation', () => ({
    useSearchParams: () => new URLSearchParams(query),
    useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
    usePathname: () => '/',
}));
vi.mock('wagmi', () => ({
    useChainId: () => 1,
    useWriteContract: () => ({ writeContract: vi.fn(), data: undefined, isPending: false, error: null }),
    useWaitForTransactionReceipt: () => ({ isLoading: false, isSuccess: false }),
}));
vi.mock('@/app/grid/grid-client', () => ({ GridClient: () => <div data-testid="grid-client">grid client</div> }));
vi.mock('@/app/grid/replay/replay-client', () => ({ ReplayClient: () => <div data-testid="replay-client">replay client</div> }));

/** Nous replies to visitors are closed for now; the tests of the open chat switch them on. */
const visitorReplies = vi.hoisted(() => ({ open: false }));
vi.mock('@/lib/visitor-chat', () => ({ get VISITOR_REPLIES_OPEN() { return visitorReplies.open; } }));

const NOTICE = 'inside-grid-notice';
const REFUSAL = { error: 'immigration_required', border: '/api/v1/immigration/admit' };

/** Outside routes (grid/src/api/route-class.ts) — the fake border never refuses these. */
const OUTSIDE = ['/health/detailed', '/api/v1/grid/status', '/api/v1/system/map', '/api/v1/portal/auth/me'];

type Mode = 'refuse' | 'answer';
const calls: { url: string; init?: RequestInit }[] = [];

function json(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function fakeGrid(mode: Mode, bodies: Record<string, unknown>): void {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        calls.push({ url, init });
        const path = new URL(url, 'http://dash.test').pathname;
        const outside = OUTSIDE.includes(path);
        if (mode === 'refuse' && !outside) return json(REFUSAL, 401);
        const key = Object.keys(bodies).find((k) => path === k || path.startsWith(k));
        return key ? json(bodies[key]) : json({ error: 'not_found' }, 404);
    }));
}

beforeEach(() => {
    query = 'nous=sophia';
    calls.length = 0;
    visitorReplies.open = false;
    Element.prototype.scrollIntoView = vi.fn(); // jsdom has none (chat's ConversationPane scrolls)
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const notice = () => screen.queryByTestId(NOTICE);

// ── Server-rendered pages ─────────────────────────────────────────────────────────────────────────────
describe('server pages', () => {
    const LIB = { '/api/v1/library/entries': { entries: [{ id: 'e1', title: 'Lore of Ash', abstract: 'a', contributor_display_name: 'x', category: 'c', citation_count: 1 }] } };
    const MARKET = { '/api/v1/market/listings': { listings: [{ id: 'l1', title: 'Copper Lamp', description: 'd', price: 5, currency: 'OUS', seller_display_name: 's', zone_tag: 'z' }] } };
    const PROFILE = { '/api/v1/nous/h1/public': { civic_did_hash: 'h1', display_name: 'Sophia Test', type: 'A', status: 'online', civic_standing_tier: 'citizen', public_bio: 'bio', zone: 'business' } };
    const ZONE = { '/api/v1/civic-map/zone/business': { zone_id: 'business', label: 'Business', description: 'Where trade happens', taxRate: 2, recentActivity: [], topContributors: [] } };
    const bill = { id: 'b1', title: 'Clean Air Bill', sponsor: { display_name: 'Ana', civic_did_hash: 'h' }, cosponsors_count: 0, session_status: 'draft', tallied: false };
    const BILLS = { '/api/v1/polis/bills': { bills: [bill] } };
    const BILL = { '/api/v1/polis/bills/b1': { ...bill, body_summary: 's', full_text: 'f', cosponsors: [], created_at: '2026-11-29' } };
    const REGIONS = { '/api/v1/grid/regions': { regions: [], connections: [] }, '/api/v1/grid/audit': { startTick: 0, endTick: 1 } };

    const cases: { name: string; bodies: Record<string, unknown>; render: () => Promise<React.ReactElement>; data: RegExp | string }[] = [
        { name: 'portal/library', bodies: LIB, render: async () => (await import('@/app/portal/library/page')).default(), data: 'Lore of Ash' },
        { name: 'portal/marketplace', bodies: MARKET, render: async () => (await import('@/app/portal/marketplace/page')).default(), data: 'Copper Lamp' },
        { name: 'portal/nous/[civic_did_hash]', bodies: PROFILE, render: async () => (await import('@/app/portal/nous/[civic_did_hash]/page')).default({ params: Promise.resolve({ civic_did_hash: 'h1' }) }), data: 'Sophia Test' },
        { name: 'portal/civic-map/zone/[zone_id]', bodies: ZONE, render: async () => (await import('@/app/portal/civic-map/zone/[zone_id]/page')).default({ params: Promise.resolve({ zone_id: 'business' }) }), data: 'Where trade happens' },
        { name: 'portal/polis', bodies: BILLS, render: async () => (await import('@/app/portal/polis/page')).default({}), data: 'Clean Air Bill' },
        { name: 'portal/polis/[bill_id]', bodies: BILL, render: async () => (await import('@/app/portal/polis/[bill_id]/page')).default({ params: Promise.resolve({ bill_id: 'b1' }) }), data: 'Clean Air Bill' },
        { name: 'grid', bodies: REGIONS, render: async () => (await import('@/app/grid/page')).default(), data: 'grid client' },
        { name: 'grid/replay', bodies: REGIONS, render: async () => (await import('@/app/grid/replay/page')).default(), data: 'replay client' },
    ];

    for (const c of cases) {
        it(`${c.name}: refused at the border → the notice, not the data`, async () => {
            fakeGrid('refuse', c.bodies);
            render(await c.render());
            expect(notice()).toBeTruthy();
            expect(screen.queryByText(c.data)).toBeNull();
        });
        it(`${c.name}: answered → the data, no notice; the pass cookie is forwarded`, async () => {
            fakeGrid('answer', c.bodies);
            render(await c.render());
            expect(notice()).toBeNull();
            expect(screen.getAllByText(c.data).length).toBeGreaterThan(0);
            const headers = calls[0]?.init?.headers as Record<string, string> | undefined;
            expect(headers?.Cookie).toBe('noesis_pass=p1');
        });
    }

    it('the notice links to the arrival dock (/map) and says how to come in', async () => {
        fakeGrid('refuse', LIB);
        render(await (await import('@/app/portal/library/page')).default());
        expect(screen.getByText('This part is inside Genesis. Show your digital passport at the Immigration Center to enter.')).toBeTruthy();
        expect(within(screen.getByTestId(NOTICE)).getByRole('link').getAttribute('href')).toBe('/map');
    });

    it('links a Genesis Library reference alongside the civic entries it receives from the Grid', async () => {
        const report = 'https://noesiis.com/reports/genesis-battery-sources-2026-12-13';
        const title = 'Battery technology research';
        fakeGrid('answer', { '/api/v1/library/entries': { entries: [
            { entry_id: 'genesis-battery-sources-2026-12-13', title, category: 'synthesis', publisher: 'Genesis Library', source_url: report },
            ...LIB['/api/v1/library/entries'].entries,
        ] } });
        render(await (await import('@/app/portal/library/page')).default());

        const link = screen.getByRole('link', { name: title });
        expect(link.getAttribute('href')).toBe(report);
        const reference = within(link.closest('li')!);
        expect(reference.getByText('Genesis Library')).toBeTruthy();
        expect(reference.getByText('synthesis')).toBeTruthy();
        expect(reference.queryByText(/citations/i)).toBeNull();
        expect(screen.getByText('Lore of Ash')).toBeTruthy();
        expect(screen.getByText('1 citations')).toBeTruthy();
    });

    it('URL ids are encoded into the Grid path (no traversal with the visitor\'s cookies)', async () => {
        const cases: [string, () => Promise<React.ReactElement>][] = [
            ['bills/', async () => (await import('@/app/portal/polis/[bill_id]/page')).default({ params: Promise.resolve({ bill_id: '..%2F..%2Fadmin' }) })],
            ['nous/', async () => (await import('@/app/portal/nous/[civic_did_hash]/page')).default({ params: Promise.resolve({ civic_did_hash: '../../admin/config' }) })],
            ['zone/', async () => (await import('@/app/portal/civic-map/zone/[zone_id]/page')).default({ params: Promise.resolve({ zone_id: '..%2Fadmin' }) })],
        ];
        for (const [seg, page] of cases) {
            calls.length = 0;
            fakeGrid('answer', {});
            render(await page());
            const url = calls[0]?.url ?? '';
            expect(url).toContain(seg + '..%2');
            expect(new URL(url).pathname).not.toContain('/admin');
            expect(url).not.toMatch(/\.\.\//);
            cleanup();
        }
        expect(calls[0]?.url).toContain('zone/..%252Fadmin');
    });

    it('a Grid that is down is still the page\'s own empty state, not the notice', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
        render(await (await import('@/app/portal/library/page')).default());
        expect(notice()).toBeNull();
        expect(screen.getByText('No library entries yet.')).toBeTruthy();
    });
});

// ── Client pages and panels ───────────────────────────────────────────────────────────────────────────
function swr(ui: React.ReactElement): React.ReactElement {
    return <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}>{ui}</SWRConfig>;
}

describe('client pages', () => {
    type Case = { name: string; bodies: Record<string, unknown>; ui: () => Promise<React.ReactElement>; data: string | RegExp; credentials?: string; find?: () => unknown };
    const cases: Case[] = [
        {
            name: 'grid/groups',
            bodies: { '/api/v1/groups': { groups: [{ group_id: 'g1', kind: 'guild', domain: 'craft', display_name: 'Copper Guild', ring: 1, sector_deg: 0, status: 'active' }] } },
            ui: async () => { const { GroupsView } = await import('@/app/grid/groups/groups-view'); return <GroupsView />; },
            data: 'Copper Guild', credentials: '/api/v1/groups',
        },
        {
            name: 'grid/governance',
            bodies: { '/api/v1/governance/proposals': { proposals: [{ proposal_id: 'p1', title_hash: 'th', proposer_did: 'did:noesis:a', status: 'open', opened_at_tick: 1, deadline_tick: 9, quorum_pct: 50, supermajority_pct: 67 }] } },
            ui: async () => { const { GovernanceDashboard } = await import('@/app/grid/governance/governance-dashboard'); return swr(<GovernanceDashboard tier={1} />); },
            data: /p1|open/i, credentials: '/api/v1/governance/proposals',
        },
        {
            name: 'grid/relationships',
            bodies: { '/api/v1/grid/relationships/graph': { nodes: [{ did: 'did:noesis:a', x: 1, y: 1 }], edges: [] } },
            ui: async () => { const { RelationshipGraph } = await import('@/app/grid/relationships/relationship-graph'); return swr(<RelationshipGraph />); },
            data: /.*/, credentials: '/api/v1/grid/relationships/graph',
        },
        {
            name: 'grid/culture (norms)',
            bodies: { '/api/v1/grid/norms': { norms: [] } },
            ui: async () => { const { NormTimeline } = await import('@/components/culture/norm-timeline'); return swr(<NormTimeline />); },
            data: 'No norms yet.', credentials: '/api/v1/grid/norms',
        },
        {
            name: 'grid/culture (skill lineage)',
            bodies: { '/api/v1/grid/culture/skills/lineage': { nodes: [], edges: [] } },
            ui: async () => { const { SkillLineageGraph } = await import('@/components/culture/skill-lineage-graph'); return swr(<SkillLineageGraph />); },
            data: /skill/i, credentials: '/api/v1/grid/culture/skills/lineage',
        },
        {
            name: 'grid/culture (lore)',
            bodies: { '/api/v1/grid/lore': { entries: [], total: 0 }, '/api/v1/audit/trail': { entries: [], total: 0 } },
            ui: async () => { const { LoreGraph } = await import('@/components/culture/lore-graph'); return swr(<LoreGraph />); },
            data: /lore/i, credentials: '/api/v1/grid/lore',
        },
        {
            name: 'portal/civic-map',
            bodies: { '/api/v1/civic-map/state': { zones: [], nous: [] } },
            ui: async () => { const { default: CivicMap } = await import('@/app/portal/civic-map/CivicMap'); return <CivicMap />; },
            data: /Civic Map of Genesis Grid/, credentials: '/api/v1/civic-map/state',
            find: () => screen.getByRole('img', { name: /Civic Map of Genesis Grid/ }),
        },
        {
            name: 'portal/chat (sidebar)',
            bodies: { '/api/v1/grid/nous': [{ id: 'sophia', status: 'online' }] },
            ui: async () => { const { default: NousSidebar } = await import('@/app/portal/chat/NousSidebar'); return <NousSidebar selectedNousId={null} onSelect={() => {}} />; },
            data: 'Sophia', credentials: '/api/v1/grid/nous',
        },
        {
            name: 'portal/community',
            bodies: { '/api/v1/portal/community/posts': { posts: [{ id: 1, author_did: 'did:noesis:a', content: 'Hello Genesis', created_at: '2026-11-29', reply_count: 0 }] } },
            ui: async () => { const { default: CommunityPage } = await import('@/app/portal/community/page'); return <CommunityPage />; },
            data: 'Hello Genesis', credentials: '/api/v1/portal/community/posts',
        },
        {
            name: 'portal/projects',
            bodies: { '/api/v1/portal/project-boards': { boards: [], nous: [] } },
            ui: async () => { const { default: ProjectsPage } = await import('@/app/portal/projects/page'); return <ProjectsPage />; },
            data: 'Create private board', credentials: '/api/v1/portal/project-boards',
        },
        {
            name: 'portal/community (leaderboard tab)',
            bodies: { '/api/v1/portal/community/leaderboard': { entries: [{ did: 'did:noesis:a', eth_address: null, ousia: 5, created_at: '', nous_name: 'Zed', nous_did: null, nous_score: 1 }] } },
            ui: async () => { query = 'tab=leaderboard'; const { default: CommunityPage } = await import('@/app/portal/community/page'); return <CommunityPage />; },
            data: /Zed/, credentials: '/api/v1/portal/community/leaderboard',
        },
        {
            name: 'portal/nous (skills tab)',
            bodies: { '/api/v1/portal/nous/n1/skills': { skills: [{ skill_hash: 's1', name: 'Weaving', description: 'd', source: 'taught', teacher_did: null, tick: 3 }] } },
            ui: async () => { const { default: SkillsTab } = await import('@/app/portal/nous/_shared/SkillsTab'); return <SkillsTab nousId="n1" />; },
            data: 'Weaving', credentials: '/api/v1/portal/nous/n1/skills',
        },
        {
            name: 'portal/nous (norms tab)',
            bodies: { '/api/v1/portal/nous/n1/norms': { norms: [{ fingerprint: 'abcdef0123456789', convergence_type: 'emergent', status: 'crystallized', participating_count: 2, tick_start: 1, tick_end: 2 }] } },
            ui: async () => { const { default: NormsTab } = await import('@/app/portal/nous/_shared/NormsTab'); return <NormsTab nousId="n1" />; },
            data: 'EMERGENT', credentials: '/api/v1/portal/nous/n1/norms',
        },
        {
            name: 'portal/nous (lore tab)',
            bodies: { '/api/v1/portal/nous/n1/lore': { entries: [{ content_hash: 'c0ffee0123456789abcd', category_tag: 'myth', contributed_tick: 4, citation_count: 0 }], cursor: null } },
            ui: async () => { const { default: LoreTab } = await import('@/app/portal/nous/_shared/LoreTab'); return <LoreTab nousId="n1" />; },
            data: 'myth', credentials: '/api/v1/portal/nous/n1/lore',
        },
        {
            name: 'system/portal-manager/nous-registrations',
            bodies: { '/api/v1/portal-reviewer/nous-registrations': { registrations: [] } },
            ui: async () => { const { default: Page } = await import('@/app/system/portal-manager/nous-registrations/page'); return <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}><Page /></SWRConfig>; },
            data: /no|registration/i, credentials: '/api/v1/portal-reviewer/nous-registrations',
        },
    ];

    for (const c of cases) {
        it(`${c.name}: refused at the border → the notice`, async () => {
            fakeGrid('refuse', c.bodies);
            render(await c.ui());
            await waitFor(() => expect(notice()).toBeTruthy());
        });
        it(`${c.name}: answered → the data, no notice; the read carries credentials`, async () => {
            fakeGrid('answer', c.bodies);
            render(await c.ui());
            await waitFor(() => expect(c.find ? c.find() : screen.getAllByText(c.data).length).toBeTruthy());
            await waitFor(() => expect(calls.some((k) => k.url.includes(c.credentials ?? '#'))).toBe(true));
            expect(notice()).toBeNull();
            const read = calls.find((k) => k.url.includes(c.credentials ?? '#'));
            expect(read?.init?.credentials).toBe('include');
        });
    }

    it('portal/chat: refused → the notice in place of the conversation', async () => {
        const { default: ChatPage } = await import('@/app/portal/chat/page');
        fakeGrid('refuse', {});
        render(<ChatPage />);
        await waitFor(() => expect(screen.getAllByTestId(NOTICE).length).toBeGreaterThan(0));
    });

    it('portal/chat: while replies are closed → says so, no message box, and asks for no greeting', async () => {
        const { default: ChatPage } = await import('@/app/portal/chat/page');
        fakeGrid('answer', { '/api/v1/grid/nous': [], '/api/v1/portal/conversation/': { messages: [] } });
        render(<ChatPage />);
        await waitFor(() => expect(screen.getByText(/not answering visitors right now/)).toBeTruthy());
        await waitFor(() => expect(calls.some((k) => k.url.includes('/api/v1/portal/conversation/'))).toBe(true));
        expect(screen.queryByLabelText('Send message')).toBeNull();
        expect(calls.some((k) => k.url.includes('/api/v1/portal/chat/nous/'))).toBe(false);
    });

    it('portal/chat: a send refused at the border → the notice', async () => {
        visitorReplies.open = true;
        const { default: ChatPage } = await import('@/app/portal/chat/page');
        fakeGrid('answer', {
            '/api/v1/grid/nous': [],
            '/api/v1/portal/conversation/': { messages: [] },
            '/api/v1/portal/chat/nous/sophia': { reply: 'Welcome to Genesis.', done: true },
        });
        render(<ChatPage />);
        await waitFor(() => expect(screen.getByText('Welcome to Genesis.')).toBeTruthy());
        fakeGrid('refuse', {});
        fireEvent.change(screen.getByPlaceholderText('Write a message…'), { target: { value: 'hello' } });
        fireEvent.click(screen.getByLabelText('Send message'));
        await waitFor(() => expect(notice()).toBeTruthy());
    });

    it('portal/chat: answered → the greeting, no notice', async () => {
        visitorReplies.open = true;
        const { default: ChatPage } = await import('@/app/portal/chat/page');
        fakeGrid('answer', {
            '/api/v1/grid/nous': [],
            '/api/v1/portal/conversation/': { messages: [] },
            '/api/v1/portal/chat/nous/sophia': { reply: 'Welcome to Genesis.', done: true },
        });
        render(<ChatPage />);
        await waitFor(() => expect(screen.getByText('Welcome to Genesis.')).toBeTruthy());
        expect(notice()).toBeNull();
    });

    it('portal/status: the roster refused → the notice there, and the outside data still shows', async () => {
        const { default: StatusPage } = await import('@/app/portal/status/page');
        fakeGrid('refuse', { '/api/v1/grid/status': { name: 'genesis', tick: 137, epoch: 0, nousCount: 3, regionCount: 6, activeLaws: 1, auditEntries: 1, uptime: 1 } });
        render(<StatusPage />);
        await waitFor(() => expect(notice()).toBeTruthy());
        expect(screen.getByText('6')).toBeTruthy(); // Regions, from the outside /grid/status read
    });

    it('portal/status: answered → the lifecycle tally, no notice', async () => {
        const { default: StatusPage } = await import('@/app/portal/status/page');
        fakeGrid('answer', { '/api/v1/grid/nous': { nous: [{ lifecyclePhase: 'elder' }] } });
        render(<StatusPage />);
        await waitFor(() => expect(screen.getByText('elder')).toBeTruthy());
        expect(notice()).toBeNull();
    });

    it('reviewer queue: immigration_required at 403 is not the notice (status and code both, P-IMMPAGES-01)', async () => {
        const { default: Page } = await import('@/app/system/portal-manager/nous-registrations/page');
        vi.stubGlobal('fetch', vi.fn(async () => json({ error: 'immigration_required' }, 403)));
        render(<SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}><Page /></SWRConfig>);
        await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
        expect(notice()).toBeNull();
    });

    it('worldmap/ring: the live feed refused → the founding seed still shows, with the notice', async () => {
        const { OrbitalGenesisMap } = await import('@/components/worldmap/OrbitalGenesisMap');
        fakeGrid('refuse', {});
        render(<OrbitalGenesisMap />);
        await waitFor(() => expect(notice()).toBeTruthy());
        expect(screen.getByTestId('orbital-genesis-map').getAttribute('data-source')).toBe('seed');
    });

    it('worldmap/ring: answered → live, no notice', async () => {
        const { OrbitalGenesisMap, GENESIS_SEED } = await import('@/components/worldmap/OrbitalGenesisMap');
        fakeGrid('answer', { '/api/v1/civic/parcels': { parcels: GENESIS_SEED } });
        render(<OrbitalGenesisMap />);
        await waitFor(() => expect(screen.getByTestId('orbital-genesis-map').getAttribute('data-source')).toBe('live'));
        expect(notice()).toBeNull();
    });
});
