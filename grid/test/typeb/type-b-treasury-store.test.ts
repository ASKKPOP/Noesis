/**
 * Phase 45b Treasury Operations (Plan 1) — TypeBTreasuryStore. endow / dormancy / donate+revive.
 * INVARIANT: never bios.death (enforced separately by check-treasury-no-bios-death.mjs).
 */
import { describe, it, expect, vi } from 'vitest';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { TypeBTreasuryStore } from '../../src/typeb/type-b-treasury-store.js';
import { AuditChain } from '../../src/audit/chain.js';
import { makeTypeBTreasuryDb } from '../helpers/type-b-treasury-db.js';

function pool(rows: unknown[] = []): Pool {
    return { query: vi.fn().mockResolvedValue([rows as RowDataPacket[], {}]) } as unknown as Pool;
}
const DID = 'did:noesis:nous:auto:abc123';

describe('TypeBTreasuryStore.endow', () => {
    it('moves the wei from the civic treasury + emits treasury.endowment_granted (hashed DID)', async () => {
        const db = await makeTypeBTreasuryDb(); const audit = new AuditChain();
        db.seedTreasury(20_000n);
        const r = await new TypeBTreasuryStore(db.pool, audit).endow({ gridName: 'genesis', typeBDid: DID, amountWei: 12_000n, tick: 5 });
        expect(r).toEqual({ balance: 12_000n, treasuryBalance: 8_000n });
        expect(db.treasuryOf()).toBe(8_000n);
        expect(db.typeBOf(DID)).toMatchObject({ bios_balance: 12_000n, status: 'active', runway_months: 12 });
        const ev = audit.query({ eventType: 'treasury.endowment_granted' });
        expect(ev).toHaveLength(1);
        expect((ev[0].payload as Record<string, unknown>).endowment_amount).toBe(12000);
        expect((ev[0].payload as Record<string, unknown>).runway_months).toBe(12);
        expect(JSON.stringify(ev[0].payload)).not.toContain(DID);
    });
    it('adds to an existing treasury and makes a dormant one active', async () => {
        const db = await makeTypeBTreasuryDb(); const audit = new AuditChain();
        db.seedTreasury(500n); db.seedTypeB(DID, { bios_balance: 30n, status: 'dormant' });
        const r = await new TypeBTreasuryStore(db.pool, audit).endow({ gridName: 'genesis', typeBDid: DID, amountWei: 500n, runwayMonths: 6, tick: 5 });
        expect(r).toEqual({ balance: 530n, treasuryBalance: 0n });
        expect(db.typeBOf(DID)).toMatchObject({ bios_balance: 530n, status: 'active', runway_months: 6 });
    });
    it('throws insufficient_treasury_wei and changes nothing when the civic treasury is short', async () => {
        const db = await makeTypeBTreasuryDb(); const audit = new AuditChain();
        db.seedTreasury(99n); db.seedTypeB(DID, { bios_balance: 4n, status: 'dormant' });
        await expect(new TypeBTreasuryStore(db.pool, audit).endow({ gridName: 'genesis', typeBDid: DID, amountWei: 100n, tick: 1 })).rejects.toThrow('insufficient_treasury_wei');
        expect(db.treasuryOf()).toBe(99n);
        expect(db.typeBOf(DID)).toMatchObject({ bios_balance: 4n, status: 'dormant' });
        expect(audit.query({ eventType: 'treasury.endowment_granted' })).toHaveLength(0);
    });
});

describe('TypeBTreasuryStore.enterDormancy', () => {
    it('marks dormant + emits treasury.dormancy_entered — and NEVER bios.death', async () => {
        const p = pool(); const audit = new AuditChain();
        await new TypeBTreasuryStore(p, audit).enterDormancy({ gridName: 'genesis', typeBDid: DID, tick: 9 });
        expect(audit.query({ eventType: 'treasury.dormancy_entered' })).toHaveLength(1);
        expect(audit.query({ eventType: 'bios.death' })).toHaveLength(0);
    });
});

describe('TypeBTreasuryStore.donate', () => {
    const DONOR = 'did:civic:noesis:alice';
    it('reviving a dormant treasury above threshold → treasury.revived + status active; donor pays', async () => {
        const db = await makeTypeBTreasuryDb(); const audit = new AuditChain();
        db.seedAccount(DONOR, 600n); db.seedTypeB(DID, { bios_balance: 0n, status: 'dormant' });
        const r = await new TypeBTreasuryStore(db.pool, audit).donate({ gridName: 'genesis', donorDid: DONOR, typeBDid: DID, amountWei: 500n, tick: 12 });
        expect(r).toEqual({ balance: 500n, revived: true, donorBalance: 100n });
        expect(db.typeBOf(DID)!.status).toBe('active');
        expect(audit.query({ eventType: 'treasury.revived' })).toHaveLength(1);
    });
    it('donating to an active treasury just moves the wei (no revival event)', async () => {
        const db = await makeTypeBTreasuryDb(); const audit = new AuditChain();
        db.seedAccount(DONOR, 200n); db.seedTypeB(DID, { bios_balance: 1000n, status: 'active' });
        const r = await new TypeBTreasuryStore(db.pool, audit).donate({ gridName: 'genesis', donorDid: DONOR, typeBDid: DID, amountWei: 200n, tick: 12 });
        expect(r).toEqual({ balance: 1200n, revived: false, donorBalance: 0n });
        expect(audit.query({ eventType: 'treasury.revived' })).toHaveLength(0);
    });
    it('throws insufficient_balance and changes nothing when the donor cannot cover it', async () => {
        const db = await makeTypeBTreasuryDb(); const audit = new AuditChain();
        db.seedAccount(DONOR, 99n); db.seedTypeB(DID, { bios_balance: 0n, status: 'dormant' });
        await expect(new TypeBTreasuryStore(db.pool, audit).donate({ gridName: 'genesis', donorDid: DONOR, typeBDid: DID, amountWei: 100n, tick: 1 })).rejects.toThrow('insufficient_balance');
        expect(db.balanceOf(DONOR)).toBe(99n);
        expect(db.typeBOf(DID)).toMatchObject({ bios_balance: 0n, status: 'dormant' });
        expect(audit.query({ eventType: 'treasury.revived' })).toHaveLength(0);
    });
    it('returns null when there is no treasury, and the donor keeps its wei', async () => {
        const db = await makeTypeBTreasuryDb();
        db.seedAccount(DONOR, 500n);
        expect(await new TypeBTreasuryStore(db.pool, new AuditChain()).donate({ gridName: 'genesis', donorDid: DONOR, typeBDid: DID, amountWei: 100n, tick: 1 })).toBeNull();
        expect(db.balanceOf(DONOR)).toBe(500n);
    });
});

describe('TypeBTreasuryStore.payStipend (Plan 2)', () => {
    it('comfortable balance → stays active, only treasury.stipend_paid', async () => {
        const p = pool([{ bios_balance: 1_000_000, status: 'active', runway_months: 12 }]); const audit = new AuditChain();
        const r = await new TypeBTreasuryStore(p, audit).payStipend({ gridName: 'genesis', typeBDid: DID, stipendAmount: 100, tick: 7 });
        expect(r).toEqual({ balance: 999_900, status: 'active' });
        expect(audit.query({ eventType: 'treasury.stipend_paid' })).toHaveLength(1);
        expect(audit.query({ eventType: 'treasury.low_power_entered' })).toHaveLength(0);
    });
    it('runway below threshold → low_power + treasury.low_power_entered (once, on crossing)', async () => {
        // 3 months × 100/day × 30 = 9000 threshold; balance 5000 is under it.
        const p = pool([{ bios_balance: 5000, status: 'active', runway_months: 12 }]); const audit = new AuditChain();
        const r = await new TypeBTreasuryStore(p, audit).payStipend({ gridName: 'genesis', typeBDid: DID, stipendAmount: 100, tick: 7 });
        expect(r?.status).toBe('low_power');
        expect(audit.query({ eventType: 'treasury.low_power_entered' })).toHaveLength(1);
    });
    it('exhaustion → dormancy (treasury.dormancy_entered) and NEVER bios.death', async () => {
        const p = pool([{ bios_balance: 50, status: 'low_power', runway_months: 12 }]); const audit = new AuditChain();
        const r = await new TypeBTreasuryStore(p, audit).payStipend({ gridName: 'genesis', typeBDid: DID, stipendAmount: 100, tick: 7 });
        expect(r).toEqual({ balance: 0, status: 'dormant' });
        expect(audit.query({ eventType: 'treasury.dormancy_entered' })).toHaveLength(1);
        expect(audit.query({ eventType: 'bios.death' })).toHaveLength(0);
    });
});

describe('TypeBTreasuryStore.applyTypeBEarning (Plan 2)', () => {
    it('splits a gross earning 70/30 and credits the Type B share', async () => {
        const r = await new TypeBTreasuryStore(pool([{ bios_balance: 100, status: 'active', runway_months: 12 }]), new AuditChain())
            .applyTypeBEarning({ gridName: 'genesis', typeBDid: DID, gross: 1000, tick: 7 });
        expect(r).toEqual({ typeBShare: 700, irsShare: 300 });
    });
});
