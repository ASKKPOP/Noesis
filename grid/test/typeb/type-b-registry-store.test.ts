/**
 * Phase 37b Type B Registry (Plan 1 & Plan 2) — Polis-α charter + Polis-β sponsor ceremonies,
 * plus atomic bond-refund, sponsor AuthZ, concurrent double-refund & refund-vs-slash race guards.
 */
import { describe, it, expect } from 'vitest';
import { TypeBRegistryStore } from '../../src/typeb/type-b-registry-store.js';
import { AuditChain } from '../../src/audit/chain.js';
import { makeTypeBRegistryPool, type TypeBRow } from '../helpers/type-b-registry-pool.js';

const SPONSOR = 'did:civic:noesis:founder';
const OTHER_CIVIC = 'did:civic:noesis:intruder';
const GOV_DID = 'did:gov:noesis:session';

function betaRow(overrides: Partial<TypeBRow> = {}): TypeBRow {
    return {
        grid_name: 'genesis',
        request_id: 'req1',
        ceremony: 'beta',
        status: 'issued',
        type_b_did: 'did:noesis:nous:typeb:b',
        sponsor_did: SPONSOR,
        purpose: 'a market maker',
        bond_amount: 1000,
        filed_tick: 0,
        eligible_tick: 0,
        ...overrides,
    };
}

function alphaRow(overrides: Partial<TypeBRow> = {}): TypeBRow {
    return {
        grid_name: 'genesis',
        request_id: 'req1',
        ceremony: 'alpha',
        status: 'pending_review',
        type_b_did: 'did:noesis:nous:typeb:abc',
        sponsor_did: SPONSOR,
        purpose: 'a research librarian',
        bond_amount: 0,
        filed_tick: 0,
        eligible_tick: 50,
        ...overrides,
    };
}

describe('Polis-α charter', () => {
    it('files a pending charter when under the quarter limit', async () => {
        const db = makeTypeBRegistryPool();
        const r = await new TypeBRegistryStore(db.pool, new AuditChain()).fileCharter({ gridName: 'genesis', sponsorDid: SPONSOR, purpose: 'a research librarian', tick: 100 });
        expect(r?.typeBDid).toMatch(/^did:noesis:nous:typeb:[0-9a-f]{16}$/i);
        expect(r?.eligibleTick).toBeGreaterThan(100);
    });
    it('returns null when the quarter charter limit (5) is reached', async () => {
        const db = makeTypeBRegistryPool();
        for (let i = 0; i < 5; i += 1) {
            db.seedRow(alphaRow({ request_id: `alpha-${i}`, filed_tick: 90 + i }));
        }
        expect(await new TypeBRegistryStore(db.pool, new AuditChain()).fileCharter({ gridName: 'genesis', sponsorDid: SPONSOR, purpose: 'x', tick: 100 })).toBeNull();
    });
    it('approves after the review window → registry.type_b_chartered (hashed DIDs)', async () => {
        const db = makeTypeBRegistryPool();
        db.seedRow(alphaRow());
        const audit = new AuditChain();
        const r = await new TypeBRegistryStore(db.pool, audit)
            .approveCharter({ gridName: 'genesis', requestId: 'req1', tick: 99999 });
        expect(r).toEqual({ ok: true, typeBDid: 'did:noesis:nous:typeb:abc' });
        const ev = audit.query({ eventType: 'registry.type_b_chartered' });
        expect(ev).toHaveLength(1);
        expect(JSON.stringify(ev[0].payload)).not.toContain(SPONSOR);
    });
    it('rejects approval before the review window (too_early)', async () => {
        const db = makeTypeBRegistryPool();
        db.seedRow(alphaRow({ eligible_tick: 99999 }));
        const r = await new TypeBRegistryStore(db.pool, new AuditChain())
            .approveCharter({ gridName: 'genesis', requestId: 'req1', tick: 100 });
        expect(r).toEqual({ ok: false, reason: 'too_early' });
    });
    it('concurrent approveCharter burst issues at most once and emits exactly one audit event', async () => {
        const db = makeTypeBRegistryPool();
        db.seedRow(alphaRow());
        const audit = new AuditChain();
        const store = new TypeBRegistryStore(db.pool, audit);
        const results = await Promise.all(
            Array.from({ length: 8 }, () => store.approveCharter({ gridName: 'genesis', requestId: 'req1', tick: 99999 })),
        );
        expect(results.filter((x) => x.ok)).toHaveLength(1);
        expect(results.filter((x) => !x.ok && x.reason === 'bad_state')).toHaveLength(7);
        expect(audit.query({ eventType: 'registry.type_b_chartered' })).toHaveLength(1);
    });
});

describe('Polis-β sponsor', () => {
    it('posts a sufficient bond → registry.sponsorship_bond_posted', async () => {
        const db = makeTypeBRegistryPool();
        const audit = new AuditChain();
        const r = await new TypeBRegistryStore(db.pool, audit).postSponsorBond({ gridName: 'genesis', sponsorDid: SPONSOR, purpose: 'a market maker', bondAmount: 1000, activeTypeBCount: 0, tick: 100 });
        expect(r?.typeBDid).toMatch(/^did:noesis:nous:typeb:/);
        expect(audit.query({ eventType: 'registry.sponsorship_bond_posted' })).toHaveLength(1);
    });
    it('rejects a bond below the nonlinear required amount', async () => {
        const db = makeTypeBRegistryPool();
        expect(await new TypeBRegistryStore(db.pool, new AuditChain()).postSponsorBond({ gridName: 'genesis', sponsorDid: SPONSOR, purpose: 'x', bondAmount: 500, activeTypeBCount: 0, tick: 100 })).toBeNull();
    });
    it('finalizes after the comment window → registry.type_b_sponsored', async () => {
        const db = makeTypeBRegistryPool();
        db.seedRow(betaRow({ status: 'comment_window', type_b_did: 'did:noesis:nous:typeb:zzz', eligible_tick: 50 }));
        const audit = new AuditChain();
        const r = await new TypeBRegistryStore(db.pool, audit)
            .finalizeSponsorship({ gridName: 'genesis', requestId: 'req1', tick: 99999 });
        expect(r).toEqual({ ok: true, typeBDid: 'did:noesis:nous:typeb:zzz' });
        expect(audit.query({ eventType: 'registry.type_b_sponsored' })).toHaveLength(1);
    });
    it('concurrent finalizeSponsorship burst issues at most once and emits exactly one audit event', async () => {
        const db = makeTypeBRegistryPool();
        db.seedRow(betaRow({ status: 'comment_window', eligible_tick: 50 }));
        const audit = new AuditChain();
        const store = new TypeBRegistryStore(db.pool, audit);
        const results = await Promise.all(
            Array.from({ length: 8 }, () => store.finalizeSponsorship({ gridName: 'genesis', requestId: 'req1', tick: 99999 })),
        );
        expect(results.filter((x) => x.ok)).toHaveLength(1);
        expect(results.filter((x) => !x.ok && x.reason === 'bad_state')).toHaveLength(7);
        expect(audit.query({ eventType: 'registry.type_b_sponsored' })).toHaveLength(1);
    });
});

describe('Polis-β bond refund / slash (Plan 2 + atomic TOCTOU & AuthZ guards)', () => {
    it('P-GOALBOND-01: regressed seed cannot release an unverified bond, even via a direct store call', async () => {
        const db = makeTypeBRegistryPool();
        db.seedRow(betaRow({ bond_amount: 1, filed_tick: 0 }));
        db.seedTreasury(1);
        db.seedAccount(SPONSOR, 0);
        const audit = new AuditChain();
        const args = { gridName: 'genesis', requestId: 'req1', tick: 99_999_999,
            callerDid: GOV_DID, callerTier: 'government', meetsMinimums: false, settleTreasury: false };
        for (const store of [new TypeBRegistryStore(db.pool, audit),
            new TypeBRegistryStore(db.pool, audit, async () => 'unverified')]) {
            expect(await store.refundBond(args)).toEqual({ ok: false, reason: 'eligibility_unverified' });
        }
        expect(db.getRow('genesis', 'req1')?.bond_amount).toBe(1);
        expect(db.treasuryOf()).toBe(1n);
        expect(db.balanceOf(SPONSOR)).toBe(0n);
        expect(audit.query({ eventType: 'registry.sponsorship_bond_refunded' })).toHaveLength(0);
        // The old caller and settlement switches cannot bypass the trusted positive fixture either.
        const verified = new TypeBRegistryStore(db.pool, audit, async () => 'met');
        expect(await verified.refundBond({ ...args, callerDid: '', callerTier: 'government' })).toEqual({ ok: false, reason: 'not_sponsor' });
    });
    it('P-GOALBONDCLK-03: clock advancement before commit rolls back registry and ledger settlement', async () => {
        const db = makeTypeBRegistryPool();
        db.seedRow(betaRow({ bond_amount: 1 }));
        db.seedTreasury(1);
        db.seedAccount(SPONSOR, 0);
        const audit = new AuditChain();
        const tick = 99_999_999;
        let reads = 0;
        const verify = Object.assign(async () => 'met' as const, { lifetimeTick: () => ++reads >= 3 ? tick+1 : tick });
        const result = await new TypeBRegistryStore(db.pool, audit, verify).refundBond({ gridName: 'genesis', requestId: 'req1', tick, callerDid: SPONSOR, callerTier: 'civic_member' });
        expect(result).toEqual({ ok: false, reason: 'eligibility_unverified' });
        expect(db.getRow('genesis', 'req1')?.bond_amount).toBe(1);
        expect(db.treasuryOf()).toBe(1n);
        expect(db.balanceOf(SPONSOR)).toBe(0n);
        expect(db.txStats().rollbacks).toBe(1);
        expect(audit.query({ eventType: 'registry.sponsorship_bond_refunded' })).toHaveLength(0);
    });
    it('refunds after 12mo when minimums are met → registry.sponsorship_bond_refunded', async () => {
        const db = makeTypeBRegistryPool();
        db.seedRow(betaRow());
        db.seedTreasury(5000);
        db.seedAccount(SPONSOR, 0);
        const audit = new AuditChain();
        const r = await new TypeBRegistryStore(db.pool, audit, async () => 'met').refundBond({ gridName: 'genesis', requestId: 'req1', callerDid: SPONSOR, callerTier: 'civic_member', tick: 99_999_999 });
        expect(r).toEqual({ ok: true, amount: 1000, sponsorDid: SPONSOR });
        expect(db.getRow('genesis', 'req1')?.bond_amount).toBe(0);
        expect(audit.query({ eventType: 'registry.sponsorship_bond_refunded' })).toHaveLength(1);
    });
    it('rejects a refund before the 12mo window (too_early)', async () => {
        const db = makeTypeBRegistryPool();
        db.seedRow(betaRow({ filed_tick: 99_999_999 }));
        const r = await new TypeBRegistryStore(db.pool, new AuditChain()).refundBond({ gridName: 'genesis', requestId: 'req1', callerDid: SPONSOR, callerTier: 'civic_member', tick: 100 });
        expect(r).toEqual({ ok: false, reason: 'too_early' });
        expect(db.getRow('genesis', 'req1')?.bond_amount).toBe(1000);
    });
    it('rejects refund by a non-sponsor civic member (not_sponsor) and allows government override', async () => {
        const db = makeTypeBRegistryPool();
        db.seedRow(betaRow());
        db.seedTreasury(5000);
        db.seedAccount(SPONSOR, 100);
        const audit = new AuditChain();
        const store = new TypeBRegistryStore(db.pool, audit, async () => 'met');

        const denied = await store.refundBond({
            gridName: 'genesis',
            requestId: 'req1',
            tick: 99_999_999,
            callerDid: OTHER_CIVIC,
            callerTier: 'civic_member',
        });
        expect(denied).toEqual({ ok: false, reason: 'not_sponsor' });
        expect(db.getRow('genesis', 'req1')?.bond_amount).toBe(1000);
        expect(db.treasuryOf()).toBe(5000n);
        expect(db.balanceOf(SPONSOR)).toBe(100n);

        const allowedGov = await store.refundBond({
            gridName: 'genesis',
            requestId: 'req1',
            tick: 99_999_999,
            callerDid: GOV_DID,
            callerTier: 'government',
        });
        expect(allowedGov).toEqual({ ok: true, amount: 1000, sponsorDid: SPONSOR });
        expect(db.getRow('genesis', 'req1')?.bond_amount).toBe(0);
        expect(db.treasuryOf()).toBe(4000n);
        expect(db.balanceOf(SPONSOR)).toBe(1100n);
    });
    it('rolls back bond_amount=0 when treasury lacks wei (no stranded bond)', async () => {
        const db = makeTypeBRegistryPool();
        db.seedRow(betaRow({ bond_amount: 1000 }));
        db.seedTreasury(500);
        db.seedAccount(SPONSOR, 0);
        const audit = new AuditChain();
        const r = await new TypeBRegistryStore(db.pool, audit, async () => 'met').refundBond({
            gridName: 'genesis',
            requestId: 'req1',
            tick: 99_999_999,
            callerDid: SPONSOR,
            callerTier: 'civic_member',
        });
        expect(r).toEqual({ ok: false, reason: 'insufficient_treasury_wei' });
        expect(db.getRow('genesis', 'req1')?.bond_amount).toBe(1000);
        expect(db.treasuryOf()).toBe(500n);
        expect(db.balanceOf(SPONSOR)).toBe(0n);
        expect(audit.query({ eventType: 'registry.sponsorship_bond_refunded' })).toHaveLength(0);
    });
    it('concurrent double-refund burst refunds at most once and conserves treasury wei', async () => {
        const db = makeTypeBRegistryPool();
        db.seedRow(betaRow({ bond_amount: 1000 }));
        db.seedTreasury(10_000);
        db.seedAccount(SPONSOR, 200);
        const audit = new AuditChain();
        const store = new TypeBRegistryStore(db.pool, audit, async () => 'met');

        const results = await Promise.all(
            Array.from({ length: 12 }, () => store.refundBond({
                gridName: 'genesis',
                requestId: 'req1',
                tick: 99_999_999,
                callerDid: SPONSOR,
                callerTier: 'civic_member',
            })),
        );
        expect(results.filter((x) => x.ok)).toHaveLength(1);
        expect(results.filter((x) => !x.ok && x.reason === 'bad_state')).toHaveLength(11);
        expect(db.treasuryOf()).toBe(9_000n);
        expect(db.balanceOf(SPONSOR)).toBe(1_200n);
        expect(db.treasuryOf() + db.balanceOf(SPONSOR)).toBe(10_200n);
        expect(audit.query({ eventType: 'registry.sponsorship_bond_refunded' })).toHaveLength(1);
    });
    it('concurrent refund vs slash race executes at most one of the two (mutual exclusion)', async () => {
        const db = makeTypeBRegistryPool();
        db.seedRow(betaRow({ bond_amount: 1000 }));
        db.seedTreasury(5_000);
        db.seedAccount(SPONSOR, 0);
        const audit = new AuditChain();
        const store = new TypeBRegistryStore(db.pool, audit, async () => 'met');

        const [refundRes, slashRes] = await Promise.all([
            store.refundBond({
                gridName: 'genesis',
                requestId: 'req1',
                tick: 99_999_999,
                callerDid: SPONSOR,
                callerTier: 'civic_member',
            }),
            store.slashBond({ gridName: 'genesis', requestId: 'req1', tick: 99_999_999 }),
        ]);

        const okCount = Number(refundRes.ok) + Number(slashRes.ok);
        expect(okCount).toBe(1);
        if (refundRes.ok) {
            expect(slashRes).toEqual({ ok: false, reason: 'bad_state' });
            expect(db.treasuryOf()).toBe(4_000n);
            expect(db.balanceOf(SPONSOR)).toBe(1_000n);
            expect(audit.query({ eventType: 'registry.sponsorship_bond_refunded' })).toHaveLength(1);
            expect(audit.query({ eventType: 'registry.sponsorship_bond_slashed' })).toHaveLength(0);
        } else {
            expect(refundRes).toEqual({ ok: false, reason: 'bad_state' });
            expect(db.treasuryOf()).toBe(5_000n);
            expect(db.balanceOf(SPONSOR)).toBe(0n);
            expect(audit.query({ eventType: 'registry.sponsorship_bond_refunded' })).toHaveLength(0);
            expect(audit.query({ eventType: 'registry.sponsorship_bond_slashed' })).toHaveLength(1);
        }
    });
    it('slashes a bond on sanction → registry.sponsorship_bond_slashed', async () => {
        const db = makeTypeBRegistryPool();
        db.seedRow(betaRow());
        const audit = new AuditChain();
        const r = await new TypeBRegistryStore(db.pool, audit, async () => 'met').slashBond({ gridName: 'genesis', requestId: 'req1', tick: 500 });
        expect(r).toEqual({ ok: true, amount: 1000 });
        expect(db.getRow('genesis', 'req1')?.bond_amount).toBe(0);
        expect(audit.query({ eventType: 'registry.sponsorship_bond_slashed' })).toHaveLength(1);
    });
});

describe('Polis-γ spawnByParent (Plan 2 — store, gated route)', () => {
    it('emits registry.type_b_spawned_by_parent (hashed DIDs)', async () => {
        const db = makeTypeBRegistryPool();
        const audit = new AuditChain();
        const r = await new TypeBRegistryStore(db.pool, audit, async () => 'met').spawnByParent({ gridName: 'genesis', parentDid: 'did:noesis:nous:elder', purpose: 'a child', tick: 7 });
        expect(r.typeBDid).toMatch(/^did:noesis:nous:typeb:/);
        const ev = audit.query({ eventType: 'registry.type_b_spawned_by_parent' });
        expect(ev).toHaveLength(1);
        expect((ev[0].payload as Record<string, unknown>).parent_did_hash).toMatch(/^[0-9a-f]{64}$/i);
    });
});
