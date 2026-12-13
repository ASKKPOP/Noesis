/**
 * P-MOBILITY-01..06 — Constitutional Type Mobility statechart & D-V3-28 B→A
 * irreversibility verification (Phase 51 TYPE-B-06).
 *
 * Correctness-critical (Class A):
 *   - >= 1,000 stateful store + audit sequences per seed
 *   - >= 1,000 Fastify HTTP route authorization & lifecycle cases per seed
 *   - Verified across 10 seeds (Rule 0.4 / V-5)
 *
 * Exercises the REAL:
 *   - MobilityStore (grid/src/mobility/mobility-store.ts)
 *   - NousSponsorStore (grid/src/economy/nous-sponsor-store.ts)
 *   - registerMobilityRoutes (grid/src/api/routes/mobility.ts)
 *   - AuditChain (grid/src/audit/chain.ts)
 */
import { createHash } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import { AuditChain } from '../../src/audit/chain.js';
import { MobilityStore } from '../../src/mobility/mobility-store.js';
import { NousSponsorStore } from '../../src/economy/nous-sponsor-store.js';
import { ADOPTION_WINDOW_TICKS, autoTypeBCivicDid } from '../../src/mobility/types.js';
import { registerMobilityRoutes } from '../../src/api/routes/mobility.js';
import { COOKIE_NAME, startSession } from '../../src/api/portal/auth.js';
import type { GridServices } from '../../src/api/server.js';
import type { DIDContext } from '../../src/api/preHandlers/types.js';

const SEED = Number(process.env.FC_SEED ?? 20261213);
const SEQ_RUNS = Number(process.env.FC_SEQ_RUNS ?? 1_000);
const ROUTE_RUNS = Number(process.env.FC_ROUTE_RUNS ?? 1_000);

console.log(`[P-MOBILITY-01..06] seed=${SEED} seqRuns=${SEQ_RUNS} routeRuns=${ROUTE_RUNS}`);

const sha256Hex = (s: string): string => createHash('sha256').update(s).digest('hex');
const HEX64_RE = /^[0-9a-f]{64}$/;

const GRID = 'genesis';
const NOUS_DID = 'did:noesis:nous:sophia';
const HUMANS = [
    'did:noesis:human:alice',
    'did:noesis:human:bob',
    'did:noesis:human:carol',
] as const;

interface StoredMobilityRow {
    grid_name: string;
    nous_did: string;
    status: 'adoption_pending' | 'adopted' | 'converted';
    abandoned_by_human_did: string;
    adopted_by_human_did: string | null;
    abandoned_tick: number;
    window_end_tick: number;
    resolved_tick: number | null;
}

interface StoredSponsorRow {
    grid_name: string;
    human_did: string;
    nous_did: string;
    created_at: number;
}

interface DbSnapshot {
    mobility: Map<string, StoredMobilityRow>;
    sponsors: Map<string, StoredSponsorRow>;
}

/** Faithful transactional in-memory SQL interpreter for mobility_records + nous_sponsors. */
function makeInMemoryMobilityPool() {
    let mobility = new Map<string, StoredMobilityRow>();
    let sponsors = new Map<string, StoredSponsorRow>();

    const mobKey = (g: string, n: string): string => `${g}\0${n}`;
    const sponKey = (g: string, h: string, n: string): string => `${g}\0${h}\0${n}`;

    const cloneState = (): DbSnapshot => ({
        mobility: new Map([...mobility.entries()].map(([k, v]) => [k, { ...v }])),
        sponsors: new Map([...sponsors.entries()].map(([k, v]) => [k, { ...v }])),
    });

    const runQuery = async (sql: string, params: unknown[] = []): Promise<[RowDataPacket[], unknown]> => {
        const norm = sql.replace(/\s+/g, ' ').trim();

        // mobility_records SELECT
        if (norm.startsWith('SELECT nous_did, status, abandoned_by_human_did, window_end_tick FROM mobility_records')) {
            const [g, n] = params as [string, string];
            const row = mobility.get(mobKey(g, n));
            return [row ? [{
                nous_did: row.nous_did,
                status: row.status,
                abandoned_by_human_did: row.abandoned_by_human_did,
                window_end_tick: row.window_end_tick,
            } as RowDataPacket] : [], {}];
        }

        // mobility_records INSERT ... ON DUPLICATE KEY UPDATE
        if (norm.startsWith('INSERT INTO mobility_records')) {
            const [g, n, op, tick, windowEnd] = params as [string, string, string, number, number];
            const key = mobKey(g, n);
            const existing = mobility.get(key);
            if (!existing) {
                mobility.set(key, {
                    grid_name: g,
                    nous_did: n,
                    status: 'adoption_pending',
                    abandoned_by_human_did: op,
                    adopted_by_human_did: null,
                    abandoned_tick: tick,
                    window_end_tick: windowEnd,
                    resolved_tick: null,
                });
            } else {
                const guardedSql = norm.includes("IF(status = 'converted'");
                if (!(guardedSql && existing.status === 'converted')) {
                    mobility.set(key, {
                        grid_name: g,
                        nous_did: n,
                        status: 'adoption_pending',
                        abandoned_by_human_did: op,
                        adopted_by_human_did: null,
                        abandoned_tick: tick,
                        window_end_tick: windowEnd,
                        resolved_tick: null,
                    });
                }
            }
            return [[], {}];
        }

        // mobility_records UPDATE status = 'adopted'
        if (norm.startsWith("UPDATE mobility_records SET status = 'adopted'")) {
            const [adopter, tick, g, n] = params as [string, number, string, string];
            const row = mobility.get(mobKey(g, n));
            if (row && (!norm.includes("status = 'adoption_pending'") || row.status === 'adoption_pending')) {
                row.status = 'adopted';
                row.adopted_by_human_did = adopter;
                row.resolved_tick = tick;
                return [{ affectedRows: 1 } as unknown as RowDataPacket[], {}];
            }
            return [{ affectedRows: 0 } as unknown as RowDataPacket[], {}];
        }

        // mobility_records UPDATE status = 'converted'
        if (norm.startsWith("UPDATE mobility_records SET status = 'converted'")) {
            const [tick, g, n] = params as [number, string, string];
            const row = mobility.get(mobKey(g, n));
            if (row && (!norm.includes("status = 'adoption_pending'") || row.status === 'adoption_pending')) {
                row.status = 'converted';
                row.resolved_tick = tick;
                return [{ affectedRows: 1 } as unknown as RowDataPacket[], {}];
            }
            return [{ affectedRows: 0 } as unknown as RowDataPacket[], {}];
        }

        // nous_sponsors INSERT
        if (norm.startsWith('INSERT INTO nous_sponsors')) {
            const [g, h, n, tick] = params as [string, string, string, number];
            const key = sponKey(g, h, n);
            const existing = sponsors.get(key);
            if (!existing || norm.includes('created_at = VALUES(created_at)')) {
                sponsors.set(key, { grid_name: g, human_did: h, nous_did: n, created_at: tick });
            }
            return [[], {}];
        }

        // nous_sponsors DELETE by (grid, human, nous)
        if (norm.startsWith('DELETE FROM nous_sponsors WHERE grid_name = ? AND human_did = ? AND nous_did = ?')) {
            const [g, h, n] = params as [string, string, string];
            sponsors.delete(sponKey(g, h, n));
            return [[], {}];
        }

        // nous_sponsors DELETE by (grid, nous)
        if (norm.startsWith('DELETE FROM nous_sponsors WHERE grid_name = ? AND nous_did = ?')) {
            const [g, n] = params as [string, string];
            for (const [k, v] of sponsors.entries()) {
                if (v.grid_name === g && v.nous_did === n) sponsors.delete(k);
            }
            return [[], {}];
        }

        // nous_sponsors SELECT 1 (owns)
        if (norm.startsWith('SELECT 1 FROM nous_sponsors WHERE grid_name = ? AND human_did = ? AND nous_did = ?')) {
            const [g, h, n] = params as [string, string, string];
            const hit = sponsors.has(sponKey(g, h, n));
            return [hit ? [{ '1': 1 } as RowDataPacket] : [], {}];
        }

        // nous_sponsors SELECT human_did (sponsorOf)
        if (norm.startsWith('SELECT human_did FROM nous_sponsors WHERE grid_name = ? AND nous_did = ?')) {
            const [g, n] = params as [string, string];
            const found = [...sponsors.values()].find((r) => r.grid_name === g && r.nous_did === n);
            return [found ? [{ human_did: found.human_did } as RowDataPacket] : [], {}];
        }

        // nous_sponsors SELECT nous_did (sponsorsOf)
        if (norm.startsWith('SELECT nous_did FROM nous_sponsors WHERE grid_name = ? AND human_did = ?')) {
            const [g, h] = params as [string, string];
            const found = [...sponsors.values()]
                .filter((r) => r.grid_name === g && r.human_did === h)
                .map((r) => ({ nous_did: r.nous_did } as RowDataPacket));
            return [found, {}];
        }

        // type_b_registry / nous_registrations / brain_tokens guard reads + brain_tokens operator_did updates
        if (norm.includes('FROM type_b_registry') || norm.includes('FROM nous_registrations') || norm.includes('FROM brain_tokens')) {
            return [[], {}];
        }
        if (norm.startsWith('UPDATE brain_tokens SET operator_did')) {
            return [{ affectedRows: 0 } as unknown as RowDataPacket[], {}];
        }

        throw new Error(`Unexpected SQL in mobility test pool: ${norm}`);
    };

    const getConnection = async (): Promise<PoolConnection> => {
        let txSnapshot: DbSnapshot | null = null;
        const conn = {
            query: runQuery,
            beginTransaction: async () => { txSnapshot = cloneState(); },
            commit: async () => { txSnapshot = null; },
            rollback: async () => {
                if (txSnapshot) {
                    mobility = txSnapshot.mobility;
                    sponsors = txSnapshot.sponsors;
                    txSnapshot = null;
                }
            },
            release: () => undefined,
        };
        return conn as unknown as PoolConnection;
    };

    const pool = { query: runQuery, getConnection } as unknown as Pool;
    return {
        pool,
        mobility: () => mobility,
        sponsors: () => sponsors,
        sponsorListFor: (g: string, n: string): StoredSponsorRow[] =>
            [...sponsors.values()].filter((r) => r.grid_name === g && r.nous_did === n),
    };
}

type StoreCmd =
    | { kind: 'advance'; delta: number }
    | { kind: 'abandon'; operatorIdx: number; windowLen: number }
    | { kind: 'adopt'; adopterIdx: number }
    | { kind: 'convert' };

const storeCmdArb: fc.Arbitrary<StoreCmd> = fc.oneof(
    fc.record({ kind: fc.constant('advance' as const), delta: fc.integer({ min: 0, max: 10 }) }),
    fc.record({
        kind: fc.constant('abandon' as const),
        operatorIdx: fc.integer({ min: 0, max: HUMANS.length - 1 }),
        windowLen: fc.integer({ min: 1, max: 5 }),
    }),
    fc.record({ kind: fc.constant('adopt' as const), adopterIdx: fc.integer({ min: 0, max: HUMANS.length - 1 }) }),
    fc.constant({ kind: 'convert' as const }),
);

function assertAuditPrivacyAndIntegrity(audit: AuditChain): void {
    const allEvents = audit.query({});
    for (const ev of allEvents) {
        const serialized = JSON.stringify(ev.payload);
        expect(serialized).not.toContain(NOUS_DID);
        for (const h of HUMANS) {
            expect(serialized).not.toContain(h);
        }
        const payload = ev.payload as Record<string, unknown>;
        for (const [k, v] of Object.entries(payload)) {
            if (k.endsWith('_did_hash')) {
                expect(typeof v).toBe('string');
                expect(HEX64_RE.test(v as string)).toBe(true);
            }
        }
    }
}

describe('P-MOBILITY-01..06 — D-V3-28 Type Mobility Triple Verification', () => {
    it('regression: pins the exact D-V3-28 post-conversion abandon() attack on store and HTTP routes', async () => {
        const db = makeInMemoryMobilityPool();
        const audit = new AuditChain();
        const sponsorStore = new NousSponsorStore(db.pool);
        const mobilityStore = new MobilityStore(db.pool, audit);

        let nowTick = 10;
        const owner = HUMANS[0];
        const adopter = HUMANS[1];

        // 1. Type A Nous starts owned by owner.
        await sponsorStore.claim(GRID, owner, NOUS_DID, nowTick);
        expect(await sponsorStore.owns(GRID, owner, NOUS_DID)).toBe(true);

        // 2. Owner abandons -> adoption_pending.
        const ab1 = await mobilityStore.abandon({
            gridName: GRID, nousDid: NOUS_DID, operatorDid: owner, windowEndTick: nowTick + 5, tick: nowTick,
        });
        expect(ab1).toEqual({ ok: true });

        // 3. Window expires -> convertToTypeB succeeds & atomically deletes nous_sponsors.
        nowTick = 20;
        const autoDid = await mobilityStore.convertToTypeB({ gridName: GRID, nousDid: NOUS_DID, tick: nowTick });
        expect(autoDid).toBe(autoTypeBCivicDid(NOUS_DID, sha256Hex(NOUS_DID).slice(0, 16)));
        expect(await sponsorStore.owns(GRID, owner, NOUS_DID)).toBe(false);
        expect(await sponsorStore.sponsorOf(GRID, NOUS_DID)).toBeNull();
        expect(db.sponsorListFor(GRID, NOUS_DID)).toHaveLength(0);

        // 4. ATTACK: abandoning operator calls MobilityStore.abandon() directly after conversion.
        const attackAbandon = await mobilityStore.abandon({
            gridName: GRID, nousDid: NOUS_DID, operatorDid: owner, windowEndTick: nowTick + ADOPTION_WINDOW_TICKS, tick: nowTick,
        });
        expect(attackAbandon).toEqual({ ok: false, reason: 'forbidden_in_v3.0' });
        expect((await mobilityStore.getRecord(GRID, NOUS_DID))?.status).toBe('converted');
        expect(audit.query({ eventType: 'mobility.operator_abandoned' })).toHaveLength(1);

        // 5. Follow-up adopt() is also refused with forbidden_in_v3.0 (D-V3-28).
        const attackAdopt = await mobilityStore.adopt({
            gridName: GRID, nousDid: NOUS_DID, adopterDid: adopter, tick: nowTick,
        });
        expect(attackAdopt).toEqual({ ok: false, reason: 'forbidden_in_v3.0' });
        expect((await mobilityStore.getRecord(GRID, NOUS_DID))?.status).toBe('converted');
        expect(db.sponsorListFor(GRID, NOUS_DID)).toHaveLength(0);

        // 6. HTTP route check: POST /api/v1/mobility/abandon is refused with 403 not_your_nous
        //    (sponsor row was severed on conversion) and POST /adopt returns 403 forbidden_in_v3.0.
        const app = Fastify({ logger: false });
        await app.register(cookie);
        const services = { gridName: GRID, currentTick: () => nowTick, pool: db.pool, audit } as unknown as GridServices;
        registerMobilityRoutes(app, services);

        const ownerCookie = await startSession({ did: owner, eth_address: '0x1', grid_name: GRID }, 3600);
        const adopterCookie = await startSession({ did: adopter, eth_address: '0x2', grid_name: GRID }, 3600);

        const httpAbandon = await app.inject({
            method: 'POST', url: '/api/v1/mobility/abandon',
            cookies: { [COOKIE_NAME]: ownerCookie }, payload: { nous_did: NOUS_DID },
        });
        expect(httpAbandon.statusCode).toBe(403);
        expect(httpAbandon.json().error).toBe('not_your_nous');

        const httpAdopt = await app.inject({
            method: 'POST', url: `/api/v1/mobility/adopt/${NOUS_DID}`,
            cookies: { [COOKIE_NAME]: adopterCookie },
        });
        expect(httpAdopt.statusCode).toBe(403);
        expect(httpAdopt.json().error).toBe('forbidden_in_v3.0');
        await app.close();

        assertAuditPrivacyAndIntegrity(audit);
    });

    it('P-MOBILITY-01, P-MOBILITY-02, P-MOBILITY-03, P-MOBILITY-04, P-MOBILITY-06: stateful MobilityStore + AuditChain invariants', async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.integer({ min: 0, max: HUMANS.length - 1 }),
                fc.array(storeCmdArb, { minLength: 1, maxLength: 20 }),
                async (initialOwnerIdx, cmds) => {
                    const db = makeInMemoryMobilityPool();
                    const audit = new AuditChain();
                    const sponsorStore = new NousSponsorStore(db.pool);
                    const mobilityStore = new MobilityStore(db.pool, audit);

                    let tick = 1;
                    let currentOwner: string | null = HUMANS[initialOwnerIdx];
                    let everConverted = false;
                    let expectedAdoptAttempts = 0;
                    let expectedAdoptSuccesses = 0;
                    let expectedAbandonEvents = 0;

                    await sponsorStore.claim(GRID, currentOwner, NOUS_DID, tick);

                    for (const cmd of cmds) {
                        const beforeRec = await mobilityStore.getRecord(GRID, NOUS_DID);

                        if (cmd.kind === 'advance') {
                            tick += cmd.delta;
                        } else if (cmd.kind === 'abandon') {
                            const operator = HUMANS[cmd.operatorIdx];
                            // Only current owner is authorized in Type A, EXCEPT we also deliberately
                            // test direct store abandon attempts after conversion (D-V3-28 defense-in-depth).
                            const callerIsOwner = await sponsorStore.owns(GRID, operator, NOUS_DID);
                            if (callerIsOwner || beforeRec?.status === 'converted') {
                                const res = await mobilityStore.abandon({
                                    gridName: GRID,
                                    nousDid: NOUS_DID,
                                    operatorDid: operator,
                                    windowEndTick: tick + cmd.windowLen,
                                    tick,
                                });
                                if (beforeRec?.status === 'converted') {
                                    // P-MOBILITY-01: post-conversion abandon MUST be refused.
                                    expect(res).toEqual({ ok: false, reason: 'forbidden_in_v3.0' });
                                } else {
                                    expect(res).toEqual({ ok: true });
                                    expectedAbandonEvents += 1;
                                }
                            }
                        } else if (cmd.kind === 'adopt') {
                            const adopter = HUMANS[cmd.adopterIdx];
                            const res = await mobilityStore.adopt({
                                gridName: GRID,
                                nousDid: NOUS_DID,
                                adopterDid: adopter,
                                tick,
                            });
                            expectedAdoptAttempts += 1;

                            if (beforeRec?.status === 'converted') {
                                // P-MOBILITY-01: B->A forbidden.
                                expect(res).toEqual({ ok: false, reason: 'forbidden_in_v3.0' });
                            } else if (!beforeRec || beforeRec.status !== 'adoption_pending') {
                                expect(res).toEqual({ ok: false, reason: 'not_adoptable' });
                            } else if (tick > beforeRec.window_end_tick) {
                                // P-MOBILITY-03: past window -> window_expired.
                                expect(res).toEqual({ ok: false, reason: 'window_expired' });
                            } else {
                                // P-MOBILITY-03 & P-MOBILITY-04: within window -> ownership transferred.
                                expect(res).toEqual({ ok: true });
                                expectedAdoptSuccesses += 1;
                                currentOwner = adopter;
                            }
                        } else if (cmd.kind === 'convert') {
                            const issued = await mobilityStore.convertToTypeB({
                                gridName: GRID,
                                nousDid: NOUS_DID,
                                tick,
                            });
                            if (beforeRec && beforeRec.status === 'adoption_pending' && tick > beforeRec.window_end_tick) {
                                // P-MOBILITY-02 & P-MOBILITY-03: expired pending -> converted + sponsor severed.
                                expect(issued).toBe(autoTypeBCivicDid(NOUS_DID, sha256Hex(NOUS_DID).slice(0, 16)));
                                everConverted = true;
                                currentOwner = null;
                            } else {
                                expect(issued).toBeNull();
                            }
                        }

                        // Step invariants across P-MOBILITY-01..06:
                        const afterRec = await mobilityStore.getRecord(GRID, NOUS_DID);
                        const activeSponsors = db.sponsorListFor(GRID, NOUS_DID);

                        // P-MOBILITY-01: converted is absorbing.
                        if (everConverted) {
                            expect(afterRec?.status).toBe('converted');
                        }
                        // P-MOBILITY-02 & P-MOBILITY-04: sponsor count = 0 iff converted, else 1 (= currentOwner).
                        if (afterRec?.status === 'converted') {
                            expect(activeSponsors).toHaveLength(0);
                            expect(await sponsorStore.sponsorOf(GRID, NOUS_DID)).toBeNull();
                        } else {
                            expect(activeSponsors).toHaveLength(1);
                            expect(activeSponsors[0].human_did).toBe(currentOwner);
                        }

                        // P-MOBILITY-06: audit counts exact.
                        expect(audit.query({ eventType: 'mobility.adoption_attempted' })).toHaveLength(expectedAdoptAttempts);
                        expect(audit.query({ eventType: 'mobility.adoption_succeeded' })).toHaveLength(expectedAdoptSuccesses);
                        expect(audit.query({ eventType: 'mobility.operator_abandoned' })).toHaveLength(expectedAbandonEvents);
                        const convEvs = audit.query({ eventType: 'mobility.converted_to_type_b' });
                        const dormEvs = audit.query({ eventType: 'mobility.dormancy_entered' });
                        expect(convEvs).toHaveLength(everConverted ? 1 : 0);
                        expect(dormEvs).toHaveLength(everConverted ? 1 : 0);
                    }

                    assertAuditPrivacyAndIntegrity(audit);
                },
            ),
            { seed: SEED, numRuns: SEQ_RUNS },
        );
    });

    it('P-MOBILITY-05, P-MOBILITY-01, P-MOBILITY-03: HTTP route authorization & status-code contract', async () => {
        const db = makeInMemoryMobilityPool();
        const audit = new AuditChain();
        let nowTick = 10;
        let currentDidCtx: DIDContext | undefined;

        const app = Fastify({ logger: false });
        await app.register(cookie);
        app.addHook('onRequest', async (req) => { req.didContext = currentDidCtx; });
        const services = { gridName: GRID, currentTick: () => nowTick, pool: db.pool, audit } as unknown as GridServices;
        registerMobilityRoutes(app, services);

        const cookies: Record<string, string> = {};
        for (const h of HUMANS) {
            cookies[h] = await startSession({ did: h, eth_address: '0xabc', grid_name: GRID }, 3600);
        }

        try {
            await fc.assert(
                fc.asyncProperty(
                    fc.constantFrom('none', 'adoption_pending', 'adopted', 'converted'),
                    fc.constantFrom('abandon', 'adopt', 'convert'),
                    fc.constantFrom('anonymous', 'owner', 'other_human', 'civic_member', 'government'),
                    fc.boolean(), // expired window?
                    async (initialStatus, endpoint, actor, expired) => {
                        db.mobility().clear();
                        db.sponsors().clear();
                        nowTick = expired ? 100 : 10;
                        const windowEnd = 50;
                        const owner = HUMANS[0];
                        const other = HUMANS[1];

                        if (initialStatus !== 'converted') {
                            await new NousSponsorStore(db.pool).claim(GRID, owner, NOUS_DID, 1);
                        }
                        if (initialStatus !== 'none') {
                            db.mobility().set(`${GRID}\0${NOUS_DID}`, {
                                grid_name: GRID,
                                nous_did: NOUS_DID,
                                status: initialStatus,
                                abandoned_by_human_did: owner,
                                adopted_by_human_did: initialStatus === 'adopted' ? owner : null,
                                abandoned_tick: 1,
                                window_end_tick: windowEnd,
                                resolved_tick: initialStatus === 'adoption_pending' ? null : 5,
                            });
                        }

                        currentDidCtx = actor === 'government'
                            ? { did: 'did:gov:noesis:session', tier: 'government' }
                            : actor === 'civic_member'
                                ? { did: 'did:civic:noesis:alice', tier: 'civic_member' }
                                : undefined;

                        const reqCookies = actor === 'owner'
                            ? { [COOKIE_NAME]: cookies[owner] }
                            : actor === 'other_human'
                                ? { [COOKIE_NAME]: cookies[other] }
                                : undefined;

                        if (endpoint === 'abandon') {
                            const res = await app.inject({
                                method: 'POST',
                                url: '/api/v1/mobility/abandon',
                                cookies: reqCookies,
                                payload: { nous_did: NOUS_DID },
                            });
                            if (!reqCookies) {
                                expect(res.statusCode).toBe(401);
                            } else if (actor !== 'owner' || initialStatus === 'converted') {
                                expect(res.statusCode).toBe(403);
                            } else {
                                expect(res.statusCode).toBe(201);
                                expect(res.json().status).toBe('adoption_pending');
                            }
                        } else if (endpoint === 'adopt') {
                            const res = await app.inject({
                                method: 'POST',
                                url: `/api/v1/mobility/adopt/${NOUS_DID}`,
                                cookies: reqCookies,
                            });
                            if (!reqCookies) {
                                expect(res.statusCode).toBe(401);
                            } else if (initialStatus === 'converted') {
                                expect(res.statusCode).toBe(403);
                                expect(res.json().error).toBe('forbidden_in_v3.0');
                            } else if (initialStatus !== 'adoption_pending') {
                                expect(res.statusCode).toBe(409);
                                expect(res.json().error).toBe('not_adoptable');
                            } else if (expired) {
                                expect(res.statusCode).toBe(410);
                                expect(res.json().error).toBe('window_expired');
                            } else {
                                expect(res.statusCode).toBe(201);
                                expect(res.json().status).toBe('adopted');
                            }
                        } else {
                            const res = await app.inject({
                                method: 'POST',
                                url: `/api/v1/mobility/${NOUS_DID}/convert`,
                                cookies: reqCookies,
                            });
                            if (actor !== 'government') {
                                expect(res.statusCode).toBe(403);
                                expect(res.json().error).toBe('government_required');
                            } else if (initialStatus === 'adoption_pending' && expired) {
                                expect(res.statusCode).toBe(201);
                                expect(res.json().status).toBe('converted');
                                expect(db.sponsorListFor(GRID, NOUS_DID)).toHaveLength(0);
                            } else {
                                expect(res.statusCode).toBe(409);
                                expect(res.json().error).toBe('not_convertible');
                            }
                        }
                    },
                ),
                { seed: SEED, numRuns: ROUTE_RUNS },
            );
        } finally {
            await app.close();
        }
    });
});
