/**
 * D-SITE-03 — the Grid Manager oversight API through the full server (policy hook, operator gate,
 * border) over in-memory stores and an in-memory SQLite pool that runs the routes' real SQL.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer, type GridServices } from '../../src/api/server.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { SpatialMap } from '../../src/space/map.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { AuditChain } from '../../src/audit/chain.js';
import { NousRegistry } from '../../src/registry/registry.js';
import { HumanRegistry } from '../../src/human/HumanRegistry.js';
import { InMemoryGovBillStore } from '../../src/gov/gov-bill-store.js';
import { createInMemoryStore } from '../../src/governance/store.js';
import { COOKIE_NAME, startSession } from '../../src/api/portal/auth.js';
import type { OperatorGrant } from '../../src/api/preHandlers/operatorAuth.js';
import type { Law } from '../../src/logos/types.js';
import type { WorkCard } from '../../src/work/work-logic.js';
import { InMemoryWorkStore } from '../helpers/in-memory-work-store.js';
import { sqlitePool } from '../helpers/sqlite-pool.js';
import { createOperatorServices } from '../../src/operator-services/index.js';

const GRID = 'genesis';
const OPERATOR = 'did:noesis:human:0x00000000000000000000000000000000000000a1';
const STRANGER = 'did:noesis:human:0x00000000000000000000000000000000000000b2';
const OP_ID = 'op:11111111-1111-4111-8111-111111111111';
const NOUS_A = 'did:noesis:nous:alpha';
const NOUS_B = 'did:noesis:nous:beta';
let PERSON = '';
const LEAK = 'leakmarker'; // stored as a person's email field and in secret columns; never in any answer

const ROUTES = ['overview', 'nous', `nous/${NOUS_A}`, 'humans', 'humans/__PERSON__', 'laws', 'proposals', 'bills', 'economy', 'justice',
    'works', 'registry', 'immigration', 'brain-keys', 'regions', 'audit'];

async function seed(): Promise<GridServices> {
    const clock = new WorldClock({ tickRateMs: 100_000 });
    const space = new SpatialMap();
    space.addRegion({ id: 'agora', name: 'Agora', description: 'square', regionType: 'public', capacity: 10, properties: {} });
    space.addRegion({ id: 'dock', name: 'Dock', description: 'port', regionType: 'restricted', capacity: 5, properties: {} });
    const registry = new NousRegistry();
    registry.spawn({ name: 'Alpha', did: NOUS_A, publicKey: 'pk-a', region: 'agora' }, 'genesis.noesis', 1, 100);
    registry.spawn({ name: 'Beta', did: NOUS_B, publicKey: 'pk-b', region: 'dock' }, 'genesis.noesis', 2, 200);
    registry.spawn({ name: 'Treasury', did: 'did:noesis:system:treasury', publicKey: 'pk-t', region: 'agora' }, 'genesis.noesis', 0, 0);
    space.placeNous(NOUS_A, 'agora');
    const humans = new HumanRegistry();
    PERSON = humans.createHuman({ eth_address: '0x00000000000000000000000000000000000000c3', grid_name: GRID, region: 'agora' }).did;
    humans.createHuman({ email: LEAK, password_hash: `${LEAK}-hash`, grid_name: GRID, region: 'dock' });
    const logos = new LogosEngine();
    logos.addLaw({ id: 'logos-1', title: 'No theft', description: 'd', ruleLogic: {} as Law['ruleLogic'], severity: 'major', status: 'active' } as Law);
    const govStore = new InMemoryGovBillStore(GRID);
    await govStore.insertBill({ bill_id: 'bill-1', author_civic_did: 'did:noesis:civic:a', title: 'Roads', title_hash: 'h', body_text: `${LEAK} body`, body_hash: 'bh', category: 'works', created_at_tick: 3 });
    await govStore.insertBill({ bill_id: 'bill-2', author_civic_did: 'did:noesis:civic:b', title: 'Parks', title_hash: 'h2', body_text: `${LEAK} body`, body_hash: 'bh2', category: 'works', created_at_tick: 4 });
    await govStore.setBillStatus('bill-1', 'in_session');
    await govStore.enactLaw({ law_id: 'law-1', bill_id: 'bill-1', enacted_at_tick: 5, supersedes_law_id: null });
    const govRaw = createInMemoryStore(GRID);
    await govRaw.insertProposal({ proposal_id: 'prop-1', proposer_did: NOUS_A, title_hash: 'th', body_text: `${LEAK} proposal`, quorum_pct: 50, supermajority_pct: 67, deadline_tick: 99, opened_at_tick: 6 });
    const workStore = new InMemoryWorkStore();
    const card = { work_id: 'work-1', grid: GRID, stage: 'plan', version: 1, goal: 'Build a well', for_whom: 'all', owner: NOUS_A, owner_kind: 'nous', builder: NOUS_B, refusals: 0, created_tick: 1, updated_tick: 2 } as unknown as WorkCard;
    await workStore.insert({ card, json: JSON.stringify(card), hash: 'wh' });

    const audit = new AuditChain();
    audit.loadEntries([
        { id: 1, eventType: 'nous.spawned', actorDid: NOUS_A, payload: { tick: 1 }, prevHash: '0', eventHash: 'e1', createdAt: 1_000 },
        { id: 2, eventType: 'trade.settled', actorDid: NOUS_B, targetDid: NOUS_A, payload: { amount: 5, tick: 2 }, prevHash: 'e1', eventHash: 'e2', createdAt: 2_000 },
        { id: 3, eventType: 'immigration.pass_refused', actorDid: 'hash-x', payload: { reason: 'exiled' }, prevHash: 'e2', eventHash: 'e3', createdAt: 3_000 },
        { id: 4, eventType: 'nous.moved', actorDid: NOUS_A, payload: { tick: 4, to: 'dock' }, prevHash: 'e3', eventHash: 'e4', createdAt: 4_000 },
    ]);

    const operatorServices = createOperatorServices();
    await operatorServices.support.create({ id: 't9', humanDid: PERSON, subject: 'Brain key', message: `${LEAK} message`, nowMs: 5_000 });

    const { db, pool } = sqlitePool();
    const ins = (sql: string, ...rows: unknown[][]) => { const st = db.prepare(sql); for (const r of rows) st.run(...r); };
    // The Grid persists every audit entry it appends (AuditStore): the table holds the same chain.
    ins(`INSERT INTO audit_trail VALUES (?,?,?,?,?,?,?,?,?)`, ...audit.all().map((e) => [GRID, e.id, e.eventType, e.actorDid, e.targetDid ?? null, JSON.stringify(e.payload), e.prevHash, e.eventHash, e.createdAt]));
    ins(`INSERT INTO civic_did_registry VALUES (?,?,?,?,?,?,?)`, [GRID, 'did:noesis:civic:a', `did:noesis:${LEAK}`, `{"k":"${LEAK}"}`, 'active', 10, null], [GRID, 'did:noesis:civic:z', 'did:x', '{}', 'revoked', 11, 12]);
    ins(`INSERT INTO business_did_registry VALUES (?,?,?,?,?,?,?,?,?)`, [GRID, 'did:noesis:biz:1', 'did:noesis:civic:a', 'Bakery', 'food', `{"k":"${LEAK}"}`, 'active', 13, null]);
    ins(`INSERT INTO nous_registrations VALUES (?,?,?,?,?,?,?,?)`, ['r1', 'A', OPERATOR, NOUS_A, GRID, 'requested', 1, null], ['r2', 'A', OPERATOR, NOUS_B, GRID, 'approved', 2, null],
        ['r3', 'B', PERSON, NOUS_B, GRID, 'rejected', 3, 'prescreen_sybil']);
    ins(`INSERT INTO nous_sponsors VALUES (?,?,?,?)`, [GRID, PERSON, NOUS_B, 1]);
    ins(`INSERT INTO support_tickets VALUES (?,?,?,?,?)`, ['t1', OPERATOR, 's', 'm', 'open'], ['t2', OPERATOR, 's', 'm', 'closed']);
    ins(`INSERT INTO civic_dues VALUES (?,?,?,?,?,?)`, ['d1', GRID, 'did:noesis:civic:a', 'p1', 20, 'paid'], ['d2', GRID, 'did:noesis:civic:a', 'p2', 20, 'assessed']);
    ins(`INSERT INTO immigration_passes VALUES (?,?,?,?,?,?,?,?)`, ['p1', `did:noesis:${LEAK}`, GRID, 100, 9_999_999_999_999, null, 'visitor', LEAK]);
    ins(`INSERT INTO brain_tokens VALUES (?,?,?,?,?,?,?,?,?,?,?)`, [GRID, NOUS_A, `{"x":"${LEAK}"}`, `{"x":"${LEAK}"}`, null, null, 100, 200, 0, null, OPERATOR]);
    ins(`INSERT INTO brain_first_key_allowances VALUES (?,?,?,?)`, [GRID, NOUS_B, LEAK, null]);
    ins(`INSERT INTO portal_sanction_register VALUES (?,?,?,?)`, [`did:noesis:${LEAK}`, GRID, 'exile', 500]);
    ins(`INSERT INTO procurement_notices (notice_id, grid_name, polis_authorization_ref, title, spec, budget_wei, zone, function_type, parcel_id, structure_name, importance, status, deadline_tick) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        ['n1', GRID, 'law-1', 'Well', 'spec', 1000, 'residential', 'water', 'parcel-1', 'Well', 'important', 'open', 50]);
    ins(`INSERT INTO procurement_contracts (contract_id, notice_id, grid_name, winner_did, award_wei, status, attested_tick, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)`, ['c1', 'n1', GRID, NOUS_B, 900, 'built', null, 10, 20]);
    ins(`INSERT INTO civic_treasury VALUES (?,?,?)`, [GRID, 12345, 7]);
    ins(`INSERT INTO police_officers VALUES (?,?,?,?,?)`, [GRID, 'did:noesis:civic:a', 'law-1', 8, 'active']);

    return {
        clock, space, logos, audit, gridName: GRID, registry, humanRegistry: humans, govStore, workStore, pool, humanPool: pool, operatorServices,
        governance: { store: govRaw, engine: {} as never },
        court: { screen: async () => ({ now_tick: 9, cases: [{ case_no: 'abcd1234', kind: 'charge', stage: 'voting', jury_size: 3, votes_cast: 1, vote_deadline: 20 }] }) } as never,
        operatorAllowlist: new Map<string, OperatorGrant>([[OPERATOR, { operatorId: OP_ID, tier: 1, source: 'db' }]]),
    };
}

let app: FastifyInstance;
let bare: FastifyInstance;
let opCookie: string;

const get = (a: FastifyInstance, path: string, cookie?: string) =>
    a.inject({ method: 'GET', url: `/api/v1/grid-manager/${path}`, ...(cookie ? { cookies: { [COOKIE_NAME]: cookie } } : {}) });

beforeAll(async () => {
    app = buildServer(await seed());
    // A Grid with nothing but the five required services: every store-backed domain is unavailable.
    bare = buildServer({
        clock: new WorldClock({ tickRateMs: 100_000 }), space: new SpatialMap(), logos: new LogosEngine(), audit: new AuditChain(), gridName: GRID,
        operatorAllowlist: new Map<string, OperatorGrant>([[OPERATOR, { operatorId: OP_ID, tier: 1, source: 'db' }]]),
    });
    opCookie = await startSession({ did: OPERATOR, grid_name: GRID }, 3600);
});
afterAll(async () => { await app.close(); await bare.close(); });

describe('the gate', () => {
    it('refuses no session (401) and a signed-in stranger (403) on every route', async () => {
        const stranger = await startSession({ did: STRANGER, grid_name: GRID }, 3600);
        for (const r0 of ROUTES) {
            const r = r0.replace('__PERSON__', encodeURIComponent(PERSON));
            expect((await get(app, r)).statusCode, r).toBe(401);
            expect((await get(app, r, stranger)).statusCode, r).toBe(403);
            const forged = await app.inject({ method: 'GET', url: `/api/v1/grid-manager/${r}`, headers: { 'x-operator-tier': '5', 'x-operator-id': OP_ID } });
            expect(forged.statusCode, r).toBe(401);
        }
    });

    it('answers a tier-1 system user on every route, with as_of_ms, and never a stored secret', async () => {
        for (const r0 of ROUTES) {
            const r = r0.replace('__PERSON__', encodeURIComponent(PERSON));
            const res = await get(app, r, opCookie);
            expect(res.statusCode, `${r}: ${res.body}`).toBe(200);
            expect(typeof res.json().as_of_ms).toBe('number');
            expect(res.body.toLowerCase(), r).not.toContain(LEAK);
        }
    });
});

describe('overview', () => {
    it('counts each domain from its store', async () => {
        const body = (await get(app, 'overview', opCookie)).json();
        expect(body.grid).toMatchObject({ name: GRID, tick: 0, paused: false });
        expect(body.counts).toEqual({ nous: 2, humans: 2, citizens: 1, open_registrations: 1, open_inspections: 1, open_tickets: 1, laws: 2, open_bills: 1 });
    });

    it('answers null for a count whose store is not wired', async () => {
        const body = (await get(bare, 'overview', opCookie)).json();
        expect(body.counts).toEqual({ nous: null, humans: null, citizens: null, open_registrations: null, open_inspections: null, open_tickets: null, laws: 0, open_bills: null });
    });
});

describe('lists', () => {
    it('nous: every record but system accounts; q filters; paging', async () => {
        const all = (await get(app, 'nous', opCookie)).json();
        expect(all.items.map((n: { did: string }) => n.did)).toEqual([NOUS_A, NOUS_B]);
        expect(all.total).toBe(2);
        const q = (await get(app, 'nous?q=BET', opCookie)).json();
        expect(q.items.map((n: { name: string }) => n.name)).toEqual(['Beta']);
        const page = (await get(app, 'nous?limit=1&offset=1', opCookie)).json();
        expect(page).toMatchObject({ total: 2, items: [{ did: NOUS_B }] });
    });

    it('nous/:did: the record and its own audit events, newest first; 404 for an unknown DID', async () => {
        const body = (await get(app, `nous/${NOUS_A}`, opCookie)).json();
        expect(body.nous.did).toBe(NOUS_A);
        expect(body.audit.items.map((e: { id: number }) => e.id)).toEqual([4, 1]);
        expect((await get(app, 'nous/did:noesis:nous:nobody', opCookie)).statusCode).toBe(404);
        expect((await get(app, 'nous/did:noesis:system:treasury', opCookie)).statusCode).toBe(404);
    });

    it('humans: DID, address, region and creation time only', async () => {
        const body = (await get(app, 'humans', opCookie)).json();
        expect(body.total).toBe(2);
        for (const h of body.items) expect(Object.keys(h).sort()).toEqual(['created_at_ms', 'did', 'eth_address', 'region']);
    });

    it('humans/:did (P-PERSON-01): the account, their Nous, registrations and tickets; no email; 404 for anyone else', async () => {
        const res = await get(app, `humans/${encodeURIComponent(PERSON)}`, opCookie);
        expect(res.statusCode).toBe(200);
        const body = res.json();
        expect(Object.keys(body.person).sort()).toEqual(['created_at_ms', 'did', 'eth_address', 'region']);
        expect(body.person.did).toBe(PERSON);
        expect(body.nous).toEqual([NOUS_B]);
        expect(body.registrations).toEqual([{ request_id: 'r3', nous_did: NOUS_B, type: 'B', status: 'rejected', reason_code: 'prescreen_sybil', filed_tick: 3 }]);
        expect(body.tickets).toEqual([expect.objectContaining({ id: 't9', subject: 'Brain key', status: 'open', reply_count: 0 })]);
        expect(body.tickets[0]).not.toHaveProperty('message');
        expect(res.body.toLowerCase()).not.toContain(LEAK);
        expect((await get(app, `humans/${encodeURIComponent(OPERATOR)}`, opCookie)).statusCode).toBe(404);
        expect((await get(app, 'humans/did:noesis:human:nobody', opCookie)).statusCode).toBe(404);
        const bareRes = await get(bare, `humans/${encodeURIComponent(PERSON)}`, opCookie);
        expect(bareRes.statusCode).toBe(404);
    });

    it('laws: the Polis law and the rule-engine law; bills and proposals without their bodies', async () => {
        const laws = (await get(app, 'laws', opCookie)).json();
        expect(laws.items.map((l: { source: string; id: string; title: string }) => [l.source, l.id, l.title])).toEqual([['polis', 'law-1', 'Roads'], ['logos', 'logos-1', 'No theft']]);
        const bills = (await get(app, 'bills', opCookie)).json();
        expect(bills.total).toBe(2);
        expect(bills.items[0]).not.toHaveProperty('body_text');
        const proposals = (await get(app, 'proposals', opCookie)).json();
        expect(proposals.items).toEqual([expect.objectContaining({ proposal_id: 'prop-1', status: 'open' })]);
        expect(proposals.items[0]).not.toHaveProperty('body_text');
    });

    it('regions: with the Nous in each', async () => {
        const body = (await get(app, 'regions', opCookie)).json();
        expect(body.items.map((r: { id: string; nous_count: number }) => [r.id, r.nous_count])).toEqual([['agora', 1], ['dock', 0]]);
    });
});

describe('sections', () => {
    it('economy: treasury, dues by status, settled trades', async () => {
        const body = (await get(app, 'economy', opCookie)).json();
        expect(body.economy).toEqual({
            treasury: { balance_wei: '12345', last_updated_tick: 7, irs_rate_percent: 2 },
            dues: { assessed: { count: 1, amount_wei: '20' }, paid: { count: 1, amount_wei: '20' } },
            trades_settled: 1,
        });
    });

    it('justice: officers, court cases, exiles (the person only as a hash)', async () => {
        const body = (await get(app, 'justice', opCookie)).json();
        expect(body.officers.items).toEqual([{ officer_civic_did: 'did:noesis:civic:a', law_id: 'law-1', appointed_at_tick: 8 }]);
        expect(body.cases.items).toHaveLength(1);
        expect(body.exiles.items[0].did_hash).toMatch(/^[0-9a-f]{64}$/);
    });

    it('works, registry, immigration, brain keys', async () => {
        const works = (await get(app, 'works', opCookie)).json();
        expect([works.notices.total, works.contracts.total, works.built.total, works.cards.total]).toEqual([1, 1, 1, 1]);
        const registry = (await get(app, 'registry', opCookie)).json();
        expect(registry.civic.items.map((c: { civic_did: string }) => c.civic_did)).toEqual(['did:noesis:civic:z', 'did:noesis:civic:a']);
        expect(registry.business.items[0].business_name).toBe('Bakery');
        const imm = (await get(app, 'immigration', opCookie)).json();
        expect(imm.passes.items[0]).toMatchObject({ pass_id: 'p1', basis: 'visitor', live: true });
        expect(imm.refusals.items.map((e: { id: number }) => e.id)).toEqual([3]);
        const keys = (await get(app, 'brain-keys', opCookie)).json();
        expect(keys.tokens.items[0]).toMatchObject({ brain_did: NOUS_A, has_pq_key: true, has_kem_key: false, revoked: false });
        expect(keys.first_key_allowances.items).toEqual([{ brain_did: NOUS_B, pq_pinned: false }]);
    });

    it('a Grid with no stores answers available:false, never invented rows', async () => {
        for (const r of ['humans', 'proposals', 'bills', 'nous']) {
            expect((await get(bare, r, opCookie)).json(), r).toMatchObject({ items: [], total: 0, available: false });
        }
        expect((await get(bare, 'economy', opCookie)).json()).toMatchObject({ economy: null, available: false });
        const reg = (await get(bare, 'registry', opCookie)).json();
        expect(reg.civic.available).toBe(false);
        expect((await get(bare, 'laws', opCookie)).json()).toMatchObject({ items: [], total: 0 });
    });
});

describe('audit', () => {
    it.each(['sql', 'memory'] as const)('%s path: full payload, newest first, type/actor/time filters, paging', async (path) => {
        const services = await seed();
        if (path === 'memory') delete services.pool;
        const mem = buildServer(services);
        try {
            const all = (await get(mem, 'audit', opCookie)).json();
            expect(all.items.map((e: { id: number }) => e.id)).toEqual([4, 3, 2, 1]);
            expect(all.items[2]).toMatchObject({ event_type: 'trade.settled', payload: { amount: 5, tick: 2 }, tick: 2, target_did: NOUS_A });
            expect((await get(mem, 'audit?type=NOUS.MOVED', opCookie)).json().items.map((e: { id: number }) => e.id)).toEqual([4]);
            expect((await get(mem, `audit?actor=${NOUS_A}`, opCookie)).json().total).toBe(2);
            expect((await get(mem, 'audit?from_ms=2000&to_ms=3000', opCookie)).json().items.map((e: { id: number }) => e.id)).toEqual([3, 2]);
            expect((await get(mem, 'audit?limit=2&offset=1', opCookie)).json()).toMatchObject({ total: 4, items: [{ id: 3 }, { id: 2 }] });
        } finally {
            await mem.close();
        }
    });

    it('refuses bad queries and filters a route does not read', async () => {
        for (const [path, error] of [
            ['audit?limit=abc', 'invalid_limit'], ['audit?offset=-1', 'invalid_offset'], ['audit?from_ms=5&to_ms=1', 'invalid_range'],
            ['audit?q=x', 'unsupported_filter_q'], ['nous?type=x', 'unsupported_filter_type'], ['nous?from_ms=1', 'unsupported_filter_time'],
            ['audit?type=bad%20type', 'invalid_type'],
        ] as const) {
            const res = await get(app, path, opCookie);
            expect(res.statusCode, path).toBe(400);
            expect(res.json().error, path).toBe(error);
        }
    });
});
