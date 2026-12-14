/**
 * Wave-J2 (2026-12-13) — Class A (money): the Grid's lifetime tick for procurement and the
 * marketplace, the expired-listing accept guard, and procurement bid caps.
 *
 *   P-LIFETICK-01  procurement deadlines / created ticks are lifetime ticks (ticksBeforeStart +
 *                  clock tick); placeBid, takeAtBudget and the reopen-on-fail compare on that
 *                  scale, so after a restart (clock back to 0) no bid, take (treasury → labor
 *                  escrow) or reopen happens past a notice's deadline. The governance bridge
 *                  writes deadline = lifetime + offset.
 *   P-LIFETICK-02  marketplace created/expires/placed/accepted ticks are lifetime ticks; browse
 *                  and bids refuse expired listings across restarts; checkSettlementTimeouts
 *                  compares on the lifetime tick (the launcher passes `lifetimeTick`).
 *   P-MKTACCEPT-01 acceptBid refuses an expired listing (409 listing_expired) before any buyer
 *                  debit; buyer + escrow + seller wei is conserved.
 *   P-PROCBID-02   one 'submitted' bid per (notice, bidder); artifact_spec ≤ 4000 chars; the
 *                  public notice read shows bidders only as sha256(bidder_did).
 *
 * Stateful: random sequences of the TLA+ actions (ClockTick, Restart, IssueNotice, PlaceBid,
 * TakeAtBudget, InspectFail, CreateListing, PlaceMarketBid, AcceptBid, the settlement sweep) run
 * against the real routes and stores (the database is an in-memory fake that runs the stores'
 * SQL; only I/O is faked). Every invariant is checked after every step.
 *
 * Correctness-critical (money): 10 seeds (20261213..20261222) × ≥ 1,000 runs per property.
 * Replay one seed with PBT_SEED=<seed>; change the case count with PBT_RUNS.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import Fastify, { type FastifyInstance } from 'fastify';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import type { Pool, PoolConnection } from 'mysql2/promise';
import { AuditChain } from '../../src/audit/chain.js';
import { registerProcurementRoutes, applyVerdict } from '../../src/api/routes/procurement.js';
import { registerMarketRoutes } from '../../src/api/routes/market.js';
import { ProcurementStore, MAX_ARTIFACT_SPEC_CHARS } from '../../src/economy/procurement-store.js';
import { checkSettlementTimeouts } from '../../src/marketplace/settlement-timeout.js';
import { lifetimeTick, lifetimeTickFn } from '../../src/util/lifetime-tick.js';
import { makeProcurementDb, sendTestDesign, type ProcurementDb } from '../helpers/procurement-db.js';
import { makeAccountsPool } from '../helpers/accounts-pool.js';
import { _resetLedger } from '../../src/civic/credit-ledger.js';
import { GovernanceEngine } from '../../src/governance/engine.js';
import { createInMemoryStore } from '../../src/governance/store.js';
import { appendProposalOpened } from '../../src/governance/appendProposalOpened.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { NousRegistry } from '../../src/registry/registry.js';
import { GenesisLauncher } from '../../src/genesis/launcher.js';
import { TEST_CONFIG } from '../../src/genesis/presets.js';
import type { GridServices } from '../../src/api/server.js';
import type { DIDContext } from '../../src/api/preHandlers/types.js';
import type { BusinessDidStore } from '../../src/civic-registry/business-did-store.js';
import '../../src/api/preHandlers/types.js';

const SEEDS = process.env.PBT_SEED
    ? [Number(process.env.PBT_SEED)]
    : Array.from({ length: 10 }, (_, i) => 20261213 + i);
const RUNS = Math.max(1_000, Number(process.env.PBT_RUNS ?? 1_000));
const TIMEOUT = 60_000;
console.log(`[wave-j2] seeds=${SEEDS.join(',')} runs=${RUNS}`);

const GRID = 'genesis';
const sha = (s: string): string => createHash('sha256').update(s).digest('hex');
const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = (p: string): string => readFileSync(join(HERE, '../../src', p), 'utf8');

/** The Grid's clocks: `before` = ticksBeforeStart, `boot` = launcher.clock.currentTick. */
interface Clocks { before: number; boot: number }
const life = (c: Clocks): number => lifetimeTick(c.before, c.boot);

/** ClockTick / Restart, the two clock actions of the TLA+ model. */
type ClockAct = { t: 'tick'; n: number } | { t: 'restart' };
const clockAct: fc.Arbitrary<ClockAct> = fc.oneof(
    fc.record({ t: fc.constant('tick' as const), n: fc.integer({ min: 1, max: 6 }) }),
    fc.constant({ t: 'restart' as const }),
);
function applyClock(c: Clocks, a: ClockAct): void {
    if (a.t === 'tick') c.boot += a.n;
    else { c.before += c.boot; c.boot = 0; }
}

// ── Procurement harness (real routes + real ProcurementStore over the fake build-job DB) ─────────

const NOUS = ['did:civic:noesis:nous-a', 'did:civic:noesis:nous-b', 'did:civic:noesis:nous-c'] as const;
const PARCELS = ['genesis:infrastructure:0001', 'genesis:infrastructure:0002'] as const;
const TREASURY0 = 10_000n;
const BUDGET = 300n;

interface ProcHarness {
    app: FastifyInstance;
    services: GridServices;
    setDb(db: ProcurementDb): void;
    clocks: Clocks;
}

async function makeProcHarness(): Promise<ProcHarness> {
    const clocks: Clocks = { before: 0, boot: 0 };
    const app = Fastify({ logger: false });
    app.addHook('onRequest', async (req) => {
        const did = req.headers['x-test-did'];
        (req as never as { didContext: DIDContext | null }).didContext =
            typeof did === 'string' ? { did, tier: 'civic_member' } : null;
    });
    const services = {
        audit: new AuditChain(), pool: undefined as unknown as Pool, gridName: GRID,
        // Production wiring (main.ts): the boot tick and the lifetime tick.
        currentTick: () => clocks.boot,
        lifetimeTick: () => life(clocks),
    } as unknown as GridServices;
    registerProcurementRoutes(app, services);
    await app.ready();
    return {
        app, services, clocks,
        setDb(db) { (services as { pool: Pool }).pool = db.pool; (services as { audit: AuditChain }).audit = new AuditChain(); },
    };
}

type ProcAct =
    | ClockAct
    | { t: 'issue'; build: boolean; parcel: number; offset: number }
    | { t: 'bid'; notice: number; bidder: number; price: bigint; spec: string }
    | { t: 'take'; notice: number; taker: number }
    | { t: 'fail'; contract: number }
    | { t: 'read'; notice: number };

/** Specs: empty, blank, one char, unicode, the cap, cap + 1, very long. */
const specArb: fc.Arbitrary<string> = fc.oneof(
    fc.constantFrom('', '   ', 'x', 'módulo ☀ 発電', 'a'.repeat(MAX_ARTIFACT_SPEC_CHARS), 'b'.repeat(MAX_ARTIFACT_SPEC_CHARS + 1), 'c'.repeat(9_000)),
    fc.string({ minLength: 0, maxLength: 64 }),
    fc.integer({ min: MAX_ARTIFACT_SPEC_CHARS - 2, max: MAX_ARTIFACT_SPEC_CHARS + 2 }).map((n) => 's'.repeat(n)),
);

const procAct: fc.Arbitrary<ProcAct> = fc.oneof(
    { weight: 3, arbitrary: clockAct },
    { weight: 2, arbitrary: fc.record({ t: fc.constant('issue' as const), build: fc.boolean(), parcel: fc.integer({ min: 0, max: 1 }), offset: fc.integer({ min: 0, max: 8 }) }) },
    { weight: 4, arbitrary: fc.record({ t: fc.constant('bid' as const), notice: fc.nat(5), bidder: fc.nat(2), price: fc.bigInt({ min: 0n, max: 500n }), spec: specArb }) },
    { weight: 3, arbitrary: fc.record({ t: fc.constant('take' as const), notice: fc.nat(5), taker: fc.nat(2) }) },
    { weight: 2, arbitrary: fc.record({ t: fc.constant('fail' as const), contract: fc.nat(5) }) },
    { weight: 1, arbitrary: fc.record({ t: fc.constant('read' as const), notice: fc.nat(5) }) },
);

interface NoticeModel { id: string; build: boolean; deadline: number; parcel: string | null }

/** Case counts, printed with each seed (V-8 evidence: runs and the actions they exercised). */
const STATS: Record<string, number> = {};
const count = (k: string): void => { STATS[k] = (STATS[k] ?? 0) + 1; };

async function runProcSequence(h: ProcHarness, start: Clocks, acts: ProcAct[]): Promise<void> {
    count('proc.runs');
    _resetLedger();
    const db = makeProcurementDb();
    for (const p of PARCELS) db.seedParcel(p);
    db.accts.seedTreasury(TREASURY0);
    h.setDb(db);
    h.clocks.before = start.before; h.clocks.boot = start.boot;
    const store = new ProcurementStore(db.pool);
    const notices: NoticeModel[] = [];
    const contracts: string[] = [];
    const post = (did: string, url: string, payload: Record<string, unknown> = {}) =>
        h.app.inject({ method: 'POST', url, payload, headers: { 'x-test-did': did } });

    const money = (): bigint => {
        let accounts = 0n;
        for (const v of db.accts.allAccounts().values()) accounts += v;
        let escrow = 0n;
        for (const e of db.escrow.values()) if (e.status === 'funded') escrow += BigInt(String(e.amount_wei));
        return db.accts.treasuryOf(GRID) + escrow + accounts;
    };

    for (const a of acts) {
        const now = life(h.clocks);
        if (a.t === 'tick' || a.t === 'restart') {
            const lifeBefore = now;
            applyClock(h.clocks, a);
            // Lean lifetick_restart_keeps / lifetick_run: a restart never moves the lifetime tick.
            expect(life(h.clocks)).toBe(a.t === 'restart' ? lifeBefore : lifeBefore + a.n);
        } else if (a.t === 'issue') {
            // The governance bridge / foundBase: deadline = lifetime tick + offset (checked against
            // the real bridge in the P-LIFETICK-01 bridge property below).
            const id = randomUUID();
            const parcel = a.build ? PARCELS[a.parcel]! : null;
            try {
                await store.issueNotice({
                    gridName: GRID, noticeId: id, polisAuthorizationRef: `law:${id}`, title: 'Hall', spec: 's',
                    budgetWei: BUDGET, zone: 'infrastructure', functionType: 'hall', deadlineTick: now + a.offset, currentTick: now,
                    ...(parcel ? { parcelId: parcel, structureName: 'Hall' } : {}),
                });
                notices.push({ id, build: a.build, deadline: now + a.offset, parcel });
            } catch (e) {
                expect((e as Error).message).toBe('parcel_has_job');
            }
        } else if (a.t === 'bid') {
            const n = notices[a.notice % Math.max(1, notices.length)];
            if (!n) continue;
            const bidder = NOUS[a.bidder]!;
            const status0 = String(db.notices.get(n.id)!.status); // read before the call
            const live = [...db.bids.values()].some((b) => b.notice_id === n.id && b.bidder_did === bidder && b.status === 'submitted');
            const res = await post(bidder, `/api/v1/procurement/notices/${n.id}/bids`, { price_wei: a.price.toString(), artifact_spec: a.spec });
            // Oracle: the route's answer follows the model (branch order of route + store).
            const specOk = a.spec.trim().length > 0 && a.spec.length <= MAX_ARTIFACT_SPEC_CHARS;
            const expected = !specOk ? 400
                : status0 !== 'open' ? 409
                    : n.build ? 409
                        : now > n.deadline ? 409
                            : live ? 409 : 201;
            expect(res.statusCode).toBe(expected);
            count(`proc.bid.${res.statusCode}${res.statusCode === 409 ? `.${String(res.json().error)}` : ''}`);
            if (expected === 409 && specOk && status0 === 'open' && !n.build && now > n.deadline) expect(res.json().error).toBe('notice_expired');
            if (expected === 409 && specOk && status0 === 'open' && !n.build && now <= n.deadline && live) expect(res.json().error).toBe('already_bid');
            if (expected === 201) {
                const stored = db.bids.get(res.json().bid_id)!;
                // P-LIFETICK-01: the bid's created tick is the lifetime tick, within the deadline.
                expect(stored.created_at).toBe(now);
            }
        } else if (a.t === 'take') {
            const n = notices[a.notice % Math.max(1, notices.length)];
            if (!n) continue;
            const taker = NOUS[a.taker]!;
            const status0 = String(db.notices.get(n.id)!.status); // read before the call
            const treasuryBefore = db.accts.treasuryOf(GRID);
            const holds = [...db.contracts.values()].some((c) => c.winner_did === taker && (c.status === 'active' || c.status === 'built'));
            const fired = [...db.contracts.values()].some((c) => c.winner_did === taker && c.status === 'fired');
            const res = await post(taker, `/api/v1/procurement/notices/${n.id}/take`);
            const ok = status0 === 'open' && n.build && now <= n.deadline && !holds && !fired && treasuryBefore >= BUDGET;
            expect(res.statusCode).toBe(ok ? 201 : (status0 === 'open' && n.build && !holds && !fired && now <= n.deadline ? 402 : 409));
            if (status0 === 'open' && n.build && now > n.deadline) expect(res.json().error).toBe('notice_expired');
            count(`proc.take.${res.statusCode}${res.statusCode === 409 ? `.${String(res.json().error)}` : ''}`);
            if (res.statusCode === 201) {
                const c = db.contracts.get(res.json().contract_id)!;
                contracts.push(String(c.contract_id));
                // P-LIFETICK-01: treasury → escrow only within the deadline, on the lifetime scale.
                expect(Number(c.created_at)).toBe(now);
                expect(now).toBeLessThanOrEqual(n.deadline);
                expect(db.accts.treasuryOf(GRID)).toBe(treasuryBefore - BUDGET);
            } else {
                expect(db.accts.treasuryOf(GRID)).toBe(treasuryBefore);
            }
        } else if (a.t === 'fail') {
            const cid = contracts[a.contract % Math.max(1, contracts.length)];
            if (!cid) continue;
            const c = db.contracts.get(cid)!;
            if (c.status !== 'active') continue;
            const holder = String(c.winner_did);
            await sendTestDesign(store, { gridName: GRID, contractId: cid, holderDid: holder, currentTick: now, nowS: 1_000 });
            const built = await post(holder, `/api/v1/procurement/contracts/${cid}/built`);
            expect(built.statusCode).toBe(200);
            const out = await applyVerdict(h.services, {
                contractId: cid, verdict: 'fail', note: 'failed', timestamp: Math.floor(Date.now() / 1000) + 60, inspector: 'crew', inspectorRef: 'crew', signature: 'sig',
            }, { error: () => {} });
            expect(out.status).toBe(200);
            count(`proc.fail.${now <= (notices.find((x) => x.id === c.notice_id)?.deadline ?? -1) ? 'reopened' : 'cancelled'}`);
            const n = notices.find((x) => x.id === c.notice_id)!;
            // P-LIFETICK-01 / Lean lifetick_reopen_only_before_deadline: reopen only within the deadline.
            expect(db.notices.get(n.id)!.status).toBe(now <= n.deadline ? 'open' : 'cancelled');
        } else {
            const n = notices[a.notice % Math.max(1, notices.length)];
            if (!n) continue;
            const res = await h.app.inject({ method: 'GET', url: `/api/v1/procurement/notices/${n.id}` });
            expect(res.statusCode).toBe(200);
            // P-PROCBID-02: no raw bidder DID on the public read; each bid shows sha256(bidder_did).
            for (const d of NOUS) expect(res.body).not.toContain(d);
            const stored = [...db.bids.values()].filter((b) => b.notice_id === n.id);
            const shown = res.json().bids as Array<{ bid_id: string; bidder_did_hash: string; bidder_did?: unknown }>;
            expect(shown).toHaveLength(stored.length);
            for (const b of shown) {
                expect(b.bidder_did).toBeUndefined();
                expect(b.bidder_did_hash).toBe(sha(String(db.bids.get(b.bid_id)!.bidder_did)));
            }
        }

        // ── Invariants after every step ──
        // P-LIFETICK-01: wei is conserved (treasury + funded escrow + paid accounts).
        expect(money()).toBe(TREASURY0);
        for (const b of db.bids.values()) {
            const n = db.notices.get(String(b.notice_id))!;
            // P-LIFETICK-01: no bid or take was ever written past the notice's (lifetime) deadline.
            expect(Number(b.created_at)).toBeLessThanOrEqual(Number(n.deadline_tick));
            // P-PROCBID-02: every stored spec is within the cap.
            expect(String(b.artifact_spec).length).toBeLessThanOrEqual(MAX_ARTIFACT_SPEC_CHARS);
        }
        // P-PROCBID-02: at most one live bid per (notice, bidder).
        const live = new Map<string, number>();
        for (const b of db.bids.values()) {
            if (b.status !== 'submitted') continue;
            const k = `${String(b.notice_id)}|${String(b.bidder_did)}`;
            live.set(k, (live.get(k) ?? 0) + 1);
        }
        for (const v of live.values()) expect(v).toBeLessThanOrEqual(1);
    }
}

const startClocks: fc.Arbitrary<Clocks> = fc.record({
    before: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 5_000_000 })),
    boot: fc.integer({ min: 0, max: 20 }),
});

describe('P-LIFETICK-01 / P-PROCBID-02 — procurement over restarts, stateful, real routes', () => {
    for (const seed of SEEDS) {
        it(`no bid/take/reopen past a lifetime deadline; one live bid per bidder; spec ≤ 4000; hashed bidders (seed ${seed})`, async () => {
            for (const k of Object.keys(STATS)) delete STATS[k];
            const h = await makeProcHarness();
            await fc.assert(
                fc.asyncProperty(startClocks, fc.array(procAct, { minLength: 1, maxLength: 40, size: 'max' }), (s, acts) => runProcSequence(h, s, acts)),
                { seed, numRuns: RUNS },
            );
            console.log(`[wave-j2] procurement seed=${seed} ${JSON.stringify(STATS)}`);
            await h.app.close();
        }, TIMEOUT);
    }

    // Fixed regression: the auditor's scenario. A notice expires; the Grid restarts (clock → 0);
    // the boot tick is now below the deadline, the lifetime tick is not: the take is refused and
    // no treasury wei moves.
    it('regression: an expired build job stays expired after a restart (no treasury → escrow)', async () => {
        const h = await makeProcHarness();
        await runProcSequence(h, { before: 0, boot: 10 }, [
            { t: 'issue', build: true, parcel: 0, offset: 5 },   // deadline = 15
            { t: 'tick', n: 6 },                                  // lifetime 16 > 15
            { t: 'restart' },                                     // boot 0, lifetime 16
            { t: 'take', notice: 0, taker: 0 },                   // refused: notice_expired
            { t: 'issue', build: false, parcel: 1, offset: 0 },   // deadline = 16
            { t: 'bid', notice: 1, bidder: 0, price: 0n, spec: 'x' },
            { t: 'bid', notice: 1, bidder: 0, price: 1n, spec: 'y' }, // already_bid
            { t: 'tick', n: 1 },
            { t: 'bid', notice: 1, bidder: 1, price: 1n, spec: 'z' }, // notice_expired
            { t: 'read', notice: 1 },
        ]);
        await h.app.close();
    });
});

describe('P-LIFETICK-01 — the governance bridge writes lifetime deadlines', () => {
    for (const seed of SEEDS) {
        it(`deadline_tick = ticksBeforeStart + tally tick + offset; created = lifetime (seed ${seed})`, async () => {
            await fc.assert(
                fc.asyncProperty(
                    fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 10_000_000 })),
                    fc.integer({ min: 101, max: 100_000 }),
                    fc.integer({ min: 0, max: 5_256_000 }),
                    async (before, tallyTick, offset) => {
                        const audit = new AuditChain();
                        const store = createInMemoryStore('test-grid');
                        const registry = new NousRegistry();
                        for (let i = 0; i < 5; i++) registry.spawn({ did: `did:noesis:eng-${i}`, name: `eng-${i}`, publicKey: 'pk', region: 'genesis' }, 'test.grid', 0, 0);
                        const engine = new GovernanceEngine(audit, store, registry, new LogosEngine());
                        const inserts: unknown[][] = [];
                        let resolveInsert!: () => void;
                        const inserted = new Promise<void>((r) => { resolveInsert = r; });
                        const query = async (q: string, p: unknown[]) => {
                            if (String(q).includes('INSERT INTO procurement_notices')) { inserts.push(p); resolveInsert(); }
                            return [{}, {}];
                        };
                        const conn = { beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {}, query } as unknown as PoolConnection;
                        engine.attachProcurementBridge({ pool: { query, getConnection: async () => conn } as unknown as Pool, ticksBeforeStart: () => before });
                        await appendProposalOpened(audit, {
                            proposer_did: 'did:noesis:eng-0',
                            body_text: JSON.stringify({
                                id: 'law-p', title: 'P', description: 'd', ruleLogic: { condition: { type: 'true' }, action: 'allow', sanction_on_violation: 'none' },
                                severity: 'info', status: 'active', category: 'procurement',
                                spec: 's', budget_wei: '5', zone: 'infrastructure', function_type: 'power', deadline_offset_ticks: offset,
                            }),
                            deadline_tick: 100, currentTick: 1, store, _proposalIdOverride: 'prop-1',
                        });
                        for (let i = 0; i < 4; i++) {
                            await store.insertBallotCommit({ proposal_id: 'prop-1', voter_did: `did:noesis:eng-${i}`, commit_hash: `h-${i}`, committed_tick: 2 });
                            await store.updateBallotReveal({ proposal_id: 'prop-1', voter_did: `did:noesis:eng-${i}`, choice: 'yes', nonce: `n-${i}`, revealed_tick: 3 });
                        }
                        await engine.onTickClosed(tallyTick);
                        await Promise.race([inserted, new Promise((_, rej) => setTimeout(() => rej(new Error('bridge did not issue')), 2_000))]);
                        expect(inserts).toHaveLength(1);
                        // params: [..., deadline_tick, created_at, updated_at] (the non-parcel INSERT)
                        const p = inserts[0]!;
                        expect(p[8]).toBe(before + tallyTick + offset);
                        expect(p[9]).toBe(before + tallyTick);
                    },
                ),
                { seed, numRuns: RUNS },
            );
        }, TIMEOUT);
    }
});

// ── Marketplace harness (real routes + real MarketplaceStore over an in-memory fake) ─────────────

type Row = Record<string, unknown>;

interface MarketDb {
    pool: Pool;
    listings: Map<string, Row>;
    bids: Map<string, Row>;
    escrows: Map<string, Row>;
    accts: ReturnType<typeof makeAccountsPool>;
}

function makeMarketDb(): MarketDb {
    let listings = new Map<string, Row>();
    let bids = new Map<string, Row>();
    let escrows = new Map<string, Row>();
    let snap: Map<string, Row>[] | null = null;
    const copy = (m: Map<string, Row>) => new Map([...m].map(([k, v]) => [k, { ...v }]));
    const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
    const ok = (n: number): [unknown, unknown] => [{ affectedRows: n }, []];
    const rows = (r: Row[]): [unknown, unknown] => [r.map((x) => ({ ...x })), []];

    function other(sqlRaw: string, p: unknown[]): [unknown, unknown] {
        const q = norm(sqlRaw);
        if (q.startsWith('SELECT config_value FROM grid_config')) return rows([]);
        if (q.startsWith('INSERT INTO marketplace_listings')) {
            listings.set(String(p[0]), { listing_id: p[0], grid_name: p[1], seller_civic_did: p[2], seller_business_did: p[3], title: p[4], description: p[5], price_wei: String(p[6]), category: p[7], status: 'active', created_at_tick: p[8], expires_at_tick: p[9] });
            return ok(1);
        }
        if (q.startsWith('SELECT l.*, COALESCE(')) {
            const [grid, , cat, , max, , tick, limit, offset] = p as [string, string, string | null, string | null, string | null, string | null, number, number, number];
            const out = [...listings.values()].filter((l) => l.grid_name === grid && l.status === 'active'
                && (cat === null || l.category === cat) && (max === null || BigInt(String(l.price_wei)) <= BigInt(max))
                && Number(l.expires_at_tick) > Number(tick))
                .sort((x, y) => Number(y.created_at_tick) - Number(x.created_at_tick) || (String(x.listing_id) < String(y.listing_id) ? -1 : 1))
                .slice(offset, offset + limit).map((l) => ({ ...l, reputation_score: 1 }));
            return rows(out);
        }
        if (q.startsWith('INSERT INTO marketplace_bids')) {
            const [bidId, bidder, price, msg, placed, listingId, grid, tickGuard, notSeller] = p;
            const l = listings.get(String(listingId));
            if (!l || l.grid_name !== grid || l.status !== 'active' || !(Number(l.expires_at_tick) > Number(tickGuard)) || l.seller_civic_did === notSeller) return ok(0);
            bids.set(String(bidId), { bid_id: bidId, listing_id: listingId, grid_name: grid, bidder_civic_did: bidder, offer_price_wei: String(price), bid_message: msg, status: 'pending', placed_at_tick: placed });
            return ok(1);
        }
        if (q.startsWith('SELECT status, expires_at_tick, seller_civic_did FROM marketplace_listings')) {
            const l = listings.get(String(p[0]));
            return rows(l && l.grid_name === p[1] ? [{ status: l.status, expires_at_tick: l.expires_at_tick, seller_civic_did: l.seller_civic_did }] : []);
        }
        if (q.startsWith('SELECT b.*, l.seller_civic_did AS listing_seller, l.status AS listing_status, l.expires_at_tick AS listing_expires_at_tick FROM marketplace_bids b JOIN marketplace_listings l')) {
            const b = bids.get(String(p[0]));
            const l = b ? listings.get(String(b.listing_id)) : undefined;
            if (!b || !l || b.listing_id !== p[1] || b.grid_name !== p[2] || l.grid_name !== b.grid_name) return rows([]);
            return rows([{ ...b, listing_seller: l.seller_civic_did, listing_status: l.status, listing_expires_at_tick: l.expires_at_tick }]);
        }
        if (q.startsWith('INSERT INTO marketplace_escrow')) {
            escrows.set(String(p[0]), { escrow_id: p[0], listing_id: p[1], bid_id: p[2], grid_name: p[3], buyer_civic_did: p[4], seller_civic_did: p[5], amount_wei: String(p[6]), escrow_status: 'held', buyer_confirmed: 0, seller_confirmed: 0, accepted_at_tick: p[7] });
            return ok(1);
        }
        if (q === "UPDATE marketplace_listings SET status='accepted' WHERE listing_id=? AND grid_name=?") {
            const l = listings.get(String(p[0])); if (l && l.grid_name === p[1]) l.status = 'accepted';
            return ok(l ? 1 : 0);
        }
        if (q === "UPDATE marketplace_bids SET status='accepted' WHERE bid_id=?") {
            const b = bids.get(String(p[0])); if (b) b.status = 'accepted';
            return ok(b ? 1 : 0);
        }
        if (q.startsWith("SELECT listing_id, buyer_civic_did, seller_civic_did FROM marketplace_escrow WHERE grid_name = ? AND escrow_status = 'held' AND accepted_at_tick + ? < ?")) {
            return rows([...escrows.values()].filter((e) => e.grid_name === p[0] && e.escrow_status === 'held' && Number(e.accepted_at_tick) + Number(p[1]) < Number(p[2])));
        }
        if (q.startsWith('SELECT escrow_id, buyer_civic_did, seller_civic_did, escrow_status FROM marketplace_escrow WHERE grid_name = ? AND listing_id = ?')) {
            return rows([...escrows.values()].filter((e) => e.grid_name === p[0] && e.listing_id === p[1]).slice(0, 1));
        }
        if (q === "UPDATE marketplace_escrow SET escrow_status='frozen' WHERE escrow_id=?") {
            const e = escrows.get(String(p[0])); if (e) e.escrow_status = 'frozen';
            return ok(e ? 1 : 0);
        }
        if (q.startsWith('INSERT INTO marketplace_disputes') || q.startsWith('INSERT INTO police_investigations')) return ok(1);
        throw new Error(`market-db: unexpected statement: ${q}`);
    }

    const accts = makeAccountsPool({ otherQuery: other });
    const inner = accts.pool as unknown as { query: Pool['query']; getConnection: () => Promise<PoolConnection> };
    const db: MarketDb = {
        accts, listings, bids, escrows,
        pool: {
            query: inner.query,
            getConnection: async () => {
                const conn = await inner.getConnection();
                return {
                    query: conn.query,
                    beginTransaction: async () => { snap = [copy(listings), copy(bids), copy(escrows)]; await conn.beginTransaction(); },
                    commit: async () => { snap = null; await conn.commit(); },
                    rollback: async () => {
                        if (snap) { [listings, bids, escrows] = snap; db.listings = listings; db.bids = bids; db.escrows = escrows; snap = null; }
                        await conn.rollback();
                    },
                    release: () => {},
                } as unknown as PoolConnection;
            },
        } as unknown as Pool,
    };
    return db;
}

const TRADERS = ['did:civic:noesis:alice', 'did:civic:noesis:bob', 'did:civic:noesis:carol'] as const;
const BALANCE0 = 1_000n;
const TIMEOUT_TICKS = 7; // market_settlement_timeout_ticks default (no grid_config row)

interface MarketHarness { app: FastifyInstance; services: GridServices; clocks: Clocks; setDb(db: MarketDb): void }

async function makeMarketHarness(): Promise<MarketHarness> {
    const clocks: Clocks = { before: 0, boot: 0 };
    const app = Fastify({ logger: false });
    let caller: string | null = null;
    app.addHook('onRequest', async (req) => {
        const did = req.headers['x-test-did'];
        caller = typeof did === 'string' ? did : null;
        (req as never as { didContext: DIDContext | null }).didContext = caller ? { did: caller, tier: 'civic_member' } : null;
    });
    const bizStore = {
        listByCivicDid: async (_g: string, civicDid: string) => [{ businessDid: `did:business:${civicDid.split(':').pop()}`, status: 'active' }],
    } as unknown as BusinessDidStore;
    const services = {
        audit: new AuditChain(), pool: undefined as unknown as Pool, gridName: GRID, businessDidStore: bizStore,
        currentTick: () => clocks.boot,
        lifetimeTick: () => life(clocks),
    } as unknown as GridServices;
    await registerMarketRoutes(app, services);
    await app.ready();
    return { app, services, clocks, setDb(db) { (services as { pool: Pool }).pool = db.pool; (services as { audit: AuditChain }).audit = new AuditChain(); } };
}

type MarketAct =
    | ClockAct
    | { t: 'list'; seller: number; expiresIn: number }
    | { t: 'bid'; listing: number; bidder: number; price: bigint }
    | { t: 'accept'; listing: number; bid: number; caller: number | 'seller' }
    | { t: 'browse' }
    | { t: 'sweep' };

const marketAct: fc.Arbitrary<MarketAct> = fc.oneof(
    { weight: 3, arbitrary: clockAct },
    { weight: 2, arbitrary: fc.record({ t: fc.constant('list' as const), seller: fc.nat(2), expiresIn: fc.integer({ min: 1, max: 12 }) }) },
    { weight: 3, arbitrary: fc.record({ t: fc.constant('bid' as const), listing: fc.nat(5), bidder: fc.nat(2), price: fc.oneof(fc.constantFrom(50n, 51n, BALANCE0, BALANCE0 + 1n), fc.bigInt({ min: 50n, max: 2_000n })) }) },
    { weight: 5, arbitrary: fc.record({ t: fc.constant('accept' as const), listing: fc.nat(5), bid: fc.nat(5), caller: fc.oneof(fc.constant('seller' as const), fc.nat(2)) }) },
    { weight: 1, arbitrary: fc.constant({ t: 'browse' as const }) },
    { weight: 3, arbitrary: fc.constant({ t: 'sweep' as const }) },
);

async function runMarketSequence(h: MarketHarness, start: Clocks, acts: MarketAct[]): Promise<void> {
    count('market.runs');
    const db = makeMarketDb();
    for (const t of TRADERS) db.accts.seedAccount(t, BALANCE0, GRID);
    h.setDb(db);
    h.clocks.before = start.before; h.clocks.boot = start.boot;
    const listingIds: string[] = [];
    const bidIds: string[] = [];
    const post = (did: string, url: string, payload: Record<string, unknown>) =>
        h.app.inject({ method: 'POST', url, payload, headers: { 'x-test-did': did } });
    const total = BALANCE0 * BigInt(TRADERS.length);
    const held = () => [...db.escrows.values()].filter((e) => e.escrow_status === 'held' || e.escrow_status === 'frozen')
        .reduce((s, e) => s + BigInt(String(e.amount_wei)), 0n);
    const accounts = () => TRADERS.reduce((s, t) => s + db.accts.balanceOf(t, GRID), 0n);

    for (const a of acts) {
        const now = life(h.clocks);
        if (a.t === 'tick' || a.t === 'restart') {
            applyClock(h.clocks, a);
        } else if (a.t === 'list') {
            const res = await post(TRADERS[a.seller]!, '/api/v1/market/listing/create', {
                title: 'Item', description: 'd', price_wei: '100', category: 'goods', expires_in_ticks: a.expiresIn,
            });
            expect(res.statusCode).toBe(201);
            const l = db.listings.get(res.json().listing_id)!;
            // P-LIFETICK-02: created/expires are lifetime ticks.
            expect(l.created_at_tick).toBe(now);
            expect(l.expires_at_tick).toBe(now + a.expiresIn);
            listingIds.push(String(l.listing_id));
        } else if (a.t === 'bid') {
            const id = listingIds[a.listing % Math.max(1, listingIds.length)];
            if (!id) continue;
            const l = { ...db.listings.get(id)! }; // read before the call
            const bidder = TRADERS[a.bidder]!;
            const res = await post(bidder, `/api/v1/market/listing/${id}/bid`, { offer_price_wei: a.price.toString() });
            const expected = l.status !== 'active' ? 409 : Number(l.expires_at_tick) <= now ? 409 : l.seller_civic_did === bidder ? 403 : 201;
            expect(res.statusCode).toBe(expected);
            if (l.status === 'active' && Number(l.expires_at_tick) <= now) expect(res.json().error).toBe('listing_expired');
            count(`market.bid.${res.statusCode}${res.statusCode === 409 ? `.${String(res.json().error)}` : ''}`);
            if (res.statusCode === 201) {
                bidIds.push(res.json().bid_id);
                expect(db.bids.get(res.json().bid_id)!.placed_at_tick).toBe(now);
            }
        } else if (a.t === 'accept') {
            const bidId = bidIds[a.bid % Math.max(1, bidIds.length)];
            if (!bidId) continue;
            const b = db.bids.get(bidId)!;
            const id = String(b.listing_id);
            const l = db.listings.get(id)!;
            const caller = a.caller === 'seller' ? String(l.seller_civic_did) : TRADERS[a.caller]!;
            const buyerBefore = db.accts.balanceOf(String(b.bidder_civic_did), GRID);
            const price = BigInt(String(b.offer_price_wei));
            // Read before the call: acceptBid changes these rows.
            const bStatus0 = String(b.status);
            const lStatus0 = String(l.status);
            const expires0 = Number(l.expires_at_tick);
            const seller0 = String(l.seller_civic_did);
            const res = await post(caller, `/api/v1/market/listing/${id}/accept`, { bid_id: bidId });
            // Oracle: acceptBid's branch order (Lean acceptBid).
            const expected = bStatus0 !== 'pending' ? 409
                : lStatus0 !== 'active' ? 409
                    : seller0 !== caller ? 403
                        : expires0 <= now ? 409
                            : buyerBefore < price ? 402 : 200;
            expect(res.statusCode).toBe(expected);
            count(`market.accept.${res.statusCode}${res.statusCode === 409 ? `.${String(res.json().error)}` : ''}`);
            if (bStatus0 === 'pending' && lStatus0 === 'active' && seller0 === caller && expires0 <= now) {
                // P-MKTACCEPT-01: refused before any debit.
                expect(res.json().error).toBe('listing_expired');
            }
            if (expected === 200) {
                const e = db.escrows.get(res.json().escrow_id)!;
                expect(e.accepted_at_tick).toBe(now);
                expect(db.accts.balanceOf(String(b.bidder_civic_did), GRID)).toBe(buyerBefore - price);
            } else {
                expect(db.accts.balanceOf(String(b.bidder_civic_did), GRID)).toBe(buyerBefore);
            }
        } else if (a.t === 'browse') {
            const res = await h.app.inject({ method: 'GET', url: '/api/v1/market/listings?limit=50' });
            expect(res.statusCode).toBe(200);
            const shown = (res.json().listings as Row[]).map((l) => String(l.listing_id)).sort();
            const expected = [...db.listings.values()].filter((l) => l.status === 'active' && Number(l.expires_at_tick) > now).map((l) => String(l.listing_id)).sort();
            // P-LIFETICK-02: exactly the active listings not yet expired on the lifetime scale.
            expect(shown).toEqual(expected);
        } else {
            // The launcher's 1-second sweep, given the lifetime tick (launcher.lifetimeTick).
            const swept = await checkSettlementTimeouts(db.pool, h.services.audit!, now, GRID);
            if (swept.disputed > 0) count('market.sweep.froze');
            // P-LIFETICK-02: no held escrow outlives its timeout on the lifetime scale.
            for (const e of db.escrows.values()) {
                if (e.escrow_status === 'held') expect(Number(e.accepted_at_tick) + TIMEOUT_TICKS).toBeGreaterThanOrEqual(now);
            }
        }

        // ── Invariants after every step ──
        // P-MKTACCEPT-01: wei conserved (accounts + held/frozen escrow).
        expect(accounts() + held()).toBe(total);
        for (const e of db.escrows.values()) {
            const l = db.listings.get(String(e.listing_id))!;
            // P-MKTACCEPT-01: every escrow was accepted before its listing expired.
            expect(Number(e.accepted_at_tick)).toBeLessThan(Number(l.expires_at_tick));
        }
        for (const b of db.bids.values()) {
            const l = db.listings.get(String(b.listing_id))!;
            // P-LIFETICK-02: every bid was placed before its listing expired.
            expect(Number(b.placed_at_tick)).toBeLessThan(Number(l.expires_at_tick));
        }
    }
}

describe('P-LIFETICK-02 / P-MKTACCEPT-01 — marketplace over restarts, stateful, real routes', () => {
    for (const seed of SEEDS) {
        it(`browse/bid/accept refuse expired listings on the lifetime scale; sweep on lifetime; wei conserved (seed ${seed})`, async () => {
            for (const k of Object.keys(STATS)) delete STATS[k];
            const h = await makeMarketHarness();
            await fc.assert(
                fc.asyncProperty(startClocks, fc.array(marketAct, { minLength: 1, maxLength: 40, size: 'max' }), (s, acts) => runMarketSequence(h, s, acts)),
                { seed, numRuns: RUNS },
            );
            console.log(`[wave-j2] marketplace seed=${seed} ${JSON.stringify(STATS)}`);
            await h.app.close();
        }, TIMEOUT);
    }

    // Fixed regression: the auditor's scenario. A bid on a live listing; the listing expires; the
    // Grid restarts (boot tick back under expires_at_tick); the seller accepts the stale bid:
    // refused with 409 listing_expired and the buyer is not debited.
    it('regression: a stale bid on an expired listing cannot be accepted after a restart', async () => {
        const h = await makeMarketHarness();
        await runMarketSequence(h, { before: 0, boot: 100 }, [
            { t: 'list', seller: 0, expiresIn: 5 },         // expires at 105
            { t: 'bid', listing: 0, bidder: 1, price: 100n },
            { t: 'tick', n: 5 },                            // lifetime 105: expired
            { t: 'restart' },                               // boot 0
            { t: 'accept', listing: 0, bid: 0, caller: 0 }, // 409 listing_expired
            { t: 'browse' },
            { t: 'bid', listing: 0, bidder: 2, price: 100n }, // 409 listing_expired
        ]);
        await h.app.close();
    });
});

describe('P-LIFETICK-01 / P-LIFETICK-02 — lifetime tick wiring', () => {
    for (const seed of SEEDS) {
        it(`launcher.lifetimeTick = ticksBeforeStart + clock tick; lifetimeTickFn prefers lifetimeTick (seed ${seed})`, () => {
            const launcher = new GenesisLauncher(TEST_CONFIG);
            fc.assert(
                fc.property(fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 2 ** 40 })), fc.integer({ min: 0, max: 3 }), fc.integer({ min: 0, max: 2 ** 20 }), (before, advance, boot) => {
                    launcher.setCivicDutyLifetimeStart(before);
                    for (let i = 0; i < advance; i++) launcher.clock.advance();
                    expect(launcher.lifetimeTick).toBe(before + launcher.clock.currentTick);
                    expect(lifetimeTick(before, boot)).toBe(before + boot);
                    expect(lifetimeTickFn({ lifetimeTick: () => before + boot, currentTick: () => boot })!()).toBe(before + boot);
                    expect(lifetimeTickFn({ currentTick: () => boot })!()).toBe(boot);
                    expect(lifetimeTickFn({})).toBeUndefined();
                }),
                { seed, numRuns: RUNS },
            );
        }, TIMEOUT);
    }

    it('production wiring: main.ts, the launcher sweep, and the bridge use the lifetime tick', () => {
        const main = SRC('main.ts');
        expect(main).toContain('lifetimeTick: () => lifetimeTick(ticksBeforeStart, launcher.clock.currentTick)');
        expect(main).toContain('const tick = lifetimeTick(ticksBeforeStart, launcher.clock.currentTick);');
        expect(main).toContain('ticksBeforeStart: () => ticksBeforeStart');
        const launcher = SRC('genesis/launcher.ts');
        expect(launcher).toMatch(/const tick = this\.lifetimeTick;\s*\n\s*if \(!pool\) return;\s*\n\s*void checkSettlementTimeouts\(pool, this\.audit, tick, this\.gridName\)/);
        const market = SRC('api/routes/market.ts');
        expect(market).not.toContain('services.currentTick');
        const proc = SRC('api/routes/procurement.ts');
        expect(proc).not.toContain('services.currentTick');
    });
});
