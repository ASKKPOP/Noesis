/**
 * D-V3-48 Area A / Task A1 — the Portal identity service: a passport's standing.
 *
 * The Grid asks it whether an existence-DID is real, where it holds citizenship (an in-force
 * Civic-DID), where its Civic-DID is frozen, and which Grids exiled it. The database is an
 * in-memory fake that runs only the exact statements the service issues.
 */
import { describe, it, expect } from 'vitest';
import { createPortalIdentityService, PortalIdentityError } from '../../src/portal-identity/standing.js';
import { MIGRATIONS } from '../../src/db/schema.js';
import { makeIdentityDb } from './identity-db.js';

const NOUS = 'did:noesis:nous:alpha';
const HUMAN = 'did:noesis:human:bea';

describe('PortalIdentityService.standing (A1)', () => {
    it('an unknown DID does not exist and has no standing anywhere', async () => {
        const db = makeIdentityDb();
        const s = await createPortalIdentityService({ db: db.pool, gridName: 'genesis' }).standing(NOUS);
        expect(s).toEqual({ exists: false, kind: null, citizenOf: [], frozenIn: [], exiledFrom: [] });
    });

    it('a Nous with a registered Brain key exists as a nous, citizen of nowhere', async () => {
        const db = makeIdentityDb();
        db.brainTokens.push({ grid_name: 'genesis', brain_did: NOUS, revoked: 0 });
        const s = await createPortalIdentityService({ db: db.pool, gridName: 'genesis' }).standing(NOUS);
        expect(s).toEqual({ exists: true, kind: 'nous', citizenOf: [], frozenIn: [], exiledFrom: [] });
    });

    it('a revoked Brain key alone does not make a Nous exist', async () => {
        const db = makeIdentityDb();
        db.brainTokens.push({ grid_name: 'genesis', brain_did: NOUS, revoked: 1 });
        const s = await createPortalIdentityService({ db: db.pool, gridName: 'genesis' }).standing(NOUS);
        expect(s.exists).toBe(false);
    });

    it('a Nous in the Grid registry exists', async () => {
        const db = makeIdentityDb();
        db.nousRegistry.push({ grid_name: 'genesis', did: NOUS });
        const s = await createPortalIdentityService({ db: db.pool, gridName: 'genesis' }).standing(NOUS);
        expect(s).toMatchObject({ exists: true, kind: 'nous' });
    });

    it('a person with a Portal account exists as a human', async () => {
        const db = makeIdentityDb();
        db.humanUsers.push({ grid_name: 'genesis', did: HUMAN });
        const s = await createPortalIdentityService({ db: db.pool, gridName: 'genesis' }).standing(HUMAN);
        expect(s).toEqual({ exists: true, kind: 'human', citizenOf: [], frozenIn: [], exiledFrom: [] });
    });

    it('a Genesis citizen → citizenOf ["genesis"]', async () => {
        const db = makeIdentityDb();
        db.civic.push({ grid_name: 'genesis', civic_did: 'did:civic:noesis:alpha', existence_did: NOUS, status: 'active', frozen: 0 });
        const s = await createPortalIdentityService({ db: db.pool, gridName: 'genesis' }).standing(NOUS);
        expect(s).toEqual({ exists: true, kind: 'nous', citizenOf: ['genesis'], frozenIn: [], exiledFrom: [] });
    });

    it('a frozen Civic-DID → frozenIn, and not a citizen there', async () => {
        const db = makeIdentityDb();
        db.civic.push({ grid_name: 'genesis', civic_did: 'did:civic:noesis:alpha', existence_did: NOUS, status: 'active', frozen: 1 });
        const s = await createPortalIdentityService({ db: db.pool, gridName: 'genesis' }).standing(NOUS);
        expect(s.citizenOf).toEqual([]);
        expect(s.frozenIn).toEqual(['genesis']);
    });

    it('a revoked Civic-DID is not citizenship; a revoked and frozen one is still reported frozen', async () => {
        const db = makeIdentityDb();
        db.civic.push({ grid_name: 'genesis', civic_did: 'did:civic:noesis:a', existence_did: NOUS, status: 'revoked', frozen: 0 });
        db.civic.push({ grid_name: 'testgrid', civic_did: 'did:civic:noesis:a', existence_did: NOUS, status: 'revoked', frozen: 1 });
        const s = await createPortalIdentityService({ db: db.pool, gridName: 'genesis' }).standing(NOUS);
        expect(s.exists).toBe(true);
        expect(s.citizenOf).toEqual([]);
        expect(s.frozenIn).toEqual(['testgrid']);
    });

    it('citizenship in several Grids is listed in name order; another Grid\'s exile is reported as {grid, kind}', async () => {
        const db = makeIdentityDb();
        db.civic.push({ grid_name: 'testgrid', civic_did: 'did:civic:noesis:t', existence_did: NOUS, status: 'active', frozen: 0 });
        db.civic.push({ grid_name: 'genesis', civic_did: 'did:civic:noesis:g', existence_did: NOUS, status: 'active', frozen: 0 });
        db.register.push({ existence_did: NOUS, grid_name: 'commerce', kind: 'exile', recorded_at: 9 });
        const s = await createPortalIdentityService({ db: db.pool, gridName: 'genesis' }).standing(NOUS);
        expect(s.citizenOf).toEqual(['genesis', 'testgrid']);
        expect(s.exiledFrom).toEqual([{ grid: 'commerce', kind: 'exile' }]);
    });

    it('an exile on the register alone is reported (the DID exists)', async () => {
        const db = makeIdentityDb();
        db.register.push({ existence_did: NOUS, grid_name: 'genesis', kind: 'exile', recorded_at: 1 });
        const s = await createPortalIdentityService({ db: db.pool, gridName: 'genesis' }).standing(NOUS);
        expect(s).toEqual({ exists: true, kind: 'nous', citizenOf: [], frozenIn: [], exiledFrom: [{ grid: 'genesis', kind: 'exile' }] });
    });

    it('treats an unexpected frozen value as frozen (fail-closed)', async () => {
        const db = makeIdentityDb();
        db.civic.push({ grid_name: 'genesis', civic_did: 'did:civic:noesis:x', existence_did: NOUS, status: 'active', frozen: null });
        const s = await createPortalIdentityService({ db: db.pool, gridName: 'genesis' }).standing(NOUS);
        expect(s.citizenOf).toEqual([]);
        expect(s.frozenIn).toEqual(['genesis']);
    });

    it.each([
        '', 'did:noesis:sophia', 'did:civic:noesis:alpha', 'did:noesis:nous:', 'did:noesis:robot:x',
        'did:noesis:nous:a b', `did:noesis:nous:${'a'.repeat(300)}`, 'DID:NOESIS:NOUS:alpha\n',
    ])('a malformed DID %j throws invalid_did and touches no table', async (bad) => {
        const db = makeIdentityDb();
        const svc = createPortalIdentityService({ db: db.pool, gridName: 'genesis' });
        await expect(svc.standing(bad)).rejects.toBeInstanceOf(PortalIdentityError);
        await expect(svc.standing(bad)).rejects.toThrow('invalid_did');
        expect(db.statements).toEqual([]);
    });

    it('a database error propagates (the caller refuses)', async () => {
        const db = makeIdentityDb();
        db.failNext(/civic_did_registry/);
        await expect(createPortalIdentityService({ db: db.pool, gridName: 'genesis' }).standing(NOUS)).rejects.toThrow('db down');
    });
});

describe('Migration v83 — portal_sanction_register', () => {
    const m = MIGRATIONS.find((x) => x.version === 83);

    it('creates the register keyed by (existence_did, grid_name), exile only, and is reversible', () => {
        expect(m?.name).toBe('create_portal_sanction_register');
        expect(m?.up).toMatch(/CREATE TABLE IF NOT EXISTS portal_sanction_register/);
        expect(m?.up).toMatch(/kind\s+ENUM\('exile'\)\s+NOT NULL/);
        expect(m?.up).toMatch(/recorded_at\s+BIGINT\s+NOT NULL/);
        expect(m?.up).toMatch(/PRIMARY KEY \(existence_did, grid_name\)/);
        expect(m?.down).toMatch(/DROP TABLE IF EXISTS portal_sanction_register/);
    });

    it('versions remain sequential through v83', () => {
        const sorted = [...MIGRATIONS].sort((a, b) => a.version - b.version);
        expect(sorted[82].version).toBe(83);
        sorted.forEach((x, i) => expect(x.version).toBe(i + 1));
    });
});
