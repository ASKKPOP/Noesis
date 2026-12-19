/**
 * Triple Verification (Class A, 10 seeds 20261213..20261222) — Type-B Sponsorship Bond Refund,
 * Sponsor AuthZ, and Atomic Ceremony State Transitions.
 *
 *   P-TYPEB-REFUND-01  At-most-once refund, treasury+sponsor wei conservation, refund/slash
 *                      mutual exclusion, and treasury-shortfall rollback under concurrent bursts.
 *   P-TYPEB-REFUND-02  Only the registered sponsor (civic_member) or government may refund a
 *                      bond; non-sponsor civic members, visitors, and unauthenticated callers
 *                      are rejected and never mutate balances or bond state.
 *   P-TYPEB-STATE-01   Polis-alpha charter approval and Polis-beta sponsorship finalization each
 *                      transition to issued at most once and emit at most one audit event.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import Fastify from 'fastify';
import { TypeBRegistryStore } from '../../src/typeb/type-b-registry-store.js';
import { registerRegistryTypeBRoutes } from '../../src/api/routes/registry-type-b.js';
import { REFUND_ELIGIBLE_TICKS } from '../../src/typeb/registry-types.js';
import type { GridServices } from '../../src/api/server.js';
import type { DIDContext } from '../../src/api/preHandlers/types.js';
import { AuditChain } from '../../src/audit/chain.js';
import { makeTypeBRegistryPool, type TypeBRow } from '../helpers/type-b-registry-pool.js';

const SEED = Number(process.env.FC_SEED ?? 20261213);
const RUNS = Number(process.env.FC_RUNS ?? 1000);
console.log(`[type-b-refund.property] seed=${SEED} runs=${RUNS}`);

const GRID = 'genesis';
const REQ_ID = 'req-prop-1';
const SPONSOR = 'did:civic:noesis:sponsor-a';
const OTHER_CIVIC = 'did:civic:noesis:intruder-b';
const VISITOR_DID = 'did:noesis:visitor:guest-c';
const GOV_DID = 'did:gov:noesis:session-d';

type BurstOp =
    | { kind: 'refund_sponsor'; meetsMinimums: boolean; tickDelta: number }
    | { kind: 'refund_gov'; meetsMinimums: boolean; tickDelta: number }
    | { kind: 'refund_other'; meetsMinimums: boolean; tickDelta: number }
    | { kind: 'refund_visitor'; meetsMinimums: boolean; tickDelta: number }
    | { kind: 'slash'; tickDelta: number };

const burstOpArb: fc.Arbitrary<BurstOp> = fc.oneof(
    fc.record({
        kind: fc.constant('refund_sponsor' as const),
        meetsMinimums: fc.boolean(),
        tickDelta: fc.integer({ min: -10, max: 10 }),
    }),
    fc.record({
        kind: fc.constant('refund_gov' as const),
        meetsMinimums: fc.boolean(),
        tickDelta: fc.integer({ min: -10, max: 10 }),
    }),
    fc.record({
        kind: fc.constant('refund_other' as const),
        meetsMinimums: fc.boolean(),
        tickDelta: fc.integer({ min: -10, max: 10 }),
    }),
    fc.record({
        kind: fc.constant('refund_visitor' as const),
        meetsMinimums: fc.boolean(),
        tickDelta: fc.integer({ min: -10, max: 10 }),
    }),
    fc.record({
        kind: fc.constant('slash' as const),
        tickDelta: fc.integer({ min: -10, max: 10 }),
    }),
);

function issuedBeta(bondAmount: number, filedTick: number): TypeBRow {
    return {
        grid_name: GRID,
        request_id: REQ_ID,
        ceremony: 'beta',
        status: 'issued',
        type_b_did: 'did:noesis:nous:typeb:prop01',
        sponsor_did: SPONSOR,
        purpose: 'property test agent',
        bond_amount: bondAmount,
        filed_tick: filedTick,
        eligible_tick: filedTick,
    };
}

describe('Type-B Bond Refund & State Transition Properties', () => {
    it('P-GOALBOND-01 & P-GOALBOND-02: concurrent refund/slash bursts conserve wei, enforce at-most-once & mutex, and reject non-sponsors', async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.integer({ min: 1, max: 50_000 }),
                fc.integer({ min: 0, max: 100_000 }),
                fc.integer({ min: 0, max: 50_000 }),
                fc.integer({ min: 0, max: 1000 }),
                fc.constantFrom('met' as const, 'unmet' as const, 'unverified' as const),
                fc.array(burstOpArb, { minLength: 1, maxLength: 10 }),
                async (bond, initTreasury, initSponsorBal, filedTick, evidence, ops) => {
                    const db = makeTypeBRegistryPool({ yieldBetweenOps: true });
                    db.seedRow(issuedBeta(bond, filedTick));
                    db.seedTreasury(initTreasury, GRID);
                    db.seedAccount(SPONSOR, initSponsorBal, GRID);
                    db.seedAccount(OTHER_CIVIC, 0, GRID);
                    const audit = new AuditChain();
                    const store = new TypeBRegistryStore(db.pool, audit, async () => evidence);

                    const eligibleAt = filedTick + REFUND_ELIGIBLE_TICKS;
                    const outcomes = await Promise.all(ops.map(async (op) => {
                        const tick = Math.max(0, eligibleAt + op.tickDelta);
                        if (op.kind === 'slash') {
                            const r = await store.slashBond({ gridName: GRID, requestId: REQ_ID, tick });
                            return { op, r };
                        }
                        const caller = op.kind === 'refund_sponsor'
                            ? { did: SPONSOR, tier: 'civic_member' }
                            : op.kind === 'refund_gov'
                                ? { did: GOV_DID, tier: 'government' }
                                : op.kind === 'refund_other'
                                    ? { did: OTHER_CIVIC, tier: 'civic_member' }
                                    : { did: VISITOR_DID, tier: 'visitor' };
                        const legacyCallerArgs = { meetsMinimums: op.meetsMinimums, settleTreasury: false };
                        const r = await store.refundBond({
                            ...legacyCallerArgs,
                            gridName: GRID,
                            requestId: REQ_ID,
                            tick,
                            callerDid: caller.did,
                            callerTier: caller.tier,
                        });
                        return { op, r };
                    }));

                    const refundWins = outcomes.filter((o) => o.op.kind !== 'slash' && o.r.ok);
                    const slashWins = outcomes.filter((o) => o.op.kind === 'slash' && o.r.ok);
                    const nonSponsorWins = outcomes.filter(
                        (o) => (o.op.kind === 'refund_other' || o.op.kind === 'refund_visitor') && o.r.ok,
                    );

                    // P-GOALBOND-01: caller-provided legacy flags cannot establish civic eligibility.
                    if (evidence !== 'met') expect(refundWins).toHaveLength(0);
                    // P-TYPEB-REFUND-02: non-sponsors never win
                    expect(nonSponsorWins).toHaveLength(0);
                    expect(db.balanceOf(OTHER_CIVIC, GRID)).toBe(0n);

                    // P-TYPEB-REFUND-01: at-most-once refund & mutual exclusion with slash
                    expect(refundWins.length).toBeLessThanOrEqual(1);
                    expect(slashWins.length).toBeLessThanOrEqual(1);
                    expect(refundWins.length + slashWins.length).toBeLessThanOrEqual(1);

                    // P-TYPEB-REFUND-01: wei conservation
                    const totalBefore = BigInt(initTreasury) + BigInt(initSponsorBal);
                    const totalAfter = db.treasuryOf(GRID) + db.balanceOf(SPONSOR, GRID) + db.balanceOf(OTHER_CIVIC, GRID);
                    expect(totalAfter).toBe(totalBefore);
                    expect(db.treasuryOf(GRID)).toBeGreaterThanOrEqual(0n);

                    // Treasury shortfall never drains & rolls back bond_amount if no slash occurred
                    if (initTreasury < bond) {
                        expect(refundWins).toHaveLength(0);
                        if (slashWins.length === 0) {
                            expect(db.getRow(GRID, REQ_ID)?.bond_amount).toBe(bond);
                        }
                    }

                    if (refundWins.length === 1) {
                        expect(evidence).toBe('met');
                        expect(refundWins[0]!.op).toMatchObject({ tickDelta: expect.any(Number) });
                        const winningOp = refundWins[0]!.op;
                        expect(winningOp.tickDelta).toBeGreaterThanOrEqual(0);
                        expect(db.treasuryOf(GRID)).toBe(BigInt(initTreasury) - BigInt(bond));
                        expect(db.balanceOf(SPONSOR, GRID)).toBe(BigInt(initSponsorBal) + BigInt(bond));
                        expect(db.getRow(GRID, REQ_ID)?.bond_amount).toBe(0);
                    } else {
                        expect(db.treasuryOf(GRID)).toBe(BigInt(initTreasury));
                        expect(db.balanceOf(SPONSOR, GRID)).toBe(BigInt(initSponsorBal));
                    }

                    // Audit counts match committed outcomes exactly
                    expect(audit.query({ eventType: 'registry.sponsorship_bond_refunded' })).toHaveLength(refundWins.length);
                    expect(audit.query({ eventType: 'registry.sponsorship_bond_slashed' })).toHaveLength(slashWins.length);
                },
            ),
            { seed: SEED, numRuns: RUNS },
        );
    }, 30_000);

    it('P-GOALBOND-01: HTTP route concurrent burst rejects all legacy flags without verified evidence', async () => {
        type CallerKind = 'sponsor' | 'gov' | 'other' | 'visitor' | 'anon';
        const callerArb = fc.constantFrom<CallerKind>('sponsor', 'gov', 'other', 'visitor', 'anon');

        await fc.assert(
            fc.asyncProperty(
                fc.integer({ min: 1, max: 20_000 }),
                fc.integer({ min: 0, max: 40_000 }),
                fc.array(fc.tuple(callerArb, fc.boolean()), { minLength: 1, maxLength: 6 }),
                async (bond, initTreasury, callers) => {
                    const db = makeTypeBRegistryPool({ yieldBetweenOps: true });
                    db.seedRow(issuedBeta(bond, 0));
                    db.seedTreasury(initTreasury, GRID);
                    db.seedAccount(SPONSOR, 500, GRID);
                    const audit = new AuditChain();
                    const services = {
                        gridName: GRID,
                        currentTick: () => REFUND_ELIGIBLE_TICKS + 10,
                        pool: db.pool,
                        audit,
                    } as unknown as GridServices;

                    const app = Fastify({ logger: false });
                    app.addHook('onRequest', async (req) => {
                        const header = req.headers['x-test-caller'];
                        const ctxMap: Record<string, DIDContext | undefined> = {
                            sponsor: { did: SPONSOR, tier: 'civic_member' },
                            gov: { did: GOV_DID, tier: 'government' },
                            other: { did: OTHER_CIVIC, tier: 'civic_member' },
                            visitor: { did: VISITOR_DID, tier: 'visitor' },
                            anon: undefined,
                        };
                        req.didContext = typeof header === 'string' ? ctxMap[header] : undefined;
                    });
                    registerRegistryTypeBRoutes(app, services);

                    try {
                        const responses = await Promise.all(
                            callers.map(async ([caller, meetsMinimums]) => {
                                const res = await app.inject({
                                    method: 'POST',
                                    url: `/api/v1/registry/type-b/${REQ_ID}/bond-refund`,
                                    headers: { 'x-test-caller': caller },
                                    payload: { meets_minimums: meetsMinimums },
                                });
                                return { caller, statusCode: res.statusCode };
                            }),
                        );

                        const okResponses = responses.filter((r) => r.statusCode === 201);
                        expect(okResponses).toHaveLength(0);
                        expect(db.getRow(GRID, REQ_ID)?.bond_amount).toBe(bond);
                        for (const r of responses) {
                            if (r.caller === 'sponsor' || r.caller === 'gov') expect(r.statusCode).toBe(409);
                            if (r.caller === 'anon') expect(r.statusCode).toBe(401);
                            if (r.caller === 'other' || r.caller === 'visitor') expect(r.statusCode).toBe(403);
                        }
                        if (initTreasury < bond) {
                            expect(okResponses).toHaveLength(0);
                            expect(db.getRow(GRID, REQ_ID)?.bond_amount).toBe(bond);
                        }
                        expect(db.treasuryOf(GRID) + db.balanceOf(SPONSOR, GRID)).toBe(BigInt(initTreasury) + 500n);
                        expect(db.balanceOf(OTHER_CIVIC, GRID)).toBe(0n);
                        expect(db.balanceOf(GOV_DID, GRID)).toBe(0n);
                    } finally {
                        await app.close();
                    }
                },
            ),
            { seed: SEED + 1, numRuns: RUNS },
        );
    }, 30_000);

    it('P-TYPEB-STATE-01: concurrent approveCharter & finalizeSponsorship each issue at most once', async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.integer({ min: 100, max: 50_000 }),
                fc.array(fc.integer({ min: -50, max: 50 }), { minLength: 2, maxLength: 8 }),
                fc.array(fc.integer({ min: -50, max: 50 }), { minLength: 2, maxLength: 8 }),
                async (eligibleTick, alphaDeltas, betaDeltas) => {
                    const db = makeTypeBRegistryPool({ yieldBetweenOps: true });
                    db.seedRow({
                        grid_name: GRID,
                        request_id: 'alpha-1',
                        ceremony: 'alpha',
                        status: 'pending_review',
                        type_b_did: 'did:noesis:nous:typeb:alpha1',
                        sponsor_did: SPONSOR,
                        purpose: 'charter test',
                        bond_amount: 0,
                        filed_tick: 0,
                        eligible_tick: eligibleTick,
                    });
                    db.seedRow({
                        grid_name: GRID,
                        request_id: 'beta-1',
                        ceremony: 'beta',
                        status: 'comment_window',
                        type_b_did: 'did:noesis:nous:typeb:beta1',
                        sponsor_did: SPONSOR,
                        purpose: 'sponsor test',
                        bond_amount: 1000,
                        filed_tick: 0,
                        eligible_tick: eligibleTick,
                    });
                    const audit = new AuditChain();
                    const store = new TypeBRegistryStore(db.pool, audit);

                    const alphaRes = await Promise.all(
                        alphaDeltas.map(async (d) => {
                            const tick = Math.max(0, eligibleTick + d);
                            const r = await store.approveCharter({ gridName: GRID, requestId: 'alpha-1', tick });
                            return { tick, r };
                        }),
                    );
                    const betaRes = await Promise.all(
                        betaDeltas.map(async (d) => {
                            const tick = Math.max(0, eligibleTick + d);
                            const r = await store.finalizeSponsorship({ gridName: GRID, requestId: 'beta-1', tick });
                            return { tick, r };
                        }),
                    );

                    const alphaWins = alphaRes.filter((x) => x.r.ok);
                    const betaWins = betaRes.filter((x) => x.r.ok);

                    expect(alphaWins.length).toBeLessThanOrEqual(1);
                    expect(betaWins.length).toBeLessThanOrEqual(1);
                    for (const w of alphaWins) expect(w.tick).toBeGreaterThanOrEqual(eligibleTick);
                    for (const w of betaWins) expect(w.tick).toBeGreaterThanOrEqual(eligibleTick);

                    const anyAlphaEligible = alphaDeltas.some((d) => Math.max(0, eligibleTick + d) >= eligibleTick);
                    const anyBetaEligible = betaDeltas.some((d) => Math.max(0, eligibleTick + d) >= eligibleTick);
                    expect(alphaWins.length).toBe(anyAlphaEligible ? 1 : 0);
                    expect(betaWins.length).toBe(anyBetaEligible ? 1 : 0);

                    expect(audit.query({ eventType: 'registry.type_b_chartered' })).toHaveLength(alphaWins.length);
                    expect(audit.query({ eventType: 'registry.type_b_sponsored' })).toHaveLength(betaWins.length);
                },
            ),
            { seed: SEED + 2, numRuns: RUNS },
        );
    }, 30_000);
});
