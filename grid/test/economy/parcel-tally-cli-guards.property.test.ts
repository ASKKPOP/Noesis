/**
 * Triple-verification fast-check property tests (Class A, 1,000 cases × 10 seeds) for:
 *   - P-PARCELBUY-01: Atomic parcel purchase (buyer debit + treasury credit + DB persist)
 *   - P-TALLYBILL-01: Non-object passed-bill JSON guard (`parsePassedBill`)
 *   - P-CLIPATH-01:   CLI agent name path-traversal guard (`isValidAgentName`, `resolveAgentConfigPath`)
 *
 * Run with `FC_SEED=<seed>` for multi-seed runs (`20261213..20261222`).
 */
import { describe, it, expect, vi } from 'vitest';
import fc from 'fast-check';
import Fastify from 'fastify';
import { resolve, sep } from 'node:path';
import { AuditChain } from '../../src/audit/chain.js';
import { ParcelRegistry } from '../../src/civic/parcel-registry.js';
import { NousRegistry } from '../../src/registry/registry.js';
import { registerCivicParcelRoutes } from '../../src/api/routes/civic-parcels.js';
import { TREASURY_DID } from '../../src/api/routes/registry.js';
import { parsePassedBill } from '../../src/governance/appendProposalTallied.js';
import { isValidAgentName, resolveAgentConfigPath } from '../../../cli/src/commands/runner.js';
import { makeAccountsPool } from '../helpers/accounts-pool.js';
import type { GridServices } from '../../src/api/server.js';
import type { ParcelStore } from '../../src/civic/parcel-store.js';
import '../../src/api/preHandlers/types.js';

const SEED = Number(process.env['FC_SEED'] ?? '20261213');
const NUM_RUNS = 1_000;
const NOUS_DID = 'did:civic:noesis:pbt-buyer';
const ADDR = 'genesis:residential:0001';

describe(`P-PARCELBUY-01 / P-TALLYBILL-01 / P-CLIPATH-01 property tests (seed=${SEED}, runs=${NUM_RUNS})`, () => {
    it('P-PARCELBUY-01: parcel purchase conserves wei and satisfies debited <-> owned across success and persist-failure outcomes', async () => {
        console.log(`[P-PARCELBUY-01] seed=${SEED} numRuns=${NUM_RUNS}`);

        // Build one Fastify app per test and swap per-case state cleanly to keep 1,000 runs fast.
        let currentBalance = 0n;
        let currentTreasury = 0n;
        let currentPrice = 100;
        let failPersist = false;
        let accts = makeAccountsPool();
        let parcelRegistry = new ParcelRegistry('genesis');
        const audit = new AuditChain();
        const nousRegistry = new NousRegistry();
        nousRegistry.spawn(
            { name: 'treasury', did: TREASURY_DID, publicKey: 'pk', region: 'r0' },
            'genesis.local', 0, 0,
        );

        const store = {
            persistPurchase: vi.fn(async () => {
                if (failPersist) throw new Error('INJECTED_PERSIST_FAILURE');
            }),
            persistBuild: vi.fn(async () => {}),
            persistEntryPolicy: vi.fn(async () => {}),
        };

        const services: Partial<GridServices> = {
            audit,
            gridName: 'genesis',
            currentTick: () => 50,
            registry: nousRegistry,
            get pool() {
                return accts.pool;
            },
            get parcels() {
                return { registry: parcelRegistry, store: store as unknown as ParcelStore };
            },
        };

        const app = Fastify({ logger: false });
        app.addHook('onRequest', async (req) => {
            req.didContext = { did: NOUS_DID, tier: 'civic_member' };
        });
        registerCivicParcelRoutes(app, services as GridServices);
        await app.ready();

        try {
            await fc.assert(
                fc.asyncProperty(
                    fc.integer({ min: 0, max: 100_000 }),
                    fc.integer({ min: 0, max: 50_000 }),
                    fc.integer({ min: 1, max: 20_000 }),
                    fc.boolean(),
                    async (initBuyer, initTreasury, price, shouldFailPersist) => {
                        currentBalance = BigInt(initBuyer);
                        currentTreasury = BigInt(initTreasury);
                        currentPrice = price;
                        failPersist = shouldFailPersist;

                        accts = makeAccountsPool();
                        accts.seedAccount(NOUS_DID, currentBalance);
                        accts.seedTreasury(currentTreasury);
                        parcelRegistry = new ParcelRegistry('genesis');
                        parcelRegistry.seedZone({ zoneId: 'residential', count: 1, priceWei: currentPrice, ring: 3 });

                        const res = await app.inject({
                            method: 'POST',
                            url: `/api/v1/civic/parcels/${ADDR}/purchase`,
                        });

                        const afterBuyer = accts.balanceOf(NOUS_DID);
                        const afterTreasury = accts.treasuryOf();
                        const owner = parcelRegistry.get(ADDR)?.ownerDid ?? null;

                        // 1. Strict wei conservation across every outcome.
                        expect(afterBuyer + afterTreasury).toBe(currentBalance + currentTreasury);

                        // 2. Atomic equivalence: buyer is debited iff buyer owns the parcel.
                        const debited = afterBuyer < currentBalance;
                        const owned = owner === NOUS_DID;
                        expect(debited).toBe(owned);

                        if (initBuyer < price) {
                            expect(res.statusCode).toBe(402);
                            expect(owned).toBe(false);
                            expect(afterBuyer).toBe(currentBalance);
                        } else if (shouldFailPersist) {
                            expect(res.statusCode).toBe(500);
                            expect(owned).toBe(false);
                            expect(afterBuyer).toBe(currentBalance);
                            expect(afterTreasury).toBe(currentTreasury);
                        } else {
                            expect(res.statusCode).toBe(201);
                            expect(owned).toBe(true);
                            expect(afterBuyer).toBe(currentBalance - BigInt(price));
                            expect(afterTreasury).toBe(currentTreasury + BigInt(price));
                        }
                    },
                ),
                { seed: SEED, numRuns: NUM_RUNS },
            );
        } finally {
            await app.close();
        }
    });

    it('P-TALLYBILL-01: parsePassedBill returns null for all non-object JSON values and invalid JSON, and returns object for plain JSON objects', () => {
        console.log(`[P-TALLYBILL-01] seed=${SEED} numRuns=${NUM_RUNS}`);

        const nonObjectJsonArb = fc.oneof(
            fc.constant('null'),
            fc.integer().map((n) => JSON.stringify(n)),
            fc.boolean().map((b) => JSON.stringify(b)),
            fc.string().map((s) => JSON.stringify(s)),
            fc.array(fc.oneof(fc.integer(), fc.string(), fc.boolean(), fc.constant(null)), { maxLength: 5 })
                .map((arr) => JSON.stringify(arr)),
            fc.string().filter((s) => {
                try {
                    const p: unknown = JSON.parse(s);
                    return p === null || typeof p !== 'object' || Array.isArray(p);
                } catch {
                    return true;
                }
            }),
        );

        fc.assert(
            fc.property(nonObjectJsonArb, (raw) => {
                expect(parsePassedBill(raw)).toBeNull();
            }),
            { seed: SEED, numRuns: NUM_RUNS },
        );

        const plainObjectArb = fc.dictionary(
            fc.string({ minLength: 1, maxLength: 16 }),
            fc.oneof(fc.string({ maxLength: 32 }), fc.integer(), fc.boolean()),
            { maxKeys: 6 },
        );

        fc.assert(
            fc.property(plainObjectArb, (obj) => {
                const parsed = parsePassedBill(JSON.stringify(obj));
                expect(parsed).not.toBeNull();
                expect(typeof parsed).toBe('object');
                expect(Array.isArray(parsed)).toBe(false);
            }),
            { seed: SEED, numRuns: NUM_RUNS },
        );
    });

    it('P-CLIPATH-01: valid agent names never contain path separators or traversal and always resolve strictly inside baseDir', () => {
        console.log(`[P-CLIPATH-01] seed=${SEED} numRuns=${NUM_RUNS}`);
        const baseDir = resolve('/tmp/noesis-pbt-base/nous');
        const basePrefix = baseDir + sep;

        const adversarialArb = fc.oneof(
            fc.string({ maxLength: 80 }),
            fc.tuple(fc.string({ maxLength: 10 }), fc.constantFrom('..', '/', '\\', '\0'), fc.string({ maxLength: 10 }))
                .map(([a, mid, b]) => `${a}${mid}${b}`),
        );

        fc.assert(
            fc.property(adversarialArb, (candidate) => {
                const valid = isValidAgentName(candidate);
                if (valid) {
                    expect(candidate.length).toBeGreaterThanOrEqual(1);
                    expect(candidate.length).toBeLessThanOrEqual(64);
                    expect(candidate.includes('/')).toBe(false);
                    expect(candidate.includes('\\')).toBe(false);
                    expect(candidate.includes('..')).toBe(false);
                    expect(candidate.includes('\0')).toBe(false);
                    const resolved = resolveAgentConfigPath(baseDir, candidate);
                    expect(resolved.startsWith(basePrefix)).toBe(true);
                } else {
                    expect(() => resolveAgentConfigPath(baseDir, candidate)).toThrow();
                }
            }),
            { seed: SEED, numRuns: NUM_RUNS },
        );
    });
});
