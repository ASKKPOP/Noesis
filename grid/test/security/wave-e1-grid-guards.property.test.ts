/**
 * Wave-E1 Grid Ownership, Mobility, PQ Border, MySQL JSON, Parcel Shop & P2P Security Guards:
 *   - P-BRAINCLAIM-01: claimBrainWithinQuota & POST /api/v1/operator/me/brains Type B & sponsor/registrant hijack guard
 *   - P-BRAINCLAIM-02: NousSponsorStore.claim & POST /api/v1/portal/nous/:nousId/claim Type B, registrant & split-brain guard
 *   - P-MOBILITY-07: MobilityStore.adopt & convertToTypeB FOR UPDATE + status = 'adoption_pending' atomic concurrency guard
 *   - P-MOBILITY-08: MobilityStore.adopt & convertToTypeB atomic brain_tokens.operator_did transfer & ex-operator revocation
 *   - P-BORDERPQ-01: Border verifyBrainSig & admitNonCitizenBrain D-PQC-06 ML-DSA-44 no-downgrade & D-SEC-13 lockout
 *   - P-MYSQLJSON-01: Pre-parsed MySQL JSON column normalization in operator-brain-store & operator-settings-store
 *   - P-SHOPBIND-01: ParcelRegistry.bindShop & POST /bind-shop cross-Nous hijack & missing-shop partial-mutation guard
 *   - P-SHOPBIND-02: POST /bind-shop & /unbind-shop persistBoundShop persistence across Grid restarts
 *   - P-P2PSIG-01: Bounded SdpInboxStore FIFO per-recipient/global caps & encrypted_blob <= 65,536 size cap
 *   - P-P2PSIG-02: Bounded open P2P signal session tracking & participant-verified at-most-once p2p.connection_closed
 */

import { sign as cryptoSign } from 'node:crypto';
import { describe, it, expect, vi } from 'vitest';
import fc from 'fast-check';
import Fastify from 'fastify';
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { AuditChain } from '../../src/audit/chain.js';
import { COOKIE_NAME, startSession } from '../../src/api/portal/auth.js';
import { buildServer, type GridServices } from '../../src/api/server.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { SpatialMap } from '../../src/space/map.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { NousRegistry } from '../../src/registry/registry.js';
import type { DIDContext } from '../../src/api/preHandlers/types.js';
import '../../src/api/preHandlers/types.js';
import { claimBrainWithinQuota, findByOperator } from '../../src/operator/data/operator-brain-store.js';
import { getSettings, type OperatorSettings } from '../../src/operator/data/operator-settings-store.js';
import {
    NousAlreadyClaimedError,
    NousClaimForbiddenError,
    NousSponsorStore,
} from '../../src/economy/nous-sponsor-store.js';
import { MobilityStore } from '../../src/mobility/mobility-store.js';
import { createImmigration } from '../../src/immigration/service.js';
import { challengeMessage } from '../../src/immigration/challenge.js';
import { registerImmigrationRoutes } from '../../src/api/routes/immigration.js';
import { registerBrainTokenRoutes } from '../../src/api/routes/brain-token.js';
import { kidOf } from '../../src/crypto/suite.js';
import { ParcelRegistry } from '../../src/civic/parcel-registry.js';
import type { ParcelStore } from '../../src/civic/parcel-store.js';
import { ShopRegistry } from '../../src/economy/shop-registry.js';
import { registerCivicParcelRoutes } from '../../src/api/routes/civic-parcels.js';
import { SdpInboxStore } from '../../src/p2p/sdp-inbox-store.js';
import { P2PPeerStore } from '../../src/p2p/p2p-peer-store.js';
import { MAX_SDP_BLOB_CHARS, registerP2pRoutes } from '../../src/api/routes/p2p.js';
import { edKey, pqKey, brainJwt, memoryBrainStore } from '../helpers/brain-pq.js';
import { FakeStanding } from '../immigration/helpers.js';

const SEED = Number(process.env.FC_SEED ?? 20261213);
const NUM_RUNS = Number(process.env.FC_RUNS ?? 1_000);
console.log(`[Wave-E1 PBT] seed=${SEED} numRuns=${NUM_RUNS}`);

const GRID = 'genesis';
const HUMANS = [
    'did:noesis:human:alice',
    'did:noesis:human:bob',
    'did:noesis:human:carol',
] as const;
const NOUS_A = 'did:noesis:nous:wave-e1-alpha';

// ── Shared InnoDB FOR UPDATE lock-aware multi-table pool ──────────────────────

interface MultiTableState {
    brains: Map<string, { operator_did: string | null; revoked: number; expires_at: number }>;
    sponsors: Map<string, { human_did: string; created_at: number }>;
    typeB: Map<string, { status: string }>;
    mobility: Map<string, {
        status: 'adoption_pending' | 'adopted' | 'converted';
        abandoned_by_human_did: string;
        adopted_by_human_did: string | null;
        abandoned_tick: number;
        window_end_tick: number;
        resolved_tick: number | null;
    }>;
    registrations: Map<string, { nous_type: 'A' | 'B'; registrant_did: string; status: string }>;
}

function cloneMultiState(s: MultiTableState): MultiTableState {
    return {
        brains: new Map([...s.brains.entries()].map(([k, v]) => [k, { ...v }])),
        sponsors: new Map([...s.sponsors.entries()].map(([k, v]) => [k, { ...v }])),
        typeB: new Map([...s.typeB.entries()].map(([k, v]) => [k, { ...v }])),
        mobility: new Map([...s.mobility.entries()].map(([k, v]) => [k, { ...v }])),
        registrations: new Map([...s.registrations.entries()].map(([k, v]) => [k, { ...v }])),
    };
}

function createLockingWaveE1Pool() {
    let committed: MultiTableState = {
        brains: new Map(),
        sponsors: new Map(),
        typeB: new Map(),
        mobility: new Map(),
        registrations: new Map(),
    };

    // Global tx lock modeling InnoDB row-level FOR UPDATE serialization
    let txChain: Promise<void> = Promise.resolve();
    async function acquireTxMutex(): Promise<() => void> {
        const prev = txChain;
        let release!: () => void;
        txChain = new Promise<void>((resolve) => { release = resolve; });
        await prev;
        return release;
    }

    const k = (g: string, d: string): string => `${g}\0${d}`;

    const execOn = async (
        st: MultiTableState,
        sql: string,
        params: unknown[] = [],
    ): Promise<[unknown, unknown]> => {
        await Promise.resolve();
        const norm = sql.replace(/\s+/g, ' ').trim();
        const nowS = Math.floor(Date.now() / 1000);

        if (/^SELECT brain_process_limit FROM operator_quota_overrides/i.test(norm)) {
            return [[{ brain_process_limit: 5 } as RowDataPacket], {}];
        }
        if (/^SELECT brain_did FROM brain_tokens/i.test(norm)) {
            const [g, op] = [String(params[0]), String(params[1])];
            const out: RowDataPacket[] = [];
            for (const [key, row] of st.brains.entries()) {
                if (key.startsWith(`${g}\0`) && row.operator_did === op && row.revoked === 0 && row.expires_at > nowS) {
                    out.push({ brain_did: key.slice(g.length + 1) } as RowDataPacket);
                }
            }
            return [out, {}];
        }
        if (/^SELECT operator_did FROM brain_tokens/i.test(norm)) {
            const row = st.brains.get(k(String(params[0]), String(params[1])));
            return [row ? [{ operator_did: row.operator_did } as RowDataPacket] : [], {}];
        }
        if (/^UPDATE brain_tokens SET operator_did = NULL/i.test(norm)) {
            const row = st.brains.get(k(String(params[0]), String(params[1])));
            if (!row) return [{ affectedRows: 0 } as ResultSetHeader, {}];
            row.operator_did = null;
            return [{ affectedRows: 1 } as ResultSetHeader, {}];
        }
        if (/^UPDATE brain_tokens SET operator_did = \?/i.test(norm)) {
            const [op, g, d] = [String(params[0]), String(params[1]), String(params[2])];
            const row = st.brains.get(k(g, d));
            const requireNull = /operator_did IS NULL/i.test(norm);
            if (!row || (requireNull && row.operator_did !== null)) {
                return [{ affectedRows: 0 } as ResultSetHeader, {}];
            }
            row.operator_did = op;
            return [{ affectedRows: 1 } as ResultSetHeader, {}];
        }
        if (/FROM type_b_registry/i.test(norm)) {
            const row = st.typeB.get(k(String(params[0]), String(params[1])));
            const hit = row && row.status !== 'rejected';
            return [hit ? [{ '1': 1 } as RowDataPacket] : [], {}];
        }
        if (/^SELECT .* FROM mobility_records/i.test(norm)) {
            const row = st.mobility.get(k(String(params[0]), String(params[1])));
            if (!row) return [[], {}];
            return [[{
                nous_did: String(params[1]),
                status: row.status,
                abandoned_by_human_did: row.abandoned_by_human_did,
                window_end_tick: row.window_end_tick,
            } as RowDataPacket], {}];
        }
        if (/^INSERT INTO mobility_records/i.test(norm)) {
            const [g, n, op, tick, winEnd] = [
                String(params[0]), String(params[1]), String(params[2]), Number(params[3]), Number(params[4]),
            ];
            const key = k(g, n);
            const cur = st.mobility.get(key);
            if (!cur || cur.status !== 'converted') {
                st.mobility.set(key, {
                    status: 'adoption_pending',
                    abandoned_by_human_did: op,
                    adopted_by_human_did: null,
                    abandoned_tick: tick,
                    window_end_tick: winEnd,
                    resolved_tick: null,
                });
            }
            return [{ affectedRows: 1 } as ResultSetHeader, {}];
        }
        if (/^UPDATE mobility_records SET status = 'adopted'/i.test(norm)) {
            const [adopter, tick, g, n] = [String(params[0]), Number(params[1]), String(params[2]), String(params[3])];
            const row = st.mobility.get(k(g, n));
            if (!row || row.status !== 'adoption_pending') {
                return [{ affectedRows: 0 } as ResultSetHeader, {}];
            }
            row.status = 'adopted';
            row.adopted_by_human_did = adopter;
            row.resolved_tick = tick;
            return [{ affectedRows: 1 } as ResultSetHeader, {}];
        }
        if (/^UPDATE mobility_records SET status = 'converted'/i.test(norm)) {
            const [tick, g, n] = [Number(params[0]), String(params[1]), String(params[2])];
            const row = st.mobility.get(k(g, n));
            if (!row || row.status !== 'adoption_pending') {
                return [{ affectedRows: 0 } as ResultSetHeader, {}];
            }
            row.status = 'converted';
            row.resolved_tick = tick;
            return [{ affectedRows: 1 } as ResultSetHeader, {}];
        }
        if (/FROM nous_registrations/i.test(norm)) {
            const row = st.registrations.get(k(String(params[0]), String(params[1])));
            if (!row || row.status === 'rejected') return [[], {}];
            return [[{ nous_type: row.nous_type, registrant_did: row.registrant_did } as RowDataPacket], {}];
        }
        if (/^SELECT human_did FROM nous_sponsors/i.test(norm)) {
            const row = st.sponsors.get(k(String(params[0]), String(params[1])));
            return [row ? [{ human_did: row.human_did } as RowDataPacket] : [], {}];
        }
        if (/^SELECT 1 FROM nous_sponsors/i.test(norm)) {
            const row = st.sponsors.get(k(String(params[0]), String(params[2])));
            return [row && row.human_did === String(params[1]) ? [{ '1': 1 } as RowDataPacket] : [], {}];
        }
        if (/^INSERT INTO nous_sponsors/i.test(norm)) {
            const [g, h, n, tick] = [String(params[0]), String(params[1]), String(params[2]), Number(params[3])];
            const key = k(g, n);
            if (st.sponsors.has(key) && !/ON DUPLICATE KEY UPDATE/i.test(norm)) {
                throw Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY', errno: 1062 });
            }
            const prev = st.sponsors.get(key);
            const nextHuman = /human_did = VALUES\(human_did\)/i.test(norm) || !prev ? h : prev.human_did;
            st.sponsors.set(key, { human_did: nextHuman, created_at: tick });
            return [{ affectedRows: 1 } as ResultSetHeader, {}];
        }
        if (/^DELETE FROM nous_sponsors WHERE grid_name = \? AND nous_did = \?/i.test(norm)) {
            const existed = st.sponsors.delete(k(String(params[0]), String(params[1])));
            return [{ affectedRows: existed ? 1 : 0 } as ResultSetHeader, {}];
        }
        if (/^DELETE FROM nous_sponsors WHERE grid_name = \? AND human_did = \? AND nous_did = \?/i.test(norm)) {
            const key = k(String(params[0]), String(params[2]));
            const cur = st.sponsors.get(key);
            if (cur && cur.human_did === String(params[1])) {
                st.sponsors.delete(key);
                return [{ affectedRows: 1 } as ResultSetHeader, {}];
            }
            return [{ affectedRows: 0 } as ResultSetHeader, {}];
        }
        throw new Error(`Unhandled SQL in Wave-E1 pool: ${norm}`);
    };

    const pool = {
        query: (sql: string, params?: unknown[]) => execOn(committed, sql, params),
        async getConnection(): Promise<PoolConnection> {
            let releaseMutex: (() => void) | null = null;
            let working: MultiTableState | null = null;
            const unlock = () => {
                if (releaseMutex) {
                    const r = releaseMutex;
                    releaseMutex = null;
                    r();
                }
            };
            const conn = {
                async beginTransaction() {
                    releaseMutex = await acquireTxMutex();
                    working = cloneMultiState(committed);
                },
                async commit() {
                    if (working) committed = working;
                    working = null;
                    unlock();
                },
                async rollback() {
                    working = null;
                    unlock();
                },
                release() {
                    working = null;
                    unlock();
                },
                query: (sql: string, params?: unknown[]) => execOn(working ?? committed, sql, params),
            };
            return conn as unknown as PoolConnection;
        },
    } as unknown as Pool;

    return { pool, state: () => committed, key: k };
}

// ── 1. P-BRAINCLAIM-01 & P-BRAINCLAIM-02 ─────────────────────────────────────

describe('P-BRAINCLAIM-01 & P-BRAINCLAIM-02: Brain & Sponsor claim Type B / registrant hijack guards', () => {
    it('HTTP regression: /operator/me/brains and /portal/nous/:nousId/claim reject Type B & other-registrant hijacks with 403/409', async () => {
        const db = createLockingWaveE1Pool();
        const future = Math.floor(Date.now() / 1000) + 7200;
        const nousTypeB = 'did:noesis:nous:ceremony-b1';
        const nousRegA = 'did:noesis:nous:reg-alice';

        db.state().brains.set(db.key(GRID, nousTypeB), { operator_did: null, revoked: 0, expires_at: future });
        db.state().brains.set(db.key(GRID, nousRegA), { operator_did: null, revoked: 0, expires_at: future });
        db.state().typeB.set(db.key(GRID, nousTypeB), { status: 'issued' });
        db.state().registrations.set(db.key(GRID, nousRegA), {
            nous_type: 'A',
            registrant_did: HUMANS[0],
            status: 'approved',
        });

        const app = buildServer({
            clock: new WorldClock({ tickRateMs: 100_000 }),
            space: new SpatialMap(),
            logos: new LogosEngine(),
            audit: new AuditChain(),
            gridName: GRID,
            registry: new NousRegistry(),
            pool: db.pool,
            currentTick: () => 10,
        });
        await app.ready();

        const aliceCookie = await startSession({ did: HUMANS[0], eth_address: '0x1', grid_name: GRID }, 3600);
        const bobCookie = await startSession({ did: HUMANS[1], eth_address: '0x2', grid_name: GRID }, 3600);

        // Type B Nous cannot be claimed on either endpoint
        const r1 = await app.inject({
            method: 'POST',
            url: '/api/v1/operator/me/brains',
            cookies: { [COOKIE_NAME]: aliceCookie },
            payload: { brain_did: nousTypeB },
        });
        expect(r1.statusCode).toBe(403);
        expect(r1.json().error).toBe('type_b_forbidden');

        const r2 = await app.inject({
            method: 'POST',
            url: `/api/v1/portal/nous/${nousTypeB}/claim`,
            cookies: { [COOKIE_NAME]: aliceCookie },
        });
        expect(r2.statusCode).toBe(403);
        expect(r2.json().error).toBe('type_b_forbidden');

        // Bob cannot hijack Alice's registered Nous on either endpoint
        const r3 = await app.inject({
            method: 'POST',
            url: '/api/v1/operator/me/brains',
            cookies: { [COOKIE_NAME]: bobCookie },
            payload: { brain_did: nousRegA },
        });
        expect(r3.statusCode).toBe(403);
        expect(r3.json().error).toBe('not_brain_sponsor');

        const r4 = await app.inject({
            method: 'POST',
            url: `/api/v1/portal/nous/${nousRegA}/claim`,
            cookies: { [COOKIE_NAME]: bobCookie },
        });
        expect(r4.statusCode).toBe(403);
        expect(r4.json().error).toBe('registrant_mismatch');

        // Legitimate registrant Alice succeeds on both
        const r5 = await app.inject({
            method: 'POST',
            url: `/api/v1/portal/nous/${nousRegA}/claim`,
            cookies: { [COOKIE_NAME]: aliceCookie },
        });
        expect(r5.statusCode).toBe(200);

        const r6 = await app.inject({
            method: 'POST',
            url: '/api/v1/operator/me/brains',
            cookies: { [COOKIE_NAME]: aliceCookie },
            payload: { brain_did: nousRegA },
        });
        expect(r6.statusCode).toBe(200);

        await app.close();
    });

    it('P-BRAINCLAIM-01..02: 1,000 generated stateful claim sequences never allow Type B ownership, registrant hijack, or split-brain', async () => {
        const future = Math.floor(Date.now() / 1000) + 7200;
        type SetupKind = 'plain' | 'type_b_reg' | 'converted_mob' | 'reg_type_b' | 'reg_human_0' | 'reg_human_1';
        type Action = { kind: 'claim_brain' | 'claim_sponsor'; actorIdx: number };

        await fc.assert(
            fc.asyncProperty(
                fc.constantFrom<SetupKind>('plain', 'type_b_reg', 'converted_mob', 'reg_type_b', 'reg_human_0', 'reg_human_1'),
                fc.array(
                    fc.record({
                        kind: fc.constantFrom<'claim_brain' | 'claim_sponsor'>('claim_brain', 'claim_sponsor'),
                        actorIdx: fc.integer({ min: 0, max: HUMANS.length - 1 }),
                    }),
                    { minLength: 1, maxLength: 8 },
                ),
                async (setup, actions: Action[]) => {
                    const db = createLockingWaveE1Pool();
                    const sponsorStore = new NousSponsorStore(db.pool);
                    const slot = db.key(GRID, NOUS_A);
                    db.state().brains.set(slot, { operator_did: null, revoked: 0, expires_at: future });

                    const isTypeB = setup === 'type_b_reg' || setup === 'converted_mob' || setup === 'reg_type_b';
                    const expectedRegistrant = setup === 'reg_human_0' ? HUMANS[0] : setup === 'reg_human_1' ? HUMANS[1] : null;

                    if (setup === 'type_b_reg') {
                        db.state().typeB.set(slot, { status: 'pending_review' });
                    } else if (setup === 'converted_mob') {
                        db.state().mobility.set(slot, {
                            status: 'converted',
                            abandoned_by_human_did: HUMANS[0],
                            adopted_by_human_did: null,
                            abandoned_tick: 1,
                            window_end_tick: 2,
                            resolved_tick: 3,
                        });
                    } else if (setup === 'reg_type_b') {
                        db.state().registrations.set(slot, {
                            nous_type: 'B',
                            registrant_did: HUMANS[0],
                            status: 'polis_pending',
                        });
                    } else if (expectedRegistrant !== null) {
                        db.state().registrations.set(slot, {
                            nous_type: 'A',
                            registrant_did: expectedRegistrant,
                            status: 'requested',
                        });
                    }

                    for (const act of actions) {
                        const caller = HUMANS[act.actorIdx]!;
                        if (act.kind === 'claim_brain') {
                            const res = await claimBrainWithinQuota(db.pool, GRID, caller, NOUS_A, 5);
                            if (isTypeB && db.state().brains.get(slot)?.operator_did === null) {
                                expect(res).toEqual({ ok: false, reason: 'type_b_forbidden' });
                            }
                            if (expectedRegistrant && caller !== expectedRegistrant && db.state().brains.get(slot)?.operator_did === null) {
                                expect(res).toEqual({ ok: false, reason: 'not_brain_sponsor' });
                            }
                        } else {
                            try {
                                await sponsorStore.claim(GRID, caller, NOUS_A, 10);
                                expect(isTypeB).toBe(false);
                                if (expectedRegistrant) expect(caller).toBe(expectedRegistrant);
                            } catch (err) {
                                expect(
                                    err instanceof NousClaimForbiddenError || err instanceof NousAlreadyClaimedError,
                                ).toBe(true);
                            }
                        }

                        const brainOp = db.state().brains.get(slot)!.operator_did;
                        const sponsorOp = db.state().sponsors.get(slot)?.human_did ?? null;
                        if (isTypeB) {
                            expect(brainOp).toBeNull();
                            expect(sponsorOp).toBeNull();
                        }
                        if (expectedRegistrant) {
                            if (brainOp !== null) expect(brainOp).toBe(expectedRegistrant);
                            if (sponsorOp !== null) expect(sponsorOp).toBe(expectedRegistrant);
                        }
                        if (brainOp !== null && sponsorOp !== null) {
                            expect(brainOp).toBe(sponsorOp);
                        }
                    }
                },
            ),
            { seed: SEED, numRuns: NUM_RUNS },
        );
    });
});

// ── 2. P-MOBILITY-07 & P-MOBILITY-08 ─────────────────────────────────────────

describe('P-MOBILITY-07 & P-MOBILITY-08: Mobility FOR UPDATE atomicity & brain_tokens.operator_did revocation', () => {
    it('regression: convertToTypeB clears brain_tokens.operator_did so ex-operator Brain loses /operator/me/brain-settings access', async () => {
        const db = createLockingWaveE1Pool();
        const audit = new AuditChain();
        const future = Math.floor(Date.now() / 1000) + 7200;
        const slot = db.key(GRID, NOUS_A);

        db.state().brains.set(slot, { operator_did: HUMANS[0], revoked: 0, expires_at: future });
        db.state().sponsors.set(slot, { human_did: HUMANS[0], created_at: 1 });

        const mobility = new MobilityStore(db.pool, audit);
        await mobility.abandon({ gridName: GRID, nousDid: NOUS_A, operatorDid: HUMANS[0], windowEndTick: 5, tick: 1 });
        const autoDid = await mobility.convertToTypeB({ gridName: GRID, nousDid: NOUS_A, tick: 10 });
        expect(autoDid).toMatch(/^did:noesis:nous:auto:/);
        expect(db.state().brains.get(slot)!.operator_did).toBeNull();
        expect(db.state().sponsors.get(slot)).toBeUndefined();

        // Ex-operator Brain JWT calling /api/v1/operator/me/brain-settings is now refused (403 brain_not_claimed)
        const ed = edKey();
        const bts = memoryBrainStore();
        await bts.insert({
            brainDid: NOUS_A,
            publicKeyJwk: ed.jwk,
            issuedAt: future - 7200,
            expiresAt: future,
            revoked: false,
            operatorDid: db.state().brains.get(slot)!.operator_did,
        });
        const app = buildServer({
            clock: new WorldClock({ tickRateMs: 100_000 }),
            space: new SpatialMap(),
            logos: new LogosEngine(),
            audit: new AuditChain(),
            gridName: GRID,
            registry: new NousRegistry(),
            pool: db.pool,
            brainTokenStore: bts,
        });
        await app.ready();

        const tok = await brainJwt(ed, {
            iss: NOUS_A,
            sub: 'did:civic:noesis:converted',
            iat: Math.floor(Date.now() / 1000),
            exp: future,
        });
        const res = await app.inject({
            method: 'GET',
            url: '/api/v1/operator/me/brain-settings',
            headers: { authorization: `Bearer ${tok}` },
        });
        expect(res.statusCode).toBe(403);
        expect(res.json().error).toBe('brain_not_claimed');
        await app.close();
    });

    it('P-MOBILITY-07..08: 1,000 concurrent adopt/convert races permit at most one winner and synchronize brain_tokens.operator_did', async () => {
        const future = Math.floor(Date.now() / 1000) + 7200;

        await fc.assert(
            fc.asyncProperty(
                fc.integer({ min: 1, max: 20 }),
                fc.integer({ min: 1, max: 30 }),
                fc.array(
                    fc.oneof(
                        fc.record({ kind: fc.constant<'adopt'>('adopt'), adopterIdx: fc.integer({ min: 0, max: 2 }) }),
                        fc.constant({ kind: 'convert' as const }),
                    ),
                    { minLength: 2, maxLength: 6 },
                ),
                async (windowEnd, tick, contenders) => {
                    const db = createLockingWaveE1Pool();
                    const audit = new AuditChain();
                    const slot = db.key(GRID, NOUS_A);

                    db.state().brains.set(slot, { operator_did: HUMANS[0], revoked: 0, expires_at: future });
                    db.state().sponsors.set(slot, { human_did: HUMANS[0], created_at: 0 });
                    const store = new MobilityStore(db.pool, audit);
                    await store.abandon({
                        gridName: GRID,
                        nousDid: NOUS_A,
                        operatorDid: HUMANS[0],
                        windowEndTick: windowEnd,
                        tick: 0,
                    });

                    const outcomes = await Promise.all(
                        contenders.map(async (c) => {
                            if (c.kind === 'adopt') {
                                const adopter = HUMANS[c.adopterIdx]!;
                                const r = await store.adopt({ gridName: GRID, nousDid: NOUS_A, adopterDid: adopter, tick });
                                return { kind: 'adopt' as const, adopter, ok: r.ok };
                            }
                            const did = await store.convertToTypeB({ gridName: GRID, nousDid: NOUS_A, tick });
                            return { kind: 'convert' as const, adopter: null, ok: did !== null };
                        }),
                    );

                    const winners = outcomes.filter((o) => o.ok);
                    expect(winners.length).toBeLessThanOrEqual(1);

                    const brainOp = db.state().brains.get(slot)!.operator_did;
                    const sponsorOp = db.state().sponsors.get(slot)?.human_did ?? null;
                    const mobRow = db.state().mobility.get(slot)!;

                    if (winners.length === 1) {
                        const win = winners[0]!;
                        if (win.kind === 'adopt') {
                            expect(tick).toBeLessThanOrEqual(windowEnd);
                            expect(mobRow.status).toBe('adopted');
                            expect(sponsorOp).toBe(win.adopter);
                            expect(brainOp).toBe(win.adopter);
                            expect(audit.query({ eventType: 'mobility.adoption_succeeded' })).toHaveLength(1);
                            expect(audit.query({ eventType: 'mobility.converted_to_type_b' })).toHaveLength(0);
                        } else {
                            expect(tick).toBeGreaterThan(windowEnd);
                            expect(mobRow.status).toBe('converted');
                            expect(sponsorOp).toBeNull();
                            expect(brainOp).toBeNull();
                            expect(audit.query({ eventType: 'mobility.converted_to_type_b' })).toHaveLength(1);
                            expect(audit.query({ eventType: 'mobility.adoption_succeeded' })).toHaveLength(0);
                        }
                    } else {
                        expect(mobRow.status).toBe('adoption_pending');
                        expect(sponsorOp).toBe(HUMANS[0]);
                        expect(brainOp).toBe(HUMANS[0]);
                    }
                },
            ),
            { seed: SEED, numRuns: NUM_RUNS },
        );
    });
});

// ── 3. P-BORDERPQ-01 ─────────────────────────────────────────────────────────

describe('P-BORDERPQ-01: Border verifyBrainSig & admitNonCitizenBrain D-PQC-06 & D-SEC-13 guards', () => {
    it('P-BORDERPQ-01: 1,000 generated border admission attempts enforce D-SEC-13 lockout and D-PQC-06 ML-DSA-44 no-downgrade on both routes', async () => {
        const ed = edKey();
        const pq = pqKey(Buffer.alloc(32, 0x42));
        const otherPq = pqKey(Buffer.alloc(32, 0x99));
        const pinnedKid = await kidOf(pq.jwk);
        const nowMs = 1_800_000_000_000;
        const nowS = Math.floor(nowMs / 1000);

        // Build once, reset per-case state cleanly for fast 1,000-case throughput
        const bts = memoryBrainStore();
        const standing = new FakeStanding();
        standing.set(NOUS_A, {});
        const audit = new AuditChain();
        const immigration = createImmigration({
            gridName: GRID,
            audit,
            tick: () => 1,
            now: () => nowMs,
            standing,
            brainTokenStore: bts,
            mode: 'enforce',
        });
        const civicStore = { get: async () => null, getByExistenceDid: async () => null };
        const app = Fastify({ logger: false });
        const services = {
            gridName: GRID,
            audit,
            immigration,
            brainTokenStore: bts,
            civicDidStore: civicStore,
        } as unknown as GridServices;
        registerImmigrationRoutes(app, services);
        await registerBrainTokenRoutes(app, services);
        await app.ready();

        let seq = 0;
        try {
            await fc.assert(
                fc.asyncProperty(
                    fc.constantFrom<'classical' | 'pinned' | 'pq_bound'>('classical', 'pinned', 'pq_bound'),
                    fc.constantFrom<'ed' | 'pq' | 'wrong_pq'>('ed', 'pq', 'wrong_pq'),
                    fc.constantFrom<'challenge_admit' | 'register_admit'>('challenge_admit', 'register_admit'),
                    async (keyState, sigKind, pathKind) => {
                        seq += 1;
                        bts.rows.set(NOUS_A, {
                            brainDid: NOUS_A,
                            publicKeyJwk: ed.jwk,
                            pqPublicKeyJwk: keyState === 'pq_bound' ? pq.jwk : null,
                            pqRebindKid: keyState === 'pinned' ? pinnedKid : null,
                            issuedAt: nowS - 10,
                            expiresAt: nowS + 86400,
                            revoked: false,
                            operatorDid: null,
                        });

                        const shouldAdmit =
                            (keyState === 'classical' && sigKind === 'ed')
                            || (keyState === 'pq_bound' && sigKind === 'pq');

                        if (pathKind === 'challenge_admit') {
                            const ch = await app.inject({
                                method: 'POST',
                                url: '/api/v1/immigration/challenge',
                                payload: { existence_did: NOUS_A },
                            });
                            expect(ch.statusCode).toBe(200);
                            const nonce = ch.json().nonce as string;
                            const msg = challengeMessage(GRID, NOUS_A, nonce);
                            const signer = sigKind === 'ed' ? ed : sigKind === 'pq' ? pq : otherPq;
                            const sig = cryptoSign(null, msg, signer.priv).toString('base64url');
                            const res = await app.inject({
                                method: 'POST',
                                url: '/api/v1/immigration/admit',
                                payload: { existence_did: NOUS_A, proof: { kind: 'brain_sig', nonce, sig } },
                            });
                            expect(res.statusCode === 200).toBe(shouldAdmit);
                        } else {
                            // Unique expires_at per case so signatures never hit ReplayGuard across cases
                            const canonical = {
                                brain_did: NOUS_A,
                                civic_did: 'did:civic:noesis:foreign-1',
                                public_key_jwk: ed.jwk,
                                issued_at: nowS,
                                expires_at: nowS + 3600 + seq,
                            };
                            const msg = Buffer.from(JSON.stringify(canonical), 'utf8');
                            const signer = sigKind === 'ed' ? ed : sigKind === 'pq' ? pq : otherPq;
                            const sig = cryptoSign(null, msg, signer.priv).toString('base64url');
                            const res = await app.inject({
                                method: 'POST',
                                url: '/api/v1/brain/token/register',
                                payload: { ...canonical, signature: sig },
                            });
                            expect(res.statusCode === 200).toBe(shouldAdmit);
                            if (keyState === 'pinned') {
                                expect(res.statusCode).toBe(403);
                                expect(res.json().error).toBe('pq_key_required');
                            }
                        }
                    },
                ),
                { seed: SEED, numRuns: NUM_RUNS },
            );
        } finally {
            await app.close();
        }
    });
});

// ── 4. P-MYSQLJSON-01 ────────────────────────────────────────────────────────

describe('P-MYSQLJSON-01: Pre-parsed MySQL JSON column normalization', () => {
    it('P-MYSQLJSON-01: 1,000 generated JWK & OperatorSettings rows normalize identically for string vs pre-parsed object', async () => {
        const modelArb = fc.stringMatching(/^[a-z0-9:_-]{3,20}$/);
        const settingsArb: fc.Arbitrary<OperatorSettings> = fc.record({
            local_ai: fc.record({
                small_model: modelArb,
                primary_model: modelArb,
                large_model: modelArb,
                temperature: fc.double({ min: 0, max: 2, noNaN: true }),
                max_tokens: fc.integer({ min: 64, max: 16384 }),
                _version: fc.constant(2 as const),
            }),
            _version: fc.constant(2 as const),
        });
        const jwkArb = fc.record({
            kty: fc.constant('OKP'),
            crv: fc.constant('Ed25519'),
            x: fc.stringMatching(/^[A-Za-z0-9_-]{16,44}$/),
        });

        await fc.assert(
            fc.asyncProperty(settingsArb, jwkArb, async (settings, jwk) => {
                const poolStr = {
                    execute: async () => [[{ settings: JSON.stringify(settings) }], []],
                    query: async () => [[{
                        brain_did: NOUS_A,
                        public_key_jwk: JSON.stringify(jwk),
                        issued_at: 100,
                        expires_at: 200,
                        revoked: 0,
                        operator_did: HUMANS[0],
                    }], []],
                } as unknown as Pool;

                const poolObj = {
                    execute: async () => [[{ settings: structuredClone(settings) }], []],
                    query: async () => [[{
                        brain_did: NOUS_A,
                        public_key_jwk: structuredClone(jwk),
                        issued_at: 100,
                        expires_at: 200,
                        revoked: 0,
                        operator_did: HUMANS[0],
                    }], []],
                } as unknown as Pool;

                const sFromStr = await getSettings(poolStr, GRID, HUMANS[0]);
                const sFromObj = await getSettings(poolObj, GRID, HUMANS[0]);
                expect(sFromObj).toEqual(sFromStr);
                expect(sFromObj).toEqual(settings);

                const bFromStr = await findByOperator(poolStr, GRID, HUMANS[0]);
                const bFromObj = await findByOperator(poolObj, GRID, HUMANS[0]);
                expect(bFromObj).toEqual(bFromStr);
                expect(bFromObj[0]!.publicKeyJwk).toEqual(jwk);
            }),
            { seed: SEED, numRuns: NUM_RUNS },
        );
    });
});

// ── 5. P-SHOPBIND-01 & P-SHOPBIND-02 ─────────────────────────────────────────

describe('P-SHOPBIND-01 & P-SHOPBIND-02: Shop ownership verification & persistBoundShop persistence', () => {
    it('P-SHOPBIND-01..02: 1,000 generated bind/unbind/restart sequences block cross-Nous hijack & 500s and persist bound_shop_id', async () => {
        const ALICE = 'did:civic:noesis:alice';
        const BOB = 'did:civic:noesis:bob';
        const PARCEL_A = 'genesis:shopping:0001';

        type ShopCmd =
            | { kind: 'register_alice' }
            | { kind: 'register_bob' }
            | { kind: 'bind'; caller: string; shopId: string }
            | { kind: 'unbind'; caller: string }
            | { kind: 'restart' };

        const cmdArb: fc.Arbitrary<ShopCmd> = fc.oneof(
            fc.constant({ kind: 'register_alice' as const }),
            fc.constant({ kind: 'register_bob' as const }),
            fc.record({
                kind: fc.constant<'bind'>('bind'),
                caller: fc.constantFrom(ALICE, BOB),
                shopId: fc.constantFrom(ALICE, BOB, 'did:civic:noesis:missing'),
            }),
            fc.record({
                kind: fc.constant<'unbind'>('unbind'),
                caller: fc.constantFrom(ALICE, BOB),
            }),
            fc.constant({ kind: 'restart' as const }),
        );

        let activeCtx: DIDContext = { did: ALICE, tier: 'civic_member' };
        let currentRegistry = new ParcelRegistry(GRID);
        let currentShops = new ShopRegistry();
        const persistedBoundShop = new Map<string, string | null>();
        const persistBoundShopSpy = vi.fn(async (parcelId: string, shopId: string | null) => {
            persistedBoundShop.set(parcelId, shopId);
        });
        const fakeStore = {
            persistBoundShop: persistBoundShopSpy,
            persistBuild: vi.fn(async () => undefined),
        } as unknown as ParcelStore;

        const nousRegistry = new NousRegistry();
        const app = Fastify({ logger: false });
        app.addHook('onRequest', async (req) => { req.didContext = activeCtx; });
        const services = {
            audit: new AuditChain(),
            gridName: GRID,
            registry: nousRegistry,
            currentTick: () => 5,
            get shops() { return currentShops; },
            get parcels() { return { registry: currentRegistry, store: fakeStore }; },
        } as unknown as GridServices;
        registerCivicParcelRoutes(app, services);
        await app.ready();

        try {
            await fc.assert(
                fc.asyncProperty(fc.array(cmdArb, { minLength: 1, maxLength: 10 }), async (cmds) => {
                    currentRegistry = new ParcelRegistry(GRID);
                    currentShops = new ShopRegistry();
                    currentRegistry.attachShopRegistry(currentShops);
                    currentRegistry.seedZone({ zoneId: 'shopping', count: 2, priceWei: 100, ring: 2 });
                    currentRegistry.purchase(PARCEL_A, ALICE, 1_000);
                    currentRegistry.build(PARCEL_A, ALICE, { name: 'Alice Shop', type: 'shop', visibility: 'open' }, 1);
                    persistedBoundShop.set(PARCEL_A, null);

                    let aliceShopRegistered = false;
                    let bobShopRegistered = false;
                    let expectedBound: string | null = null;

                    for (const cmd of cmds) {
                        if (cmd.kind === 'register_alice') {
                            if (!aliceShopRegistered) {
                                currentShops.register({ ownerDid: ALICE, name: 'Alice', listings: [] });
                                aliceShopRegistered = true;
                            }
                        } else if (cmd.kind === 'register_bob') {
                            if (!bobShopRegistered) {
                                currentShops.register({ ownerDid: BOB, name: 'Bob', listings: [] });
                                bobShopRegistered = true;
                            }
                        } else if (cmd.kind === 'bind') {
                            activeCtx = { did: cmd.caller, tier: 'civic_member' };
                            const res = await app.inject({
                                method: 'POST',
                                url: `/api/v1/civic/parcels/${PARCEL_A}/bind-shop`,
                                payload: { shop_id: cmd.shopId },
                            });
                            expect(res.statusCode).not.toBe(500);
                            if (cmd.caller !== ALICE) {
                                expect(res.statusCode).toBe(403);
                                expect(res.json().error).toBe('not_owner');
                            } else if (
                                (cmd.shopId === ALICE && !aliceShopRegistered)
                                || (cmd.shopId === BOB && !bobShopRegistered)
                                || cmd.shopId === 'did:civic:noesis:missing'
                            ) {
                                expect(res.statusCode).toBe(404);
                                expect(res.json().error).toBe('shop_not_found');
                            } else if (cmd.shopId !== ALICE) {
                                expect(res.statusCode).toBe(403);
                                expect(res.json().error).toBe('not_shop_owner');
                            } else {
                                expect(res.statusCode).toBe(200);
                                expectedBound = ALICE;
                            }
                        } else if (cmd.kind === 'unbind') {
                            activeCtx = { did: cmd.caller, tier: 'civic_member' };
                            const res = await app.inject({
                                method: 'POST',
                                url: `/api/v1/civic/parcels/${PARCEL_A}/unbind-shop`,
                            });
                            expect(res.statusCode).not.toBe(500);
                            if (cmd.caller !== ALICE) {
                                expect(res.statusCode).toBe(403);
                            } else {
                                expect(res.statusCode).toBe(200);
                                expectedBound = null;
                            }
                        } else {
                            // Simulate Grid restart hydrating ParcelRegistry from DB bound_shop_id
                            const hydrated = currentRegistry.get(PARCEL_A)!;
                            hydrated.structure!.boundShopId = persistedBoundShop.get(PARCEL_A) ?? undefined;
                            const fresh = new ParcelRegistry(GRID);
                            fresh.attachShopRegistry(currentShops);
                            fresh.upsert(hydrated);
                            currentRegistry = fresh;
                        }

                        // Step invariants: no partial mutation, no Bob hijack, DB === memory
                        const liveBound = currentRegistry.get(PARCEL_A)!.structure!.boundShopId ?? null;
                        expect(liveBound).toBe(expectedBound);
                        expect(persistedBoundShop.get(PARCEL_A) ?? null).toBe(expectedBound);
                        expect(currentShops.getByOwner(BOB)?.parcel_id).toBeUndefined();
                    }
                }),
                { seed: SEED, numRuns: NUM_RUNS },
            );
        } finally {
            await app.close();
        }
    });
});

// ── 6. P-P2PSIG-01 & P-P2PSIG-02 ─────────────────────────────────────────────

describe('P-P2PSIG-01 & P-P2PSIG-02: Bounded SDP inbox, blob cap & participant-verified close', () => {
    const ALICE_CIVIC = 'did:civic:noesis:alice';
    const BOB_CIVIC = 'did:civic:noesis:bob';
    const MALLORY_CIVIC = 'did:civic:noesis:mallory';

    it('HTTP regression: rejects >65,536 char blob with 413, blocks unknown (404) & third-party (403) close, and prevents replay close', async () => {
        let callerDid = ALICE_CIVIC;
        let tick = 50;
        const audit = new AuditChain();
        const sdpInboxStore = new SdpInboxStore();
        const app = Fastify({ logger: false });
        app.addHook('onRequest', async (req) => {
            req.didContext = { did: callerDid, tier: 'civic_member' };
        });
        await registerP2pRoutes(app, {
            audit,
            gridName: 'Genesis',
            currentTick: () => tick++,
            p2pService: {
                peerStore: new P2PPeerStore(),
                sdpInboxStore,
                turnSharedSecret: 'secret',
            },
        } as unknown as GridServices);
        await app.ready();

        // 1. Oversize blob (> 65,536 chars) -> 413 encrypted_blob_too_large
        const oversize = 'A'.repeat(MAX_SDP_BLOB_CHARS + 4);
        const rOver = await app.inject({
            method: 'POST',
            url: `/api/v1/p2p/signal/${BOB_CIVIC}`,
            payload: { encrypted_blob: oversize },
        });
        expect(rOver.statusCode).toBe(413);
        expect(rOver.json().error).toBe('encrypted_blob_too_large');
        expect(sdpInboxStore.totalSize).toBe(0);

        // 2. Exact cap (65,536 valid base64 chars) -> 200
        const atCap = 'A'.repeat(MAX_SDP_BLOB_CHARS);
        const rOpen = await app.inject({
            method: 'POST',
            url: `/api/v1/p2p/signal/${BOB_CIVIC}`,
            payload: { encrypted_blob: atCap },
        });
        expect(rOpen.statusCode).toBe(200);
        const connId = rOpen.json().connection_id as string;

        // 3. Forged / unknown UUID close -> 404, 0 close events
        const rUnknown = await app.inject({
            method: 'POST',
            url: `/api/v1/p2p/signal/${BOB_CIVIC}`,
            payload: {
                event: 'close',
                connection_id: '00000000-0000-4000-8000-000000000099',
                close_reason: 'completed',
            },
        });
        expect(rUnknown.statusCode).toBe(404);
        expect(audit.query({ eventType: 'p2p.connection_closed' })).toHaveLength(0);

        // 4. Third-party Mallory attempting to close Alice<->Bob's connection -> 403, 0 close events
        callerDid = MALLORY_CIVIC;
        const rMallory = await app.inject({
            method: 'POST',
            url: `/api/v1/p2p/signal/${BOB_CIVIC}`,
            payload: { event: 'close', connection_id: connId, close_reason: 'error' },
        });
        expect(rMallory.statusCode).toBe(403);
        expect(rMallory.json().error).toBe('not_connection_participant');
        expect(audit.query({ eventType: 'p2p.connection_closed' })).toHaveLength(0);

        // 5. Recipient participant Bob closes -> 200, 1 close event
        callerDid = BOB_CIVIC;
        const rBobClose = await app.inject({
            method: 'POST',
            url: `/api/v1/p2p/signal/${ALICE_CIVIC}`,
            payload: { event: 'close', connection_id: connId, close_reason: 'completed' },
        });
        expect(rBobClose.statusCode).toBe(200);
        expect(audit.query({ eventType: 'p2p.connection_closed' })).toHaveLength(1);

        // 6. Replay close on already-closed connectionId -> 404, still 1 close event
        const rReplay = await app.inject({
            method: 'POST',
            url: `/api/v1/p2p/signal/${ALICE_CIVIC}`,
            payload: { event: 'close', connection_id: connId, close_reason: 'completed' },
        });
        expect(rReplay.statusCode).toBe(404);
        expect(audit.query({ eventType: 'p2p.connection_closed' })).toHaveLength(1);

        await app.close();
    });

    it('P-P2PSIG-01: 1,000 generated push/drain/cleanup sequences strictly respect per-recipient FIFO cap and global total cap', () => {
        const RECIPIENTS = ['did:civic:noesis:r1', 'did:civic:noesis:r2', 'did:civic:noesis:r3', 'did:civic:noesis:r4'] as const;
        const PER_CAP = 4;
        const TOTAL_CAP = 10;

        fc.assert(
            fc.property(
                fc.array(
                    fc.oneof(
                        fc.record({
                            kind: fc.constant<'push'>('push'),
                            recIdx: fc.integer({ min: 0, max: RECIPIENTS.length - 1 }),
                            expired: fc.boolean(),
                        }),
                        fc.record({
                            kind: fc.constant<'drain'>('drain'),
                            recIdx: fc.integer({ min: 0, max: RECIPIENTS.length - 1 }),
                        }),
                        fc.constant({ kind: 'cleanup' as const }),
                    ),
                    { minLength: 1, maxLength: 30 },
                ),
                (ops) => {
                    const store = new SdpInboxStore({ maxPerRecipient: PER_CAP, maxTotalEntries: TOTAL_CAP });
                    const now = Date.now();
                    let seq = 0;

                    for (const op of ops) {
                        if (op.kind === 'push') {
                            seq += 1;
                            const to = RECIPIENTS[op.recIdx]!;
                            store.push(to, {
                                connectionId: `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`,
                                fromDid: ALICE_CIVIC,
                                encryptedBlob: `msg-${seq}`,
                                expiresAt: op.expired ? now - 10 : now + 60_000,
                            });
                        } else if (op.kind === 'drain') {
                            const drained = store.drain(RECIPIENTS[op.recIdx]!);
                            expect(drained.length).toBeLessThanOrEqual(PER_CAP);
                            for (let i = 1; i < drained.length; i++) {
                                const prevId = Number(drained[i - 1]!.encryptedBlob.slice(4));
                                const curId = Number(drained[i]!.encryptedBlob.slice(4));
                                expect(curId).toBeGreaterThan(prevId);
                            }
                        } else {
                            store.cleanup(now);
                        }
                        expect(store.totalSize).toBeLessThanOrEqual(TOTAL_CAP);
                        expect(store.recipientCount).toBeLessThanOrEqual(TOTAL_CAP);
                    }
                },
            ),
            { seed: SEED, numRuns: NUM_RUNS },
        );
    });

    it('P-P2PSIG-02: 1,000 generated open/close P2P route sequences emit p2p.connection_closed iff closed once by a participant', async () => {
        const ACTORS = [ALICE_CIVIC, BOB_CIVIC, MALLORY_CIVIC] as const;
        let callerDid = ALICE_CIVIC;
        let tick = 1;
        const audit = new AuditChain();
        const app = Fastify({ logger: false });
        app.addHook('onRequest', async (req) => {
            req.didContext = { did: callerDid, tier: 'civic_member' };
        });
        await registerP2pRoutes(app, {
            audit,
            gridName: 'Genesis',
            currentTick: () => tick++,
            p2pService: {
                peerStore: new P2PPeerStore(),
                sdpInboxStore: new SdpInboxStore(),
                turnSharedSecret: 'secret',
            },
        } as unknown as GridServices);
        await app.ready();

        try {
            await fc.assert(
                fc.asyncProperty(
                    fc.array(fc.integer({ min: 0, max: ACTORS.length - 1 }), { minLength: 1, maxLength: 5 }),
                    async (closerIdxs) => {
                        callerDid = ALICE_CIVIC;
                        const openRes = await app.inject({
                            method: 'POST',
                            url: `/api/v1/p2p/signal/${BOB_CIVIC}`,
                            payload: { encrypted_blob: 'dGVzdA==' },
                        });
                        expect(openRes.statusCode).toBe(200);
                        const connId = openRes.json().connection_id as string;

                        let closedYet = false;
                        for (const idx of closerIdxs) {
                            const actor = ACTORS[idx]!;
                            callerDid = actor;
                            const closeRes = await app.inject({
                                method: 'POST',
                                url: `/api/v1/p2p/signal/${BOB_CIVIC}`,
                                payload: { event: 'close', connection_id: connId, close_reason: 'completed' },
                            });
                            if (closedYet) {
                                expect(closeRes.statusCode).toBe(404);
                            } else if (actor === MALLORY_CIVIC) {
                                expect(closeRes.statusCode).toBe(403);
                            } else {
                                expect(closeRes.statusCode).toBe(200);
                                closedYet = true;
                            }
                        }

                        const matchingCloses = audit
                            .query({ eventType: 'p2p.connection_closed' })
                            .filter((e) => (e.payload as { connection_id: string }).connection_id === connId);
                        expect(matchingCloses).toHaveLength(closedYet ? 1 : 0);
                    },
                ),
                { seed: SEED, numRuns: NUM_RUNS },
            );
        } finally {
            await app.close();
        }
    });
});
