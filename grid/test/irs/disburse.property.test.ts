/**
 * A Government disbursement from the civic treasury, and curator pay, credit a named recipient
 * in the same transaction (D-MONEY-01; 2026-12-08). Before, both took the wei and gave it to no one.
 *
 *   P-DISBURSE-01  the civic treasury plus every account holds the same total after a request as
 *                  before, whether it commits, is refused or fails part-way.
 *   P-DISBURSE-02  a refused request moves nothing; one refused for its body or its recipient
 *                  (not an in-force Civic-DID of this Grid) emits no audit event; the treasury
 *                  never goes below 0.
 *   P-DISBURSE-03  a committed disbursement takes exactly the amount from the treasury and adds
 *                  exactly that to the named recipient; no other account changes.
 *   P-DISBURSE-04  every write happens inside a transaction, after the treasury row is locked
 *                  (FOR UPDATE), and a transaction that does not commit is rolled back.
 *   P-DISBURSE-05  curator pay credits each curator's own account, in order; `paid` says how many,
 *                  and one irs.disbursement_executed is emitted per payment.
 *   P-DISBURSE-06  curator pay is one transaction: every curator is paid or none is. A refusal
 *                  for funds (402) or a failure (500) moves nothing and reports paid 0.
 *   P-DISBURSE-07  every curator is checked against this Grid's registry (active, not frozen)
 *                  before any money moves; one that is not in force refuses the whole pay (404
 *                  recipient_not_found) with no audit event and nothing moved.
 *
 * Real IrsStore and the real routes (Fastify inject) over the fake database
 * (grid/test/helpers/accounts-pool.ts), with failures injected at the debit, the credit or the
 * commit. FC_SEED / FC_RUNS replay or resize a run.
 */
import { describe, it, expect, beforeAll, afterAll, vi, type Mock } from 'vitest';
import fc from 'fast-check';
import Fastify, { type FastifyInstance } from 'fastify';
import { registerIrsRoutes } from '../../src/api/routes/irs.js';
import { registerLibraryRoutes } from '../../src/api/routes/library.js';
import type { GridServices } from '../../src/api/server.js';
import { IrsStore } from '../../src/irs/irs-store.js';
import { AuditChain } from '../../src/audit/chain.js';
import { startSession } from '../../src/api/portal/auth.js';
import { GOV_SESSION_ISSUER_DID } from '../../src/civic-registry/government-session.js';
import { CIVIC_DID_RE } from '../../src/util/id-patterns.js';
import { makeAccountsPool, type AccountsPool } from '../helpers/accounts-pool.js';

const SEED = Number(process.env.FC_SEED ?? Date.now() % 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 10_000);
console.log(`[disburse.property] seed=${SEED} runs=${RUNS} stateful=${RUNS}`);

const G = 'genesis';
const A = 'did:civic:noesis:alice';
const B = 'did:civic:noesis:bob';
const FROZEN = 'did:civic:noesis:frozen';
const REVOKED = 'did:civic:noesis:revoked';
const GHOST = 'did:civic:noesis:ghost'; // well-formed, not in the registry
const TREASURY_DID = 'did:civic:noesis:treasury';
const REGISTRY = new Map<string, { status: string; frozen: boolean }>([
    [A, { status: 'active', frozen: false }],
    [B, { status: 'active', frozen: false }],
    [FROZEN, { status: 'active', frozen: true }],
    [REVOKED, { status: 'revoked', frozen: false }],
]);
const inForce = (did: string): boolean => { const r = REGISTRY.get(did); return !!r && r.status === 'active' && !r.frozen; };
/** The fake pool's account key (grid, NUL, Civic-DID). */
const acctKey = (did: string): string => `${G}\u0000${did}`;
const civicDidStore = { get: async (_g: string, did: string) => REGISTRY.get(did) ?? null };

// ── Generators ────────────────────────────────────────────────────────────────

/** Boundary-heavy wei: 1, 2, around 2^53, large. */
const posWei: fc.Arbitrary<bigint> = fc.oneof(
    fc.constantFrom(1n, 2n, 2n ** 53n - 1n, 2n ** 53n, 2n ** 53n + 1n, 2n ** 62n),
    fc.bigInt({ min: 1n, max: 1_000n }),
    fc.bigInt({ min: 1n, max: 2n ** 62n }),
);
const seedWei: fc.Arbitrary<bigint> = fc.oneof(fc.constant(0n), posWei);

/** A money field as a client may send it: `value` is the wei it means, or null when it is not a positive whole number. */
type Money = { raw: unknown; value: bigint | null; missing?: boolean };
const NUMERIC = /^\s*[+-]?(\d+|0x[0-9a-f]+|0o[0-7]+|0b[01]+)\s*$/i;
const money: fc.Arbitrary<Money> = fc.oneof(
    { weight: 6, arbitrary: posWei.map((v) => ({ raw: v.toString(), value: v })) },
    { weight: 2, arbitrary: fc.bigInt({ min: 1n, max: 2n ** 53n - 1n }).map((v) => ({ raw: Number(v), value: v })) },
    { weight: 2, arbitrary: fc.constantFrom<Money>(
        { raw: '0', value: null }, { raw: 0, value: null }, { raw: '-5', value: null }, { raw: -5, value: null },
        { raw: '1.5', value: null }, { raw: 1.5, value: null }, { raw: 'abc', value: null }, { raw: '', value: null },
        { raw: null, value: null }, { raw: {}, value: null }, { raw: [], value: null }, { raw: A, value: null },
        { raw: undefined, value: null, missing: true },
    ) },
    { weight: 1, arbitrary: fc.string({ unit: 'grapheme' }).filter((s) => !NUMERIC.test(s)).map((s) => ({ raw: s, value: null })) },
);

/** A recipient as a client may send it. */
type Recipient = { raw: unknown; missing?: boolean };
const recipient: fc.Arbitrary<Recipient> = fc.oneof(
    { weight: 8, arbitrary: fc.constantFrom(A, B).map((raw) => ({ raw })) },
    { weight: 3, arbitrary: fc.constantFrom(FROZEN, REVOKED, GHOST, TREASURY_DID, 'DID:CIVIC:NOESIS:ALICE').map((raw) => ({ raw })) },
    { weight: 2, arbitrary: fc.constantFrom<Recipient>(
        { raw: undefined, missing: true }, { raw: null }, { raw: 42 }, { raw: {} }, { raw: [A] },
        { raw: '' }, { raw: 'did:noesis:alice' }, { raw: `${A}\n` }, { raw: ` ${A}` }, { raw: 'did:civic:noesis:' },
    ) },
    { weight: 1, arbitrary: fc.string({ unit: 'grapheme' }).map((raw) => ({ raw })) },
    { weight: 1, arbitrary: fc.stringMatching(/^did:civic:noesis:[a-z0-9_:-]{1,12}$/).map((raw) => ({ raw })) },
);

type FailAt = 'none' | 'debit' | 'credit' | 'commit';
const failAt: fc.Arbitrary<FailAt> = fc.oneof(
    { weight: 6, arbitrary: fc.constant<FailAt>('none') },
    { weight: 1, arbitrary: fc.constantFrom<FailAt>('debit', 'credit', 'commit') },
);

/** A curator on the council: mostly citizens in force, sometimes frozen, revoked or unknown. */
const curatorArb: fc.Arbitrary<string> = fc.oneof(
    { weight: 8, arbitrary: fc.constantFrom(A, B) },
    { weight: 1, arbitrary: fc.constantFrom(FROZEN, REVOKED, GHOST) },
);

type Step =
    | { kind: 'disburse'; auth: boolean; amount: Money; to: Recipient; fail: FailAt }
    | { kind: 'pay'; gov: boolean; rate: Money; curators: string[]; fail: FailAt; failNth: number };
const stepArb: fc.Arbitrary<Step> = fc.oneof(
    { weight: 3, arbitrary: fc.record({ kind: fc.constant('disburse' as const), auth: fc.oneof({ weight: 9, arbitrary: fc.constant(true) }, { weight: 1, arbitrary: fc.constant(false) }), amount: money, to: recipient, fail: failAt }) },
    { weight: 2, arbitrary: fc.record({
        kind: fc.constant('pay' as const), gov: fc.oneof({ weight: 9, arbitrary: fc.constant(true) }, { weight: 1, arbitrary: fc.constant(false) }),
        rate: money, curators: fc.array(curatorArb, { maxLength: 4 }), fail: failAt, failNth: fc.nat(3),
    }) },
);
/** Recipients the store can be called with (its parameter is a string). */
const recipientStr: fc.Arbitrary<string> = fc.oneof(
    { weight: 8, arbitrary: fc.constantFrom(A, B) },
    { weight: 3, arbitrary: fc.constantFrom(FROZEN, REVOKED, GHOST, TREASURY_DID, 'DID:CIVIC:NOESIS:ALICE') },
    { weight: 2, arbitrary: fc.constantFrom('', 'did:noesis:alice', `${A}\n`, ` ${A}`, 'did:civic:noesis:') },
    { weight: 1, arbitrary: fc.string({ unit: 'grapheme' }) },
    { weight: 1, arbitrary: fc.stringMatching(/^did:civic:noesis:[a-z0-9_:-]{1,12}$/) },
);
const seedArb = fc.record({ treasury: fc.option(seedWei, { nil: undefined }), a: seedWei, b: seedWei });

// ── The database, with a failure that can be armed for the Nth transaction ────

interface Rig { db: AccountsPool; arm(at: FailAt, nth: number): void; total(): bigint; ops(from: number): string }
let curatorRows: Array<{ curator_civic_did: string; status: string }> = [];

/** The global mock call counter now, so a step reads only its own calls. */
const nowOrder = (): number => { const f = vi.fn(); f(); return f.mock.invocationCallOrder[0]!; };

async function makeRig(seed: { treasury?: bigint; a: bigint; b: bigint }): Promise<Rig> {
    const db = makeAccountsPool({ otherQuery: () => [curatorRows, {}] });
    if (seed.treasury !== undefined) db.seedTreasury(seed.treasury);
    db.seedAccount(A, seed.a);
    db.seedAccount(B, seed.b);
    const conn = (await db.pool.getConnection()) as unknown as Record<string, Mock> & { commit: () => Promise<void> };
    const query = (db.pool as unknown as { query: Mock }).query;
    const orig = query.getMockImplementation()!;
    let at: FailAt = 'none'; let left = 0; // fail the (left+1)-th time `at` is reached
    const hit = (point: FailAt): boolean => {
        if (at !== point) return false;
        if (left > 0) { left--; return false; }
        at = 'none';
        return true;
    };
    const norm = (sql: string): string => sql.replace(/\s+/g, ' ').trim();
    query.mockImplementation((sql: string, params: unknown[] = []) => {
        const q = norm(sql);
        if (/^UPDATE civic_treasury SET balance_wei = balance_wei - \?/.test(q) && hit('debit')) return Promise.reject(new Error('injected_failure'));
        if (/^INSERT INTO nous_accounts/.test(q) && hit('credit')) return Promise.reject(new Error('injected_failure'));
        return orig(sql, params);
    });
    const commitMock = conn['commit'] as unknown as Mock;
    conn.commit = async () => {
        if (hit('commit')) throw new Error('injected_failure');
        await commitMock();
    };
    const beginMock = conn['beginTransaction']!; const rollbackMock = conn['rollback']!;
    return {
        db,
        arm(point, nth) { at = point; left = nth; },
        total() {
            let t = db.treasuryOf();
            for (const v of db.allAccounts().values()) t += v;
            return t;
        },
        /** This step's transaction log: B begin, L lock, D debit, C(did) credit, K commit, R rollback, W other write. */
        ops(from) {
            const out: Array<{ op: string; order: number }> = [];
            query.mock.calls.forEach((c, i) => {
                const q = norm(String(c[0]));
                const op = /FROM civic_treasury .*FOR UPDATE/.test(q) ? 'L'
                    : /^UPDATE civic_treasury/.test(q) ? 'D'
                    : /^INSERT INTO nous_accounts/.test(q) ? `C(${String((c[1] as unknown[])[1])})`
                    : /^(UPDATE|INSERT|DELETE)/.test(q) ? 'W' : '';
                if (op) out.push({ op, order: query.mock.invocationCallOrder[i]! });
            });
            for (const [m, op] of [[beginMock, 'B'], [commitMock, 'K'], [rollbackMock, 'R']] as const) {
                for (const order of m.mock.invocationCallOrder) out.push({ op, order });
            }
            return out.filter((o) => o.order > from).sort((x, y) => x.order - y.order).map((o) => o.op).join('');
        },
    };
}

// ── Apps: built once, pointed at a fresh database for every generated case ────

const services = { gridName: G, currentTick: () => 7, civicDidStore } as unknown as GridServices & { pool: unknown; audit: AuditChain };
let irsApp: FastifyInstance; let libApp: FastifyInstance; let jwt = '';
beforeAll(async () => {
    jwt = await startSession({ legislation_ref: 'bill-prop', iss: GOV_SESSION_ISSUER_DID }, 3600);
    irsApp = Fastify({ logger: false });
    await registerIrsRoutes(irsApp, services);
    await irsApp.ready();
    libApp = Fastify({ logger: false });
    libApp.addHook('onRequest', async (req) => {
        req.didContext = req.headers['x-test-gov'] === '1' ? { did: 'did:gov:noesis:session', tier: 'government' } : { did: A, tier: 'civic_member' };
    });
    registerLibraryRoutes(libApp, services);
    await libApp.ready();
});
afterAll(async () => { await irsApp.close(); await libApp.close(); });

const body = (fields: Record<string, { raw: unknown; missing?: boolean }>): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields)) if (!v.missing) out[k] = v.raw;
    return out;
};
const count = (audit: AuditChain, t: string): number => audit.query({ eventType: t }).length;
const TX = /^(BLD(C\([^)]*\))+K)*(BLR|BLD(C\([^)]*\))*R)?$/;
/** Whether a failure armed at `fail` for its (nth+1)-th occurrence goes off in a batch of n credits. */
const fires = (fail: FailAt, nth: number, n: number): boolean =>
    (fail === 'debit' || fail === 'commit') ? nth === 0 : fail === 'credit' ? nth < n : false;

describe('IrsStore.disburse (real store over the fake database)', () => {
    it('P-DISBURSE-01..04: conserved; exact; a refusal or failure moves nothing; writes only under the lock', async () => {
        const cov = { ok: 0, short: 0, badRecipient: 0, failed: 0, noTreasuryRow: 0 };
        await fc.assert(fc.asyncProperty(seedArb, recipientStr, posWei, failAt, async (seed, did, amount, fail) => {
            const rig = await makeRig(seed);
            rig.arm(fail, 0);
            const before = rig.db.allAccounts(); const tBefore = rig.db.treasuryOf(); const total = rig.total();
            const from = nowOrder();
            const store = new IrsStore(rig.db.pool);
            let err: string | null = null; let newBalance: bigint | null = null;
            try { ({ newBalance } = await store.disburse({ gridName: G, recipientCivicDid: did, amountWei: amount, legislationRef: 'x', currentTick: 1 })); }
            catch (e) { err = (e as Error).message; }
            expect(rig.total()).toBe(total); // P-DISBURSE-01
            expect(rig.db.treasuryOf() >= 0n).toBe(true);
            const ops = rig.ops(from);
            if (!CIVIC_DID_RE.test(did)) {
                cov.badRecipient++;
                expect(err).toBe('invalid_recipient');
                expect(ops).toBe(''); // refused before the transaction
            } else if (tBefore < amount) {
                cov.short++;
                if (seed.treasury === undefined) cov.noTreasuryRow++;
                expect(err).toBe('insufficient_treasury_balance');
                expect(ops).toBe('BLR');
            } else if (fail !== 'none') {
                cov.failed++;
                expect(err).toBe('injected_failure');
                expect(ops).toMatch(TX); // P-DISBURSE-04: rolled back
                expect(ops.endsWith('R')).toBe(true);
            } else {
                cov.ok++;
                expect(err).toBeNull();
                expect(newBalance).toBe(tBefore - amount);
                expect(rig.db.treasuryOf()).toBe(tBefore - amount); // P-DISBURSE-03
                const after = rig.db.allAccounts();
                const key = acctKey(did);
                expect(after.get(key)).toBe((before.get(key) ?? 0n) + amount);
                for (const [k, v] of after) if (k !== key) expect(v).toBe(before.get(k));
                expect(ops).toBe(`BLDC(${did})K`); // P-DISBURSE-04
                return;
            }
            // P-DISBURSE-02: nothing moved.
            expect(rig.db.treasuryOf()).toBe(tBefore);
            expect(rig.db.allAccounts()).toEqual(before);
        }), { seed: SEED, numRuns: RUNS });
        console.log(`[disburse.property] store coverage ${JSON.stringify(cov)}`);
        for (const v of Object.values(cov)) expect(v).toBeGreaterThan(0);
    }, 600_000);
});

describe('IrsStore.disburseBatch (real store over the fake database)', () => {
    it('P-DISBURSE-01, -04, -06: one transaction; every payment made or none; conserved', async () => {
        const cov = { ok: 0, short: 0, shortButSomePayable: 0, badRecipient: 0, failed: 0, failedMidCredits: 0, empty: 0 };
        const payDid = fc.oneof({ weight: 6, arbitrary: fc.constantFrom(A, B) }, { weight: 1, arbitrary: recipientStr });
        const payArb = fc.array(fc.record({ did: payDid, amount: posWei }), { maxLength: 4 });
        const batchFail = fc.oneof({ weight: 2, arbitrary: fc.constant<FailAt>('none') }, { weight: 1, arbitrary: fc.constantFrom<FailAt>('debit', 'credit', 'commit') });
        await fc.assert(fc.asyncProperty(seedArb, payArb, batchFail, fc.nat(3), async (seed, pays, fail, nth) => {
            const rig = await makeRig(seed);
            rig.arm(fail, nth);
            const before = rig.db.allAccounts(); const tBefore = rig.db.treasuryOf(); const total = rig.total();
            const from = nowOrder();
            let err: string | null = null; let newBalance: bigint | null = null;
            try {
                ({ newBalance } = await new IrsStore(rig.db.pool).disburseBatch({
                    gridName: G, payments: pays.map((p) => ({ recipientCivicDid: p.did, amountWei: p.amount })), currentTick: 1,
                }));
            } catch (e) { err = (e as Error).message; }
            rig.arm('none', 0);
            expect(rig.total()).toBe(total); // P-DISBURSE-01
            expect(rig.db.treasuryOf() >= 0n).toBe(true);
            const ops = rig.ops(from);
            const sum = pays.reduce((t, p) => t + p.amount, 0n);
            if (pays.length === 0) {
                cov.empty++;
                expect(err).toBe('invalid_amount');
                expect(ops).toBe('');
            } else if (!pays.every((p) => CIVIC_DID_RE.test(p.did))) {
                cov.badRecipient++;
                expect(err).toBe('invalid_recipient');
                expect(ops).toBe(''); // refused before the transaction
            } else if (tBefore < sum) {
                cov.short++;
                if (tBefore >= pays[0]!.amount) cov.shortButSomePayable++;
                expect(err).toBe('insufficient_treasury_balance');
                expect(ops).toBe('BLR');
            } else if (fires(fail, nth, pays.length)) {
                cov.failed++;
                if (fail === 'credit' && nth > 0) cov.failedMidCredits++;
                expect(err).toBe('injected_failure');
                expect(ops).toMatch(TX); // P-DISBURSE-04: rolled back
                expect(ops.endsWith('R')).toBe(true);
            } else {
                cov.ok++;
                expect(err).toBeNull();
                expect(newBalance).toBe(tBefore - sum);
                expect(rig.db.treasuryOf()).toBe(tBefore - sum);
                const expected = new Map(before);
                for (const p of pays) expected.set(acctKey(p.did), (expected.get(acctKey(p.did)) ?? 0n) + p.amount);
                expect(rig.db.allAccounts()).toEqual(expected);
                expect(ops).toBe(`BLD${pays.map((p) => `C(${p.did})`).join('')}K`); // P-DISBURSE-04, -06
                return;
            }
            // P-DISBURSE-06: nothing moved.
            expect(rig.db.treasuryOf()).toBe(tBefore);
            expect(rig.db.allAccounts()).toEqual(before);
        }), { seed: SEED, numRuns: RUNS });
        console.log(`[disburse.property] batch coverage ${JSON.stringify(cov)}`);
        for (const v of Object.values(cov)) expect(v).toBeGreaterThan(0);
    }, 600_000);
});

describe('POST /api/v1/irs/disburse and /api/v1/library/curators/pay (stateful, real routes)', () => {
    it('P-DISBURSE-01..07 hold after every step of any sequence of disbursements, curator pays, refusals and failures', async () => {
        const cov: Record<string, number> = { d200: 0, d400amount: 0, d400recipient: 0, d403: 0, d404: 0, d402: 0, d500: 0, p200: 0, p402: 0, p404: 0, p500: 0, pSomePayable: 0, pFailMidCredits: 0, p400: 0, p403: 0, pNone: 0 };
        await fc.assert(fc.asyncProperty(seedArb, fc.array(stepArb, { minLength: 1, maxLength: 8 }), async (seed, steps) => {
            curatorRows = [];
            const rig = await makeRig(seed);
            const audit = new AuditChain();
            services.pool = rig.db.pool; services.audit = audit;
            const total = rig.total();
            for (const s of steps) {
                const tBefore = rig.db.treasuryOf(); const before = rig.db.allAccounts();
                const evBefore = audit.all().length; const authBefore = count(audit, 'irs.disbursement_authorized'); const execBefore = count(audit, 'irs.disbursement_executed');
                const opsFrom = nowOrder();
                if (s.kind === 'disburse') {
                    rig.arm(s.fail, 0);
                    const res = await irsApp.inject({
                        method: 'POST', url: '/api/v1/irs/disburse',
                        headers: s.auth ? { authorization: `Bearer ${jwt}` } : {},
                        payload: body({ amount_wei: { raw: s.amount.raw, missing: s.amount.missing }, recipient_civic_did: s.to }),
                    });
                    rig.arm('none', 0);
                    const did = s.to.raw;
                    const shapeOk = typeof did === 'string' && CIVIC_DID_RE.test(did);
                    const want = !s.auth ? 403 : s.amount.value === null ? 400 : !shapeOk ? 400 : !inForce(did as string) ? 404
                        : tBefore < s.amount.value ? 402 : s.fail !== 'none' ? 500 : 200;
                    expect(res.statusCode).toBe(want);
                    if (want === 200) {
                        cov.d200!++;
                        const a = s.amount.value!; const key = acctKey(did as string);
                        expect(res.json().new_balance_wei).toBe((tBefore - a).toString());
                        expect(rig.db.treasuryOf()).toBe(tBefore - a); // P-DISBURSE-03
                        const after = rig.db.allAccounts();
                        expect(after.get(key)).toBe((before.get(key) ?? 0n) + a);
                        for (const [k, v] of after) if (k !== key) expect(v).toBe(before.get(k));
                        expect(count(audit, 'irs.disbursement_authorized') - authBefore).toBe(1);
                        expect(count(audit, 'irs.disbursement_executed') - execBefore).toBe(1);
                        expect(rig.ops(opsFrom)).toBe(`BLDC(${did as string})K`); // P-DISBURSE-04
                    } else {
                        // P-DISBURSE-02: nothing moved.
                        expect(rig.db.treasuryOf()).toBe(tBefore);
                        expect(rig.db.allAccounts()).toEqual(before);
                        expect(count(audit, 'irs.disbursement_executed')).toBe(execBefore);
                        if (want === 402 || want === 500) {
                            cov[want === 402 ? 'd402' : 'd500']!++;
                            expect(count(audit, 'irs.disbursement_authorized') - authBefore).toBe(1);
                            expect(rig.ops(opsFrom)).toMatch(TX);
                        } else {
                            cov[want === 403 ? 'd403' : want === 404 ? 'd404' : s.amount.value === null ? 'd400amount' : 'd400recipient']!++;
                            expect(audit.all().length).toBe(evBefore); // refused for its body: no event at all
                            expect(rig.ops(opsFrom)).toBe('');
                        }
                    }
                } else {
                    curatorRows = s.curators.map((c) => ({ curator_civic_did: c, status: 'active' }));
                    rig.arm(s.fail, s.failNth);
                    const res = await libApp.inject({
                        method: 'POST', url: '/api/v1/library/curators/pay',
                        headers: s.gov ? { 'x-test-gov': '1', authorization: `Bearer ${jwt}` } : {},
                        payload: body({ rate_bios: { raw: s.rate.raw, missing: s.rate.missing } }),
                    });
                    rig.arm('none', 0);
                    const n = s.curators.length;
                    if (!s.gov || s.rate.value === null || n === 0) {
                        cov[!s.gov ? 'p403' : s.rate.value === null ? 'p400' : 'pNone']!++;
                        expect(res.statusCode).toBe(!s.gov ? 403 : 400);
                        expect(rig.db.treasuryOf()).toBe(tBefore);
                        expect(rig.db.allAccounts()).toEqual(before);
                        expect(audit.all().length).toBe(evBefore);
                        continue;
                    }
                    const rate = s.rate.value;
                    const sum = rate * BigInt(n);
                    const want = !s.curators.every(inForce) ? 404 : tBefore < sum ? 402 : fires(s.fail, s.failNth, n) ? 500 : 200;
                    expect(res.statusCode).toBe(want);
                    cov[`p${want}`]!++;
                    if (want === 404) {
                        // P-DISBURSE-07: refused before any audit event or write.
                        expect(res.json()).toEqual({ error: 'recipient_not_found' });
                        expect(rig.db.treasuryOf()).toBe(tBefore);
                        expect(rig.db.allAccounts()).toEqual(before);
                        expect(audit.all().length).toBe(evBefore);
                        expect(rig.ops(opsFrom)).toBe('');
                        continue;
                    }
                    const ops = rig.ops(opsFrom);
                    expect(ops).toMatch(TX); // P-DISBURSE-04
                    if (want === 200) {
                        // P-DISBURSE-05, -06, P-LIB-PAY-01: every curator, each into their own account, one transaction, post-commit authorized+executed.
                        expect(count(audit, 'irs.disbursement_authorized') - authBefore).toBe(n);
                        expect(res.json().paid).toBe(n);
                        const expected = new Map(before);
                        for (const c of s.curators) expected.set(acctKey(c), (expected.get(acctKey(c)) ?? 0n) + rate);
                        expect(rig.db.allAccounts()).toEqual(expected);
                        expect(rig.db.treasuryOf()).toBe(tBefore - sum);
                        expect(count(audit, 'irs.disbursement_executed') - execBefore).toBe(n);
                        expect(ops).toBe(`BLD${s.curators.map((c) => `C(${c})`).join('')}K`);
                    } else {
                        // P-DISBURSE-06 & P-LIB-PAY-01: nobody is paid and zero orphaned irs.disbursement_authorized events on 402/500.
                        if (tBefore >= rate) cov.pSomePayable!++;
                        if (s.fail === 'credit' && s.failNth > 0 && want === 500) cov.pFailMidCredits!++;
                        expect(res.json().paid).toBe(0);
                        expect(rig.db.treasuryOf()).toBe(tBefore);
                        expect(rig.db.allAccounts()).toEqual(before);
                        expect(count(audit, 'irs.disbursement_authorized')).toBe(authBefore);
                        expect(count(audit, 'irs.disbursement_executed')).toBe(execBefore);
                        expect(ops.endsWith('R')).toBe(true);
                    }
                }
                // P-DISBURSE-01, after every step.
                expect(rig.total()).toBe(total);
                expect(rig.db.treasuryOf() >= 0n).toBe(true);
            }
        }), { seed: SEED, numRuns: RUNS });
        console.log(`[disburse.property] route coverage ${JSON.stringify(cov)}`);
        for (const v of Object.values(cov)) expect(v).toBeGreaterThan(0);
    }, 900_000);
});
