/**
 * D-V3-48 Area A / Task A2 — an executed exile feeds the Portal sanction register.
 *
 * Only `sanction_type === 'exile'` writes a row; fine, warning and freeze never do. Idempotent
 * per (existence-DID, Grid). No new audit event: the sanction is already audited as
 * police.sanction_executed. Real PoliceStore, in-memory database.
 */
import { describe, it, expect, vi } from 'vitest';
import { PoliceStore } from '../../src/police/police-store.js';
import { AuditChain } from '../../src/audit/chain.js';
import { createPortalIdentityService } from '../../src/portal-identity/standing.js';
import { SANCTION_TYPES } from '../../src/police/types.js';
import { makeIdentityDb } from './identity-db.js';

const NOUS = 'did:noesis:nous:alpha';
const CIVIC = 'did:civic:noesis:alpha';
const CHG = '55555555-5555-4555-8555-555555555555';
const CHG2 = '66666666-6666-4666-8666-666666666666';   // a second convicted charge (a charge executes once, D-POL-01)

function world() {
    const db = makeIdentityDb();
    db.civic.push({ grid_name: 'genesis', civic_did: CIVIC, existence_did: NOUS, status: 'active', frozen: 0 });
    const audit = new AuditChain();
    return { db, audit, police: new PoliceStore(db.pool, audit) };
}

describe('exile → portal_sanction_register (A2)', () => {
    it('an executed exile records (existence-DID, Grid, exile, tick) and the border sees it', async () => {
        const { db, police } = world();
        await police.recordSanction({ gridName: 'genesis', chargeId: CHG, accusedDid: CIVIC, sanctionType: 'exile', tick: 42 });
        expect(db.register).toEqual([{ existence_did: NOUS, grid_name: 'genesis', kind: 'exile', recorded_at: 42 }]);
        const s = await createPortalIdentityService({ db: db.pool, gridName: 'genesis' }).standing(NOUS);
        expect(s.exiledFrom).toEqual([{ grid: 'genesis', kind: 'exile' }]);
    });

    it.each(SANCTION_TYPES.filter((t) => t !== 'exile'))('a %s never writes the register', async (t) => {
        const { db, police } = world();
        await police.recordSanction({ gridName: 'genesis', chargeId: CHG, accusedDid: CIVIC, sanctionType: t, tick: 3 });
        expect(db.register).toEqual([]);
        expect(db.statements.some((q) => /portal_sanction_register/.test(q))).toBe(false);
    });

    it('a legacy Police freeze retains ownership of an overlapping configured sentence', async () => {
        const { db, police } = world();
        db.civic[0].frozen = 1;
        db.civic[0].configured_police_freeze_owned = 1;
        await police.recordSanction({ gridName: 'genesis', chargeId: CHG, accusedDid: CIVIC, sanctionType: 'freeze', tick: 42, applyFreeze: true });
        expect(db.civic[0]).toMatchObject({ frozen: 1, configured_police_freeze_owned: 1, presence_status: 'presumed_departed', last_seen_tick: 42 });
        expect(db.register).toEqual([]);
    });

    it('refuses a configured sentence on the legacy sanction route, scoped by Grid', async () => {
        const { db, audit, police } = world();
        db.charges.set(`genesis ${CHG}`, 'convicted');
        db.configuredCharges.add(`genesis ${CHG}`);
        await expect(police.recordSanction({ gridName: 'genesis', chargeId: CHG, accusedDid: CIVIC, sanctionType: 'exile', tick: 42 }))
            .rejects.toThrow('charge_not_convicted');
        expect(db.charges.get(`genesis ${CHG}`)).toBe('convicted');
        expect(db.sanctions).toEqual([]);
        expect(db.register).toEqual([]);
        expect(audit.length).toBe(0);

        db.civic.push({ grid_name: 'testgrid', civic_did: CIVIC, existence_did: NOUS, status: 'active', frozen: 0 });
        await police.recordSanction({ gridName: 'testgrid', chargeId: CHG, accusedDid: CIVIC, sanctionType: 'exile', tick: 43 });
        expect(db.register).toEqual([{ existence_did: NOUS, grid_name: 'testgrid', kind: 'exile', recorded_at: 43 }]);
    });

    it('is idempotent per (did, grid): a second exile keeps one row and its first tick', async () => {
        const { db, police } = world();
        await police.recordSanction({ gridName: 'genesis', chargeId: CHG, accusedDid: CIVIC, sanctionType: 'exile', tick: 5 });
        await police.recordSanction({ gridName: 'genesis', chargeId: CHG2, accusedDid: CIVIC, sanctionType: 'exile', tick: 9 });
        expect(db.register).toEqual([{ existence_did: NOUS, grid_name: 'genesis', kind: 'exile', recorded_at: 5 }]);
    });

    it('an exile in another Grid is a separate row', async () => {
        const { db, police } = world();
        db.civic.push({ grid_name: 'testgrid', civic_did: CIVIC, existence_did: NOUS, status: 'active', frozen: 0 });
        await police.recordSanction({ gridName: 'genesis', chargeId: CHG, accusedDid: CIVIC, sanctionType: 'exile', tick: 1 });
        await police.recordSanction({ gridName: 'testgrid', chargeId: CHG, accusedDid: CIVIC, sanctionType: 'exile', tick: 2 });
        expect(db.register.map((r) => r.grid_name)).toEqual(['genesis', 'testgrid']);
    });

    it('an accused named by its existence-DID is recorded under that DID', async () => {
        const { db, police } = world();
        await police.recordSanction({ gridName: 'genesis', chargeId: CHG, accusedDid: 'did:noesis:human:bea', sanctionType: 'exile', tick: 7 });
        expect(db.register).toEqual([{ existence_did: 'did:noesis:human:bea', grid_name: 'genesis', kind: 'exile', recorded_at: 7 }]);
    });

    it('an accused Civic-DID with no registry row records nothing (no passport to key on)', async () => {
        const { db, police } = world();
        await police.recordSanction({ gridName: 'genesis', chargeId: CHG, accusedDid: 'did:civic:noesis:ghost', sanctionType: 'exile', tick: 7 });
        expect(db.register).toEqual([]);
    });

    it('adds no audit event: the chain carries only police.sanction_executed', async () => {
        const { audit, police } = world();
        const before = audit.length;
        await police.recordSanction({ gridName: 'genesis', chargeId: CHG, accusedDid: CIVIC, sanctionType: 'exile', tick: 4 });
        expect(audit.length - before).toBe(1);
        expect(audit.query({ eventType: 'police.sanction_executed' })).toHaveLength(1);
        expect(JSON.stringify(audit.query({}))).not.toContain('portal_sanction_register');
    });

    it('a register write failure rolls the whole sanction back: charge stays convicted, no audit event', async () => {
        const { db, audit, police } = world();
        db.charges.set(`genesis ${CHG}`, 'convicted');
        const before = audit.length;
        db.failNext(/INSERT INTO portal_sanction_register/);
        await expect(police.recordSanction({ gridName: 'genesis', chargeId: CHG, accusedDid: CIVIC, sanctionType: 'exile', tick: 4 }))
            .rejects.toThrow('db down');
        expect(db.charges.get(`genesis ${CHG}`)).toBe('convicted');
        expect(db.sanctions).toEqual([]);
        expect(db.register).toEqual([]);
        expect(audit.length).toBe(before);
        expect(db.tx).toEqual({ begun: 1, committed: 0, rolledBack: 1 });
        // D-POL-01: the charge is claimed first, then the register row is written; the rollback undid both
        const order = db.statements.filter((q) => /portal_sanction_register \(|UPDATE police_charges/.test(q));
        expect(order).toHaveLength(2);
        expect(order[0]).toMatch(/^UPDATE police_charges/);
        expect(order[1]).toMatch(/^INSERT INTO portal_sanction_register/);

        // Retried after the failure, it lands whole.
        await police.recordSanction({ gridName: 'genesis', chargeId: CHG, accusedDid: CIVIC, sanctionType: 'exile', tick: 5 });
        expect(db.charges.get(`genesis ${CHG}`)).toBe('executed');
        expect(db.register).toEqual([{ existence_did: NOUS, grid_name: 'genesis', kind: 'exile', recorded_at: 5 }]);
        expect(audit.query({ eventType: 'police.sanction_executed' })).toHaveLength(1);
        const s = await createPortalIdentityService({ db: db.pool, gridName: 'genesis' }).standing(NOUS);
        expect(s.exiledFrom).toEqual([{ grid: 'genesis', kind: 'exile' }]);
    });

    it('a failure of the charge update also rolls the register row back', async () => {
        const { db, audit, police } = world();
        db.failNext(/UPDATE police_charges/);
        await expect(police.recordSanction({ gridName: 'genesis', chargeId: CHG, accusedDid: CIVIC, sanctionType: 'exile', tick: 4 }))
            .rejects.toThrow('db down');
        expect(db.register).toEqual([]);
        expect(db.sanctions).toEqual([]);
        expect(audit.length).toBe(0);
    });

    it('an unresolvable accused logs one warning line and writes nothing', async () => {
        const { db, police } = world();
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        try {
            await police.recordSanction({ gridName: 'genesis', chargeId: CHG, accusedDid: 'did:civic:noesis:ghost', sanctionType: 'exile', tick: 7 });
            expect(warn).toHaveBeenCalledTimes(1);
            expect(String(warn.mock.calls[0][0])).toMatch(/^\[portal-identity\] exile_not_registered grid=genesis accused=did:civic:noesis:ghost/);
            expect(db.register).toEqual([]);
        } finally {
            warn.mockRestore();
        }
    });
});
