/**
 * Wave-J1 — Grid court, zone and parcel bounds — property-based tests (Class A).
 *
 * Correctness-critical (sanctions, land): >= 1,000 generated cases per property per run, run with
 * 10 seeds (FC_SEED=20261213..20261222). Each property runs against the REAL code; only I/O (the
 * database) is a fake, and its failures are injected by the generators.
 *
 *   P-COURT-12       CourtStore.decide lifts an overturned freeze inside its transaction, only when
 *                    no other freeze of the Nous stands; a failed lift rolls the verdict back and the
 *                    next CourtService.sweep retries it. Invariant: frozen ⇔ a freeze stands.
 *   P-PARCELBOUND-01 POST interior/extend: area name checked (400 invalid_area), at most 32 areas
 *                    and 64 objects an area (409 interior_full); memory changes only after the
 *                    database write succeeds.
 *   P-PARCELBOUND-02 POST build: name 1..120 trimmed characters, no control characters
 *                    (400 invalid_name); POST entry-policy: at most 256 Civic-DIDs (400
 *                    invalid_allowlist); POST invite: 409 allowlist_full; a failed database write
 *                    leaves memory as the database has it.
 *   P-ZONE-06        ZoneRegistry.removeZone, concurrent with purchases under generated
 *                    interleavings (fc.scheduler): an owned lot is never deleted, every charged
 *                    purchase holds its lot, and dropZone keeps every owned lot in memory.
 *
 * Actions are named after the TLA+ actions in verification/tla/WaveJ1GridCourtZoneParcel.tla.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Pool } from 'mysql2/promise';
import { AuditChain } from '../../src/audit/chain.js';
import { CourtService } from '../../src/court/court-service.js';
import { ParcelRegistry, INTERIOR_MAX_AREAS, INTERIOR_MAX_OBJECTS_PER_AREA, ENTRY_ALLOWLIST_MAX, STRUCTURE_NAME_MAX } from '../../src/civic/parcel-registry.js';
import { ParcelStore } from '../../src/civic/parcel-store.js';
import { FURNITURE_CATALOG, isValidFurniture } from '../../src/civic/furniture.js';
import { ZoneRegistry, ZoneError } from '../../src/zoning/zone-registry.js';
import { NousRegistry } from '../../src/registry/registry.js';
import { registerCivicParcelRoutes } from '../../src/api/routes/civic-parcels.js';
import { TREASURY_DID } from '../../src/api/routes/registry.js';
import type { GridServices } from '../../src/api/server.js';
import type { DIDContext } from '../../src/api/preHandlers/types.js';
import type { Interior, Parcel } from '../../src/civic/types.js';
import { makePoliceDb, type PoliceDb } from '../helpers/police-db.js';

const SEED = Number(process.env.FC_SEED ?? process.env.PBT_SEED ?? 20261213);
const NUM_RUNS = Number(process.env.FC_RUNS ?? process.env.PBT_RUNS ?? 1_000);
console.log(`[Wave-J1 PBT] seed=${SEED} numRuns=${NUM_RUNS}`);
const OPTS = { seed: SEED, numRuns: NUM_RUNS };
const TIMEOUT = 60_000;

// ═══════════════════════════════════════════════════════════════════════════════════
// P-COURT-12 — an overturned freeze is lifted in decide()'s transaction, only when no
// other freeze stands; a failed lift is retried by the next sweep.
// ═══════════════════════════════════════════════════════════════════════════════════

const NOUS = 'did:civic:noesis:accused';
const JURORS = ['did:civic:noesis:j1', 'did:civic:noesis:j2', 'did:civic:noesis:j3'];
const SANCTION_TYPES = ['freeze', 'freeze', 'freeze', 'warning'] as const;   // sanction k's type
const sid = (k: number) => `66666666-6666-4666-8666-00000000000${k}`;
const aid = (k: number) => `77777777-7777-4777-8777-00000000000${k}`;
const cid = (k: number) => `88888888-8888-4888-8888-00000000000${k}`;

type CourtOp =
    | { t: 'ExecuteFreeze'; k: number }
    | { t: 'OpenAppeal'; k: number; overturn: boolean }
    | { t: 'Sweep'; failLift: boolean };

const courtOp: fc.Arbitrary<CourtOp> = fc.oneof(
    fc.record({ t: fc.constant('ExecuteFreeze' as const), k: fc.nat({ max: 3 }) }),
    fc.record({ t: fc.constant('OpenAppeal' as const), k: fc.nat({ max: 3 }), overturn: fc.boolean() }),
    fc.record({ t: fc.constant('Sweep' as const), failLift: fc.boolean() }),
);

/** The police database with a switch that makes the freeze-lift write (or the old post-commit
 *  unfreeze) throw, as a dropped connection would. */
function courtWorld(): { db: PoliceDb; court: CourtService; fail: { on: boolean } } {
    const db = makePoliceDb();
    const fail = { on: false };
    const isLift = (sql: string) => /UPDATE\s+civic_did_registry\s+SET\s+frozen\s*=\s*0/.test(sql);
    const inner = db.pool as unknown as { query: (s: string, p?: unknown[]) => Promise<unknown>; getConnection: () => Promise<{ query: (s: string, p?: unknown[]) => Promise<unknown> }> };
    const pool = {
        query: async (sql: string, p?: unknown[]) => {
            if (fail.on && isLift(sql)) throw new Error('injected: connection lost');
            return inner.query(sql, p);
        },
        getConnection: async () => {
            const c = await inner.getConnection();
            return new Proxy(c, {
                get(target, prop, recv) {
                    if (prop === 'query') {
                        return async (sql: string, p?: unknown[]) => {
                            if (fail.on && isLift(sql)) throw new Error('injected: connection lost');
                            return target.query(sql, p);
                        };
                    }
                    return Reflect.get(target, prop, recv);
                },
            });
        },
    } as unknown as Pool;
    db.seedCitizen(NOUS);
    for (const j of JURORS) db.seedCitizen(j);
    const court = new CourtService({
        pool, audit: new AuditChain(), gridName: 'genesis', nowTick: () => 100,
        // The wiring main.ts passes (CivicDidStore.markUnfrozen: frozen = 0, no standing check).
        // The fixed court never calls it; the old court called it after the commit.
        unfreeze: async (_g, d) => {
            if (fail.on) throw new Error('injected: connection lost');
            const c = db.citizens.get(d); if (c) c.frozen = false;
        },
    });
    return { db, court, fail };
}

function standingFreeze(db: PoliceDb): boolean {
    return [...db.sanctions.values()].some((s) => s.sanction_type === 'freeze' && s.accused_civic_did === NOUS
        && ![...db.appeals.values()].some((a) => a.sanction_id === s.sanction_id && a.status === 'overturned'));
}

/** How often the interesting cases were reached (each must be reached, or the test is weak). */
const courtSeen = { liftedFreeze: 0, keptByOtherFreeze: 0, failedThenRetried: 0, upheld: 0 };

async function runCourt(ops: CourtOp[]): Promise<void> {
    const { db, court, fail } = courtWorld();
    for (const op of ops) {
        if (op.t === 'ExecuteFreeze') {
            if (db.sanctions.has(sid(op.k))) continue;
            // The police route: a freeze's material effect (markFrozen), then recordSanction.
            if (SANCTION_TYPES[op.k] === 'freeze') db.citizens.get(NOUS)!.frozen = true;
            db.sanctions.set(sid(op.k), { sanction_id: sid(op.k), grid_name: 'genesis', charge_id: `c${op.k}`, accused_civic_did: NOUS, sanction_type: SANCTION_TYPES[op.k] });
        } else if (op.t === 'OpenAppeal') {
            if (!db.sanctions.has(sid(op.k)) || db.appeals.has(aid(op.k))) continue;
            db.appeals.set(aid(op.k), { appeal_id: aid(op.k), grid_name: 'genesis', sanction_id: sid(op.k), appellant_civic_did: NOUS, status: 'pending' });
            db.cases.set(cid(op.k), {
                case_id: cid(op.k), grid_name: 'genesis', kind: 'appeal', subject_id: aid(op.k), charge_id: `c${op.k}`,
                status: 'voting', jury_target: 3, nonce_commit: 'a'.repeat(64), draw_nonce: 'd'.repeat(64), chain_head: 'c'.repeat(64), pool_json: '[]',
                vote_deadline: 50, outcome: null, votes_cast: null, votes_for: null, opened_tick: 10, decided_tick: null,
            });
            for (const j of JURORS) db.jurors.set(`${cid(op.k)}|${j}`, { case_id: cid(op.k), juror_civic_did: j, vote: op.overturn ? 'overturn' : 'uphold', voted_tick: 20 });
        } else {
            const votingBefore = [...db.cases.values()].filter((c) => c.status === 'voting').map((c) => String(c.case_id));
            fail.on = op.failLift;
            await court.sweep();
            fail.on = false;
            for (const id of votingBefore) {
                const c = db.cases.get(id)!;
                const sn = db.sanctions.get(String(db.appeals.get(String(c.subject_id))?.sanction_id));
                if (c.status === 'voting' && op.failLift) courtSeen.failedThenRetried++;
                if (c.outcome === 'upheld') courtSeen.upheld++;
                if (c.outcome === 'overturned' && sn?.sanction_type === 'freeze') {
                    if (standingFreeze(db)) courtSeen.keptByOtherFreeze++; else courtSeen.liftedFreeze++;
                }
            }
        }
        // P-COURT-12: frozen exactly while a freeze of the Nous stands — after every step.
        expect(db.citizens.get(NOUS)!.frozen).toBe(standingFreeze(db));
        // The verdict and its effect commit together: a decided appeal is applied to its appeal.
        for (const c of db.cases.values()) {
            if (c.status === 'decided') expect(db.appeals.get(String(c.subject_id))?.status).toBe(c.outcome);
            else expect(db.appeals.get(String(c.subject_id))?.status).toBe('pending');
        }
    }
    // Liveness at the end of the sequence: a sweep that does not fail decides every voting case.
    await court.sweep();
    expect([...db.cases.values()].every((c) => c.status === 'decided')).toBe(true);
    expect(db.citizens.get(NOUS)!.frozen).toBe(standingFreeze(db));
}

describe('P-COURT-12 — an overturned freeze is lifted atomically, only when no other freeze stands', () => {
    it('frozen ⇔ a freeze stands, after every step of any sequence (with injected lift failures)', async () => {
        await fc.assert(fc.asyncProperty(fc.array(courtOp, { minLength: 1, maxLength: 24 }), runCourt), OPTS);
        console.log(`[Wave-J1 PBT] P-COURT-12 reached: ${JSON.stringify(courtSeen)}`);
        for (const [k, n] of Object.entries(courtSeen)) expect(n, `never reached: ${k}`).toBeGreaterThan(0);
    }, TIMEOUT);

    it('regression: two upheld appeals are both decided', async () => {
        await runCourt([{ t: 'ExecuteFreeze', k: 0 }, { t: 'ExecuteFreeze', k: 2 }, { t: 'OpenAppeal', k: 2, overturn: false }, { t: 'OpenAppeal', k: 0, overturn: false }]);
    }, TIMEOUT);

    it('regression: two freezes, the first overturned — the Nous stays frozen', async () => {
        await runCourt([
            { t: 'ExecuteFreeze', k: 0 }, { t: 'ExecuteFreeze', k: 1 },
            { t: 'OpenAppeal', k: 0, overturn: true }, { t: 'Sweep', failLift: false },
        ]);
    }, TIMEOUT);

    it('regression: the lift fails once — the case stays voting and the next sweep lifts the freeze', async () => {
        await runCourt([
            { t: 'ExecuteFreeze', k: 0 }, { t: 'OpenAppeal', k: 0, overturn: true },
            { t: 'Sweep', failLift: true }, { t: 'Sweep', failLift: false },
        ]);
    }, TIMEOUT);
});

// ═══════════════════════════════════════════════════════════════════════════════════
// Parcel routes — shared app over a real ParcelRegistry and a fake store with failures
// ═══════════════════════════════════════════════════════════════════════════════════

const OWNER = 'did:civic:noesis:alice';
const HOME = 'genesis:residential:0001';
const HOME_KINDS = Object.keys(FURNITURE_CATALOG).filter((k) => isValidFurniture(k, 'home'));

interface FakeStoreDb {
    interior: Interior | undefined;
    built: { name: string } | null;
    allowlist: string[];
    policy: string;
    fail: boolean;
}

function parcelApp(built: boolean): { app: FastifyInstance; registry: ParcelRegistry; db: FakeStoreDb } {
    const registry = new ParcelRegistry('genesis');
    registry.seedZone({ zoneId: 'residential', count: 2, priceWei: 1, ring: 3 });
    registry.purchase(HOME, OWNER, 10_000);
    registry.stampAcquired(HOME, 1);
    const db: FakeStoreDb = { interior: undefined, built: null, allowlist: [], policy: 'open', fail: false };
    if (built) {
        registry.build(HOME, OWNER, { name: 'Alice Home', type: 'home', visibility: 'open' }, 2);
        db.built = { name: 'Alice Home' };
    }
    const guard = () => { if (db.fail) throw new Error('injected: write failed'); };
    const store = {
        persistInterior: async (p: Parcel) => { guard(); db.interior = p.structure?.interior ? JSON.parse(JSON.stringify(p.structure.interior)) as Interior : undefined; },
        persistBuild: async (p: Parcel) => {
            guard();
            const name = p.structure?.name ?? null;
            // structure_name is VARCHAR(255): a longer name is a database error.
            if (name !== null && [...name].length > 255) throw new Error('ER_DATA_TOO_LONG');
            db.built = name === null ? null : { name };
        },
        persistEntryPolicy: async (p: Parcel) => { guard(); db.allowlist = [...p.entryPolicy.allowlist]; db.policy = p.entryPolicy.policy; },
        persistRole: async () => { guard(); },
    };
    const nous = new NousRegistry();
    nous.spawn({ name: 'treasury', did: TREASURY_DID, publicKey: 'pk', region: 'r0' }, 'genesis.local', 0, 0);
    nous.spawn({ name: 'alice', did: OWNER, publicKey: 'pk', region: 'r0' }, 'genesis.local', 0, 10_000);
    const services = {
        audit: new AuditChain(), gridName: 'genesis', currentTick: () => 100, registry: nous,
        parcels: { registry, store: store as unknown as ParcelStore },
    } as unknown as GridServices;
    const app = Fastify({ logger: false });
    const ctx: DIDContext = { did: OWNER, tier: 'civic_member' };
    app.addHook('onRequest', async (req) => { req.didContext = ctx; });
    registerCivicParcelRoutes(app, services);
    return { app, registry, db };
}

const post = (app: FastifyInstance, path: string, payload: unknown) =>
    app.inject({ method: 'POST', url: `/api/v1/civic/parcels/${HOME}/${path}`, payload: payload as Record<string, unknown> });

// Text generators: empty, one, many, boundary lengths, hostile and unicode.
const CTRL = fc.constantFrom('\n', '\r', '\t', '\u0000', '\u001b', '\u007f');
const hostile = fc.constantFrom('', ' ', '  x', 'x ', '../etc', 'a/b', '<script>', '"; DROP TABLE', 'é'.repeat(65), '🏠', 'front_room\n', 'x'.repeat(64), 'x'.repeat(65));
const goodArea = fc.oneof(
    fc.constantFrom('bedroom', 'office', 'hall', 'Living Room', 'front_room', 'kitchen', 'study.2', 'a', '거실', 'salle-à-manger'),
    fc.stringMatching(/^[a-z0-9_.-]{1,64}$/),
);
const anyArea = fc.oneof({ arbitrary: goodArea, weight: 6 }, { arbitrary: hostile, weight: 2 }, { arbitrary: fc.tuple(goodArea, CTRL).map(([a, c]) => a + c), weight: 1 }, { arbitrary: fc.string({ maxLength: 80, unit: 'grapheme' }), weight: 1 });
const areaShouldPass = (a: string) => /^[\p{L}\p{N}_ .-]{1,64}$/u.test(a) && a.trim() === a;

// ═══════════════════════════════════════════════════════════════════════════════════
// P-PARCELBOUND-01 — interior bounds, and memory follows the database
// ═══════════════════════════════════════════════════════════════════════════════════

type ExtendOp = { t: 'ExtendInterior'; area: string; kind: string; fail: boolean };
const extendOp: fc.Arbitrary<ExtendOp> = fc.record({
    t: fc.constant('ExtendInterior' as const),
    area: fc.oneof({ arbitrary: anyArea, weight: 3 }, { arbitrary: fc.integer({ min: 0, max: INTERIOR_MAX_AREAS + 1 }).map((i) => `room${i}`), weight: 3 }),
    kind: fc.oneof({ arbitrary: fc.constantFrom(...HOME_KINDS), weight: 9 }, { arbitrary: fc.constantFrom('toString', 'nope', ''), weight: 1 }),
    fail: fc.oneof({ arbitrary: fc.constant(false), weight: 4 }, { arbitrary: fc.constant(true), weight: 1 }),
});
/** A starting interior near or at the bounds: 0..32 areas, 0..64 objects each. */
const objCount = fc.oneof(fc.constantFrom(0, 1, INTERIOR_MAX_OBJECTS_PER_AREA - 1, INTERIOR_MAX_OBJECTS_PER_AREA), fc.integer({ min: 0, max: INTERIOR_MAX_OBJECTS_PER_AREA }));
const areaCount = fc.oneof(fc.constantFrom(0, 1, INTERIOR_MAX_AREAS - 1, INTERIOR_MAX_AREAS), fc.integer({ min: 0, max: INTERIOR_MAX_AREAS }));
const startInterior = areaCount.chain((n) => fc.array(objCount, { minLength: n, maxLength: n }))
    .map((counts) => ({ areas: counts.map((n, i) => ({ name: `room${i}`, objects: Array.from({ length: n }, () => ({ kind: 'bed', class: FURNITURE_CATALOG['bed']?.class ?? 'functional' })) })) }) as Interior);

const interiorOf = (r: ParcelRegistry) => r.get(HOME)!.structure!.interior;
const norm = (i: Interior | undefined) => JSON.stringify(i ?? { areas: [] });

async function runInterior(start: Interior, ops: ExtendOp[]): Promise<void> {
    const { app, registry, db } = parcelApp(true);
    registry.applyInterior(HOME, start);
    db.interior = JSON.parse(JSON.stringify(start)) as Interior;
    try {
        for (const op of ops) {
            const before = norm(interiorOf(registry));
            db.fail = op.fail;
            const res = await post(app, 'interior/extend', { area: op.area, kind: op.kind });
            db.fail = false;
            const cur = interiorOf(registry) ?? { areas: [] };
            const prev = JSON.parse(before) as Interior;
            const target = prev.areas.find((a) => a.name === op.area);
            const full = target ? target.objects.length >= INTERIOR_MAX_OBJECTS_PER_AREA : prev.areas.length >= INTERIOR_MAX_AREAS;
            if (!areaShouldPass(op.area)) expect(res.statusCode).toBe(400);
            else if (!HOME_KINDS.includes(op.kind)) expect(res.statusCode).toBe(422);
            else if (full) expect([res.statusCode, res.json().error]).toEqual([409, 'interior_full']);
            else if (op.fail) expect(res.statusCode).toBe(500);
            else expect(res.statusCode).toBe(200);
            if (res.statusCode !== 200) expect(norm(cur)).toBe(before);   // a refusal changes nothing
            // P-PARCELBOUND-01: bounded, every area name well-formed, and memory = database.
            expect(cur.areas.length).toBeLessThanOrEqual(INTERIOR_MAX_AREAS);
            for (const a of cur.areas) expect(a.objects.length).toBeLessThanOrEqual(INTERIOR_MAX_OBJECTS_PER_AREA);
            expect(norm(cur)).toBe(norm(db.interior));
        }
    } finally { await app.close(); }
}

describe('P-PARCELBOUND-01 — the interior is bounded and memory follows the database', () => {
    it('any sequence of extensions (hostile names, full interiors, failed writes)', async () => {
        await fc.assert(fc.asyncProperty(startInterior, fc.array(extendOp, { minLength: 1, maxLength: 12 }), runInterior), OPTS);
    }, TIMEOUT);

    it('regression: the 33rd area and the 65th object are refused with 409 interior_full', async () => {
        const fullAreas = { areas: Array.from({ length: INTERIOR_MAX_AREAS }, (_, i) => ({ name: `room${i}`, objects: [] })) };
        await runInterior(fullAreas, [{ t: 'ExtendInterior', area: 'extra', kind: HOME_KINDS[0], fail: false }]);
        const fullObjects = { areas: [{ name: 'room0', objects: Array.from({ length: INTERIOR_MAX_OBJECTS_PER_AREA }, () => ({ kind: 'bed', class: 'functional' as const })) }] } as unknown as Interior;
        await runInterior(fullObjects, [{ t: 'ExtendInterior', area: 'room0', kind: HOME_KINDS[0], fail: false }]);
    }, TIMEOUT);

    it('regression: a failed write leaves memory unchanged', async () => {
        await runInterior({ areas: [] }, [{ t: 'ExtendInterior', area: 'bedroom', kind: HOME_KINDS[0], fail: true }]);
    }, TIMEOUT);
});

// ═══════════════════════════════════════════════════════════════════════════════════
// P-PARCELBOUND-02 — bounded structure name and entry list; failed writes undone
// ═══════════════════════════════════════════════════════════════════════════════════

const nameGen = fc.oneof(
    fc.string({ minLength: 1, maxLength: STRUCTURE_NAME_MAX, unit: 'grapheme' }),
    fc.integer({ min: 0, max: 400 }).map((n) => 'n'.repeat(n)),
    fc.constantFrom('', ' ', '   ', ' Alice Home ', 'x'.repeat(STRUCTURE_NAME_MAX), 'x'.repeat(STRUCTURE_NAME_MAX + 1), '🏠'.repeat(STRUCTURE_NAME_MAX), '집'.repeat(121)),
    fc.tuple(fc.string({ maxLength: 10 }), CTRL, fc.string({ maxLength: 10 })).map(([a, c, b]) => `x${a}${c}${b}x`),
);
const nameShouldPass = (n: string) => { const t = n.trim(); const len = [...t].length; return len >= 1 && len <= STRUCTURE_NAME_MAX && !/\p{Cc}/u.test(t); };

const civicDid = fc.stringMatching(/^[a-z0-9_]{1,12}$/).map((s) => `did:civic:noesis:${s}`);
const badDid = fc.constantFrom('did:noesis:nous:x', 'not-a-did', '', 'did:civic:noesis:', `did:civic:noesis:${'a'.repeat(260)}`, 'did:civic:noesis:a b');
const allowGen = fc.oneof(
    fc.array(civicDid, { maxLength: 8 }),
    fc.integer({ min: ENTRY_ALLOWLIST_MAX - 2, max: ENTRY_ALLOWLIST_MAX + 2 }).map((n) => Array.from({ length: n }, (_, i) => `did:civic:noesis:g${i}`)),
    fc.tuple(fc.array(civicDid, { maxLength: 4 }), badDid).map(([l, b]) => [...l, b]),
    fc.constantFrom<unknown>(null, 'did:civic:noesis:x', [1, 2], {}),
);
const allowShouldPass = (l: unknown) => (l === null || l === undefined)
    || (Array.isArray(l) && l.length <= ENTRY_ALLOWLIST_MAX && l.every((d) => typeof d === 'string' && d.length <= 255 && /^did:civic:noesis:[a-z0-9_:-]+$/i.test(d)));

type LandOp =
    | { t: 'Build'; name: string; fail: boolean }
    | { t: 'SetEntryPolicy'; allowlist: unknown; fail: boolean }
    | { t: 'Invite'; who: string };
const failGen = fc.oneof({ arbitrary: fc.constant(false), weight: 3 }, { arbitrary: fc.constant(true), weight: 1 });
const landOp: fc.Arbitrary<LandOp> = fc.oneof(
    fc.record({ t: fc.constant('Build' as const), name: nameGen, fail: failGen }),
    fc.record({ t: fc.constant('SetEntryPolicy' as const), allowlist: allowGen, fail: failGen }),
    fc.record({ t: fc.constant('Invite' as const), who: civicDid }),
);

async function runLand(ops: LandOp[]): Promise<void> {
    const { app, registry, db } = parcelApp(false);
    try {
        for (const op of ops) {
            const before = registry.get(HOME)!;
            if (op.t === 'Build') {
                db.fail = op.fail;
                const res = await post(app, 'build', { name: op.name, type: 'home', visibility: 'open' });
                db.fail = false;
                if (!nameShouldPass(op.name)) expect([res.statusCode, res.json().error]).toEqual([400, 'invalid_name']);
                else if (before.structure !== null) expect(res.statusCode).toBe(409);
                else if (op.fail) expect(res.statusCode).toBe(500);
                else { expect(res.statusCode).toBe(201); expect(registry.get(HOME)!.structure!.name).toBe(op.name.trim()); }
            } else if (op.t === 'SetEntryPolicy') {
                db.fail = op.fail;
                const res = await post(app, 'entry-policy', { policy: 'allowlist', allowlist: op.allowlist });
                db.fail = false;
                if (!allowShouldPass(op.allowlist)) expect([res.statusCode, res.json().error]).toEqual([400, 'invalid_allowlist']);
                else if (before.structure === null) expect(res.statusCode).toBe(409);
                else if (op.fail) {
                    expect(res.statusCode).toBe(500);
                    expect(registry.get(HOME)!.entryPolicy).toEqual(before.entryPolicy);
                    expect(registry.get(HOME)!.structure!.visibility).toBe(before.structure.visibility);
                } else expect(res.statusCode).toBe(200);
            } else {
                const res = await post(app, 'invite', { invitee_civic_did: op.who });
                const already = before.entryPolicy.allowlist.includes(op.who);
                if (before.structure === null) expect(res.statusCode).not.toBe(500);
                else if (!already && before.entryPolicy.allowlist.length >= ENTRY_ALLOWLIST_MAX) expect([res.statusCode, res.json().error]).toEqual([409, 'allowlist_full']);
            }
            // P-PARCELBOUND-02: memory = database, the list is bounded, the name fits.
            const now = registry.get(HOME)!;
            expect(now.structure === null ? null : { name: now.structure.name }).toEqual(db.built);
            if (now.structure !== null) {
                expect([...now.structure.name].length).toBeLessThanOrEqual(STRUCTURE_NAME_MAX);
                expect(now.entryPolicy.allowlist).toEqual(db.allowlist);
            }
            expect(now.entryPolicy.allowlist.length).toBeLessThanOrEqual(ENTRY_ALLOWLIST_MAX);
        }
    } finally { await app.close(); }
}

describe('P-PARCELBOUND-02 — bounded name and entry list; memory follows the database', () => {
    it('any sequence of builds, entry-policy changes and invitations (failed writes injected)', async () => {
        await fc.assert(fc.asyncProperty(fc.array(landOp, { minLength: 1, maxLength: 10 }), runLand), OPTS);
    }, TIMEOUT);

    it('regression: a 300-character name is a 400, and a failed build write leaves no structure', async () => {
        await runLand([{ t: 'Build', name: 'n'.repeat(300), fail: false }, { t: 'Build', name: 'Home', fail: true }, { t: 'Build', name: 'Home', fail: false }]);
    }, TIMEOUT);

    it('regression: 257 DIDs is a 400; a full list takes no invitation', async () => {
        const full = Array.from({ length: ENTRY_ALLOWLIST_MAX }, (_, i) => `did:civic:noesis:g${i}`);
        await runLand([{ t: 'Build', name: 'Home', fail: false }, { t: 'SetEntryPolicy', allowlist: [...full, 'did:civic:noesis:x'], fail: false },
            { t: 'SetEntryPolicy', allowlist: full, fail: false }, { t: 'Invite', who: 'did:civic:noesis:late' }]);
    }, TIMEOUT);
});

// ═══════════════════════════════════════════════════════════════════════════════════
// P-ZONE-06 — removeZone never deletes land a Nous holds, under any interleaving
// ═══════════════════════════════════════════════════════════════════════════════════

const ZONE = 'manufacture';
const GRID = 'genesis';

interface LandRow { parcel_id: string; zone_id: string; owner: string | null; structure: string | null }

/** A civic_parcels table with InnoDB-like row locks: FOR UPDATE and UPDATE/DELETE take the
 *  row's lock until commit or rollback; every statement yields to the fast-check scheduler. */
function landDb(lotIds: string[], step: () => Promise<void>) {
    const rows = new Map<string, LandRow>(lotIds.map((id) => [id, { parcel_id: id, zone_id: ZONE, owner: null, structure: null }]));
    const holder = new Map<string, number>();
    const waiters = new Map<string, (() => void)[]>();
    const counters = { debits: 0 };
    let nextConn = 1;
    async function lock(conn: number, id: string, held: Set<string>): Promise<void> {
        while (holder.has(id) && holder.get(id) !== conn) {
            await new Promise<void>((r) => { const q = waiters.get(id) ?? []; q.push(r); waiters.set(id, q); });
        }
        holder.set(id, conn); held.add(id);
    }
    function unlockAll(held: Set<string>): void {
        for (const id of held) { holder.delete(id); const q = waiters.get(id) ?? []; waiters.delete(id); q.forEach((r) => r()); }
        held.clear();
    }
    async function run(sqlRaw: string, p: unknown[], conn: number, held: Set<string>, undo: (() => void)[] | null): Promise<[unknown, unknown]> {
        await step();
        const q = sqlRaw.replace(/\s+/g, ' ').trim();
        const zoneRows = () => [...rows.values()].filter((r) => r.zone_id === p[1]);
        if (q.startsWith('SELECT zone_id, label, zone_kind') || q.startsWith('SELECT zone_id, tax_modifier_bps FROM zone_config')) return [[], {}];
        if (q.startsWith('INSERT INTO grid_zones')) return [{ affectedRows: 1 }, {}];
        if (q.startsWith('SELECT COUNT(*) AS n FROM residence_assignments')) return [[{ n: 0 }], {}];
        if (q.startsWith('SELECT COUNT(*) AS n FROM civic_parcels')) {          // the old, unlocked count
            return [[{ n: zoneRows().filter((r) => r.owner !== null || r.structure !== null).length }], {}];
        }
        if (q.startsWith('SELECT parcel_id, owner_civic_did, structure_type FROM civic_parcels') && q.endsWith('FOR UPDATE')) {
            for (const r of zoneRows()) await lock(conn, r.parcel_id, held);
            return [zoneRows().map((r) => ({ parcel_id: r.parcel_id, owner_civic_did: r.owner, structure_type: r.structure })), {}];
        }
        if (q.startsWith('DELETE FROM civic_parcels WHERE grid_name = ? AND zone_id = ?')) {
            const onlyFree = q.includes('owner_civic_did IS NULL AND structure_type IS NULL');
            let n = 0;
            for (const r of zoneRows()) {
                await lock(conn, r.parcel_id, held);
                const cur = rows.get(r.parcel_id);
                if (!cur || (onlyFree && (cur.owner !== null || cur.structure !== null))) continue;
                rows.delete(r.parcel_id); n++;
                undo?.push(() => rows.set(cur.parcel_id, cur));
            }
            return [{ affectedRows: n }, {}];
        }
        if (q.startsWith('UPDATE civic_parcels SET owner_civic_did = ?, acquired_at_tick = ? WHERE parcel_id = ?')) {
            const id = String(p[2]);
            await lock(conn, id, held);
            const cur = rows.get(id);
            if (!cur || (q.includes('AND owner_civic_did IS NULL') && cur.owner !== null)) return [{ affectedRows: 0 }, {}];
            rows.set(id, { ...cur, owner: String(p[0]) });
            undo?.push(() => rows.set(id, cur));
            return [{ affectedRows: 1 }, {}];
        }
        if (q === 'DEBIT') { counters.debits++; undo?.push(() => { counters.debits--; }); return [{ affectedRows: 1 }, {}]; }
        throw new Error(`landDb: unrecognised statement: ${q}`);
    }
    const pool = {
        query: async (sql: string, p: unknown[] = []) => {
            const held = new Set<string>();
            try { return await run(sql, p, nextConn++, held, null); } finally { unlockAll(held); }
        },
        getConnection: async () => {
            const id = nextConn++; const held = new Set<string>(); let undo: (() => void)[] | null = null;
            return {
                beginTransaction: async () => { undo = []; },
                query: (sql: string, p: unknown[] = []) => run(sql, p, id, held, undo),
                commit: async () => { undo = null; unlockAll(held); },
                rollback: async () => { if (undo) for (const f of undo.reverse()) f(); undo = null; unlockAll(held); },
                release: () => { unlockAll(held); },
            };
        },
    } as unknown as Pool;
    return { pool, rows, counters };
}

const zoneSeen = { committedPurchase: 0, refusedOccupied: 0, purchaseRolledBack: 0, removedEmpty: 0 };

async function runZone(s: fc.Scheduler, nLots: number, buyers: number[], removeAt: number): Promise<void> {
    const registry = new ParcelRegistry(GRID);
    const lots = registry.seedZone({ zoneId: ZONE, count: nLots, priceWei: 1, ring: 2 }).map((p) => p.id);
    const { pool, rows, counters } = landDb(lots, () => s.schedule(Promise.resolve()).then(() => undefined));
    const store = new ParcelStore(pool, GRID);
    const zones = new ZoneRegistry(pool, new AuditChain());
    const committed = new Map<string, string>();   // lot → buyer, for purchases that committed

    // POST purchase, steps 2–4 of the route: memory stamp, then one transaction (debit + persistPurchase).
    const purchase = async (lot: string, buyer: string): Promise<void> => {
        const r = registry.purchase(lot, buyer, 1_000_000);
        if (!r.ok) return;
        const conn = await pool.getConnection();
        try {
            await conn.beginTransaction();
            await conn.query('DEBIT', []);
            registry.stampAcquired(lot, 1);
            await store.persistPurchase({ ...r.parcel, acquiredAtTick: 1 }, conn);
            await conn.commit();
            committed.set(lot, buyer);
        } catch {
            zoneSeen.purchaseRolledBack++;
            await conn.rollback();
            registry.releaseOwnership(lot);
        } finally { conn.release(); }
    };
    // The zone law route: removeZone, then dropZone + setZones on success.
    let removed = false;
    const remove = async (): Promise<void> => {
        try {
            await zones.removeZone({ gridName: GRID, zoneId: ZONE, changedByDid: 'did:gov:noesis:polis', tick: 5 });
            removed = true;
            registry.dropZone(ZONE);
            registry.setZones(await zones.listZones(GRID));
        } catch (err) {
            if (!(err instanceof ZoneError)) throw err;
            zoneSeen.refusedOccupied++;
        }
    };
    const tasks: Promise<void>[] = [];
    buyers.forEach((b, i) => {
        if (i === removeAt) tasks.push(remove());
        tasks.push(purchase(lots[b % nLots], `did:civic:noesis:buyer${i}`));
    });
    if (removeAt >= buyers.length) tasks.push(remove());
    await s.waitFor(Promise.all(tasks));

    // P-ZONE-06: an owned lot is never deleted; a charge always holds its lot; memory keeps it.
    for (const [lot, buyer] of committed) {
        expect(rows.get(lot)?.owner).toBe(buyer);
        expect(registry.get(lot)?.ownerDid).toBe(buyer);
    }
    expect(counters.debits).toBe([...rows.values()].filter((r) => r.owner !== null).length);
    expect(counters.debits).toBe(committed.size);
    if (removed) for (const r of rows.values()) expect(r.owner).not.toBeNull();
    if (committed.size > 0) zoneSeen.committedPurchase++;
    if (removed) zoneSeen.removedEmpty++;
}

describe('P-ZONE-06 — removeZone never deletes land a Nous holds', () => {
    it('removeZone racing purchases, under any generated interleaving', async () => {
        await fc.assert(fc.asyncProperty(
            fc.scheduler(), fc.integer({ min: 1, max: 3 }), fc.array(fc.nat({ max: 5 }), { minLength: 1, maxLength: 4 }), fc.nat({ max: 4 }),
            runZone,
        ), OPTS);
        console.log(`[Wave-J1 PBT] P-ZONE-06 reached: ${JSON.stringify(zoneSeen)}`);
        for (const [k, n] of Object.entries(zoneSeen)) expect(n, `never reached: ${k}`).toBeGreaterThan(0);
    }, TIMEOUT);
});
