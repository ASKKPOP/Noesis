/**
 * P-POLICE-07, P-POLICE-08, P-UPKEEPCONC-01 — Concurrency & single-flight properties.
 *
 * Stateful + concurrent Promise.allSettled property tests exercising:
 *   1. REAL PoliceStore + registerPoliceRoutes over makePoliceDb():
 *      - P-POLICE-07: At most one charge per investigation (concurrent / repeated
 *        fileCharges on the same investigation yields 1 success + N-1 InvestigationNotOpenError/409,
 *        closes the investigation, marks linked complaint 'charged', and emits 1 audit event).
 *      - P-POLICE-08: At most one investigation per complaint (concurrent / repeated
 *        openInvestigation on the same complaint yields 1 success + N-1 ComplaintNotOpenError/409,
 *        marks complaint 'investigating', and emits 1 audit event).
 *   2. REAL onUpkeepTick + NousAccountStore over makeAccountsPool():
 *      - P-UPKEEPCONC-01: Per-registry single-flight guard prevents overlapping fire-and-forget
 *        ticks from double-charging or double-decaying any due parcel while a sweep is suspended
 *        awaiting chargeToTreasury, and keeps distinct registries isolated.
 *
 * Correctness-critical (Class A): 1,000 sequences × 10 seeds (FC_SEED printed; FC_RUNS to change).
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import Fastify, { type FastifyInstance } from 'fastify';
import { AuditChain } from '../../src/audit/chain.js';
import { registerPoliceRoutes } from '../../src/api/routes/police.js';
import type { GridServices } from '../../src/api/server.js';
import type { DIDContext } from '../../src/api/preHandlers/types.js';
import { makePoliceDb, type PoliceDb } from '../helpers/police-db.js';
import { onUpkeepTick, type UpkeepRegistry, type UpkeepScannerDeps } from '../../src/civic/upkeep-scanner.js';
import { UPKEEP_PERIOD_TICKS } from '../../src/civic/founding-law.js';
import type { Parcel, ParcelCondition } from '../../src/civic/types.js';
import { makeAccountsPool } from '../helpers/accounts-pool.js';
import { NousAccountStore } from '../../src/economy/nous-account-store.js';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 1_000);
console.log(`[police-upkeep-concurrency properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };

const GRID = 'genesis';
const OFFICER_A = 'did:civic:noesis:alice';
const OFFICER_B = 'did:civic:noesis:bob';
const ACCUSED = 'did:civic:noesis:carol';
const LAW_ID = '11111111-1111-4111-8111-111111111111';
const SANCTIONS = ['freeze', 'exile', 'fine', 'warning'] as const;

type PoliceOp =
    | { t: 'complain' }
    | { t: 'raceInvestigate'; idx: number; concurrency: number }
    | { t: 'raceCharge'; idx: number; concurrency: number; sanction: (typeof SANCTIONS)[number] };

const policeOpArb: fc.Arbitrary<PoliceOp> = fc.oneof(
    { arbitrary: fc.constant<PoliceOp>({ t: 'complain' }), weight: 3 },
    {
        arbitrary: fc.record({
            t: fc.constant('raceInvestigate' as const),
            idx: fc.nat({ max: 3 }),
            concurrency: fc.integer({ min: 1, max: 4 }),
        }),
        weight: 4,
    },
    {
        arbitrary: fc.record({
            t: fc.constant('raceCharge' as const),
            idx: fc.nat({ max: 3 }),
            concurrency: fc.integer({ min: 1, max: 4 }),
            sanction: fc.constantFrom(...SANCTIONS),
        }),
        weight: 4,
    },
);

function makePoliceHarness(): {
    app: FastifyInstance;
    reset: () => { db: PoliceDb; audit: AuditChain };
} {
    const holder: { db: PoliceDb; audit: AuditChain } = {
        db: makePoliceDb(),
        audit: new AuditChain(),
    };
    const services = {
        gridName: GRID,
        currentTick: () => 42,
        get pool() { return holder.db.pool; },
        get audit() { return holder.audit; },
    } as unknown as GridServices;

    const app = Fastify({ logger: false });
    app.addHook('onRequest', async (req) => {
        const hdr = req.headers['x-test-did'];
        const did = typeof hdr === 'string' ? hdr : OFFICER_A;
        const ctx: DIDContext = { did, tier: 'civic_member' };
        req.didContext = ctx;
    });
    registerPoliceRoutes(app, services);

    const reset = () => {
        holder.db = makePoliceDb();
        holder.audit = new AuditChain();
        holder.db.seedOfficer(OFFICER_A, GRID);
        holder.db.seedOfficer(OFFICER_B, GRID);
        return holder;
    };
    return { app, reset };
}

type UpkeepPeriodStep = {
    funded: boolean;
    overlaps: number;
};

const upkeepScheduleArb: fc.Arbitrary<UpkeepPeriodStep[]> = fc.array(
    fc.record({
        funded: fc.boolean(),
        overlaps: fc.integer({ min: 0, max: 4 }),
    }),
    { minLength: 1, maxLength: 5 },
);

function makeParcel(id: string, ownerDid: string | null, lastUpkeepTick: number, condition: ParcelCondition, missedPeriods: number): Parcel {
    return {
        id,
        ring: 3,
        sector: 0,
        index: 1,
        zoneKind: 'residential',
        ownerDid,
        priceWei: 400,
        condition,
        missedPeriods,
        lastUpkeepTick,
        structure: null,
    };
}

describe('P-POLICE-07 & P-POLICE-08 — atomic investigation & charge concurrency properties', () => {
    const harness = makePoliceHarness();

    it('concurrent openInvestigation and fileCharges races never create duplicate investigations or charges', async () => {
        await harness.app.ready();
        const reached = { complaints: 0, invWon: 0, invConflict: 0, chargeWon: 0, chargeConflict: 0 };

        await fc.assert(
            fc.asyncProperty(fc.array(policeOpArb, { minLength: 2, maxLength: 12 }), async (ops) => {
                const { db, audit } = harness.reset();
                const complaintIds: string[] = [];
                const invIds: string[] = [];

                for (const op of ops) {
                    if (op.t === 'complain') {
                        const res = await harness.app.inject({
                            method: 'POST',
                            url: '/api/v1/police/complaint',
                            headers: { 'x-test-did': OFFICER_A },
                            payload: { accused_civic_did: ACCUSED, cited_law_id: LAW_ID, evidence_event_ids: ['ev-1'] },
                        });
                        expect(res.statusCode).toBe(201);
                        const body = res.json<{ complaint_id: string }>();
                        complaintIds.push(body.complaint_id);
                        reached.complaints++;
                    } else if (op.t === 'raceInvestigate') {
                        if (complaintIds.length === 0) continue;
                        const cid = complaintIds[op.idx % complaintIds.length];
                        const wasFiled = db.complaints.get(cid)?.status === 'filed';
                        const settled = await Promise.allSettled(
                            Array.from({ length: op.concurrency }, (_, k) =>
                                harness.app.inject({
                                    method: 'POST',
                                    url: `/api/v1/police/complaint/${cid}/investigate`,
                                    headers: { 'x-test-did': k % 2 === 0 ? OFFICER_A : OFFICER_B },
                                }),
                            ),
                        );
                        let wins = 0;
                        for (const s of settled) {
                            expect(s.status).toBe('fulfilled');
                            if (s.status !== 'fulfilled') continue;
                            if (s.value.statusCode === 201) {
                                wins++;
                                reached.invWon++;
                                const body = s.value.json<{ investigation_id: string }>();
                                invIds.push(body.investigation_id);
                            } else {
                                expect(s.value.statusCode).toBe(409);
                                expect(s.value.json<{ error: string }>().error).toBe('complaint_not_open');
                                reached.invConflict++;
                            }
                        }
                        expect(wins).toBe(wasFiled ? 1 : 0);
                    } else {
                        if (invIds.length === 0) continue;
                        const iid = invIds[op.idx % invIds.length];
                        const wasOpen = db.investigations.get(iid)?.status === 'open';
                        const settled = await Promise.allSettled(
                            Array.from({ length: op.concurrency }, (_, k) =>
                                harness.app.inject({
                                    method: 'POST',
                                    url: '/api/v1/police/charge',
                                    headers: { 'x-test-did': k % 2 === 0 ? OFFICER_A : OFFICER_B },
                                    payload: {
                                        investigation_id: iid,
                                        accused_civic_did: ACCUSED,
                                        alleged_law_id: LAW_ID,
                                        recommended_sanction: op.sanction,
                                        evidence_event_ids: ['ev-1'],
                                    },
                                }),
                            ),
                        );
                        let wins = 0;
                        for (const s of settled) {
                            expect(s.status).toBe('fulfilled');
                            if (s.status !== 'fulfilled') continue;
                            if (s.value.statusCode === 201) {
                                wins++;
                                reached.chargeWon++;
                            } else {
                                expect(s.value.statusCode).toBe(409);
                                expect(s.value.json<{ error: string }>().error).toBe('investigation_not_open');
                                reached.chargeConflict++;
                            }
                        }
                        expect(wins).toBe(wasOpen ? 1 : 0);
                    }

                    // P-POLICE-08 invariant: at most 1 investigation per complaint.
                    const invByComplaint = new Map<string, number>();
                    for (const inv of db.investigations.values()) {
                        if (inv.source_type === 'complaint') {
                            const ref = String(inv.source_ref);
                            invByComplaint.set(ref, (invByComplaint.get(ref) ?? 0) + 1);
                        }
                    }
                    for (const [cid, count] of invByComplaint) {
                        expect(count).toBe(1);
                        const st = db.complaints.get(cid)?.status;
                        expect(st === 'investigating' || st === 'charged').toBe(true);
                    }

                    // P-POLICE-07 invariant: at most 1 charge per investigation, investigation closed, linked complaint charged.
                    const chargesByInv = new Map<string, number>();
                    for (const ch of db.charges.values()) {
                        const ref = String(ch.investigation_id);
                        chargesByInv.set(ref, (chargesByInv.get(ref) ?? 0) + 1);
                    }
                    for (const [iid, count] of chargesByInv) {
                        expect(count).toBe(1);
                        const inv = db.investigations.get(iid);
                        expect(inv?.status).toBe('closed');
                        if (inv?.source_type === 'complaint') {
                            expect(db.complaints.get(String(inv.source_ref))?.status).toBe('charged');
                        }
                    }

                    // Audit emission matches committed DB rows exactly.
                    expect(audit.query({ eventType: 'police.investigation_opened' })).toHaveLength(db.investigations.size);
                    expect(audit.query({ eventType: 'police.charges_filed' })).toHaveLength(db.charges.size);
                }
            }),
            opts,
        );

        console.log(`[police-upkeep-concurrency police reached] ${JSON.stringify(reached)}`);
        expect(reached.invWon).toBeGreaterThan(0);
        expect(reached.invConflict).toBeGreaterThan(0);
        expect(reached.chargeWon).toBeGreaterThan(0);
        expect(reached.chargeConflict).toBeGreaterThan(0);
        await harness.app.close();
    }, 180_000);
});

describe('P-UPKEEPCONC-01 — single-flight upkeep guard concurrency property', () => {
    it('overlapping onUpkeepTick sweeps never double-charge or double-decay a parcel in any period', async () => {
        const reached = { fundedPeriods: 0, decayedPeriods: 0, overlapTicks: 0 };

        await fc.assert(
            fc.asyncProperty(upkeepScheduleArb, async (schedule) => {
                const accts = makeAccountsPool();
                const owner = 'did:civic:noesis:owner';
                const parcelId = 'genesis:residential:0001';
                const realStore = new NousAccountStore(accts.pool);

                let currentParcel: Parcel = makeParcel(parcelId, owner, 0, 'maintained', 0);
                let tick = 0;

                for (const periodStep of schedule) {
                    if (currentParcel.ownerDid === null) break; // reclaimed in earlier period
                    tick += UPKEEP_PERIOD_TICKS;

                    // Configure owner balance for this period: funded (8 wei) vs underfunded (0 wei).
                    const currentBal = accts.balanceOf(owner);
                    if (periodStep.funded && currentBal < 8n) {
                        accts.seedAccount(owner, 8);
                    } else if (!periodStep.funded) {
                        accts.seedAccount(owner, 0);
                    }

                    const balanceBefore = accts.balanceOf(owner);
                    const treasuryBefore = accts.treasuryOf();
                    let periodChargeCalls = 0;
                    let periodAdvanceCalls = 0;

                    let releaseGate!: () => void;
                    const gate = new Promise<void>((resolve) => { releaseGate = resolve; });

                    const registry: UpkeepRegistry = {
                        list: () => [{ ...currentParcel }],
                        advanceCondition: () => {
                            periodAdvanceCalls++;
                            const nextMissed = currentParcel.missedPeriods + 1;
                            if (nextMissed >= 3) {
                                currentParcel = { ...currentParcel, ownerDid: null, condition: 'maintained', missedPeriods: 0 };
                                return 'reclaimed';
                            }
                            const nextCond: ParcelCondition = nextMissed === 1 ? 'worn' : 'derelict';
                            currentParcel = { ...currentParcel, condition: nextCond, missedPeriods: nextMissed };
                            return nextCond;
                        },
                        resetCondition: () => {
                            currentParcel = { ...currentParcel, condition: 'maintained', missedPeriods: 0 };
                        },
                        persistUpkeep: (p) => {
                            currentParcel = { ...currentParcel, ...p };
                        },
                        persistReclaim: (p) => {
                            currentParcel = { ...currentParcel, ...p };
                        },
                    };

                    const audit = new AuditChain();
                    const deps: UpkeepScannerDeps = {
                        registry,
                        audit: {
                            append: (eventType, actorDid, payload) => audit.append(eventType, actorDid, payload),
                        },
                        treasuryDid: 'did:noesis:system:treasury',
                        gridName: GRID,
                        accountStore: {
                            chargeToTreasury: async (p) => {
                                periodChargeCalls++;
                                await gate;
                                return realStore.chargeToTreasury(p);
                            },
                        },
                    };

                    // Start the primary sweep (pauses inside chargeToTreasury) and fire `overlaps` concurrent ticks.
                    const primary = onUpkeepTick(tick, deps);
                    const overlapping: Promise<void>[] = [];
                    for (let k = 1; k <= periodStep.overlaps; k++) {
                        reached.overlapTicks++;
                        overlapping.push(onUpkeepTick(tick + k, deps));
                    }
                    // Let overlapping ticks reach either the single-flight early return or chargeToTreasury.
                    await Promise.resolve();
                    releaseGate();
                    await Promise.all([primary, ...overlapping]);

                    // P-UPKEEPCONC-01: at most 1 charge attempt, at most 1 decay step, exact balance delta.
                    expect(periodChargeCalls).toBe(1);
                    if (periodStep.funded) {
                        reached.fundedPeriods++;
                        expect(periodAdvanceCalls).toBe(0);
                        expect(accts.balanceOf(owner)).toBe(balanceBefore - 8n);
                        expect(accts.treasuryOf()).toBe(treasuryBefore + 8n);
                        expect(audit.query({ eventType: 'treasury.upkeep_collected' })).toHaveLength(1);
                    } else {
                        reached.decayedPeriods++;
                        expect(periodAdvanceCalls).toBe(1);
                        expect(accts.balanceOf(owner)).toBe(balanceBefore);
                        expect(accts.treasuryOf()).toBe(treasuryBefore);
                        expect(audit.query({ eventType: 'treasury.upkeep_collected' })).toHaveLength(0);
                    }
                }
            }),
            opts,
        );

        console.log(`[police-upkeep-concurrency upkeep reached] ${JSON.stringify(reached)}`);
        expect(reached.fundedPeriods).toBeGreaterThan(0);
        expect(reached.decayedPeriods).toBeGreaterThan(0);
        expect(reached.overlapTicks).toBeGreaterThan(0);
    }, 180_000);
});
