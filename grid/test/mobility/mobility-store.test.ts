/**
 * Phase 51 Type Mobility (Plan 1) — MobilityStore. abandon + adopt with ownership transfer.
 */
import { describe, it, expect, vi } from 'vitest';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { MobilityStore } from '../../src/mobility/mobility-store.js';
import { AuditChain } from '../../src/audit/chain.js';

function pool(rows: unknown[] = []): Pool {
    return { query: vi.fn().mockResolvedValue([rows as RowDataPacket[], {}]) } as unknown as Pool;
}
const NOUS = 'did:noesis:nous:sophia';
const OLD = 'did:noesis:human:old';
const NEW = 'did:noesis:human:new';
const pending = (windowEnd: number) => [{ nous_did: NOUS, status: 'adoption_pending', abandoned_by_human_did: OLD, window_end_tick: windowEnd }];

describe('MobilityStore.abandon', () => {
    it('opens the window + emits mobility.operator_abandoned (hashed DIDs)', async () => {
        const p = pool(); const audit = new AuditChain();
        const res = await new MobilityStore(p, audit).abandon({ gridName: 'genesis', nousDid: NOUS, operatorDid: OLD, windowEndTick: 86405, tick: 5 });
        expect(res).toEqual({ ok: true });
        expect((p.query as ReturnType<typeof vi.fn>).mock.calls.some((c) => /INSERT INTO mobility_records/i.test(c[0]))).toBe(true);
        const ev = audit.query({ eventType: 'mobility.operator_abandoned' });
        expect(ev).toHaveLength(1);
        expect((ev[0].payload as Record<string, unknown>).operator_did_hash).toMatch(/^[0-9a-f]{64}$/i);
        expect(JSON.stringify(ev[0].payload)).not.toContain(NOUS);
    });
    it('🔒 refuses abandon on a CONVERTED Type B Nous (B→A forbidden, D-V3-28)', async () => {
        const p = pool([{ nous_did: NOUS, status: 'converted', abandoned_by_human_did: OLD, window_end_tick: 1 }]);
        const audit = new AuditChain();
        const res = await new MobilityStore(p, audit).abandon({ gridName: 'genesis', nousDid: NOUS, operatorDid: OLD, windowEndTick: 86410, tick: 10 });
        expect(res).toEqual({ ok: false, reason: 'forbidden_in_v3.0' });
        expect((p.query as ReturnType<typeof vi.fn>).mock.calls.some((c) => /INSERT INTO mobility_records/i.test(c[0]))).toBe(false);
        expect(audit.query({ eventType: 'mobility.operator_abandoned' })).toHaveLength(0);
    });
});

describe('MobilityStore.adopt', () => {
    it('within the window: emits attempted + succeeded, transfers ownership', async () => {
        const p = pool(pending(999999)); const audit = new AuditChain();
        const r = await new MobilityStore(p, audit).adopt({ gridName: 'genesis', nousDid: NOUS, adopterDid: NEW, tick: 10 });
        expect(r).toEqual({ ok: true });
        const calls = (p.query as ReturnType<typeof vi.fn>).mock.calls;
        expect(calls.some((c) => /DELETE FROM nous_sponsors/i.test(c[0]))).toBe(true);
        expect(calls.some((c) => /INSERT INTO nous_sponsors/i.test(c[0]))).toBe(true);
        expect(audit.query({ eventType: 'mobility.adoption_attempted' })).toHaveLength(1);
        expect(audit.query({ eventType: 'mobility.adoption_succeeded' })).toHaveLength(1);
    });
    it('no record → not_adoptable (attempt still logged)', async () => {
        const p = pool([]); const audit = new AuditChain();
        const r = await new MobilityStore(p, audit).adopt({ gridName: 'genesis', nousDid: NOUS, adopterDid: NEW, tick: 10 });
        expect(r).toEqual({ ok: false, reason: 'not_adoptable' });
        expect(audit.query({ eventType: 'mobility.adoption_attempted' })).toHaveLength(1);
        expect(audit.query({ eventType: 'mobility.adoption_succeeded' })).toHaveLength(0);
    });
    it('past the window → window_expired', async () => {
        const r = await new MobilityStore(pool(pending(1)), new AuditChain()).adopt({ gridName: 'genesis', nousDid: NOUS, adopterDid: NEW, tick: 5 });
        expect(r).toEqual({ ok: false, reason: 'window_expired' });
    });
    it('🔒 a converted Type B Nous can NOT be adopted back (B→A forbidden, D-V3-28)', async () => {
        const r = await new MobilityStore(pool([{ nous_did: NOUS, status: 'converted', abandoned_by_human_did: OLD, window_end_tick: 1 }]), new AuditChain())
            .adopt({ gridName: 'genesis', nousDid: NOUS, adopterDid: NEW, tick: 5 });
        expect(r).toEqual({ ok: false, reason: 'forbidden_in_v3.0' });
    });
});

describe('MobilityStore.convertToTypeB (Plan 2)', () => {
    it('expired window with no adopter → deletes nous_sponsors + auto Civic-DID + converted + dormancy events', async () => {
        const p = pool(pending(1)); const audit = new AuditChain();
        const did = await new MobilityStore(p, audit).convertToTypeB({ gridName: 'genesis', nousDid: NOUS, tick: 5 });
        expect(did).toMatch(/^did:noesis:nous:auto:[0-9a-f]{16}$/i);
        const calls = (p.query as ReturnType<typeof vi.fn>).mock.calls;
        expect(calls.some((c) => /DELETE FROM nous_sponsors/i.test(c[0]))).toBe(true);
        expect(calls.some((c) => /UPDATE mobility_records SET status = 'converted'/i.test(c[0]))).toBe(true);
        expect(audit.query({ eventType: 'mobility.converted_to_type_b' })).toHaveLength(1);
        expect(audit.query({ eventType: 'mobility.dormancy_entered' })).toHaveLength(1);
    });
    it('returns null when the window has not expired', async () => {
        expect(await new MobilityStore(pool(pending(999999)), new AuditChain()).convertToTypeB({ gridName: 'genesis', nousDid: NOUS, tick: 5 })).toBeNull();
    });
});
