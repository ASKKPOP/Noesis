/**
 * P-ORBITAL-01, P-ORBITAL-02 — OrbitalObjectStore one-time contract consumption
 * and fail-closed skill gate property-based tests (Class A — 1,000 sequences x 10 seeds).
 *
 * Exercises the REAL:
 *   - OrbitalObjectStore (grid/src/economy/orbital-object-store.ts)
 *   - checkObjectPhysics (grid/src/economy/object-physics.ts)
 *   - builderHoldsSkill (grid/src/civic/blueprint.ts)
 *   - AuditChain + appendOrbitalObjectBuilt + appendOrbitalObjectUpgraded
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { AuditChain } from '../../src/audit/chain.js';
import { OrbitalObjectStore } from '../../src/economy/orbital-object-store.js';
import type { ObjectPhysicsSpec } from '../../src/economy/object-physics.js';
import { makeOrbitalDb } from '../helpers/orbital-db.js';

const SEED = Number(process.env.FC_SEED ?? 20261213);
const SEQ_RUNS = Number(process.env.FC_SEQ_RUNS ?? 1_000);

console.log(`[P-ORBITAL-01..02] seed=${SEED} seqRuns=${SEQ_RUNS}`);

const GRID = 'genesis';
const CONTRACTS = [
    '10000000-0000-4000-8000-000000000001',
    '10000000-0000-4000-8000-000000000002',
    '10000000-0000-4000-8000-000000000003',
    '10000000-0000-4000-8000-000000000004',
] as const;

const OBJECTS = [
    '20000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000002',
    '20000000-0000-4000-8000-000000000003',
] as const;

const WINNERS = [
    'did:civic:noesis:builder-alpha',
    'did:civic:noesis:builder-beta',
] as const;

const SKILLS = [
    'skill-orbital-solar-v1',
    'skill-orbital-relay-v2',
] as const;

const VALID_SPEC: ObjectPhysicsSpec = {
    mass_kg: 1000,
    massIn_kg: 5,
    massOut_kg: 5,
    energyIn_J: 1000,
    energyOut_J: 900,
    load_N: 200,
    yield_N: 500,
    dissipated_W: 50,
    radiated_W: 80,
    generation_W: 120,
    consumption_W: 100,
    altitude_km: 420,
};

const INVALID_SPEC: ObjectPhysicsSpec = {
    ...VALID_SPEC,
    massOut_kg: 9,
};

type StepOp =
    | { kind: 'settle'; cIdx: number; wIdx: number; settled: boolean }
    | { kind: 'teach'; wIdx: number; sIdx: number }
    | { kind: 'create'; cIdx: number; oIdx: number; physicsOk: boolean }
    | { kind: 'upgrade'; cIdx: number; oIdx: number; sIdx: number; hasAudit: boolean; physicsOk: boolean };

const biasedTrue = fc.integer({ min: 0, max: 3 }).map((n) => n !== 0);

const stepArb: fc.Arbitrary<StepOp> = fc.oneof(
    fc.record({
        kind: fc.constant('settle' as const),
        cIdx: fc.integer({ min: 0, max: CONTRACTS.length - 1 }),
        wIdx: fc.integer({ min: 0, max: WINNERS.length - 1 }),
        settled: biasedTrue,
    }),
    fc.record({
        kind: fc.constant('teach' as const),
        wIdx: fc.integer({ min: 0, max: WINNERS.length - 1 }),
        sIdx: fc.integer({ min: 0, max: SKILLS.length - 1 }),
    }),
    fc.record({
        kind: fc.constant('create' as const),
        cIdx: fc.integer({ min: 0, max: CONTRACTS.length - 1 }),
        oIdx: fc.integer({ min: 0, max: OBJECTS.length - 1 }),
        physicsOk: biasedTrue,
    }),
    fc.record({
        kind: fc.constant('upgrade' as const),
        cIdx: fc.integer({ min: 0, max: CONTRACTS.length - 1 }),
        oIdx: fc.integer({ min: 0, max: OBJECTS.length - 1 }),
        sIdx: fc.integer({ min: 0, max: SKILLS.length - 1 }),
        hasAudit: biasedTrue,
        physicsOk: biasedTrue,
    }),
);

describe('P-ORBITAL-01..02 — OrbitalObjectStore upgrade & replay guards (property-based)', () => {
    it('P-ORBITAL-01 & P-ORBITAL-02: stateful sequences enforce one-time contract consumption and fail-closed skill gate', async () => {
        await fc.assert(
            fc.asyncProperty(fc.array(stepArb, { minLength: 4, maxLength: 18 }), async (ops) => {
                const db = makeOrbitalDb();
                const audit = new AuditChain();
                const auditedStore = new OrbitalObjectStore(db.pool, audit);
                const unauditedStore = new OrbitalObjectStore(db.pool);

                const settledContracts = new Set<string>();
                const contractWinner = new Map<string, string>();
                const consumedCreate = new Set<string>();
                const consumedUpgrade = new Set<string>();
                const objectLevel = new Map<string, number>();
                const heldSkills = new Set<string>();

                let tick = 1;
                for (const op of ops) {
                    tick += 1;

                    if (op.kind === 'settle') {
                        const contractId = CONTRACTS[op.cIdx];
                        if (!contractWinner.has(contractId)) {
                            const winner = WINNERS[op.wIdx];
                            db.seedContract({
                                contract_id: contractId,
                                grid_name: GRID,
                                winner_did: winner,
                                award_wei: '5000',
                                status: op.settled ? 'settled' : 'active',
                            });
                            contractWinner.set(contractId, winner);
                            if (op.settled) settledContracts.add(contractId);
                        } else if (op.settled && !settledContracts.has(contractId)) {
                            const existing = db.contracts.get(contractId);
                            if (existing) {
                                db.seedContract({ ...existing, status: 'settled' });
                                settledContracts.add(contractId);
                            }
                        }
                    } else if (op.kind === 'teach') {
                        const winner = WINNERS[op.wIdx];
                        const skill = SKILLS[op.sIdx];
                        const key = `${winner}:${skill}`;
                        if (!heldSkills.has(key)) {
                            audit.append('skill.taught', 'did:civic:noesis:teacher', {
                                learner_did: winner,
                                skill_hash: skill,
                            });
                            heldSkills.add(key);
                        }
                    } else if (op.kind === 'create') {
                        const contractId = CONTRACTS[op.cIdx];
                        const objectId = OBJECTS[op.oIdx];
                        const shouldSucceed =
                            settledContracts.has(contractId) &&
                            !consumedCreate.has(contractId) &&
                            !consumedUpgrade.has(contractId) &&
                            !objectLevel.has(objectId) &&
                            op.physicsOk;

                        let errMsg: string | null = null;
                        try {
                            await auditedStore.createFromContract({
                                gridName: GRID,
                                objectId,
                                contractId,
                                functionType: 'Energy',
                                outputRate: 100n,
                                physicsSpec: op.physicsOk ? VALID_SPEC : INVALID_SPEC,
                                zone: 'infrastructure',
                                currentTick: tick,
                            });
                        } catch (err) {
                            errMsg = err instanceof Error ? err.message : String(err);
                        }

                        if (shouldSucceed) {
                            expect(errMsg).toBeNull();
                            consumedCreate.add(contractId);
                            objectLevel.set(objectId, 1);
                        } else {
                            expect(errMsg).not.toBeNull();
                        }
                    } else if (op.kind === 'upgrade') {
                        const contractId = CONTRACTS[op.cIdx];
                        const objectId = OBJECTS[op.oIdx];
                        const skillHash = SKILLS[op.sIdx];
                        const winner = contractWinner.get(contractId);
                        const holdsSkill = winner !== undefined && heldSkills.has(`${winner}:${skillHash}`);
                        const store = op.hasAudit ? auditedStore : unauditedStore;

                        const shouldSucceed =
                            settledContracts.has(contractId) &&
                            objectLevel.has(objectId) &&
                            op.hasAudit &&
                            holdsSkill &&
                            op.physicsOk &&
                            !consumedCreate.has(contractId) &&
                            !consumedUpgrade.has(contractId);

                        let errMsg: string | null = null;
                        try {
                            await store.upgradeFromContract({
                                gridName: GRID,
                                objectId,
                                contractId,
                                newOutputRate: BigInt(100 + tick),
                                newPhysicsSpec: op.physicsOk ? VALID_SPEC : INVALID_SPEC,
                                skillHash,
                                currentTick: tick,
                            });
                        } catch (err) {
                            errMsg = err instanceof Error ? err.message : String(err);
                        }

                        if (shouldSucceed) {
                            expect(errMsg).toBeNull();
                            consumedUpgrade.add(contractId);
                            objectLevel.set(objectId, (objectLevel.get(objectId) ?? 1) + 1);
                        } else {
                            expect(errMsg).not.toBeNull();
                            // P-ORBITAL-02: missing audit must fail closed with skill_verification_unavailable
                            if (settledContracts.has(contractId) && objectLevel.has(objectId) && !op.hasAudit) {
                                expect(errMsg).toBe('skill_verification_unavailable');
                            }
                        }
                    }

                    // P-ORBITAL-01: disjoint consumption sets & bounded count
                    for (const c of consumedCreate) {
                        expect(consumedUpgrade.has(c)).toBe(false);
                    }
                    expect(db.objects.size).toBe(consumedCreate.size);
                    expect(db.upgrades.size).toBe(consumedUpgrade.size);
                    expect(db.objects.size + db.upgrades.size).toBeLessThanOrEqual(settledContracts.size);

                    // P-ORBITAL-01: every active object's level === 1 + distinct upgrades for that object
                    for (const [objId, expectedLevel] of objectLevel.entries()) {
                        const stored = await auditedStore.getObject(GRID, objId);
                        expect(stored?.level).toBe(expectedLevel);
                        let upgradeRowsForObj = 0;
                        for (const u of db.upgrades.values()) {
                            if (u.object_id === objId) upgradeRowsForObj += 1;
                        }
                        expect(stored?.level).toBe(1 + upgradeRowsForObj);
                    }

                    // P-ORBITAL-01 & P-ORBITAL-02: audit upgrade events match committed upgrades exactly
                    const upgradeEvents = audit.all().filter((e) => e.eventType === 'orbital.object_upgraded');
                    expect(upgradeEvents).toHaveLength(db.upgrades.size);
                }
            }),
            { numRuns: SEQ_RUNS, seed: SEED },
        );
    });

    it('P-ORBITAL-01: concurrent Promise.allSettled upgrade bursts never double-consume any contract', async () => {
        const burstArb = fc.record({
            contractCount: fc.integer({ min: 1, max: 3 }),
            burstSize: fc.integer({ min: 2, max: 8 }),
            picks: fc.array(fc.integer({ min: 0, max: 2 }), { minLength: 2, maxLength: 8 }),
        });

        await fc.assert(
            fc.asyncProperty(burstArb, async ({ contractCount, burstSize, picks }) => {
                const db = makeOrbitalDb();
                const audit = new AuditChain();
                const winner = WINNERS[0];
                const skill = SKILLS[0];
                audit.append('skill.taught', 'did:civic:noesis:teacher', {
                    learner_did: winner,
                    skill_hash: skill,
                });
                const store = new OrbitalObjectStore(db.pool, audit);

                // Contract 0 builds the object; contracts 1..contractCount are settled upgrade candidates.
                db.seedContract({
                    contract_id: CONTRACTS[0],
                    grid_name: GRID,
                    winner_did: winner,
                    award_wei: '1000',
                    status: 'settled',
                });
                await store.createFromContract({
                    gridName: GRID,
                    objectId: OBJECTS[0],
                    contractId: CONTRACTS[0],
                    functionType: 'Energy',
                    outputRate: 100n,
                    physicsSpec: VALID_SPEC,
                    zone: 'infrastructure',
                    currentTick: 1,
                });

                const upgradeContracts = CONTRACTS.slice(1, 1 + contractCount);
                for (const cid of upgradeContracts) {
                    db.seedContract({
                        contract_id: cid,
                        grid_name: GRID,
                        winner_did: winner,
                        award_wei: '2000',
                        status: 'settled',
                    });
                }

                const calls = Array.from({ length: burstSize }, (_, idx) => {
                    const cid = upgradeContracts[picks[idx % picks.length] % upgradeContracts.length];
                    return store.upgradeFromContract({
                        gridName: GRID,
                        objectId: OBJECTS[0],
                        contractId: cid,
                        newOutputRate: BigInt(200 + idx),
                        newPhysicsSpec: VALID_SPEC,
                        skillHash: skill,
                        currentTick: 10 + idx,
                    });
                });

                const results = await Promise.allSettled(calls);
                const succeeded = results.filter((r) => r.status === 'fulfilled').length;
                const distinctRequested = new Set(
                    Array.from({ length: burstSize }, (_, idx) => upgradeContracts[picks[idx % picks.length] % upgradeContracts.length]),
                ).size;

                expect(succeeded).toBe(distinctRequested);
                expect(db.upgrades.size).toBe(distinctRequested);
                const obj = await store.getObject(GRID, OBJECTS[0]);
                expect(obj?.level).toBe(1 + distinctRequested);
                expect(audit.all().filter((e) => e.eventType === 'orbital.object_upgraded')).toHaveLength(distinctRequested);
            }),
            { numRuns: SEQ_RUNS, seed: SEED },
        );
    });
});
