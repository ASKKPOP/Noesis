/**
 * Phase 45b Treasury Operations (Plan 1) — TypeBTreasuryStore. endow / dormancy / donate+revive.
 * INVARIANT: never bios.death (enforced separately by check-treasury-no-bios-death.mjs).
 */
import { describe, it, expect, vi } from 'vitest';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { TypeBTreasuryStore } from '../../src/typeb/type-b-treasury-store.js';
import { AuditChain } from '../../src/audit/chain.js';
import { makeTypeBTreasuryDb } from '../helpers/type-b-treasury-db.js';
import { makeLedgerDb } from '../helpers/ledger-sqlite.js';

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

describe('TypeBTreasuryStore.payStipend (Plan 2; paid to the civic treasury, D-MONEY-13)', () => {
    async function stipend(seed: { bal: bigint; status: 'active' | 'low_power' | 'dormant'; civic?: bigint }, amount: bigint) {
        const db = await makeTypeBTreasuryDb(); const audit = new AuditChain();
        if (seed.civic !== undefined) db.seedTreasury(seed.civic);
        db.seedTypeB(DID, { bios_balance: seed.bal, status: seed.status });
        const before = db.totalWei();
        const r = await new TypeBTreasuryStore(db.pool, audit).payStipend({ gridName: 'genesis', typeBDid: DID, stipendWei: amount, tick: 7 });
        expect(db.totalWei()).toBe(before);
        return { db, audit, r };
    }
    it('comfortable balance → stays active, the stipend goes to the civic treasury', async () => {
        const { db, audit, r } = await stipend({ bal: 1_000_000n, status: 'active', civic: 5n }, 100n);
        expect(r).toEqual({ balance: 999_900n, status: 'active', paid: 100n });
        expect(db.treasuryOf()).toBe(105n);
        const ev = audit.query({ eventType: 'treasury.stipend_paid' });
        expect(ev).toHaveLength(1);
        expect((ev[0].payload as Record<string, unknown>).stipend_amount).toBe(100);
        expect(audit.query({ eventType: 'treasury.low_power_entered' })).toHaveLength(0);
    });
    it('creates the civic treasury row when the Grid has none', async () => {
        const { db, r } = await stipend({ bal: 1_000_000n, status: 'active' }, 100n);
        expect(r?.paid).toBe(100n);
        expect(db.treasuryOf()).toBe(100n);
    });
    it('runway below threshold → low_power + treasury.low_power_entered (once, on crossing)', async () => {
        // 3 months × 100/day × 30 = 9000 threshold; balance 5000 is under it.
        const { audit, r } = await stipend({ bal: 5000n, status: 'active' }, 100n);
        expect(r?.status).toBe('low_power');
        expect(audit.query({ eventType: 'treasury.low_power_entered' })).toHaveLength(1);
        const again = await stipend({ bal: 5000n, status: 'low_power' }, 100n);
        expect(again.audit.query({ eventType: 'treasury.low_power_entered' })).toHaveLength(0);
    });
    it('exhaustion → dormancy, only what was there is paid, and NEVER bios.death', async () => {
        const { db, audit, r } = await stipend({ bal: 50n, status: 'low_power', civic: 0n }, 100n);
        expect(r).toEqual({ balance: 0n, status: 'dormant', paid: 50n });
        expect(db.treasuryOf()).toBe(50n);
        expect((audit.query({ eventType: 'treasury.stipend_paid' })[0].payload as Record<string, unknown>).stipend_amount).toBe(50);
        expect(audit.query({ eventType: 'treasury.dormancy_entered' })).toHaveLength(1);
        expect(audit.query({ eventType: 'bios.death' })).toHaveLength(0);
    });
    it('returns null when there is no treasury, and nothing moves', async () => {
        const db = await makeTypeBTreasuryDb(); db.seedTreasury(9n);
        expect(await new TypeBTreasuryStore(db.pool, new AuditChain()).payStipend({ gridName: 'genesis', typeBDid: DID, stipendWei: 5n, tick: 1 })).toBeNull();
        expect(db.treasuryOf()).toBe(9n);
    });
});

describe('TypeBTreasuryStore.applyTypeBEarning (Plan 2)', () => {
    const G = 'genesis';
    const PAYER = 'did:civic:noesis:payer';
    function world(payerWei: bigint, typeB: boolean) {
        const l = makeLedgerDb();
        l.db.prepare('INSERT INTO nous_accounts (grid_name, civic_did, balance_wei) VALUES (?, ?, ?)').run(G, PAYER, payerWei);
        if (typeB) l.db.prepare("INSERT INTO type_b_treasury (grid_name, type_b_did, bios_balance, endowed_tick) VALUES (?, ?, 100, 1)").run(G, DID);
        const one = (sql: string, ...a: unknown[]) => (l.db.prepare(sql).get(...a) as { v: bigint } | undefined)?.v ?? 0n;
        return {
            store: new TypeBTreasuryStore(l.pool, new AuditChain()),
            payer: () => one('SELECT balance_wei AS v FROM nous_accounts WHERE grid_name = ? AND civic_did = ?', G, PAYER),
            typeB: () => one('SELECT bios_balance AS v FROM type_b_treasury WHERE grid_name = ? AND type_b_did = ?', G, DID),
            civic: () => one('SELECT balance_wei AS v FROM civic_treasury WHERE grid_name = ?', G),
        };
    }
    it('takes the gross from the payer: 70% to the Type B, the 30% cut to the civic treasury', async () => {
        const w = world(1_000n, true);
        expect(await w.store.applyTypeBEarning({ gridName: G, payerDid: PAYER, typeBDid: DID, grossWei: 1_000n, tick: 7 })).toEqual({ typeBShare: 700n, irsShare: 300n });
        expect([w.payer(), w.typeB(), w.civic()]).toEqual([0n, 800n, 300n]);
    });
    it('rounds the Type B share down (a gross of 1 is all cut)', async () => {
        const w = world(5n, true);
        expect(await w.store.applyTypeBEarning({ gridName: G, payerDid: PAYER, typeBDid: DID, grossWei: 1n, tick: 7 })).toEqual({ typeBShare: 0n, irsShare: 1n });
        expect([w.payer(), w.typeB(), w.civic()]).toEqual([4n, 100n, 1n]);
    });
    it('refuses a payer who cannot cover the gross, a 0 gross, and a Type B with no treasury; nothing moves', async () => {
        const w = world(10n, true);
        await expect(w.store.applyTypeBEarning({ gridName: G, payerDid: PAYER, typeBDid: DID, grossWei: 11n, tick: 7 })).rejects.toThrow('insufficient_balance');
        await expect(w.store.applyTypeBEarning({ gridName: G, payerDid: PAYER, typeBDid: DID, grossWei: 0n, tick: 7 })).rejects.toThrow('invalid_amount');
        expect([w.payer(), w.typeB(), w.civic()]).toEqual([10n, 100n, 0n]);
        const none = world(10n, false);
        expect(await none.store.applyTypeBEarning({ gridName: G, payerDid: PAYER, typeBDid: DID, grossWei: 5n, tick: 7 })).toBeNull();
        expect([none.payer(), none.civic()]).toEqual([10n, 0n]);
    });
});
