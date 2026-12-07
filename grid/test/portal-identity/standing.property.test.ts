/**
 * D-V3-48 Area A — property tests for the Portal identity service (Genesis Immigration Center).
 *
 * P-IMM-01: standing never reports a Grid in citizenOf without an in-force Civic-DID row for that
 * DID in that Grid (status exactly 'active', frozen exactly "not frozen").
 * Registry: verification/PROPERTIES.md · Lean: verification/lean/Verification/ImmigrationStanding.lean.
 *
 * Correctness-critical (Civic-DID, sanctions): 10,000 cases per property, seed printed
 * (FC_SEED / PBT_SEED to replay, PBT_RUNS to change the count). Generated inputs only.
 *
 * 1. Snapshot property: random database contents (hostile status / frozen values, empty and odd
 *    Grid names, malformed DIDs) → the REAL createPortalIdentityService over an in-memory database
 *    that runs its exact statements.
 * 2. Stateful property: random sequences of Issue / Freeze / Unfreeze / Revoke / Sanction(kind) /
 *    Restart run against the REAL CivicDidStore, PoliceStore.recordSanction (A2's register path)
 *    and the service; after every step standing is checked against the database and a model.
 */
import fc from 'fast-check';
import { randomUUID } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { createPortalIdentityService, PortalIdentityError } from '../../src/portal-identity/standing.js';
import { CivicDidStore } from '../../src/civic-registry/civic-did-store.js';
import { PoliceStore } from '../../src/police/police-store.js';
import { AuditChain } from '../../src/audit/chain.js';
import { SANCTION_TYPES, type SanctionType } from '../../src/police/types.js';
import { makeIdentityDb, type CivicRow, type IdentityDb } from './identity-db.js';

const SEED_ENV = process.env.FC_SEED ?? process.env.PBT_SEED;
const SEED = SEED_ENV ? Number(SEED_ENV) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.PBT_RUNS ? Number(process.env.PBT_RUNS) : 10_000;
console.log(`[portal-identity properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };

const HOME = 'genesis';

/* ─────────────────────────────── generators ─────────────────────────────── */
const segment = fc.stringMatching(/^[a-z0-9_-][a-z0-9_:-]{0,20}$/);
const validDid = fc.tuple(fc.constantFrom('nous', 'human', 'NOUS', 'Human'), segment)
    .map(([k, s]) => `did:noesis:${k}:${s}`);
const malformedDid = fc.oneof(
    fc.string({ maxLength: 40 }),
    fc.string({ unit: 'grapheme', maxLength: 20 }).map((s) => `did:noesis:nous:${s}é`),
    fc.constantFrom('', 'did:noesis:sophia', 'did:noesis:hermes', 'did:civic:noesis:x', 'did:noesis:nous:',
        'did:noesis:robot:x', 'did:noesis:nous:a b', 'did:noesis:nous:x\n', `did:noesis:human:${'a'.repeat(260)}`),
).filter((s) => !/^did:noesis:(nous|human):[a-z0-9_-][a-z0-9_:-]*$/i.test(s) || s.length > 255);
const gridName = fc.oneof(fc.constantFrom(HOME, 'testgrid', 'commerce', ''), fc.string({ maxLength: 6 }));
const status = fc.oneof(
    { weight: 6, arbitrary: fc.constantFrom('active', 'revoked') },
    { weight: 1, arbitrary: fc.constantFrom('ACTIVE', 'active ', '', null, undefined, 1, 'suspended') },
);
const frozen = fc.oneof(
    { weight: 6, arbitrary: fc.constantFrom(0, 1) },
    { weight: 1, arbitrary: fc.constantFrom('0', '1', null, undefined, true, false, 2, -1, '', 0.5) },
);

/** The oracle's in-force rule, written from the column meaning (frozen 0 = not frozen). */
const unfrozenOracle = (f: unknown) => f === 0 || f === '0' || f === false;
const inForceOracle = (r: CivicRow) => r.status === 'active' && unfrozenOracle(r.frozen);

/* ─────────────────────────────── 1. snapshot ─────────────────────────────── */
describe('P-IMM-01 — citizenOf only with an in-force Civic-DID row (snapshot)', () => {
    const world = fc.record({
        dids: fc.uniqueArray(validDid, { minLength: 1, maxLength: 4 }),
        civic: fc.array(fc.record({ didIx: fc.nat(), grid: gridName, status, frozen }), { maxLength: 12 }),
        register: fc.array(fc.record({ didIx: fc.nat(), grid: gridName, kind: fc.constantFrom('exile', 'exile', 'fine') }), { maxLength: 4 }),
        humans: fc.array(fc.nat(), { maxLength: 3 }),
        brains: fc.array(fc.record({ didIx: fc.nat(), revoked: fc.constantFrom(0, 1) }), { maxLength: 3 }),
        registry: fc.array(fc.nat(), { maxLength: 3 }),
        pickIx: fc.nat(),
    });

    it('holds for every generated database and passport', async () => {
        await fc.assert(fc.asyncProperty(world, async (w) => {
            const at = (i: number) => w.dids[i % w.dids.length];
            const db = makeIdentityDb();
            w.civic.forEach((c, i) => db.civic.push({ grid_name: c.grid, civic_did: `did:civic:noesis:c${i}`, existence_did: at(c.didIx), status: c.status, frozen: c.frozen }));
            w.register.forEach((r) => db.register.push({ existence_did: at(r.didIx), grid_name: r.grid, kind: r.kind, recorded_at: 1 }));
            w.humans.forEach((i) => db.humanUsers.push({ grid_name: HOME, did: at(i) }));
            w.brains.forEach((b) => db.brainTokens.push({ grid_name: HOME, brain_did: at(b.didIx), revoked: b.revoked }));
            w.registry.forEach((i) => db.nousRegistry.push({ grid_name: HOME, did: at(i) }));
            const did = at(w.pickIx);

            const s = await createPortalIdentityService({ db: db.pool, gridName: HOME }).standing(did);
            const mine = db.civic.filter((r) => r.existence_did === did);

            // P-IMM-01
            for (const g of s.citizenOf) {
                expect(mine.some((r) => r.grid_name === g && inForceOracle(r)), `citizenOf ${g}`).toBe(true);
            }
            // The rest of the contract (no ID; checked on the same runs).
            const kind = /^did:noesis:human:/i.test(did) ? 'human' : 'nous';
            const account = kind === 'human'
                ? db.humanUsers.some((r) => r.did === did)
                : db.brainTokens.some((r) => r.brain_did === did && r.revoked === 0) || db.nousRegistry.some((r) => r.did === did);
            const myRegister = db.register.filter((r) => r.existence_did === did);
            const exists = account || mine.length > 0 || myRegister.length > 0;
            expect(s.exists).toBe(exists);
            const uniqSorted = (xs: string[]) => [...new Set(xs.filter((x) => x !== ''))].sort();
            if (!exists) {
                expect(s).toEqual({ exists: false, kind: null, citizenOf: [], frozenIn: [], exiledFrom: [] });
                return;
            }
            expect(s.kind).toBe(kind);
            expect(s.citizenOf).toEqual(uniqSorted(mine.filter(inForceOracle).map((r) => r.grid_name)));
            expect(s.frozenIn).toEqual(uniqSorted(mine.filter((r) => !unfrozenOracle(r.frozen)).map((r) => r.grid_name)));
            expect(s.exiledFrom).toEqual(uniqSorted(myRegister.filter((r) => r.kind === 'exile').map((r) => r.grid_name)).map((grid) => ({ grid, kind: 'exile' })));
        }), opts);
    });

    it('a malformed DID always throws invalid_did and runs no statement', async () => {
        await fc.assert(fc.asyncProperty(malformedDid, async (bad) => {
            const db = makeIdentityDb();
            const err = await createPortalIdentityService({ db: db.pool, gridName: HOME }).standing(bad).then(() => null, (e: unknown) => e);
            expect(err).toBeInstanceOf(PortalIdentityError);
            expect((err as PortalIdentityError).code).toBe('invalid_did');
            expect(db.statements).toEqual([]);
        }), opts);
    });
});

/* ─────────────────────────────── 2. stateful ─────────────────────────────── */
type Action =
    | { op: 'Issue'; d: number; g: number }
    | { op: 'Freeze'; d: number; g: number }
    | { op: 'Unfreeze'; d: number; g: number }
    | { op: 'Revoke'; d: number; g: number }
    | { op: 'Sanction'; d: number; g: number; kind: SanctionType }
    | { op: 'Restart' };

const DIDS = ['did:noesis:nous:a', 'did:noesis:nous:b', 'did:noesis:human:c'] as const;
const GRIDS = [HOME, 'testgrid'] as const;
const civicOf = (d: number) => `did:civic:noesis:${DIDS[d].split(':').slice(2).join('-')}`;
const ix = fc.record({ d: fc.nat({ max: DIDS.length - 1 }), g: fc.nat({ max: GRIDS.length - 1 }) });
const action: fc.Arbitrary<Action> = fc.oneof(
    ix.map((x) => ({ op: 'Issue' as const, ...x })),
    ix.map((x) => ({ op: 'Freeze' as const, ...x })),
    ix.map((x) => ({ op: 'Unfreeze' as const, ...x })),
    ix.map((x) => ({ op: 'Revoke' as const, ...x })),
    fc.tuple(ix, fc.constantFrom(...SANCTION_TYPES)).map(([x, kind]) => ({ op: 'Sanction' as const, ...x, kind })),
    fc.constant({ op: 'Restart' as const }),
);

interface Model { civic: Map<string, { active: boolean; frozen: boolean }>; exiled: Set<string> }
const key = (d: number, g: number) => `${d}|${g}`;

async function step(db: IdentityDb, police: PoliceStore, civicStore: CivicDidStore, m: Model, a: Action, tick: number): Promise<void> {
    if (a.op === 'Restart') return;
    const grid = GRIDS[a.g]; const k = key(a.d, a.g); const cur = m.civic.get(k);
    switch (a.op) {
        case 'Issue':
            if (cur) return; // one Civic-DID per (Grid, existence-DID); a re-issue is refused by the unique key
            await civicStore.insert({ gridName: grid, civicDid: civicOf(a.d), existenceDid: DIDS[a.d], credentialJson: {}, status: 'active', issuedAtTick: tick });
            m.civic.set(k, { active: true, frozen: false });
            return;
        case 'Freeze':
            await civicStore.markFrozen(grid, civicOf(a.d), tick);
            if (cur) cur.frozen = true;
            return;
        case 'Unfreeze':
            await civicStore.markUnfrozen(grid, civicOf(a.d));
            if (cur) cur.frozen = false;
            return;
        case 'Revoke':
            await civicStore.markRevoked(grid, civicOf(a.d), tick, 'conv-ref');
            if (cur) cur.active = false;
            return;
        case 'Sanction':
            // The route applies a freeze's material effect, then records the sanction.
            if (a.kind === 'freeze') { await civicStore.markFrozen(grid, civicOf(a.d), tick); if (cur) cur.frozen = true; }
            // Each sanction is on its own convicted charge: a charge executes once (D-POL-01).
            await police.recordSanction({ gridName: grid, chargeId: randomUUID(), accusedDid: civicOf(a.d), sanctionType: a.kind, tick });
            if (a.kind === 'exile' && cur) m.exiled.add(k);
            return;
    }
}

describe('P-IMM-01 — stateful: Issue / Freeze / Unfreeze / Revoke / Sanction / Restart', () => {
    it('after every step, citizenOf has an in-force row behind it and matches the model', async () => {
        await fc.assert(fc.asyncProperty(fc.array(action, { maxLength: 25 }), async (actions) => {
            const db = makeIdentityDb();
            const police = new PoliceStore(db.pool, new AuditChain());
            const civicStore = new CivicDidStore(db.pool);
            const m: Model = { civic: new Map(), exiled: new Set() };
            let svc = createPortalIdentityService({ db: db.pool, gridName: HOME });
            let tick = 0;
            for (const a of actions) {
                tick += 1;
                await step(db, police, civicStore, m, a, tick);
                if (a.op === 'Restart') svc = createPortalIdentityService({ db: db.pool, gridName: HOME });
                for (let d = 0; d < DIDS.length; d++) {
                    const s = await svc.standing(DIDS[d]);
                    const rows = db.civic.filter((r) => r.existence_did === DIDS[d]);
                    // P-IMM-01 against the database
                    for (const g of s.citizenOf) expect(rows.some((r) => r.grid_name === g && inForceOracle(r))).toBe(true);
                    // and against the model
                    const want = (pred: (v: { active: boolean; frozen: boolean }, k: string) => boolean) =>
                        GRIDS.filter((_, g) => { const v = m.civic.get(key(d, g)); return v !== undefined && pred(v, key(d, g)); }).slice().sort();
                    expect(s.citizenOf).toEqual(want((v) => v.active && !v.frozen));
                    expect(s.frozenIn).toEqual(want((v) => v.frozen));
                    expect(s.exiledFrom.map((e) => e.grid)).toEqual(want((_, k) => m.exiled.has(k)));
                    expect(s.exists).toBe(rows.length > 0);
                }
            }
            // A2: only exiles ever reach the register, at most one row per (DID, Grid).
            const keys = db.register.map((r) => `${r.existence_did}|${r.grid_name}`);
            expect(new Set(keys).size).toBe(keys.length);
            expect(db.register.length).toBe(m.exiled.size);
        }), opts);
    });
});
