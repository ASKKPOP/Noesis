/**
 * Wave-H3 Grid Civic & Institutional Security & Correctness — Property-Based Test Suite.
 *
 * Class A (and P-GRIDCFG-01 Class B), correctness-critical (>= 1,000 runs × 10 seeds):
 *   - P-BANENFORCE-03: Public-policy human sanction gate (403 human_banned on all non-exempt public routes,
 *                      403 human_frozen on non-exempt public writes, logout/auth exemptions), tightened
 *                      HUMAN_DID_RE in humanFromSession, and !sponsorCivic.frozen on Nous registration filing.
 *   - P-COMM-04:       Atomic CommunityStore.found ledger debit + insert + post-commit-only community.founded
 *                      audit emission (zero unpaid active visibility, zero premature/spurious audit events).
 *   - P-COMM-05:       Atomic locked CommunityStore.join ledger debit + insert + post-commit-only community.joined
 *                      emission (zero double bios_fee debit, zero duplicate audit, zero join after dissolve).
 *   - P-APPEAL-01:     Frozen & civic-duty-denied citizens remain 409 civic_did_frozen on regular civic writes
 *                      while reaching POST /api/v1/gov/appeal once with bounded grounds (<= 4000) and 409 duplicate_appeal.
 *   - P-ENDOW-05:      Pre-transaction non-human Type-B DID & runway_months ([1, 1200]) & safe-integer wei validation
 *                      across TypeBTreasuryStore.endow and /api/v1/treasury/* routes (zero post-commit audit failure).
 *   - P-GRIDCFG-01:    Shared parseGridConfigNumber / normalizeGridConfigNumber unwrapping JSON-quoted strings
 *                      across MarketplaceStore, market confirm-settlement, settlement-timeout, IRS, Gov, and System-Map.
 *   - P-CIVICMSG-01:   Per-recipient locked MessageQueueStore.enqueue strictly bounded by maxDepth under concurrent
 *                      bursts, null-safe req.body -> 400, default GET /civic/inbox limit=100, and ack batch <= 100.
 *   - P-GOVBILL-06:    Bounded listBills (LIMIT 500), atomic enactLaw in_session claim + superseded law repeal,
 *                      and guarded repealLaw (WHERE status='active') across InMemoryGovBillStore & MySqlGovBillStore.
 */

import { randomUUID } from 'node:crypto';
import { createImmigration } from '../../src/immigration/service.js';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fc from 'fast-check';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { AuditChain } from '../../src/audit/chain.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { SpatialMap } from '../../src/space/map.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { HumanRegistry } from '../../src/human/HumanRegistry.js';
import { buildServer, type GridServices } from '../../src/api/server.js';
import { COOKIE_NAME, startSession } from '../../src/api/portal/auth.js';
import { configureSessionStore, memoryBackend } from '../../src/api/portal/session-store.js';
import { registerPortalNousRegistrationRoutes } from '../../src/api/routes/portal-nous-registration.js';
import { registerMobilityRoutes } from '../../src/api/routes/mobility.js';
import { registerPortalJoinGridRoutes } from '../../src/api/routes/portal-join-grid.js';
import { registerPortalConversationRoutes } from '../../src/api/routes/portal-conversation.js';
import { CommunityStore, type CommunityRow } from '../../src/community/community-store.js';
import { registerCommunityRoutes } from '../../src/api/routes/community.js';
import { FOUND_WEI_COST, type Charter } from '../../src/community/types.js';
import { CIVIC_DUTY_OPEN_ROUTES } from '../../src/api/civic-duty-gate.js';
import { PoliceStore } from '../../src/police/police-store.js';
import { TypeBTreasuryStore } from '../../src/typeb/type-b-treasury-store.js';
import { registerTreasuryTypeBRoutes } from '../../src/api/routes/treasury-type-b.js';
import { normalizeGridConfigNumber, parseGridConfigNumber } from '../../src/util/grid-config-value.js';
import { MarketplaceStore } from '../../src/marketplace/marketplace-store.js';
import { registerMarketRoutes } from '../../src/api/routes/market.js';
import { registerIrsRoutes } from '../../src/api/routes/irs.js';
import { IrsStore } from '../../src/irs/irs-store.js';
import { registerSystemMapRoute } from '../../src/api/routes/system-map.js';
import { MessageQueueStore } from '../../src/civic-presence/message-queue-store.js';
import { PresenceService } from '../../src/civic-presence/presence-service.js';
import { registerCivicMessageRoute } from '../../src/api/routes/civic-message.js';
import { registerCivicInboxRoutes } from '../../src/api/routes/civic-inbox.js';
import { InMemoryGovBillStore, MySqlGovBillStore, type BillRow, type LawRow } from '../../src/gov/gov-bill-store.js';
import { registerGovRoutes } from '../../src/api/routes/gov.js';
import { GOV_SESSION_ISSUER_DID } from '../../src/civic-registry/government-session.js';
import type { DIDContext } from '../../src/api/preHandlers/types.js';
import { makeAccountsPool } from '../helpers/accounts-pool.js';
import { makePoliceDb } from '../helpers/police-db.js';
import { makeTypeBTreasuryDb } from '../helpers/type-b-treasury-db.js';

const SEED = Number(process.env.FC_SEED ?? process.env.PBT_SEED ?? 20261213);
const NUM_RUNS = Number(process.env.FC_RUNS ?? process.env.PBT_RUNS ?? 1_000);
console.log(`[Wave-H3 PBT] seed=${SEED} numRuns=${NUM_RUNS}`);

const PBT_OPTS = { seed: SEED, numRuns: NUM_RUNS };
const GRID = 'genesis';

function makeIp(seq: number): string {
    return `10.${(seq >>> 16) & 255}.${(seq >>> 8) & 255}.${(seq & 255) || 1}`;
}

function makeSanctionMap() {
    const flags = new Map<string, { frozen: number; banned: number }>();
    const store: NonNullable<GridServices['humanSanctionStore']> = {
        async existsByDid(did: string) {
            return flags.has(did);
        },
        async setBanned(did: string) {
            const cur = flags.get(did) ?? { frozen: 0, banned: 0 };
            flags.set(did, { ...cur, banned: 1 });
        },
        async setFrozen(did: string) {
            const cur = flags.get(did) ?? { frozen: 0, banned: 0 };
            flags.set(did, { ...cur, frozen: 1 });
        },
        async getFlags(did: string) {
            return flags.get(did) ?? null;
        },
    };
    return { flags, store };
}

beforeEach(() => {
    configureSessionStore(memoryBackend());
});

// ── 1. P-BANENFORCE-03 ────────────────────────────────────────────────────────

describe('P-BANENFORCE-03 — Public-policy human sanction gate, logout exemption, HUMAN_DID_RE & frozen sponsor guard', () => {
    const PUBLIC_WRITE_TARGETS: ReadonlyArray<{ method: 'POST'; url: string; payload: Record<string, unknown> }> = [
        { method: 'POST', url: '/api/v1/works', payload: { goal: 'g', for_whom: 'w' } },
        { method: 'POST', url: '/api/v1/works/11111111-1111-4111-8111-111111111111/answer', payload: { accept: true, version: 1 } },
        { method: 'POST', url: '/api/v1/works/11111111-1111-4111-8111-111111111111/define', payload: { version: 1 } },
        { method: 'POST', url: '/api/v1/works/11111111-1111-4111-8111-111111111111/plan', payload: { version: 1 } },
        { method: 'POST', url: '/api/v1/works/11111111-1111-4111-8111-111111111111/plan/approve', payload: { version: 1 } },
        { method: 'POST', url: '/api/v1/works/11111111-1111-4111-8111-111111111111/build', payload: { version: 1 } },
        { method: 'POST', url: '/api/v1/works/11111111-1111-4111-8111-111111111111/test', payload: { version: 1 } },
        { method: 'POST', url: '/api/v1/works/11111111-1111-4111-8111-111111111111/verify', payload: { version: 1 } },
        { method: 'POST', url: '/api/v1/works/11111111-1111-4111-8111-111111111111/deploy', payload: { version: 1 } },
        { method: 'POST', url: '/api/v1/works/11111111-1111-4111-8111-111111111111/notice', payload: { version: 1 } },
        { method: 'POST', url: '/api/v1/mobility/abandon', payload: { nous_did: 'did:noesis:nous:alice' } },
        { method: 'POST', url: '/api/v1/mobility/adopt/did:noesis:nous:alice', payload: {} },
        { method: 'POST', url: '/api/v1/portal/nous/did:noesis:nous:alice/registration', payload: { brain_public_key_x: 'A'.repeat(43) } },
        { method: 'POST', url: '/api/v1/portal/conversation/did:noesis:nous:alice/messages', payload: { text: 'hello' } },
        { method: 'POST', url: '/api/v1/portal/nous/did:noesis:nous:alice/claim', payload: {} },
        { method: 'POST', url: '/api/v1/portal/grid-recommendations', payload: { grid_id: 'genesis' } },
        { method: 'POST', url: '/api/v1/portal/nous-alert', payload: { kind: 'brain_down' } },
        { method: 'POST', url: '/api/v1/portal/support/tickets', payload: { subject: 'Bug Report', message: 'help' } },
    ];

    const PUBLIC_READ_TARGETS: ReadonlyArray<string> = [
        '/api/v1/grid/status',
        '/api/v1/portal/nous',
        '/api/v1/portal/conversation/did:noesis:nous:alice',
    ];

    let prevRateMax: string | undefined;
    beforeEach(() => {
        prevRateMax = process.env.GRID_IP_RATE_LIMIT_MAX;
        process.env.GRID_IP_RATE_LIMIT_MAX = '1000000';
    });
    afterEach(() => {
        if (prevRateMax === undefined) delete process.env.GRID_IP_RATE_LIMIT_MAX;
        else process.env.GRID_IP_RATE_LIMIT_MAX = prevRateMax;
    });

    it('P-BANENFORCE-03: real buildServer enforces human_banned & human_frozen across all public portal-cookie/human-bearer write & read routes while keeping logout open', async () => {
        const { flags, store } = makeSanctionMap();
        const humanPool = Array.from({ length: 16 }, (_, i) => ({
            humanDid: `did:noesis:human:0x${String(i + 1).padStart(40, 'a')}`,
            humanCivicDid: `did:civic:noesis:human:00000000-0000-4000-8000-0000000000${String(i + 1).padStart(2, '0')}`,
        }));

        const civicByCivic = new Map(
            humanPool.map((h) => [
                h.humanCivicDid,
                {
                    gridName: GRID,
                    civicDid: h.humanCivicDid,
                    existenceDid: h.humanDid,
                    credentialJson: {},
                    status: 'active' as const,
                    issuedAtTick: 1,
                    frozen: false,
                },
            ]),
        );

        const app = buildServer({
            clock: new WorldClock({ tickRateMs: 100_000 }),
            space: new SpatialMap(),
            logos: new LogosEngine(),
            audit: new AuditChain(),
            gridName: GRID,
            humanRegistry: new HumanRegistry(),
            humanSanctionStore: store,
            civicDidStore: {
                get: async (_g: string, cd: string) => civicByCivic.get(cd) ?? null,
                getByExistenceDid: async (_g: string, ed: string) =>
                    [...civicByCivic.values()].find((r) => r.existenceDid === ed) ?? null,
            } as unknown as NonNullable<GridServices['civicDidStore']>,
        });
        await app.ready();

        const cookies = await Promise.all(
            humanPool.map((h) => startSession({ did: h.humanDid, grid_name: GRID }, 3600)),
        );
        const civicBearers = await Promise.all(
            humanPool.map((h) => startSession({ sub: h.humanCivicDid }, 3600)),
        );

        let reqSeq = 1;
        try {
            await fc.assert(
                fc.asyncProperty(
                    fc.integer({ min: 0, max: humanPool.length - 1 }),
                    fc.constantFrom<'write' | 'read' | 'logout'>('write', 'write', 'write', 'read', 'logout'),
                    fc.integer({ min: 0, max: PUBLIC_WRITE_TARGETS.length - 1 }),
                    fc.integer({ min: 0, max: PUBLIC_READ_TARGETS.length - 1 }),
                    fc.constantFrom<'cookie' | 'human_civic_bearer'>('cookie', 'cookie', 'human_civic_bearer'),
                    fc.constantFrom(0, 1),
                    fc.constantFrom(0, 1),
                    async (hIdx, kind, wIdx, rIdx, authMode, banned, frozen) => {
                        const actor = humanPool[hIdx]!;
                        flags.set(actor.humanDid, { banned, frozen });
                        const ip = makeIp(reqSeq++);
                        const reqCookies = authMode === 'cookie' ? { [COOKIE_NAME]: cookies[hIdx]! } : {};
                        const reqHeaders = authMode === 'human_civic_bearer'
                            ? { authorization: `Bearer ${civicBearers[hIdx]!}` }
                            : {};

                        if (kind === 'logout') {
                            // Use a fresh ephemeral cookie so revoking it on logout does not invalidate cookies[hIdx]
                            const tempCookie = await startSession({ did: actor.humanDid, grid_name: GRID }, 3600);
                            const res = await app.inject({
                                method: 'POST',
                                url: '/api/v1/portal/auth/logout',
                                remoteAddress: ip,
                                cookies: { [COOKIE_NAME]: tempCookie },
                            });
                            expect(res.statusCode).toBe(200);
                            expect(res.json()).toEqual({ ok: true });
                            return;
                        }

                        if (kind === 'read') {
                            const url = PUBLIC_READ_TARGETS[rIdx]!;
                            const res = await app.inject({
                                method: 'GET',
                                url,
                                remoteAddress: ip,
                                cookies: reqCookies,
                                headers: reqHeaders,
                            });
                            if (banned === 1) {
                                expect(res.statusCode).toBe(403);
                                expect(res.json().error).toBe('human_banned');
                            } else {
                                // Frozen humans remain allowed on read-only GETs (never 403 human_frozen/human_banned)
                                if (res.statusCode === 403) {
                                    expect(res.json().error).not.toBe('human_frozen');
                                    expect(res.json().error).not.toBe('human_banned');
                                }
                            }
                            return;
                        }

                        const target = PUBLIC_WRITE_TARGETS[wIdx]!;
                        const res = await app.inject({
                            method: target.method,
                            url: target.url,
                            remoteAddress: ip,
                            cookies: reqCookies,
                            headers: reqHeaders,
                            payload: target.payload,
                        });
                        if (banned === 1) {
                            expect(res.statusCode).toBe(403);
                            expect(res.json().error).toBe('human_banned');
                        } else if (frozen === 1) {
                            expect(res.statusCode).toBe(403);
                            expect(res.json().error).toBe('human_frozen');
                        } else {
                            // Unsanctioned caller passes the public sanction gate (handler may answer 200/201/401/503, never human_banned/human_frozen)
                            if (res.statusCode === 403) {
                                expect(res.json().error).not.toBe('human_banned');
                                expect(res.json().error).not.toBe('human_frozen');
                            }
                        }
                    },
                ),
                PBT_OPTS,
            );
        } finally {
            await app.close();
        }
    });

    it('P-BANENFORCE-03: humanFromSession rejects non-human did:noesis:* tokens and portal-nous-registration rejects frozen sponsor Civic-DIDs', async () => {
        let sponsorFrozen = false;
        let sponsorActive = true;
        const HUMAN_SPONSOR = 'did:noesis:human:email:sponsor';
        const NOUS_CHILD = 'did:noesis:nous:child1';

        const fakePool = {
            query: async (sql: string) => {
                if (/FROM nous_sponsors/i.test(sql)) return [[{ '1': 1 }], {}];
                if (/FROM nous_registrations/i.test(sql)) return [[], {}];
                return [[], {}];
            },
        } as unknown as Pool;

        const app = Fastify({ logger: false });
        await app.register(fastifyCookie);
        const services = {
            gridName: GRID,
            currentTick: () => 10,
            pool: fakePool,
            audit: new AuditChain(),
            civicDidStore: {
                getByExistenceDid: async (_g: string, did: string) => {
                    if (did === HUMAN_SPONSOR) {
                        return { status: sponsorActive ? 'active' : 'revoked', frozen: sponsorFrozen };
                    }
                    return null;
                },
            },
        } as unknown as GridServices;
        registerMobilityRoutes(app, services);
        registerPortalJoinGridRoutes(app, services);
        registerPortalConversationRoutes(app, services);
        registerPortalNousRegistrationRoutes(app, services);
        await app.ready();

        const validHumanCookie = await startSession({ did: HUMAN_SPONSOR, grid_name: GRID }, 3600);
        const forgedNonHumanDids = [
            'did:noesis:sophia',
            'did:noesis:nous:alice',
            'did:noesis:system:treasury',
            'did:noesis:human:',
            'did:civic:noesis:human:1234',
        ];
        const forgedCookies = await Promise.all(
            forgedNonHumanDids.map((did) => startSession({ did, grid_name: GRID }, 3600)),
        );

        try {
            await fc.assert(
                fc.asyncProperty(
                    fc.boolean(),
                    fc.integer({ min: 0, max: forgedCookies.length - 1 }),
                    fc.constantFrom(
                        { url: '/api/v1/mobility/abandon', payload: { nous_did: NOUS_CHILD } },
                        { url: `/api/v1/portal/nous/${NOUS_CHILD}/claim`, payload: {} },
                        { url: `/api/v1/portal/conversation/${NOUS_CHILD}/messages`, payload: { text: 'hi' } },
                    ),
                    fc.boolean(),
                    fc.boolean(),
                    async (testForgedDid, forgedIdx, routeTarget, active, frozen) => {
                        if (testForgedDid) {
                            const res = await app.inject({
                                method: 'POST',
                                url: routeTarget.url,
                                cookies: { [COOKIE_NAME]: forgedCookies[forgedIdx]! },
                                payload: routeTarget.payload,
                            });
                            expect(res.statusCode).toBe(401);
                            expect(res.json().error).toBe('invalid_token');
                            return;
                        }

                        sponsorActive = active;
                        sponsorFrozen = frozen;
                        const res = await app.inject({
                            method: 'POST',
                            url: `/api/v1/portal/nous/${NOUS_CHILD}/registration`,
                            cookies: { [COOKIE_NAME]: validHumanCookie },
                            payload: { brain_public_key_x: 'A'.repeat(43) },
                        });
                        if (!active || frozen) {
                            expect(res.statusCode).toBe(403);
                            expect(res.json().error).toBe('civic_did_required');
                        } else {
                            expect(res.statusCode).toBe(201);
                        }
                    },
                ),
                PBT_OPTS,
            );
        } finally {
            await app.close();
        }
    });
});

// ── 2. P-COMM-04 & P-COMM-05 ──────────────────────────────────────────────────

describe('P-COMM-04 & P-COMM-05 — Atomic CommunityStore found & join transactions and post-commit audit parity', () => {
    const ACTORS = [
        'did:civic:noesis:comm-alice',
        'did:civic:noesis:comm-bob',
        'did:civic:noesis:comm-carol',
    ] as const;

    function buildCommunityWorld(opts: { failInsertOnCall?: Set<number> } = {}) {
        const communities = new Map<string, CommunityRow & { grid_name: string }>();
        const members = new Map<string, { grid_name: string; community_id: string; member_civic_did: string; role: string; status: 'active' | 'pending' }>();
        let snapComms: Map<string, CommunityRow & { grid_name: string }> | null = null;
        let snapMembers: Map<string, { grid_name: string; community_id: string; member_civic_did: string; role: string; status: 'active' | 'pending' }> | null = null;
        let insertCallSeq = 0;

        const base = makeAccountsPool({
            otherQuery: (sql, params) => {
                const p = params ?? [];
                if (/INSERT INTO communities\b/i.test(sql)) {
                    insertCallSeq += 1;
                    if (opts.failInsertOnCall?.has(insertCallSeq)) {
                        throw new Error('ER_LOCK_DEADLOCK: simulated community insert failure');
                    }
                    const [cid, gridName, founderDid, name, _purpose, charterJson, charterHash, _weiPaid, foundedTick] = p;
                    communities.set(String(cid), {
                        grid_name: String(gridName),
                        community_id: String(cid),
                        founder_civic_did: String(founderDid),
                        name: String(name),
                        charter_json: String(charterJson),
                        charter_hash: String(charterHash),
                        status: 'active',
                        founded_tick: Number(foundedTick),
                    });
                    return [{ affectedRows: 1 } as unknown as RowDataPacket[], {}];
                }
                if (/SELECT community_id, founder_civic_did/i.test(sql)) {
                    const [gridName, cid] = p;
                    const row = communities.get(String(cid));
                    return [row && row.grid_name === String(gridName) ? [row as unknown as RowDataPacket] : [], {}];
                }
                if (/INSERT INTO community_members\b/i.test(sql)) {
                    const isFounder = /'founder'/i.test(sql);
                    const gridName = String(p[0]);
                    const cid = String(p[1]);
                    const did = String(p[2]);
                    const status: 'active' | 'pending' = isFounder ? 'active' : (String(p[3]) as 'active' | 'pending');
                    const key = `${gridName}:${cid}:${did}`;
                    const existing = members.get(key);
                    if (!existing) {
                        members.set(key, { grid_name: gridName, community_id: cid, member_civic_did: did, role: isFounder ? 'founder' : 'member', status });
                    } else if (existing.status !== 'active') {
                        existing.status = status;
                    }
                    return [{ affectedRows: 1 } as unknown as RowDataPacket[], {}];
                }
                if (/SELECT 1 FROM community_members/i.test(sql)) {
                    const [gridName, cid, did] = p;
                    const rec = members.get(`${String(gridName)}:${String(cid)}:${String(did)}`);
                    return [rec && rec.status === 'active' ? [{ '1': 1 } as unknown as RowDataPacket] : [], {}];
                }
                if (/UPDATE communities SET status = 'dissolved'/i.test(sql)) {
                    const [gridName, cid] = p;
                    const row = communities.get(String(cid));
                    if (row && row.grid_name === String(gridName) && row.status === 'active') {
                        row.status = 'dissolved';
                        return [{ affectedRows: 1 } as unknown as RowDataPacket[], {}];
                    }
                    return [{ affectedRows: 0 } as unknown as RowDataPacket[], {}];
                }
                return [[], {}];
            },
        });

        // Wrap connection beginTransaction / commit / rollback so communities & members also roll back with accounts
        const origGetConn = base.pool.getConnection.bind(base.pool);
        (base.pool as unknown as { getConnection: () => Promise<PoolConnection> }).getConnection = async () => {
            const conn = await origGetConn();
            const origBegin = conn.beginTransaction.bind(conn);
            const origCommit = conn.commit.bind(conn);
            const origRollback = conn.rollback.bind(conn);
            return {
                ...conn,
                query: conn.query.bind(conn),
                release: conn.release.bind(conn),
                beginTransaction: async () => {
                    await origBegin();
                    snapComms = new Map([...communities.entries()].map(([k, v]) => [k, { ...v }]));
                    snapMembers = new Map([...members.entries()].map(([k, v]) => [k, { ...v }]));
                },
                commit: async () => {
                    await origCommit();
                    snapComms = null;
                    snapMembers = null;
                },
                rollback: async () => {
                    await origRollback();
                    if (snapComms) {
                        communities.clear();
                        for (const [k, v] of snapComms) communities.set(k, v);
                    }
                    if (snapMembers) {
                        members.clear();
                        for (const [k, v] of snapMembers) members.set(k, v);
                    }
                    snapComms = null;
                    snapMembers = null;
                },
            } as unknown as PoolConnection;
        };

        const audit = new AuditChain();
        return { accts: base, audit, communities, members, store: new CommunityStore(base.pool, audit) };
    }

    it('P-COMM-04 & P-COMM-05: concurrent HTTP found/join/dissolve bursts conserve wei and enforce exact post-commit audit parity', async () => {
        let currentWorld = buildCommunityWorld();
        const services: Partial<GridServices> = {
            gridName: GRID,
            currentTick: () => 42,
            pool: currentWorld.accts.pool,
            audit: currentWorld.audit,
        };
        const app = Fastify({ logger: false });
        app.addHook('onRequest', async (req) => {
            const did = req.headers['x-test-did'];
            if (typeof did === 'string') req.didContext = { did, tier: 'civic_member' };
        });
        registerCommunityRoutes(app, services as GridServices);
        await app.ready();

        try {
            await fc.assert(
                fc.asyncProperty(
                    fc.integer({ min: 0, max: 3 }),          // founder budget in units of FOUND_WEI_COST
                    fc.integer({ min: 1, max: 4 }),          // concurrent found burst size
                    fc.boolean(),                            // inject DB failure on 1st insert
                    fc.integer({ min: 10, max: 100 }),       // bios_fee for joining
                    fc.integer({ min: 0, max: 3 }),          // joiner budget in units of bios_fee
                    fc.integer({ min: 2, max: 5 }),          // concurrent join burst size
                    fc.boolean(),                            // race dissolve alongside join burst
                    async (founderUnits, foundBurst, failFirst, joinFee, joinerUnits, joinBurst, raceDissolve) => {
                        const failSet = failFirst ? new Set([1]) : new Set<number>();
                        currentWorld = buildCommunityWorld({ failInsertOnCall: failSet });
                        services.pool = currentWorld.accts.pool;
                        services.audit = currentWorld.audit;

                        const founder = ACTORS[0];
                        const joiner = ACTORS[1];
                        currentWorld.accts.seedAccount(founder, founderUnits * FOUND_WEI_COST);
                        currentWorld.accts.seedAccount(joiner, joinerUnits * joinFee);
                        const initialTotal = currentWorld.accts.balanceOf(founder)
                            + currentWorld.accts.balanceOf(joiner)
                            + currentWorld.accts.treasuryOf();

                        const charter: Charter = {
                            membership: { bios_fee: joinFee },
                            subgovernance: 'founder_led',
                            conduct_rules: 'fairness',
                            exit_terms: 'anytime',
                        };

                        // 1. Concurrent found burst (P-COMM-04)
                        const foundResponses = await Promise.all(
                            Array.from({ length: foundBurst }, (_, i) =>
                                app.inject({
                                    method: 'POST',
                                    url: '/api/v1/community/found',
                                    headers: { 'x-test-did': founder },
                                    payload: { name: `Comm-${i}`, purpose: 'civic', charter },
                                }),
                            ),
                        );

                        const succeededFounds = foundResponses.filter((r) => r.statusCode === 201);
                        const foundedEvents = currentWorld.audit.query({ eventType: 'community.founded' });
                        expect(succeededFounds.length).toBeLessThanOrEqual(founderUnits);
                        expect(foundedEvents.length).toBe(succeededFounds.length);
                        expect(currentWorld.communities.size).toBe(succeededFounds.length);
                        // Zero spurious dissolve events during failed found attempts!
                        expect(currentWorld.audit.query({ eventType: 'community.dissolved' }).length).toBe(0);

                        // 2. Concurrent join (+ optional dissolve) burst on first created community (P-COMM-05)
                        let paidJoins = 0;
                        if (succeededFounds.length > 0) {
                            const cid = succeededFounds[0]!.json<{ community_id: string }>().community_id;
                            const joinPromises = Array.from({ length: joinBurst }, () =>
                                app.inject({
                                    method: 'POST',
                                    url: `/api/v1/community/${cid}/join`,
                                    headers: { 'x-test-did': joiner },
                                }),
                            );
                            if (raceDissolve) {
                                joinPromises.push(
                                    app.inject({
                                        method: 'POST',
                                        url: `/api/v1/community/${cid}/dissolve`,
                                        headers: { 'x-test-did': founder },
                                    }),
                                );
                            }
                            const allRes = await Promise.all(joinPromises);
                            const joinRes = raceDissolve ? allRes.slice(0, joinBurst) : allRes;
                            const joined201 = joinRes.filter((r) => r.statusCode === 201);
                            // Joiner can succeed AT MOST ONCE regardless of burst size or ample funds!
                            expect(joined201.length).toBeLessThanOrEqual(joinerUnits > 0 ? 1 : 0);
                            paidJoins = joined201.length;

                            const joinedEvents = currentWorld.audit.query({ eventType: 'community.joined' });
                            expect(joinedEvents.length).toBe(paidJoins);

                            // If dissolved, any subsequent join MUST fail 409 community_dissolved with 0 fee / 0 audit
                            if (raceDissolve) {
                                const postDissolve = await app.inject({
                                    method: 'POST',
                                    url: `/api/v1/community/${cid}/join`,
                                    headers: { 'x-test-did': ACTORS[2] },
                                });
                                expect(postDissolve.statusCode).toBe(409);
                                expect(postDissolve.json().error).toBe('community_dissolved');
                                expect(currentWorld.audit.query({ eventType: 'community.joined' }).length).toBe(paidJoins);
                            }
                        }

                        // Exact conservation & ledger-to-audit parity
                        const expectedTreasury = BigInt(succeededFounds.length * FOUND_WEI_COST + paidJoins * joinFee);
                        expect(currentWorld.accts.treasuryOf()).toBe(expectedTreasury);
                        const finalTotal = currentWorld.accts.balanceOf(founder)
                            + currentWorld.accts.balanceOf(joiner)
                            + currentWorld.accts.treasuryOf();
                        expect(finalTotal).toBe(initialTotal);
                    },
                ),
                PBT_OPTS,
            );
        } finally {
            await app.close();
        }
    });
});

// ── 3. P-APPEAL-01 ────────────────────────────────────────────────────────────

describe('P-APPEAL-01 — Frozen & civic-duty-denied citizen appeal reachability, grounds <= 4000, and 409 duplicate_appeal', () => {
    let prevRateMax: string | undefined;
    let prevImmMode: string | undefined;
    beforeEach(() => {
        prevRateMax = process.env.GRID_IP_RATE_LIMIT_MAX;
        prevImmMode = process.env.GRID_IMMIGRATION_MODE;
        process.env.GRID_IP_RATE_LIMIT_MAX = '1000000';
        process.env.GRID_IMMIGRATION_MODE = 'enforce';
    });
    afterEach(() => {
        if (prevRateMax === undefined) delete process.env.GRID_IP_RATE_LIMIT_MAX;
        else process.env.GRID_IP_RATE_LIMIT_MAX = prevRateMax;
        if (prevImmMode === undefined) delete process.env.GRID_IMMIGRATION_MODE;
        else process.env.GRID_IMMIGRATION_MODE = prevImmMode;
    });

    it('P-APPEAL-01: frozen & delinquent citizen stays 409 civic_did_frozen on regular routes but files appeal once on POST /api/v1/gov/appeal', async () => {
        expect(CIVIC_DUTY_OPEN_ROUTES.has('POST /api/v1/gov/appeal')).toBe(true);

        const ACCUSED_POOL = Array.from({ length: 128 }, (_, i) => `did:civic:noesis:frozen-appellant-${i}`);
        const OTHER_POOL = Array.from({ length: 64 }, (_, i) => `did:civic:noesis:other-citizen-${i}`);
        const CHARGE_ID = '55555555-5555-4555-8555-555555555555';

        let currentDb = makePoliceDb();
        let activeAccused = ACCUSED_POOL[0]!;
        let isFrozen = true;
        let isExiled = false;
        let openAppealCalls = 0;

        // Extend currentDb.pool.query to also answer CivicDueStore's delinquent standing query so civicDutyDenies sees 'denied'
        const makeWrappedPool = (): Pool => {
            const db = makePoliceDb();
            currentDb = db;
            const origQuery = db.pool.query.bind(db.pool);
            const wrappedQuery = async (sql: string, params?: unknown[]) => {
                if (/FROM civic_dues/i.test(sql)) {
                    return [[{ status: 'delinquent' }], []];
                }
                if (/FROM (brain_tokens|nous_registry)/i.test(sql)) {
                    return [[{ found: 1 }], []];
                }
                if (/FROM portal_sanction_register/i.test(sql)) {
                    const matching = String(params?.[0] ?? "").endsWith(activeAccused.split(":").pop()!);
                    return [isExiled && matching ? [{grid_name:GRID,kind:"exile"}] : [], []];
                }
                if (sql.includes('SELECT existence_did,status,frozen FROM civic_did_registry')) {
                    const did = String(params?.[1] ?? '');
                    return [[{existence_did:`did:noesis:nous:${did.split(':').pop()}`,status:'active',frozen:did===activeAccused&&isFrozen?1:0}],[]];
                }
                if (sql.includes('FROM police_sanctions s JOIN police_charges c')) {
                    return [[],[]]; // the legacy fixture has no authentic jury conviction projection
                }
                if (/FROM civic_did_registry/i.test(sql) && /existence_did = \?/i.test(sql)) {
                    const activeSuffix = activeAccused.split(':').pop()!;
                    const isAccusedExistence = String(params?.[0] ?? '').endsWith(activeSuffix);
                    return [[{ grid_name: GRID, status: 'active', frozen: isAccusedExistence && isFrozen ? 1 : 0 }], []];
                }
                return origQuery(sql as never, params as never);
            };
            return {
                ...db.pool,
                query: wrappedQuery,
                getConnection: db.pool.getConnection.bind(db.pool),
            } as unknown as Pool;
        };

        let activePool = makeWrappedPool();
        const audit = new AuditChain();
        let standingNow=0;
        const proxyPool=new Proxy({} as Pool,{get:(_t,prop)=>Reflect.get(activePool,prop)});
        const immigration=createImmigration({gridName:GRID,audit,tick:()=>25,now:()=>standingNow,pool:proxyPool,mode:'enforce'});
        const app = buildServer({
            clock: new WorldClock({ tickRateMs: 100_000 }),
            space: new SpatialMap(),
            logos: new LogosEngine(),
            audit,
            gridName: GRID,
            currentTick: () => 25,
            pool: proxyPool,
            immigration,
            presenceService: {
                isFrozen: async (did: string) => did === activeAccused && isFrozen,
            } as unknown as PresenceService,
            civicDidStore: {
                get: async (_g: string, did: string) => ({
                    gridName: GRID,
                    civicDid: did,
                    existenceDid: `did:noesis:nous:${did.split(':').pop()}`,
                    credentialJson: {},
                    status: 'active',
                    issuedAtTick: 1,
                    frozen: did === activeAccused && isFrozen,
                }),
            } as unknown as NonNullable<GridServices['civicDidStore']>,
            court: {
                openTrial: async () => 'case-trial',
                openAppeal: async () => {
                    openAppealCalls += 1;
                    return `case-appeal-${openAppealCalls}`;
                },
            } as unknown as NonNullable<GridServices['court']>,
        });
        await app.ready();

        const accusedTokens = await Promise.all(ACCUSED_POOL.map((d) => startSession({ sub: d }, 3600)));
        const otherTokens = await Promise.all(OTHER_POOL.map((d) => startSession({ sub: d }, 3600)));

        let ipSeq = 1;
        let runSeq = 0;
        try {
            await fc.assert(
                fc.asyncProperty(
                    fc.boolean(), // frozen state
                    fc.boolean(), // exile state
                    fc.oneof(
                        fc.string({ minLength: 1, maxLength: 120 }).filter((s) => s.trim().length > 0),
                        fc.constant('x'.repeat(4000)),
                        fc.constant('x'.repeat(4001)),
                        fc.constantFrom('', '   '),
                    ),
                    fc.boolean(), // caller is own accused vs other citizen
                    async (frozenFlag, exileFlag, groundsInput, isOwnCaller) => {
                        const slot = runSeq++;
                        const accusedIdx = slot % ACCUSED_POOL.length;
                        const otherIdx = slot % OTHER_POOL.length;
                        activeAccused = ACCUSED_POOL[accusedIdx]!;
                        const accusedToken = accusedTokens[accusedIdx]!;
                        const otherDid = OTHER_POOL[otherIdx]!;
                        const otherToken = otherTokens[otherIdx]!;

                        activePool = makeWrappedPool();
                        isFrozen = frozenFlag;
                        isExiled = exileFlag;
                        standingNow+=5001;
                        openAppealCalls = 0;

                        const sanctionId = randomUUID();
                        currentDb.sanctions.set(sanctionId, {
                            sanction_id: sanctionId,
                            grid_name: GRID,
                            charge_id: CHARGE_ID,
                            accused_civic_did: activeAccused,
                            sanction_type: exileFlag ? 'exile' : 'freeze',
                        });

                        // 1. When frozen, regular civic_did_required routes MUST reject 409 civic_did_frozen
                        if (frozenFlag) {
                            const blockedRes = await app.inject({
                                method: 'POST',
                                url: '/api/v1/police/complaint',
                                remoteAddress: makeIp(ipSeq++),
                                headers: { authorization: `Bearer ${accusedToken}` },
                                payload: {
                                    accused_civic_did: otherDid,
                                    cited_law_id: CHARGE_ID,
                                },
                            });
                            expect(blockedRes.statusCode).toBe(409);
                            expect(blockedRes.json().error).toBe('civic_did_frozen');
                        }

                        if (exileFlag && !frozenFlag) {
                            const blockedRead=await app.inject({method:'GET',url:'/api/v1/civic/dues',remoteAddress:makeIp(ipSeq++),headers:{authorization:`Bearer ${accusedToken}`}});
                            expect(blockedRead.statusCode).toBe(403);
                            expect(blockedRead.json().error).toBe('immigration_refused');
                        }

                        // P-APPEALGATE-01: the scoped read and existing appeal act remain reachable while sanctioned.
                        const ownRead = await app.inject({
                            method: 'GET', url: '/api/v1/gov/appeal?appeal_cas=1',
                            remoteAddress: makeIp(ipSeq++), headers: { authorization: `Bearer ${accusedToken}` },
                        });
                        expect(ownRead.statusCode).toBe(200);
                        expect(ownRead.json()).toMatchObject({appeal_cas_version:1,civic_did:activeAccused,count:0,sanctions:[]});
                        const token = isOwnCaller ? accusedToken : otherToken;
                        const firstRes = await app.inject({
                            method: 'POST',
                            url: '/api/v1/gov/appeal',
                            remoteAddress: makeIp(ipSeq++),
                            headers: { authorization: `Bearer ${token}` },
                            payload: { sanction_id: sanctionId, grounds: groundsInput },
                        });

                        if (groundsInput.trim().length === 0) {
                            expect(firstRes.statusCode).toBe(400);
                            expect(firstRes.json().error).toBe('empty_grounds');
                            expect(openAppealCalls).toBe(0);
                            return;
                        }
                        if (groundsInput.length > 4000) {
                            expect(firstRes.statusCode).toBe(400);
                            expect(firstRes.json().error).toBe('grounds_too_long');
                            expect(openAppealCalls).toBe(0);
                            return;
                        }
                        if (!isOwnCaller) {
                            expect(firstRes.statusCode).toBe(403);
                            expect(firstRes.json().error).toBe('not_your_sanction');
                            expect(openAppealCalls).toBe(0);
                            return;
                        }

                        expect(firstRes.statusCode).toBe(201);
                        expect(openAppealCalls).toBe(1);

                        // 3. Duplicate appeal on the same sanction -> 409 duplicate_appeal without calling court.openAppeal again
                        const dupRes = await app.inject({
                            method: 'POST',
                            url: '/api/v1/gov/appeal',
                            remoteAddress: makeIp(ipSeq++),
                            headers: { authorization: `Bearer ${accusedToken}` },
                            payload: { sanction_id: sanctionId, grounds: 'second attempt' },
                        });
                        expect(dupRes.statusCode).toBe(409);
                        expect(dupRes.json().error).toBe('duplicate_appeal');
                        expect(openAppealCalls).toBe(1);
                    },
                ),
                PBT_OPTS,
            );
        } finally {
            await app.close();
        }
    });
});

// ── 4. P-ENDOW-05 ─────────────────────────────────────────────────────────────

describe('P-ENDOW-05 — Pre-transaction Type-B DID & runway_months validation + endowment conservation', () => {
    const GOV_CTX: DIDContext = { did: GOV_SESSION_ISSUER_DID, tier: 'government' };
    const CIVIC_CTX: DIDContext = { did: 'did:civic:noesis:donor-1', tier: 'civic_member' };

    it('P-ENDOW-05: rejects human DIDs across all 3 treasury routes and pre-validates runway_months/amountWei before DB connection', async () => {
        const db = await makeTypeBTreasuryDb();
        let activeDb = db;
        let activeAudit = new AuditChain();
        let activeCtx: DIDContext = GOV_CTX;

        const services: Partial<GridServices> = {
            gridName: GRID,
            currentTick: () => 15,
            pool: new Proxy({} as Pool, {
                get: (_t, prop) => Reflect.get(activeDb.pool, prop),
            }),
            audit: new Proxy({} as AuditChain, {
                get: (_t, prop) => Reflect.get(activeAudit, prop, activeAudit),
            }),
        };

        const app = Fastify({ logger: false });
        app.addHook('onRequest', async (req) => { req.didContext = activeCtx; });
        registerTreasuryTypeBRoutes(app, services as GridServices);
        await app.ready();

        const targetDidArb = fc.oneof(
            fc.constantFrom(
                'did:noesis:nous:auto:tb01',
                'did:noesis:nous:tb02',
                'did:noesis:human:0x1111111111111111111111111111111111111111',
                'did:noesis:human:email:user1',
            ),
        );
        const runwayArb = fc.oneof(
            fc.constant(undefined),
            fc.integer({ min: 1, max: 1200 }),
            fc.constantFrom<unknown>(0, -1, -12, 1201, 999999, 1.5, NaN, Infinity, '12', null, {}),
        );

        try {
            await fc.assert(
                fc.asyncProperty(
                    targetDidArb,
                    fc.integer({ min: 1, max: 5_000 }),
                    fc.integer({ min: 0, max: 10_000 }),
                    runwayArb,
                    fc.constantFrom<'endow' | 'stipend' | 'donate'>('endow', 'endow', 'stipend', 'donate'),
                    async (targetDid, amount, treasurySeed, runway, routeKind) => {
                        activeDb = await makeTypeBTreasuryDb();
                        activeAudit = new AuditChain();
                        activeDb.seedTreasury(BigInt(treasurySeed));
                        activeDb.seedAccount(CIVIC_CTX.did, 10_000n);
                        const initialTotal = activeDb.totalWei();
                        const isHuman = /^did:noesis:human:/i.test(targetDid);

                        if (routeKind === 'stipend') {
                            activeCtx = GOV_CTX;
                            const res = await app.inject({
                                method: 'POST',
                                url: `/api/v1/treasury/stipend/${targetDid}`,
                                payload: { stipend_amount: amount },
                            });
                            if (isHuman) {
                                expect(res.statusCode).toBe(400);
                                expect(res.json().error).toBe('invalid_type_b_did');
                            } else {
                                expect(res.statusCode).toBe(404); // no treasury seeded yet
                            }
                            expect(activeDb.totalWei()).toBe(initialTotal);
                            return;
                        }

                        if (routeKind === 'donate') {
                            activeCtx = CIVIC_CTX;
                            const res = await app.inject({
                                method: 'POST',
                                url: `/api/v1/treasury/donate/${targetDid}`,
                                payload: { amount },
                            });
                            if (isHuman) {
                                expect(res.statusCode).toBe(400);
                                expect(res.json().error).toBe('invalid_type_b_did');
                            } else {
                                expect(res.statusCode).toBe(404);
                            }
                            expect(activeDb.totalWei()).toBe(initialTotal);
                            return;
                        }

                        activeCtx = GOV_CTX;
                        const payload: Record<string, unknown> = { amount };
                        if (runway !== undefined) payload.runway_months = runway;
                        const res = await app.inject({
                            method: 'POST',
                            url: `/api/v1/treasury/endow-type-b/${targetDid}`,
                            payload,
                        });

                        const validRunway = runway === undefined
                            || (typeof runway === 'number' && Number.isSafeInteger(runway) && runway >= 1 && runway <= 1200);

                        if (isHuman) {
                            expect(res.statusCode).toBe(400);
                            expect(res.json().error).toBe('invalid_type_b_did');
                            expect(activeAudit.all().length).toBe(0);
                        } else if (!validRunway) {
                            expect(res.statusCode).toBe(400);
                            expect(res.json().error).toBe('invalid_runway_months');
                            expect(activeAudit.all().length).toBe(0);
                        } else if (treasurySeed < amount) {
                            expect(res.statusCode).toBe(402);
                            expect(activeAudit.all().length).toBe(0);
                        } else {
                            expect(res.statusCode).toBe(201);
                            const evs = activeAudit.query({ eventType: 'treasury.endowment_granted' });
                            expect(evs).toHaveLength(1);
                            expect((evs[0]!.payload as { endowment_amount: number }).endowment_amount).toBe(amount);
                        }
                        expect(activeDb.totalWei()).toBe(initialTotal);
                    },
                ),
                PBT_OPTS,
            );
        } finally {
            await app.close();
        }

        // Direct store guard: invalid inputs throw BEFORE pool.getConnection() is invoked
        const getConnection = vi.fn();
        const guardStore = new TypeBTreasuryStore({ getConnection } as unknown as Pool, new AuditChain());
        await expect(guardStore.endow({ gridName: GRID, typeBDid: 'did:noesis:human:0xabc', amountWei: 100n, tick: 1 }))
            .rejects.toThrow('invalid_type_b_did');
        await expect(guardStore.endow({ gridName: GRID, typeBDid: 'did:noesis:nous:auto:1', amountWei: 100n, runwayMonths: 0, tick: 1 }))
            .rejects.toThrow('invalid_runway_months');
        await expect(guardStore.endow({ gridName: GRID, typeBDid: 'did:noesis:nous:auto:1', amountWei: 100n, runwayMonths: 1201, tick: 1 }))
            .rejects.toThrow('invalid_runway_months');
        await expect(guardStore.endow({ gridName: GRID, typeBDid: 'did:noesis:nous:auto:1', amountWei: BigInt(Number.MAX_SAFE_INTEGER) + 1n, tick: 1 }))
            .rejects.toThrow('invalid_amount');
        expect(getConnection).not.toHaveBeenCalled();
    });
});

// ── 5. P-GRIDCFG-01 ───────────────────────────────────────────────────────────

describe('P-GRIDCFG-01 — Shared normalizeGridConfigNumber across Marketplace, IRS, Gov, and System-Map', () => {
    it('P-GRIDCFG-01: unwraps JSON-quoted numeric strings identically to plain strings/numbers and rejects non-numeric JSON shapes', async () => {
        await fc.assert(
            fc.property(
                fc.integer({ min: -5000, max: 20_000 }),
                fc.integer({ min: 1, max: 100 }),
                fc.constantFrom<unknown>(null, undefined, true, false, {}, { a: 1 }, [], [2], 'NaN', 'Infinity', '0.02abc', '""', '"not-a-num"'),
                (n, fallback, badRaw) => {
                    const asNum = n;
                    const asStr = String(n);
                    const asJsonQuoted = JSON.stringify(String(n));
                    const asDoubleJsonQuoted = JSON.stringify(JSON.stringify(String(n)));

                    expect(parseGridConfigNumber(asNum)).toBe(n);
                    expect(parseGridConfigNumber(asStr)).toBe(n);
                    expect(parseGridConfigNumber(asJsonQuoted)).toBe(n);
                    expect(parseGridConfigNumber(asDoubleJsonQuoted)).toBe(n);
                    expect(parseGridConfigNumber(badRaw)).toBeNull();

                    const opts = { integer: true, min: 1, max: 15_000 };
                    const normNum = normalizeGridConfigNumber(asNum, fallback, opts);
                    expect(normalizeGridConfigNumber(asStr, fallback, opts)).toBe(normNum);
                    expect(normalizeGridConfigNumber(asJsonQuoted, fallback, opts)).toBe(normNum);
                    expect(normalizeGridConfigNumber(badRaw, fallback, opts)).toBe(fallback);
                    expect(normNum).toBeGreaterThanOrEqual(1);
                    expect(normNum).toBeLessThanOrEqual(15_000);
                },
            ),
            PBT_OPTS,
        );
    });

    it('P-GRIDCFG-01: JSON-quoted grid_config values never brick market confirm-settlement or emit NaN% in IRS / System-Map', async () => {
        const LISTING_ID = '11111111-1111-4111-8111-111111111111';
        const ESCROW_ID = '22222222-2222-4222-8222-222222222222';
        const BUYER = 'did:civic:noesis:cfg-buyer';
        const SELLER = 'did:civic:noesis:cfg-seller';

        let currentCfgVal: unknown = '"0.02"';
        let accts = makeAccountsPool();

        const buildPool = (): Pool => {
            accts = makeAccountsPool({
                otherQuery: (sql) => {
                    if (/grid_config/i.test(sql)) {
                        return currentCfgVal === undefined ? [[], {}] : [[{ config_value: currentCfgVal }], {}];
                    }
                    if (/marketplace_escrow/i.test(sql) && /FOR UPDATE/i.test(sql)) {
                        return [[{
                            escrow_id: ESCROW_ID,
                            listing_id: LISTING_ID,
                            buyer_civic_did: BUYER,
                            seller_civic_did: SELLER,
                            seller_business_did: 'did:biz:noesis:seller',
                            amount_wei: '1000',
                            escrow_status: 'held',
                            buyer_confirmed: 1,
                            seller_confirmed: 1,
                        }], {}];
                    }
                    return [[], {}];
                },
            });
            accts.seedAccount(SELLER, 0n);
            accts.seedTreasury(500n);
            return accts.pool;
        };

        let activePool = buildPool();
        const proxyPool = new Proxy({} as Pool, {
            get: (_t, prop) => Reflect.get(activePool, prop),
        });

        const app = Fastify({ logger: false });
        app.addHook('onRequest', async (req) => {
            req.didContext = { did: BUYER, tier: 'civic_member' };
        });
        const services = {
            gridName: GRID,
            currentTick: () => 50,
            audit: new AuditChain(),
            pool: proxyPool,
            clock: new WorldClock({ tickRateMs: 100_000 }),
            space: new SpatialMap(),
            logos: new LogosEngine(),
        } as unknown as GridServices;
        await registerMarketRoutes(app, services);
        await registerIrsRoutes(app, services);
        registerSystemMapRoute(app, services);
        await app.ready();

        const rateConfigArb = fc.oneof(
            fc.integer({ min: 10, max: 30 }).map((bps) => ({
                val: JSON.stringify((bps / 1000).toFixed(3)),
                inSpec: true,
                rate: bps / 1000,
            })),
            fc.integer({ min: 10, max: 30 }).map((bps) => ({
                val: (bps / 1000).toFixed(3),
                inSpec: true,
                rate: bps / 1000,
            })),
            fc.integer({ min: 10, max: 30 }).map((bps) => ({
                val: bps / 1000,
                inSpec: true,
                rate: bps / 1000,
            })),
            fc.constantFrom(
                { val: '"0.005"', inSpec: false, rate: 0.005 },
                { val: '"0.05"', inSpec: false, rate: 0.05 },
                { val: { bad: true }, inSpec: false, rate: null },
                { val: '"garbage"', inSpec: false, rate: null },
            ),
        );

        try {
            await fc.assert(
                fc.asyncProperty(rateConfigArb, async (sample) => {
                    currentCfgVal = sample.val;
                    activePool = buildPool();

                    const settleRes = await app.inject({
                        method: 'POST',
                        url: `/api/v1/market/listing/${LISTING_ID}/confirm-settlement`,
                        payload: { party: 'buyer' },
                    });
                    if (sample.inSpec) {
                        expect(settleRes.statusCode).toBe(200);
                        expect(settleRes.json().settled).toBe(true);
                    } else {
                        expect(settleRes.statusCode).toBe(500);
                        expect(settleRes.json().error).toBe('invalid_irs_fee_rate');
                    }

                    const irsRes = await app.inject({ method: 'GET', url: '/api/v1/irs/treasury' });
                    expect(irsRes.statusCode).toBe(200);
                    expect(Number.isFinite(irsRes.json().current_rate_percent)).toBe(true);

                    const storeSnap = await new IrsStore(proxyPool).getTreasuryBalance(GRID);
                    expect(Number.isFinite(storeSnap.current_rate_percent)).toBe(true);

                    const mapRes = await app.inject({ method: 'GET', url: '/api/v1/system/map' });
                    expect(mapRes.statusCode).toBe(200);
                    const irsInst = mapRes.json().institutions.irs;
                    expect(Number.isFinite(irsInst.fee_rate_percent)).toBe(true);
                    expect(String(irsInst.headline)).not.toContain('NaN');
                }),
                PBT_OPTS,
            );
        } finally {
            await app.close();
        }
    });
});

// ── 6. P-CIVICMSG-01 & P-GOVBILL-06 ───────────────────────────────────────────

describe('P-CIVICMSG-01 & P-GOVBILL-06 — Locked MessageQueueStore cap, bounded inbox/ack, and atomic GovBillStore supersession/repeal', () => {
    it('P-CIVICMSG-01: concurrent enqueue bursts never exceed maxDepth across transactional and mock pools, and null/oversized bodies return 400', async () => {
        const SENDER = 'did:civic:noesis:msg-sender';
        const RECIP_A = 'did:civic:noesis:msg-recip-a';
        const RECIP_B = 'did:civic:noesis:msg-recip-b';

        // Build HTTP app once for null-body / limit / ack-batch checks
        const httpRows: Array<{ id: number; grid_name: string; recipient_civic_did: string; sender_civic_did: string; message_json: string; sent_at_tick: number; sent_at: Date; status: 'pending' | 'delivered' }> = [];
        let nextHttpId = 1;
        const httpPool = {
            query: async (sql: string, params: unknown[] = []) => {
                await new Promise<void>((r) => setImmediate(r));
                if (/SELECT COUNT\(\*\) AS n FROM civic_message_queue/i.test(sql)) {
                    const [g, rec] = params;
                    const n = httpRows.filter((r) => r.grid_name === g && r.recipient_civic_did === rec && r.status === 'pending').length;
                    return [[{ n }], {}];
                }
                if (/INSERT INTO civic_message_queue/i.test(sql)) {
                    const [g, rec, snd, mj, t] = params;
                    const id = nextHttpId++;
                    httpRows.push({
                        id,
                        grid_name: String(g),
                        recipient_civic_did: String(rec),
                        sender_civic_did: String(snd),
                        message_json: String(mj),
                        sent_at_tick: Number(t),
                        sent_at: new Date(0),
                        status: 'pending',
                    });
                    return [{ insertId: id, affectedRows: 1 }, {}];
                }
                if (/SELECT id, grid_name, recipient_civic_did/i.test(sql)) {
                    const [g, rec] = params;
                    const hasLimit = /LIMIT \?/i.test(sql);
                    const lim = hasLimit ? Number(params[params.length - 1]) : undefined;
                    const pending = httpRows.filter((r) => r.grid_name === g && r.recipient_civic_did === rec && r.status === 'pending');
                    return [lim !== undefined ? pending.slice(0, lim) : pending, {}];
                }
                if (/UPDATE civic_message_queue/i.test(sql)) {
                    const [g, rec, ...ids] = params;
                    const idSet = new Set(ids.map(Number));
                    let changed = 0;
                    for (const r of httpRows) {
                        if (r.grid_name === g && r.recipient_civic_did === rec && r.status === 'pending' && idSet.has(r.id)) {
                            r.status = 'delivered';
                            changed++;
                        }
                    }
                    return [{ affectedRows: changed }, {}];
                }
                return [[], {}];
            },
        } as unknown as Pool;

        const presenceService = new PresenceService({
            gridName: GRID,
            messageQueueStore: new MessageQueueStore(httpPool, 1000),
            presenceStore: { getPresence: async () => ({ presenceStatus: 'awake' }) },
            graceTimerRegistry: {},
            civicDidStore: {},
            audit: new AuditChain(),
            currentTick: () => 7,
        } as unknown as ConstructorParameters<typeof PresenceService>[0]);

        const app = Fastify({ logger: false });
        app.addHook('onRequest', async (req) => {
            req.didContext = { did: RECIP_A, tier: 'civic_member' };
        });
        const services = { gridName: GRID, presenceService } as unknown as GridServices;
        await registerCivicMessageRoute(app, services);
        await registerCivicInboxRoutes(app, services);
        await app.ready();

        // Null body checks -> 400 (never 500)
        const nullMsgRes = await app.inject({
            method: 'POST',
            url: '/api/v1/civic/message',
            headers: { 'content-type': 'application/json' },
            payload: 'null',
        });
        expect(nullMsgRes.statusCode).toBe(400);

        const nullAckRes = await app.inject({
            method: 'PATCH',
            url: '/api/v1/civic/inbox/ack',
            headers: { 'content-type': 'application/json' },
            payload: 'null',
        });
        expect(nullAckRes.statusCode).toBe(400);

        // Oversized ack batch (> 100) -> 400 invalid_message_ids
        const bigAckRes = await app.inject({
            method: 'PATCH',
            url: '/api/v1/civic/inbox/ack',
            payload: { message_ids: Array.from({ length: 101 }, (_, i) => i + 1) },
        });
        expect(bigAckRes.statusCode).toBe(400);
        expect(bigAckRes.json().error).toBe('invalid_message_ids');

        // Seed 135 pending messages and verify GET /api/v1/civic/inbox defaults limit to 100
        for (let i = 0; i < 135; i++) {
            httpRows.push({
                id: nextHttpId++,
                grid_name: GRID,
                recipient_civic_did: RECIP_A,
                sender_civic_did: SENDER,
                message_json: '{"hello":1}',
                sent_at_tick: i,
                sent_at: new Date(0),
                status: 'pending',
            });
        }
        const defaultInboxRes = await app.inject({ method: 'GET', url: '/api/v1/civic/inbox' });
        expect(defaultInboxRes.statusCode).toBe(200);
        expect(defaultInboxRes.json().messages).toHaveLength(100);
        expect(defaultInboxRes.json().queue_depth).toBe(135);

        try {
            await fc.assert(
                fc.asyncProperty(
                    fc.integer({ min: 1, max: 5 }),   // maxDepth cap
                    fc.integer({ min: 1, max: 12 }),  // concurrent burst for RECIP_A
                    fc.integer({ min: 0, max: 8 }),   // concurrent burst for RECIP_B
                    fc.boolean(),                     // with getConnection FOR UPDATE vs query-only pool
                    async (cap, burstA, burstB, useTransactionalPool) => {
                        const rows: Array<{ id: number; grid: string; recip: string; status: 'pending' | 'delivered' }> = [];
                        let seq = 1;
                        const execSql = async (sql: string, params: unknown[] = []) => {
                            // Deliberate async yield between SELECT COUNT and INSERT to expose any unlocked race
                            await new Promise<void>((r) => setImmediate(r));
                            if (/SELECT civic_did FROM civic_did_registry .* FOR UPDATE/i.test(sql)) {
                                return [[{ civic_did: params[1] }], {}];
                            }
                            if (/SELECT COUNT\(\*\) AS n FROM civic_message_queue/i.test(sql)) {
                                const n = rows.filter((r) => r.grid === params[0] && r.recip === params[1] && r.status === 'pending').length;
                                return [[{ n }], {}];
                            }
                            if (/INSERT INTO civic_message_queue/i.test(sql)) {
                                const id = seq++;
                                rows.push({ id, grid: String(params[0]), recip: String(params[1]), status: 'pending' });
                                return [{ insertId: id, affectedRows: 1 }, {}];
                            }
                            return [[], {}];
                        };

                        const pool = useTransactionalPool
                            ? ({
                                query: execSql,
                                getConnection: async () => ({
                                    beginTransaction: async () => {},
                                    commit: async () => {},
                                    rollback: async () => {},
                                    release: () => {},
                                    query: execSql,
                                }),
                            } as unknown as Pool)
                            : ({ query: execSql } as unknown as Pool);

                        const qStore = new MessageQueueStore(pool, cap);
                        const [resA, resB] = await Promise.all([
                            Promise.all(Array.from({ length: burstA }, (_, i) => qStore.enqueue(GRID, RECIP_A, SENDER, { i }, i))),
                            Promise.all(Array.from({ length: burstB }, (_, i) => qStore.enqueue(GRID, RECIP_B, SENDER, { i }, i))),
                        ]);

                        const acceptedA = resA.filter((id) => id !== null);
                        const acceptedB = resB.filter((id) => id !== null);
                        expect(acceptedA.length).toBe(Math.min(cap, burstA));
                        expect(acceptedB.length).toBe(Math.min(cap, burstB));
                        expect(await qStore.depth(GRID, RECIP_A)).toBeLessThanOrEqual(cap);
                        expect(await qStore.depth(GRID, RECIP_B)).toBeLessThanOrEqual(cap);
                    },
                ),
                PBT_OPTS,
            );
        } finally {
            await app.close();
        }
    });

    it('P-GOVBILL-06: MySqlGovBillStore & InMemoryGovBillStore enforce LIMIT 500, atomic single-enactment, atomic law supersession repeal, and single-fire repealLaw', async () => {
        // Build a stateful MySQL fake backing MySqlGovBillStore so both implementations are property-tested
        function makeMySqlGovFake() {
            const bills = new Map<string, BillRow>();
            const laws = new Map<string, LawRow>();
            let lastListSql = '';

            const exec = async (sql: string, params: unknown[] = []): Promise<[unknown, unknown]> => {
                await new Promise<void>((r) => setImmediate(r));
                const s = sql.replace(/\s+/g, ' ').trim();
                if (/^INSERT INTO gov_bills/i.test(s)) {
                    const [bill_id, grid_name, author_civic_did, title, title_hash, body_text, body_hash, category, created_at_tick] = params;
                    bills.set(String(bill_id), {
                        bill_id: String(bill_id),
                        grid_name: String(grid_name),
                        author_civic_did: String(author_civic_did),
                        title: String(title),
                        title_hash: String(title_hash),
                        body_text: String(body_text),
                        body_hash: String(body_hash),
                        category: String(category),
                        status: 'drafted',
                        cosponsor_count: 0,
                        proposal_id: null,
                        created_at_tick: Number(created_at_tick),
                    });
                    return [{ affectedRows: 1 }, {}];
                }
                if (/FROM gov_bills WHERE grid_name = \? ORDER BY created_at_tick DESC/i.test(s)) {
                    lastListSql = s;
                    const limMatch = /LIMIT (\d+)/i.exec(s);
                    const lim = limMatch ? Number(limMatch[1]) : Infinity;
                    const list = [...bills.values()]
                        .filter((b) => b.grid_name === params[0])
                        .sort((a, b) => b.created_at_tick - a.created_at_tick)
                        .slice(0, lim);
                    return [list, {}];
                }
                if (/^SELECT status FROM gov_bills WHERE grid_name = \? AND bill_id = \?/i.test(s)) {
                    const b = bills.get(String(params[1]));
                    return [b && b.grid_name === params[0] ? [{ status: b.status }] : [], {}];
                }
                if (/FROM gov_bills WHERE grid_name = \? AND bill_id = \?/i.test(s)) {
                    const b = bills.get(String(params[1]));
                    return [b && b.grid_name === params[0] ? [{ ...b }] : [], {}];
                }
                if (/^UPDATE gov_bills SET status = 'enacted' WHERE grid_name = \? AND bill_id = \? AND status = 'in_session'/i.test(s)) {
                    const b = bills.get(String(params[1]));
                    if (!b || b.grid_name !== params[0] || b.status !== 'in_session') return [{ affectedRows: 0 }, {}];
                    b.status = 'enacted';
                    return [{ affectedRows: 1 }, {}];
                }
                if (/^UPDATE gov_bills SET status = \? WHERE grid_name = \? AND bill_id = \?/i.test(s)) {
                    const b = bills.get(String(params[2]));
                    if (b && b.grid_name === params[1]) b.status = params[0] as BillRow['status'];
                    return [{ affectedRows: b ? 1 : 0 }, {}];
                }
                if (/^UPDATE gov_bills SET proposal_id = \? WHERE grid_name = \? AND bill_id = \?/i.test(s)) {
                    const b = bills.get(String(params[2]));
                    if (b && b.grid_name === params[1]) b.proposal_id = String(params[0]);
                    return [{ affectedRows: b ? 1 : 0 }, {}];
                }
                if (/^INSERT INTO gov_laws/i.test(s)) {
                    const [law_id, grid_name, bill_id, enacted_at_tick, supersedes_law_id] = params;
                    laws.set(String(law_id), {
                        law_id: String(law_id),
                        grid_name: String(grid_name),
                        bill_id: String(bill_id),
                        enacted_at_tick: Number(enacted_at_tick),
                        status: 'active',
                        supersedes_law_id: (supersedes_law_id as string | null) ?? null,
                        repealed_at_tick: null,
                        repealing_bill_id: null,
                    });
                    return [{ affectedRows: 1 }, {}];
                }
                if (/^UPDATE gov_laws SET status = 'repealed', repealing_bill_id = \?, repealed_at_tick = \? WHERE grid_name = \? AND law_id = \? AND status = 'active'/i.test(s)) {
                    const [repBill, repTick, g, lid] = params;
                    const l = laws.get(String(lid));
                    if (!l || l.grid_name !== g || l.status !== 'active') return [{ affectedRows: 0 }, {}];
                    l.status = 'repealed';
                    l.repealing_bill_id = String(repBill);
                    l.repealed_at_tick = Number(repTick);
                    return [{ affectedRows: 1 }, {}];
                }
                if (/FROM gov_laws WHERE grid_name = \? AND status = 'active'/i.test(s)) {
                    return [[...laws.values()].filter((l) => l.grid_name === params[0] && l.status === 'active').map((l) => ({ ...l })), {}];
                }
                if (/FROM gov_laws WHERE grid_name = \? AND law_id = \?/i.test(s)) {
                    const l = laws.get(String(params[1]));
                    return [l && l.grid_name === params[0] ? [{ ...l }] : [], {}];
                }
                return [[], {}];
            };

            let snapBills: Map<string, BillRow> | null = null;
            let snapLaws: Map<string, LawRow> | null = null;
            const pool = {
                query: exec,
                getConnection: async () => ({
                    beginTransaction: async () => {
                        snapBills = new Map([...bills.entries()].map(([k, v]) => [k, { ...v }]));
                        snapLaws = new Map([...laws.entries()].map(([k, v]) => [k, { ...v }]));
                    },
                    commit: async () => { snapBills = null; snapLaws = null; },
                    rollback: async () => {
                        if (snapBills) { bills.clear(); for (const [k, v] of snapBills) bills.set(k, v); }
                        if (snapLaws) { laws.clear(); for (const [k, v] of snapLaws) laws.set(k, v); }
                        snapBills = null; snapLaws = null;
                    },
                    release: () => {},
                    query: exec,
                }),
            } as unknown as Pool;

            return { pool, store: new MySqlGovBillStore(pool, GRID), getLastListSql: () => lastListSql };
        }

        // Verify LIMIT 500 on both MySqlGovBillStore and InMemoryGovBillStore
        const sqlCheck = makeMySqlGovFake();
        await sqlCheck.store.listBills();
        expect(sqlCheck.getLastListSql()).toContain('LIMIT 500');

        const memCapCheck = new InMemoryGovBillStore(GRID);
        for (let i = 0; i < 520; i++) {
            await memCapCheck.insertBill({
                bill_id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
                author_civic_did: 'did:civic:noesis:author',
                title: 'T',
                title_hash: 'a'.repeat(64),
                body_text: 'B',
                body_hash: 'b'.repeat(64),
                category: 'tax',
                created_at_tick: i,
            });
        }
        expect((await memCapCheck.listBills()).length).toBe(500);

        let activeGovStore: InMemoryGovBillStore | MySqlGovBillStore = new InMemoryGovBillStore(GRID);
        let activeAudit = new AuditChain();
        let tick = 100;

        const app = Fastify({ logger: false });
        app.addHook('onRequest', async (req) => {
            req.didContext = { did: GOV_SESSION_ISSUER_DID, tier: 'government' };
        });
        const services: Partial<GridServices> = {
            gridName: GRID,
            currentTick: () => tick,
            govStore: new Proxy({} as InMemoryGovBillStore, {
                get: (_t, prop) => Reflect.get(activeGovStore, prop, activeGovStore),
            }),
            audit: new Proxy({} as AuditChain, {
                get: (_t, prop) => Reflect.get(activeAudit, prop, activeAudit),
            }),
        };
        await registerGovRoutes(app, services as GridServices);
        await app.ready();

        const PROP_1 = '11111111-1111-4111-8111-111111111111';
        const PROP_2 = '22222222-2222-4222-8222-222222222222';

        try {
            await fc.assert(
                fc.asyncProperty(
                    fc.boolean(),                    // MySqlGovBillStore vs InMemoryGovBillStore
                    fc.integer({ min: 2, max: 5 }),  // concurrent enact burst on Bill 1
                    fc.boolean(),                    // Bill 2 supersedes Law 1
                    fc.integer({ min: 2, max: 5 }),  // concurrent enact burst on Bill 2
                    fc.integer({ min: 2, max: 5 }),  // concurrent repeal burst
                    async (useMysql, enactBurst1, supersedeFirst, enactBurst2, repealBurst) => {
                        activeGovStore = useMysql ? makeMySqlGovFake().store : new InMemoryGovBillStore(GRID);
                        activeAudit = new AuditChain();
                        tick = 100;

                        const b1 = randomUUID();
                        const b2 = randomUUID();
                        for (const [bid, pid] of [[b1, PROP_1], [b2, PROP_2]] as const) {
                            await activeGovStore.insertBill({
                                bill_id: bid,
                                author_civic_did: 'did:civic:noesis:author',
                                title: 'Act',
                                title_hash: 'a'.repeat(64),
                                body_text: 'Clause',
                                body_hash: 'b'.repeat(64),
                                category: 'tax',
                                created_at_tick: tick++,
                            });
                            await activeGovStore.setBillStatus(bid, 'in_session');
                            await activeGovStore.setBillProposalId(bid, pid);
                        }

                        // 1. Concurrent enact burst on Bill 1 -> exactly ONE 201 and ONE gov.law_enacted
                        const resBurst1 = await Promise.all(
                            Array.from({ length: enactBurst1 }, () =>
                                app.inject({
                                    method: 'POST',
                                    url: '/api/v1/gov/law/enact',
                                    payload: { bill_id: b1 },
                                }),
                            ),
                        );
                        const ok1 = resBurst1.filter((r) => r.statusCode === 201);
                        expect(ok1).toHaveLength(1);
                        for (const r of resBurst1) {
                            if (r.statusCode !== 201) expect([409, 422]).toContain(r.statusCode);
                        }
                        const law1Id = ok1[0]!.json<{ law_id: string }>().law_id;
                        expect(activeAudit.query({ eventType: 'gov.law_enacted' })).toHaveLength(1);

                        // 2. Concurrent enact burst on Bill 2 (optionally superseding Law 1)
                        tick += 5;
                        const resBurst2 = await Promise.all(
                            Array.from({ length: enactBurst2 }, () =>
                                app.inject({
                                    method: 'POST',
                                    url: '/api/v1/gov/law/enact',
                                    payload: supersedeFirst
                                        ? { bill_id: b2, supersedes_law_id: law1Id }
                                        : { bill_id: b2 },
                                }),
                            ),
                        );
                        const ok2 = resBurst2.filter((r) => r.statusCode === 201);
                        expect(ok2).toHaveLength(1);
                        const law2Id = ok2[0]!.json<{ law_id: string }>().law_id;
                        expect(activeAudit.query({ eventType: 'gov.law_enacted' })).toHaveLength(2);

                        const law1Row = await activeGovStore.getLaw(law1Id);
                        if (supersedeFirst) {
                            // Law 1 was atomically transitioned to 'repealed' on supersession!
                            expect(law1Row?.status).toBe('repealed');
                            expect(law1Row?.repealing_bill_id).toBe(b2);
                            expect(law1Row?.repealed_at_tick).toBe(tick);
                            const activeLaws = await activeGovStore.getActiveLaws();
                            expect(activeLaws.map((l) => l.law_id)).toEqual([law2Id]);

                            // Attempting to repeal already-superseded Law 1 -> 422 law_not_active, 0 repeal audit events
                            const repSupRes = await app.inject({
                                method: 'POST',
                                url: `/api/v1/gov/law/${law1Id}/repeal`,
                                payload: { repealing_bill_id: b2 },
                            });
                            expect(repSupRes.statusCode).toBe(422);
                            expect(repSupRes.json().error).toBe('law_not_active');
                            expect(activeAudit.query({ eventType: 'gov.law_repealed' })).toHaveLength(0);
                        } else {
                            expect(law1Row?.status).toBe('active');
                        }

                        // 3. Concurrent repeal burst on active Law 2 -> at most ONE 200 and ONE gov.law_repealed
                        tick += 5;
                        const repBurstRes = await Promise.all(
                            Array.from({ length: repealBurst }, () =>
                                app.inject({
                                    method: 'POST',
                                    url: `/api/v1/gov/law/${law2Id}/repeal`,
                                    payload: { repealing_bill_id: b2 },
                                }),
                            ),
                        );
                        const repOk = repBurstRes.filter((r) => r.statusCode === 200);
                        expect(repOk).toHaveLength(1);
                        for (const r of repBurstRes) {
                            if (r.statusCode !== 200) expect(r.statusCode).toBe(422);
                        }
                        expect(activeAudit.query({ eventType: 'gov.law_repealed' })).toHaveLength(1);
                    },
                ),
                PBT_OPTS,
            );
        } finally {
            await app.close();
        }
    }, 120000);
});
