/**
 * P-GOALPAY-02: real MySQL 8.0 transactions through the configured payment HTTP routes.
 * Uses a freshly named database and the production migration runner; only its synthetic
 * dues, credits, accounts and IOUs are modified. The isolated CI service is loopback-only.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { DatabaseConnection } from '../src/db/connection.js';
import { MigrationRunner } from '../src/db/migration-runner.js';
import { CivicDueStore } from '../src/economy/civic-due-store.js';
import { NousAccountStore } from '../src/economy/nous-account-store.js';
import { EndowmentStore } from '../src/economy/endowment-store.js';
import { CivicLaborCreditStore } from '../src/economy/civic-labor-credit-store.js';
import { TreasuryWeiStore } from '../src/economy/treasury-wei-store.js';
import { ParcelStore } from '../src/civic/parcel-store.js';
import { ParcelRegistry } from '../src/civic/parcel-registry.js';
import { NousRegistry } from '../src/registry/registry.js';
import { AuditChain } from '../src/audit/chain.js';
import { upsertIou, _resetLedger, type IouEntry } from '../src/civic/credit-ledger.js';
import { registerCivicDueRoutes } from '../src/api/routes/civic-dues.js';
import { registerCivicEconomyRoutes } from '../src/api/routes/civic-economy.js';
import { registerCivicParcelRoutes } from '../src/api/routes/civic-parcels.js';
import type { GridServices } from '../src/api/server.js';
import '../src/api/preHandlers/types.js';

const TAG = '[check-configured-obligations-real-mysql]';
const GRID = 'obligation-test';
const A = 'did:civic:noesis:obligation-test:alice';
const B = 'did:civic:noesis:obligation-test:bob';
const C = 'did:civic:noesis:obligation-test:carol';
const D = 'did:civic:noesis:obligation-test:dana';

async function main(): Promise<void> {
    const host = process.env['MYSQL_HOST'] ?? '127.0.0.1';
    assert.equal(host, '127.0.0.1', 'run only against the isolated local CI MySQL service');
    const config = {
        host, port: Number(process.env['MYSQL_PORT'] ?? '3306'),
        user: process.env['MYSQL_USER'] ?? 'root', password: process.env['MYSQL_PASSWORD'] ?? 'root',
        database: process.env['MYSQL_DATABASE'] ?? 'noesis_grid',
    };
    const name = `obligation_gate_${randomUUID().replaceAll('-', '')}`;
    const admin = new DatabaseConnection(config);
    let db: DatabaseConnection | undefined;
    const app = Fastify({ logger: false });
    let created = false;
    try {
        await admin.execute(`CREATE DATABASE \`${name}\``);
        created = true;
        db = new DatabaseConnection({ ...config, database: name });
        await new MigrationRunner(db).run();
        const pool = db.getPool();
        const dues = new CivicDueStore(pool);
        const accts = new NousAccountStore(pool);
        const endow = new EndowmentStore(pool);
        const credit = new CivicLaborCreditStore(pool);
        const treasury = new TreasuryWeiStore(pool);
        const parcels = new ParcelStore(pool, GRID);
        let lifetime = 5;
        let onLifetimeCheck: (() => void) | undefined;
        const services = {
            pool, gridName: GRID, currentTick: () => 1,
            lifetimeTick: () => { onLifetimeCheck?.(); return lifetime; },
            parcels: { registry: new ParcelRegistry(GRID), store: parcels },
            registry: new NousRegistry(), audit: new AuditChain(),
        } as unknown as GridServices;
        // JWT ingress is tested separately. This in-process HTTP harness supplies the
        // same resolved test DID context consumed by the real route implementations.
        app.addHook('onRequest', async (request) => {
            const did = request.headers['x-test-did'];
            request.didContext = typeof did === 'string' ? { did, tier: 'civic_member' } : null;
        });
        registerCivicDueRoutes(app, services);
        registerCivicEconomyRoutes(app, services);
        registerCivicParcelRoutes(app, services);
        const get = (did: string, url: string) => app.inject({ method: 'GET', url, headers: { 'x-test-did': did } });
        const post = (did: string, url: string, payload: Record<string, unknown>) =>
            app.inject({ method: 'POST', url, payload, headers: { 'x-test-did': did } });
        const funds = (did: string, amountWei: bigint) => endow.endow({ gridName: GRID, civicDid: did, amountWei, currentTick: 1 });
        const balance = (did: string) => accts.getBalance(GRID, did);
        const assessed = async (did: string, amountWei: bigint, amountCredit = 20n) => {
            const id = randomUUID();
            await dues.assess({ gridName: GRID, dueId: id, civicDid: did, period: id.slice(0, 24), amountWei, amountCredit, dueTick: 10, currentTick: 1 });
            return id;
        };
        const dueRow = (id: string) => db!.query<{ status: string; paid_in: string | null }>('SELECT status, paid_in FROM civic_dues WHERE grid_name = ? AND due_id = ?', [GRID, id]);
        const debtRow = (id: string) => db!.query<{ settled_tick: number | null; paid_tick: number | null }>('SELECT settled_tick, paid_tick FROM civic_credit_ledger WHERE grid_name = ? AND iou_id = ?', [GRID, id]);
        const debt = async (id: string, debtor: string, creditor: string, amount: number) => {
            const entry: IouEntry = { iou_id: id, debtor_civic_did: debtor, creditor_civic_did: creditor, amount_wei: amount, reason_ref: 'test', created_tick: 1, settled_tick: null };
            await parcels.persistIou(entry);
            upsertIou(entry);
            return entry;
        };
        const duePayload = (did: string, amount: bigint, method = 'wei') => ({ method, obligation_cas_version: 1, expected_amount: amount.toString(), expected_civic_did: did });
        const iouPayload = (did: string, counterparty: string, amount: bigint) => ({ obligation_cas_version: 1, expected_amount: amount.toString(), expected_civic_did: did, expected_counterparty: counterparty });
        const dueUrl = (id: string) => `/api/v1/civic/dues/${id}/pay`;
        const debtUrl = (id: string) => `/api/v1/civic/ious/${encodeURIComponent(id)}/pay`;
        const statuses = (responses: { statusCode: number }[]) => responses.map((r) => r.statusCode).sort();

        await funds(A, 100n);
        const id = await assessed(A, 30n);
        const read = await get(A, '/api/v1/civic/dues?obligation_cas=1');
        assert.equal(read.statusCode, 200);
        assert.equal(read.json().obligation_cas_version, 1);
        assert.equal(read.json().lifetime_tick, 5);
        assert.equal(read.json().civic_did, A);
        assert.equal(read.json().dues[0].due_id, id);
        assert.equal(String(read.json().dues[0].amount_wei), '30');
        assert.equal((await get(A, '/api/v1/civic/account')).json().balance_wei, '100');
        await db.execute('UPDATE civic_dues SET amount_wei = 31 WHERE due_id = ?', [id]);
        assert.equal((await post(A, dueUrl(id), duePayload(A, 30n))).statusCode, 409);
        assert.equal((await post(B, dueUrl(id), duePayload(B, 31n))).statusCode, 403);
        assert.equal(await balance(A), 100n);
        assert.deepEqual(await dueRow(id), [{ status: 'assessed', paid_in: null }]);
        const paid = await Promise.all([1, 2].map(() => post(A, dueUrl(id), duePayload(A, 31n))));
        assert.deepEqual(statuses(paid), [200, 409]);
        assert.deepEqual(paid.find((r) => r.statusCode === 200)!.json(), { ok: true, paid_in: 'wei', obligation_cas_version: 1, due_id: id, amount: '31', civic_did: A });
        assert.equal(await balance(A), 69n);
        assert.equal(await treasury.getWeiBalance(GRID), 31n);
        assert.deepEqual(await dueRow(id), [{ status: 'paid', paid_in: 'wei' }]);
        console.log(`${TAG} 1/5 due stale amount and foreign caller refused; concurrent payment debits once`);

        const labor = await assessed(D, 30n);
        await credit.earn({ gridName: GRID, civicDid: D, amount: 30n, currentTick: 1 });
        const laborPay = await Promise.all([1, 2].map(() => post(D, dueUrl(labor), duePayload(D, 20n, 'labor'))));
        assert.deepEqual(statuses(laborPay), [200, 409]);
        assert.equal(await credit.getCredit(GRID, D), 10n);
        assert.deepEqual(await dueRow(labor), [{ status: 'paid', paid_in: 'labor' }]);
        const unaffordable = await assessed(D, 60n);
        assert.equal((await post(D, dueUrl(unaffordable), duePayload(D, 20n, 'labor'))).statusCode, 402);
        assert.equal(await credit.getCredit(GRID, D), 10n);
        assert.deepEqual(await dueRow(unaffordable), [{ status: 'assessed', paid_in: null }]);
        console.log(`${TAG} 2/5 labor due redeems once; insufficient credit rolls back`);

        // A real account row lock holds the payment open as its lifetime deadline passes.
        const expiring = await assessed(A, 10n);
        const blocker = await pool.getConnection();
        let waiting: Promise<Awaited<ReturnType<typeof post>>> | undefined;
        try {
            await blocker.beginTransaction();
            await blocker.query('SELECT balance_wei FROM nous_accounts WHERE grid_name = ? AND civic_did = ? FOR UPDATE', [GRID, A]);
            let firstCheck!: () => void;
            const checked = new Promise<void>((resolve) => { firstCheck = resolve; });
            onLifetimeCheck = () => { onLifetimeCheck = undefined; firstCheck(); };
            waiting = post(A, dueUrl(expiring), duePayload(A, 10n));
            await Promise.race([checked, waiting.then(() => { throw Error('payment completed before acquiring account lock'); })]);
            lifetime = 11;
            await blocker.commit();
            assert.equal((await waiting).statusCode, 409);
        } finally {
            onLifetimeCheck = undefined;
            await blocker.rollback();
            blocker.release();
        }
        lifetime = 5;
        assert.equal(await balance(A), 69n);
        assert.equal(await treasury.getWeiBalance(GRID), 31n);
        assert.deepEqual(await dueRow(expiring), [{ status: 'assessed', paid_in: null }]);
        console.log(`${TAG} 3/5 deadline crossed during actual database lock wait rolls back transfer`);

        _resetLedger();
        const entry = await debt('iou:1', A, B, 40);
        const ioRead = await get(A, '/api/v1/civic/ious?obligation_cas=1');
        assert.deepEqual(ioRead.json(), { obligation_cas_version: 1, civic_did: A, i_owe: [{ iou_id: 'iou:1', counterparty_civic_did: B, amount_wei: 40, created_tick: 1 }], owed_to_me: [] });
        await db.execute('UPDATE civic_credit_ledger SET amount_wei = 41 WHERE grid_name = ? AND iou_id = ?', [GRID, entry.iou_id]);
        assert.equal((await post(A, debtUrl(entry.iou_id), iouPayload(A, B, 40n))).statusCode, 409, 'stale in-memory exact amount fails database CAS');
        assert.equal((await post(A, debtUrl(entry.iou_id), iouPayload(A, C, 40n))).statusCode, 409);
        assert.equal(await balance(A), 69n);
        assert.deepEqual(await debtRow(entry.iou_id), [{ settled_tick: null, paid_tick: null }]);
        upsertIou({ ...entry, amount_wei: 41 });
        const ioPaid = await Promise.all([1, 2].map(() => post(A, debtUrl(entry.iou_id), iouPayload(A, B, 41n))));
        assert.deepEqual(statuses(ioPaid), [200, 409]);
        assert.deepEqual(ioPaid.find((r) => r.statusCode === 200)!.json(), { paid: true, iou_id: entry.iou_id, amount_wei: 41, obligation_cas_version: 1, civic_did: A, counterparty_civic_did: B });
        assert.equal(await balance(A), 28n);
        assert.equal(await balance(B), 41n);
        assert.deepEqual(await debtRow(entry.iou_id), [{ settled_tick: 1, paid_tick: 1 }]);
        assert.equal((await get(A, '/api/v1/civic/ious')).json().i_owe.length, 0);
        const receiptUri = `/api/v1/civic/ious?obligation_cas=1&receipt_iou_id=${encodeURIComponent(entry.iou_id)}`;
        const receipt = { obligation_cas_version: 1, civic_did: A, iou_id: entry.iou_id,
            counterparty_civic_did: B, amount_wei: '41', paid_tick: 1, paid: true };
        assert.deepEqual((await get(A, receiptUri)).json(), receipt);
        assert.equal((await get(B, receiptUri)).statusCode, 404);
        // An out-of-date local ledger mirror cannot replace or reopen a paid row.
        await parcels.persistIou({ ...entry, amount_wei: 10, settled_tick: null });
        await assert.rejects(parcels.payIou({ iouId: entry.iou_id, debtorDid: A, creditorDid: B, amountWei: 10n, tick: 2 }), /iou_not_payable/);
        assert.deepEqual((await get(A, receiptUri)).json(), receipt);
        assert.equal(await balance(A), 28n);
        console.log(`${TAG} 4/5 stale IOU refused by SQL CAS, concurrent requests pay the creditor once`);

        await funds(C, 50n);
        const contested = await assessed(C, 40n);
        const competingDebt = await debt('iou:2', C, B, 40);
        const competing = await Promise.all([
            post(C, dueUrl(contested), duePayload(C, 40n)),
            post(C, debtUrl(competingDebt.iou_id), iouPayload(C, B, 40n)),
        ]);
        assert.deepEqual(statuses(competing), [200, 402]);
        assert.equal(await balance(C), 10n);
        const dueWon = competing[0].statusCode === 200;
        assert.deepEqual(await dueRow(contested), [{ status: dueWon ? 'paid' : 'assessed', paid_in: dueWon ? 'wei' : null }]);
        assert.deepEqual(await debtRow(competingDebt.iou_id), [{ settled_tick: dueWon ? null : 1, paid_tick: dueWon ? null : 1 }]);
        assert.equal(await treasury.getWeiBalance(GRID), dueWon ? 71n : 31n);
        assert.equal(await balance(B), dueWon ? 41n : 81n);
        assert.equal((await post(C, dueUrl(contested), duePayload(C, 40n))).statusCode, dueWon ? 409 : 402);
        assert.equal((await post(C, debtUrl(competingDebt.iou_id), iouPayload(C, B, 40n))).statusCode, dueWon ? 402 : 409);
        assert.equal(await balance(C), 10n);
        console.log(`${TAG} 5/5 concurrent due and IOU contend on the account; no overdraw or replay`);
        console.log(`${TAG} PASS`);
    } finally {
        await app.close();
        _resetLedger();
        await db?.close();
        try {
            if (created) await admin.execute(`DROP DATABASE \`${name}\``);
        } finally {
            await admin.close();
        }
    }
}

main().catch((err) => { console.error(`${TAG} FAIL`, err); process.exitCode = 1; });
