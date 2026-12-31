/**
 * Real-MySQL gate for the owner's board settlement (P-BOARDSETTLE-01, P-BOARDSETTLE-02, P-BOARDSETTLE-03).
 *
 * The property test runs the route against a stand-in database that does not read SQL. This runs the
 * whole server over a real MySQL 8.0: who owns a host is decided by the real query, and after every step of
 * a generated history (concurrent requests and restarts included) the rows themselves are compared with
 * what should have been paid or owed. The border is enforced, as on the live Grid: an owner needs a visitor
 * pass as well as the Portal session.
 * Run after the migration chain (check-migrations-real-mysql.ts; same env variables).
 *
 * Usage (CI: .github/workflows/real-mysql-migrations.yml):
 *   cd grid && npx tsx scripts/check-owner-board-settlement-real-mysql.ts   (PBT_SEED, PBT_RUNS)
 */
import assert from 'node:assert/strict';
import fc from 'fast-check';
import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseConnection } from '../src/db/connection.js';
import { AuditChain } from '../src/audit/chain.js';
import { WorldClock } from '../src/clock/ticker.js';
import { SpatialMap } from '../src/space/map.js';
import { LogosEngine } from '../src/logos/engine.js';
import { buildServer } from '../src/api/server.js';
import { COOKIE_NAME, startSession } from '../src/api/portal/auth.js';
import { BOARD_SETTLEMENTS_PATH, OWNED_NOUS_SQL } from '../src/api/routes/owner-board-settlement.js';
import { createPassService, PASS_COOKIE } from '../src/immigration/pass.js';
import { MySqlPassStore } from '../src/immigration/pass-store.js';
import { ParcelRegistry } from '../src/civic/parcel-registry.js';
import { ParcelStore } from '../src/civic/parcel-store.js';
import { EndowmentStore } from '../src/economy/endowment-store.js';
import { CivicDueStore } from '../src/economy/civic-due-store.js';
import { IOU_PAIR_CAP_BIOS } from '../src/civic/founding-law.js';
import { _resetCowork, claimTask, getAgreement, postTask, upsertAgreement } from '../src/civic/cowork.js';
import { _resetLedger } from '../src/civic/credit-ledger.js';

const TAG = '[check-owner-board-settlement-real-mysql]';
const seed = Number(process.env['PBT_SEED'] ?? '20261231');
const numRuns = Number(process.env['PBT_RUNS'] ?? '100');

async function main(): Promise<void> {
    const db = new DatabaseConnection({
        host:     process.env['MYSQL_HOST']     ?? '127.0.0.1',
        port:     parseInt(process.env['MYSQL_PORT'] ?? '3306', 10),
        user:     process.env['MYSQL_USER']     ?? 'root',
        password: process.env['MYSQL_PASSWORD'] ?? 'root',
        database: process.env['MYSQL_DATABASE'] ?? 'noesis_grid',
    });
    const pool = db.getPool();
    const G = `settle_${Date.now().toString(36)}_${process.pid.toString(36)}`;     // a Grid of its own: a re-run starts clean
    const PARCEL = 'gate:shopping:0001';
    const store = new ParcelStore(pool, G);
    const registry = new ParcelRegistry(G);
    const endow = new EndowmentStore(pool);
    const dues = new CivicDueStore(pool);
    const audit = new AuditChain();
    process.env['GRID_IP_RATE_LIMIT_MAX'] = '1000000'; // every request here comes from one address
    process.env['GRID_IMMIGRATION_MODE'] = 'enforce';
    const app = buildServer({
        clock: new WorldClock({ tickRateMs: 100_000 }), space: new SpatialMap(), logos: new LogosEngine(),
        audit, gridName: G, pool, parcels: { registry, store },
    });
    const ANN = 'did:noesis:human:ann', BEN = 'did:noesis:human:ben';
    const passes = createPassService({ gridName: G, store: new MySqlPassStore(pool), now: Date.now });
    const session = async (did: string, grid_name = G) => ({
        [COOKIE_NAME]: await startSession({ did, grid_name }), [PASS_COOKIE]: (await passes.issuePass(did, G)).token,
    });
    const jars = [await session(ANN), await session(BEN)];
    const elsewhere = await session(ANN, 'other');

    let n = 0;
    const wei = async (did: string) => {
        const [r] = await pool.query<RowDataPacket[]>('SELECT CAST(balance_wei AS CHAR) AS b FROM nous_accounts WHERE grid_name = ? AND civic_did = ?', [G, did]);
        return Number(r[0]?.['b'] ?? 0);
    };
    const owed = async (host: string) => {
        const [r] = await pool.query<RowDataPacket[]>('SELECT CAST(COALESCE(SUM(amount_wei), 0) AS CHAR) AS o FROM civic_credit_ledger WHERE grid_name = ? AND debtor_civic_did = ? AND settled_tick IS NULL', [G, host]);
        return Number(r[0]!['o']);
    };
    const status = async (id: string) => {
        const [r] = await pool.query<RowDataPacket[]>('SELECT status FROM civic_cowork_agreements WHERE grid_name = ? AND agreement_id = ?', [G, id]);
        return r[0]?.['status'] as string;
    };
    type Host = { civic?: 'active' | 'revoked'; frozen?: 0 | 1; registration?: 'approved' | 'polis_pending'; registrant?: string; sponsor?: string | null };
    const host = async (owner: string, funds: number, h: Host = {}) => {
        const id = `${G}-${n++}`, civic = `did:civic:noesis:${id}`, nous = `did:noesis:nous:${id}`;
        await pool.query('INSERT INTO civic_did_registry (grid_name, civic_did, existence_did, credential_json, status, frozen, issued_at_tick) VALUES (?, ?, ?, \'{}\', ?, ?, 0)', [G, civic, nous, h.civic ?? 'active', h.frozen ?? 0]);
        await pool.query('INSERT INTO nous_registrations (request_id, nous_type, registrant_did, nous_did, target_grid, status, filed_tick) VALUES (?, \'A\', ?, ?, ?, ?, 0)', [id, h.registrant ?? owner, nous, G, h.registration ?? 'approved']);
        if (h.sponsor !== null) await pool.query('INSERT INTO nous_sponsors VALUES (?, ?, ?, 0)', [G, h.sponsor ?? owner, nous]);
        if (funds > 0) await endow.endow({ gridName: G, civicDid: civic, amountWei: BigInt(funds), currentTick: 1 });
        return civic;
    };
    const post = async (hostDid: string, pay: number, worker: string | null) => {
        const id = postTask({ parcel_id: PARCEL, parties: [hostDid, ''], scope_ref: 'fix the lamp', settlement_amount_wei: pay, term_ticks: 10 }).agreement_id;
        await store.persistCowork(getAgreement(id)!, { created: 1 });
        if (worker) { claimTask(id, worker); assert.equal(await store.persistClaim(id, worker), true); }
        return id;
    };
    const settle = async (cookies: Record<string, string>, task_id: string) => {
        const r = await app.inject({ method: 'POST', url: BOARD_SETTLEMENTS_PATH, cookies, payload: { task_id } });
        return { code: r.statusCode, error: (r.json() as { error?: string }).error };
    };
    const list = async (cookies: Record<string, string>) => {
        const r = await app.inject({ method: 'GET', url: BOARD_SETTLEMENTS_PATH, cookies });
        assert.equal(r.statusCode, 200, r.body);
        return (r.json() as { tasks: Array<{ task_id: string }> }).tasks.map((t) => t.task_id);
    };
    const restart = async () => { _resetCowork(); _resetLedger(); await store.hydrate(registry); };
    const sessions = () => audit.query({ eventType: 'zoning.cowork_session' }).length;
    const worker = () => `did:civic:noesis:${G}-w${n++}`;

    try {
        // 1. Only the person who registered AND sponsors an active host, and only for this Grid.
        const w1 = worker();
        const mine = await post(await host(ANN, 100), 40, w1);
        const strangers: Array<[string, string]> = [
            ['revoked identity', await post(await host(ANN, 100, { civic: 'revoked' }), 40, w1)],
            ['frozen identity', await post(await host(ANN, 100, { frozen: 1 }), 40, w1)],
            ['unapproved registration', await post(await host(ANN, 100, { registration: 'polis_pending' }), 40, w1)],
            ['no sponsor row', await post(await host(ANN, 100, { sponsor: null }), 40, w1)],
            ['sponsored by someone else', await post(await host(ANN, 100, { sponsor: BEN }), 40, w1)],
            ['registered by someone else', await post(await host(ANN, 100, { registrant: BEN }), 40, w1)],
            ['an owner whose DID differs only in letter case', await post(await host('did:noesis:human:ANN', 100), 40, w1)],
        ];
        assert.deepEqual(await list(jars[0]!), [mine]);
        assert.deepEqual(await list(jars[1]!), []);
        for (const [why, id] of strangers) {
            assert.deepEqual(await settle(jars[0]!, id), { code: 404, error: 'task_not_found' }, why);
            assert.equal(await status(id), 'claimed', why);
        }
        assert.deepEqual(await settle(jars[1]!, mine), await settle(jars[1]!, 'cowork:999999'), 'another person cannot tell the task exists');
        const { [PASS_COOKIE]: _pass, ...noPass } = jars[0]!;
        assert.deepEqual(await settle({}, mine), { code: 401, error: 'portal_session_required' });
        assert.deepEqual(await settle(noPass, mine), { code: 401, error: 'immigration_required' });
        assert.deepEqual(await settle(elsewhere, mine), { code: 401, error: 'owner_required' });
        assert.equal(await status(mine), 'claimed');
        assert.equal(await wei(w1), 0, 'nothing was paid');
        console.log(`${TAG} 1/5 only the owner of an active host sees or settles its work`);

        // 2. An unmet civic duty refuses; once it is met the same task settles.
        const w2 = worker(), h2 = await host(ANN, 1_000), t2 = await post(h2, 40, w2);
        const due = (k: string, dueTick: number) => dues.assess({ gridName: G, dueId: `${n++}-${k}-${G}`.slice(0, 36), civicDid: h2, period: k, amountWei: 10n, amountCredit: 1n, dueTick, currentTick: 1 });
        await due('p1', 5);
        await pool.query('UPDATE civic_dues SET status = \'delinquent\' WHERE grid_name = ? AND civic_did = ?', [G, h2]);
        await due('p2', 10);
        assert.deepEqual(await settle(jars[0]!, t2), { code: 403, error: 'civic_duty_unmet' });
        assert.equal(await status(t2), 'claimed');
        const [[open]] = await pool.query<RowDataPacket[]>('SELECT due_id FROM civic_dues WHERE grid_name = ? AND civic_did = ? AND status = \'assessed\'', [G, h2]);
        await dues.payWithWei({ gridName: G, dueId: String(open!['due_id']), currentTick: 6 });
        assert.equal((await settle(jars[0]!, t2)).code, 200);
        assert.deepEqual([await status(t2), await wei(h2), await wei(w2)], ['completed', 950, 40]);
        console.log(`${TAG} 2/5 an unmet civic duty refuses, a met one does not`);

        // 3. Memory that is behind the database (its answer was lost) cannot pay the task again.
        const stale = getAgreement(t2)!;
        upsertAgreement({ ...stale, status: 'claimed' });
        assert.deepEqual(await settle(jars[0]!, t2), { code: 409, error: 'cowork_not_completable' });
        assert.deepEqual([await wei(h2), await wei(w2), await owed(h2)], [950, 40, 0]);
        upsertAgreement(stale);
        console.log(`${TAG} 3/5 the row itself refuses a second settlement`);

        // 4. Finding an owner's Nous uses the indexes, whatever MySQL believes about the table sizes. Hash joins
        //    are off here, so a join without a usable index has to compare every Nous with every other.
        const many = Array.from({ length: 300 }, () => `${G}-m${n++}`);
        await pool.query('INSERT INTO nous_sponsors VALUES ?', [many.map((m) => [G, `did:noesis:human:${m}`, `did:noesis:nous:${m}`, 0])]);
        await pool.query('INSERT INTO nous_registrations (request_id, nous_type, registrant_did, nous_did, target_grid, status, filed_tick) VALUES ?', [many.map((m) => [m, 'A', `did:noesis:human:${m}`, `did:noesis:nous:${m}`, G, 'approved', 0])]);
        await pool.query('INSERT INTO civic_did_registry (grid_name, civic_did, existence_did, credential_json, issued_at_tick) VALUES ?', [many.map((m) => [G, `did:civic:noesis:${m}`, `did:noesis:nous:${m}`, '{}', 0])]);
        const conn = await pool.getConnection();
        try {
            await conn.query("SET SESSION optimizer_switch = 'block_nested_loop=off'");
            await conn.query('FLUSH STATUS');
            const one = `did:noesis:human:${many[7]}`;
            const [found] = await conn.execute<RowDataPacket[]>(OWNED_NOUS_SQL, [G, G, one, one]);
            assert.deepEqual(found.map((r) => r['civic_did']), [`did:civic:noesis:${many[7]}`]);
            const [reads] = await conn.query<RowDataPacket[]>("SHOW SESSION STATUS LIKE 'Handler_read%'");
            const read = reads.reduce((a, r) => a + Number(r['Value']), 0);
            const [[all]] = await pool.query<RowDataPacket[]>('SELECT COUNT(*) AS c FROM nous_registrations');
            assert.ok(read <= 2 * Number(all!['c']) + 100, `read ${read} rows to find one Nous among ${String(all!['c'])}`);
            console.log(`${TAG} 4/5 ${read} rows read to find one owner's Nous among ${String(all!['c'])}`);
        } finally { conn.destroy(); }

        // 5. Generated histories, checked against the rows after every step.
        let steps4 = 0, paid = 0, ious = 0, capped = 0, restarts = 0;
        const task = fc.record({ host: fc.nat({ max: 1 }), pay: fc.integer({ min: 1, max: 1000 }), claimed: fc.boolean() });
        const step = fc.oneof(
            { weight: 6, arbitrary: fc.record({ task: fc.nat({ max: 4 }), person: fc.nat({ max: 1 }), twice: fc.boolean() }) },
            { weight: 1, arbitrary: fc.constant('restart' as const) });
        await fc.assert(fc.asyncProperty(fc.array(task, { minLength: 1, maxLength: 5 }), fc.tuple(fc.nat({ max: 1500 }), fc.nat({ max: 1500 })),
            fc.array(step, { minLength: 1, maxLength: 8 }), async (tasks, funds, steps) => {
                const people = [0, 1].map(() => `did:noesis:human:${G}-p${n++}`); // new people, so nobody meets the per-person rate limit
                const cookies = [await session(people[0]!), await session(people[1]!)];
                const hosts = [await host(people[0]!, funds[0]), await host(people[1]!, funds[1])];
                const w = worker();
                const ids: string[] = [];
                for (const t of tasks) ids.push(await post(hosts[t.host]!, t.pay, t.claimed ? w : null));
                const done = new Set<number>();
                const heard = sessions();
                for (const s of steps) {
                    steps4++;
                    if (s === 'restart') { restarts++; await restart(); } else {
                        const i = s.task % tasks.length, t = tasks[i]!, h = hosts[t.host]!;
                        const funded = await wei(h) >= t.pay, covered = funded || await owed(h) + t.pay <= IOU_PAIR_CAP_BIOS;
                        const live = s.person === t.host && t.claimed && !done.has(i);
                        const first = s.person !== t.host ? 404 : live && covered ? 200 : 409;
                        const codes = (await Promise.all(Array.from({ length: s.twice ? 2 : 1 }, () => settle(cookies[s.person]!, ids[i]!)))).map((r) => r.code);
                        assert.deepEqual(codes.sort(), (s.twice ? [first, first === 200 ? 409 : first] : [first]).sort());
                        if (first === 200) { done.add(i); if (funded) paid++; else ious++; } else if (live) capped++;
                    }
                    const due4 = [...done].reduce((a, k) => a + tasks[k]!.pay, 0);
                    const [h0, h1, got, o0, o1] = [await wei(hosts[0]!), await wei(hosts[1]!), await wei(w), await owed(hosts[0]!), await owed(hosts[1]!)];
                    assert.equal(got + o0 + o1, due4, 'paid plus owed is exactly the settled work');
                    assert.equal(h0 + h1 + got, funds[0] + funds[1], 'no wei appears or vanishes');
                    assert.equal(sessions() - heard, done.size, 'one session per settled task');
                    for (const [k, t] of tasks.entries()) assert.equal(await status(ids[k]!), done.has(k) ? 'completed' : t.claimed ? 'claimed' : 'posted');
                }
                for (const p of [0, 1]) {
                    assert.deepEqual((await list(cookies[p]!)).sort(), ids.filter((_, k) => tasks[k]!.host === p && tasks[k]!.claimed && !done.has(k)).sort());
                }
            }), { seed, numRuns });
        assert.ok(numRuns < 50 || (paid && ious && capped && restarts), 'every outcome was reached');
        console.log(`${TAG} 5/5 ${numRuns} histories, seed ${seed}: ${steps4} steps, ${paid} paid, ${ious} owed, ${capped} over the cap, ${restarts} restarts`);
        console.log(`${TAG} PASS`);
    } finally {
        await app.close();
        for (const t of ['civic_cowork_agreements', 'civic_credit_ledger', 'nous_accounts', 'civic_dues', 'civic_did_registry', 'nous_sponsors', 'immigration_passes']) {
            await pool.query(`DELETE FROM ${t} WHERE grid_name = ?`, [G]);
        }
        await pool.query('DELETE FROM nous_registrations WHERE target_grid = ?', [G]);
        await pool.end();
    }
}

main().catch((err) => {
    console.error(`${TAG} FAIL`, err);
    process.exit(1);
});
