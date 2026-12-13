/**
 * P-UPKEEP-01..05 — Civic Parcel Upkeep, Decay Ladder & Reclamation state machine
 * (Phase 59 HOUSE-2 / Phase 62.6-02 Ledger A / D-NH-03).
 *
 * Class A (correctness-critical): >= 1,000 stateful sequences per seed across 10 seeds.
 * Exercises the REAL:
 *   - onUpkeepTick & createUpkeepRegistryFacade (grid/src/civic/upkeep-scanner.ts)
 *   - ParcelRegistry (grid/src/civic/parcel-registry.ts)
 *   - NousAccountStore (grid/src/economy/nous-account-store.ts) via makeAccountsPool()
 *   - UPKEEP_PERIOD_TICKS, RECLAIM_GRACE_PERIODS, upkeepDue (grid/src/civic/founding-law.ts)
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
    createUpkeepRegistryFacade,
    onUpkeepTick,
    type UpkeepAccountStore,
    type UpkeepAudit,
    type UpkeepFacadeStore,
} from '../../src/civic/upkeep-scanner.js';
import { ParcelRegistry } from '../../src/civic/parcel-registry.js';
import {
    RECLAIM_GRACE_PERIODS,
    UPKEEP_PERIOD_TICKS,
    upkeepDue,
} from '../../src/civic/founding-law.js';
import type { Parcel, ParcelCondition } from '../../src/civic/types.js';
import { NousAccountStore } from '../../src/economy/nous-account-store.js';
import { makeAccountsPool } from '../helpers/accounts-pool.js';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : 20261213;
const RUNS = process.env.PBT_RUNS ? Number(process.env.PBT_RUNS) : 1_000;
console.log(`[P-UPKEEP-01..05] seed=${SEED} runs=${RUNS}`);

const GRID = 'genesis';
const TREASURY_DID = 'did:noesis:system:treasury';
const OWNER_A = 'did:civic:noesis:alice';
const OWNER_B = 'did:civic:noesis:bob';

const COMMONS_ID = 'genesis:government_quarter:0001';
const PARCEL_A = 'genesis:residential:0001'; // price 400 -> due 8
const PARCEL_B = 'genesis:business:0001';    // price 900 -> due 18

interface AuditRecord {
    eventType: string;
    actorDid: string;
    payload: Record<string, unknown>;
}

interface ParcelModel {
    id: string;
    priceWei: number;
    ownerDid: string | null;
    dbOwnerDid: string | null;
    condition: ParcelCondition;
    missedPeriods: number;
    lastUpkeepTick: number | undefined;
}

type Step =
    | { kind: 'sweep'; delta: number; transientErrOnA: boolean; failReclaimDb: boolean }
    | { kind: 'rewind'; back: number }
    | { kind: 'top_up'; who: 'a' | 'b'; amount: number }
    | { kind: 'rebuy_a' };

const deltaArb = fc.oneof(
    fc.constant(0),
    fc.constant(1),
    fc.constant(Math.floor(UPKEEP_PERIOD_TICKS / 2)),
    fc.constant(UPKEEP_PERIOD_TICKS - 1),
    fc.constant(UPKEEP_PERIOD_TICKS),
    fc.constant(UPKEEP_PERIOD_TICKS + 17),
    fc.integer({ min: 0, max: UPKEEP_PERIOD_TICKS + 500 }),
);

const stepArb: fc.Arbitrary<Step> = fc.oneof(
    {
        weight: 5,
        arbitrary: fc.record({
            kind: fc.constant('sweep' as const),
            delta: deltaArb,
            transientErrOnA: fc.boolean(),
            failReclaimDb: fc.boolean(),
        }),
    },
    {
        weight: 2,
        arbitrary: fc.record({
            kind: fc.constant('rewind' as const),
            back: fc.integer({ min: 1, max: UPKEEP_PERIOD_TICKS * 2 }),
        }),
    },
    {
        weight: 2,
        arbitrary: fc.record({
            kind: fc.constant('top_up' as const),
            who: fc.constantFrom('a' as const, 'b' as const),
            amount: fc.integer({ min: 1, max: 36 }),
        }),
    },
    {
        weight: 1,
        arbitrary: fc.record({ kind: fc.constant('rebuy_a' as const) }),
    },
);

function conditionForMissed(missed: number): ParcelCondition {
    if (missed <= 0) return 'maintained';
    if (missed === 1) return 'worn';
    return 'derelict';
}

describe('P-UPKEEP-01..05: Civic Parcel Upkeep, Decay Ladder & Reclamation', () => {
    it('stateful sequences over real UpkeepScanner + ParcelRegistry + NousAccountStore satisfy P-UPKEEP-01..05', async () => {
        const realWarn = console.warn;
        const warnings: string[] = [];
        console.warn = (...args: unknown[]) => {
            warnings.push(String(args[0]));
        };
        try {
            await fc.assert(
                fc.asyncProperty(
                    fc.integer({ min: 0, max: 40 }),
                    fc.integer({ min: 0, max: 60 }),
                    fc.array(stepArb, { minLength: 1, maxLength: 24 }),
                    async (initBalA, initBalB, steps) => {
                        const registry = new ParcelRegistry(GRID);
                        registry.seedZone({ zoneId: 'government_quarter', count: 1, ring: 0, priceWei: 2500 });
                        registry.seedZone({ zoneId: 'residential', count: 1, ring: 3, priceWei: 400 });
                        registry.seedZone({ zoneId: 'business', count: 1, ring: 2, priceWei: 900 });

                        expect(registry.purchase(PARCEL_A, OWNER_A, 1_000).ok).toBe(true);
                        expect(registry.purchase(PARCEL_B, OWNER_B, 1_000).ok).toBe(true);
                        registry.stampUpkeep(PARCEL_A, 0);
                        registry.stampUpkeep(PARCEL_B, 0);

                        const dbOwner = new Map<string, string | null>([
                            [COMMONS_ID, null],
                            [PARCEL_A, OWNER_A],
                            [PARCEL_B, OWNER_B],
                        ]);

                        let failReclaimDb = false;
                        let persistReclaimCalls = 0;

                        const store: UpkeepFacadeStore = {
                            persistUpkeep: async () => {
                                // DB persists upkeep stamp/condition; owner unchanged.
                            },
                            persistReclaim: async (parcel: Parcel) => {
                                persistReclaimCalls += 1;
                                if (failReclaimDb) {
                                    throw new Error('db_reclaim_unavailable');
                                }
                                dbOwner.set(parcel.id, parcel.ownerDid);
                            },
                        };

                        const facade = createUpkeepRegistryFacade(registry, store);
                        const accts = makeAccountsPool();
                        accts.seedAccount(OWNER_A, initBalA);
                        accts.seedAccount(OWNER_B, initBalB);
                        const realAccountStore = new NousAccountStore(accts.pool);

                        let transientErrOnA = false;
                        const accountStore: UpkeepAccountStore = {
                            chargeToTreasury: async (p) => {
                                if (transientErrOnA && p.civicDid === OWNER_A) {
                                    throw new Error('db_timeout_transient');
                                }
                                return realAccountStore.chargeToTreasury(p);
                            },
                        };

                        const auditEvents: AuditRecord[] = [];
                        const audit: UpkeepAudit = {
                            append: (eventType, actorDid, payload) => {
                                auditEvents.push({ eventType, actorDid, payload });
                            },
                        };

                        const model: Record<string, ParcelModel> = {
                            [COMMONS_ID]: {
                                id: COMMONS_ID,
                                priceWei: 2500,
                                ownerDid: null,
                                dbOwnerDid: null,
                                condition: 'maintained',
                                missedPeriods: 0,
                                lastUpkeepTick: undefined,
                            },
                            [PARCEL_A]: {
                                id: PARCEL_A,
                                priceWei: 400,
                                ownerDid: OWNER_A,
                                dbOwnerDid: OWNER_A,
                                condition: 'maintained',
                                missedPeriods: 0,
                                lastUpkeepTick: 0,
                            },
                            [PARCEL_B]: {
                                id: PARCEL_B,
                                priceWei: 900,
                                ownerDid: OWNER_B,
                                dbOwnerDid: OWNER_B,
                                condition: 'maintained',
                                missedPeriods: 0,
                                lastUpkeepTick: 0,
                            },
                        };

                        let balA = BigInt(initBalA);
                        let balB = BigInt(initBalB);
                        let treasury = 0n;
                        let age = 0;

                        const simulateSweep = (
                            sweepAge: number,
                            errOnA: boolean,
                            failDb: boolean,
                        ): { expectedEvents: string[] } => {
                            const expectedEvents: string[] = [];
                            for (const id of [COMMONS_ID, PARCEL_A, PARCEL_B]) {
                                const m = model[id]!;
                                // P-UPKEEP-01: Polis Commons exempt
                                if (m.ownerDid === null) continue;
                                // P-UPKEEP-02: clock rewind restamp
                                if (m.lastUpkeepTick !== undefined && m.lastUpkeepTick > sweepAge) {
                                    m.lastUpkeepTick = sweepAge;
                                    continue;
                                }
                                // P-UPKEEP-02: not due
                                const dueNow =
                                    m.lastUpkeepTick === undefined ||
                                    sweepAge - m.lastUpkeepTick >= UPKEEP_PERIOD_TICKS;
                                if (!dueNow) continue;

                                const due = BigInt(upkeepDue({ priceWei: m.priceWei } as Parcel));
                                if (due > 0n) {
                                    // P-UPKEEP-05: transient DB error skips without decay
                                    if (errOnA && m.ownerDid === OWNER_A) {
                                        continue;
                                    }
                                    const bal = m.ownerDid === OWNER_A ? balA : balB;
                                    if (bal >= due) {
                                        // P-UPKEEP-03: funded charge resets condition & missedPeriods
                                        if (m.ownerDid === OWNER_A) balA -= due;
                                        else balB -= due;
                                        treasury += due;
                                        m.condition = 'maintained';
                                        m.missedPeriods = 0;
                                        m.lastUpkeepTick = sweepAge;
                                        expectedEvents.push(`treasury.upkeep_collected:${id}`);
                                        continue;
                                    }
                                }

                                // P-UPKEEP-04 & P-UPKEEP-05: insufficient balance -> decay ladder / DB-first reclaim
                                if (m.missedPeriods + 1 >= RECLAIM_GRACE_PERIODS.reclaim) {
                                    if (failDb) {
                                        // DB-first persist failed -> memory untouched, no ghost ownership
                                        continue;
                                    }
                                    m.ownerDid = null;
                                    m.dbOwnerDid = null;
                                    m.condition = 'maintained';
                                    m.missedPeriods = 0;
                                    m.lastUpkeepTick = undefined;
                                    expectedEvents.push(`zoning.parcel_reclaimed:${id}`);
                                } else {
                                    m.missedPeriods += 1;
                                    m.condition = conditionForMissed(m.missedPeriods);
                                    m.lastUpkeepTick = sweepAge;
                                    expectedEvents.push(`zoning.condition_changed:${id}:${m.condition}`);
                                }
                            }
                            return { expectedEvents };
                        };

                        for (const s of steps) {
                            const eventsBefore = auditEvents.length;
                            const warningsBefore = warnings.length;

                            if (s.kind === 'top_up') {
                                const who = s.who === 'a' ? OWNER_A : OWNER_B;
                                const nextBal = (s.who === 'a' ? balA : balB) + BigInt(s.amount);
                                accts.seedAccount(who, Number(nextBal));
                                if (s.who === 'a') balA = nextBal;
                                else balB = nextBal;
                                continue;
                            }

                            if (s.kind === 'rebuy_a') {
                                if (model[PARCEL_A]!.ownerDid === null) {
                                    const res = registry.purchase(PARCEL_A, OWNER_A, 1_000);
                                    expect(res.ok).toBe(true);
                                    registry.stampUpkeep(PARCEL_A, age);
                                    dbOwner.set(PARCEL_A, OWNER_A);
                                    model[PARCEL_A]!.ownerDid = OWNER_A;
                                    model[PARCEL_A]!.dbOwnerDid = OWNER_A;
                                    model[PARCEL_A]!.condition = 'maintained';
                                    model[PARCEL_A]!.missedPeriods = 0;
                                    model[PARCEL_A]!.lastUpkeepTick = age;
                                }
                                continue;
                            }

                            if (s.kind === 'rewind') {
                                age = Math.max(0, age - s.back);
                                transientErrOnA = false;
                                failReclaimDb = false;
                                const { expectedEvents } = simulateSweep(age, false, false);
                                await onUpkeepTick(age, {
                                    registry: facade,
                                    audit,
                                    treasuryDid: TREASURY_DID,
                                    gridName: GRID,
                                    accountStore,
                                });
                                const stepEvents = auditEvents.slice(eventsBefore);
                                // P-UPKEEP-02: rewind never charges, decays, or reclaims
                                expect(stepEvents.length).toBe(expectedEvents.length);
                            } else {
                                age += s.delta;
                                transientErrOnA = s.transientErrOnA;
                                failReclaimDb = s.failReclaimDb;
                                const reclaimCallsBefore = persistReclaimCalls;
                                const { expectedEvents } = simulateSweep(age, s.transientErrOnA, s.failReclaimDb);

                                await onUpkeepTick(age, {
                                    registry: facade,
                                    audit,
                                    treasuryDid: TREASURY_DID,
                                    gridName: GRID,
                                    accountStore,
                                });

                                const stepEvents = auditEvents.slice(eventsBefore).map((e) => {
                                    const pid = String(e.payload.parcel_id ?? '');
                                    if (e.eventType === 'zoning.condition_changed') {
                                        return `${e.eventType}:${pid}:${String(e.payload.condition ?? '')}`;
                                    }
                                    return `${e.eventType}:${pid}`;
                                });
                                expect(stepEvents).toEqual(expectedEvents);

                                // If persistReclaim was attempted and failed, a warning must be logged.
                                if (s.failReclaimDb && persistReclaimCalls > reclaimCallsBefore) {
                                    expect(
                                        warnings
                                            .slice(warningsBefore)
                                            .some((w) => w.includes('reclaim_persist_failed')),
                                    ).toBe(true);
                                }
                            }

                            // Verify exact ledger conservation & balances
                            expect(accts.balanceOf(OWNER_A)).toBe(balA);
                            expect(accts.balanceOf(OWNER_B)).toBe(balB);
                            expect(accts.treasuryOf()).toBe(treasury);

                            // Verify all three parcels against the model
                            for (const id of [COMMONS_ID, PARCEL_A, PARCEL_B]) {
                                const actual = registry.get(id)!;
                                const exp = model[id]!;
                                expect(actual.ownerDid).toBe(exp.ownerDid);
                                expect(dbOwner.get(id)).toBe(exp.dbOwnerDid);
                                // P-UPKEEP-05: no ghost ownership ever
                                expect(actual.ownerDid === null).toBe(dbOwner.get(id) === null);
                                expect(actual.condition).toBe(exp.condition);
                                expect(actual.missedPeriods).toBe(exp.missedPeriods);
                                expect(actual.lastUpkeepTick).toBe(exp.lastUpkeepTick);
                            }

                            // P-UPKEEP-01: Commons parcel never appears in any audit event
                            for (const ev of auditEvents.slice(eventsBefore)) {
                                expect(ev.payload.parcel_id).not.toBe(COMMONS_ID);
                            }
                        }
                    },
                ),
                { seed: SEED, numRuns: RUNS },
            );
        } finally {
            console.warn = realWarn;
        }
    });
});
