/**
 * Real-MySQL gate for the crew-built rooms reconcile (D-V3-46, 2026-11-29; P-CREWBUILT-01/03).
 *
 * The vitest suite runs the reconcile against an in-memory stand-in. This script runs it on a
 * real MySQL 8.0, after the migration chain (run check-migrations-real-mysql.ts first; same env
 * variables), on a Genesis seeded the way prod was — by the old plan, no rooms recorded — and
 * asserts what only the database can show: the guarded UPDATE sets exactly the unowned, unbuilt
 * crew parcels; an owned one and an owner-built one are left alone; a second boot writes nothing;
 * a parcel bought in the database after memory was read is not touched; a reclaimed or given crew
 * room returns as the crew built it. Since 2026-12-07 Wing D is built too (D-NH-16): nothing stays empty.
 *
 * P-GOALBUILD-01 and P-GOALBUILD-02 also exercise the exact first-round procurement build
 * transition using real MySQL atomic updates and the existing authenticated route.
 *
 * The reconcile acts on `genesis:` parcels only, so this gate needs a database with no Genesis
 * parcels yet (the CI gate database). It removes the rows it wrote when it ends.
 *
 * Usage (CI: .github/workflows/real-mysql-migrations.yml):
 *   cd grid && npx tsx scripts/check-crew-built-real-mysql.ts
 */
import { duringPendingExile } from './check-configured-exile-fixture.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { registerProcurementRoutes } from '../src/api/routes/procurement.js';
import type { GridServices } from '../src/api/server.js';
import '../src/api/preHandlers/types.js';
import { ProcurementStore } from '../src/economy/procurement-store.js';
import { parseHallDesign } from '../src/economy/hall-design.js';
import { DatabaseConnection } from '../src/db/connection.js';
import { ParcelRegistry } from '../src/civic/parcel-registry.js';
import { ParcelStore, buildGenesisCoreParcels } from '../src/civic/parcel-store.js';
import { crewBuiltStructureOf, foundingStructureOf, parcelDutyCredit } from '../src/civic/founding-law.js';

const TAG = '[check-crew-built-real-mysql]';
/** A structure as data (an absent and an undefined field are the same). */
const plain = (v: unknown): unknown => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const G = 'genesis';

/** P-GOALBUILD-01/02: the fixture uses the migrated tables and real route/store. */
async function checkFirstDesignCas(pool: Pool): Promise<void> {
    const gridName = `cas-gate-${randomUUID().slice(0, 12)}`;
    const noticeId = randomUUID();
    const contractId = randomUUID();
    const escrowId = randomUUID();
    const winner = `did:civic:noesis:${gridName}-winner`;
    const app = Fastify();
    app.addHook('onRequest', async req => {
        const did = req.headers['x-test-did'];
        req.didContext = typeof did === 'string' ? { did, tier: 'civic_member' } : null;
    });
    registerProcurementRoutes(app, { pool, gridName, currentTick: () => 42 } as unknown as GridServices);
    const store = new ProcurementStore(pool);
    const path = `/api/v1/procurement/contracts/${contractId}`;
    const post = (did: string, suffix: string, payload: object) => app.inject({
        method: 'POST', url: `${path}/${suffix}`, payload, headers: { 'x-test-did': did },
    });
    const contract = async () => {
        const [rows] = await pool.query<RowDataPacket[]>(
            `SELECT status, winner_did, design_sha256, returned_count, built_at_s, paid_wei, attested_tick
             FROM procurement_contracts WHERE contract_id = ? AND grid_name = ?`, [contractId, gridName],
        );
        assert.equal(rows.length, 1);
        return rows[0]!;
    };
    const design = async (label: string): Promise<string> => {
        const response = await post(winner, 'design', { items: [{ kind: 'door', pos: [-19.85, 1.1, 0], size: [0.3, 2.2, 1.2], label }] });
        assert.equal(response.statusCode, 200, response.body);
        const hash = response.json<{ design_sha256: string }>().design_sha256;
        assert.match(hash, /^[0-9a-f]{64}$/);
        return hash;
    };
    const version = (hash: string) => ({ expected_design_sha256: hash, expected_returned_count: 0 });
    try {
        // Seed a previously awarded job directly, without running treasury, award or inspection.
        await pool.query(
            `INSERT INTO procurement_notices (notice_id, grid_name, polis_authorization_ref, title, spec, budget_wei,
                zone, function_type, parcel_id, status, deadline_tick, created_at, updated_at)
             VALUES (?, ?, 'test:cas', 'CI hall', 'CI fixture', 1, 'infrastructure', 'hall', ?, 'awarded', 100, 1, 1)`,
            [noticeId, gridName, `${gridName}:infrastructure:0001`],
        );
        await pool.query(
            `INSERT INTO procurement_contracts (contract_id, notice_id, grid_name, winner_did, award_wei, escrow_id, status, created_at, updated_at)
             VALUES (?, ?, ?, ?, 1, ?, 'active', 1, 1)`, [contractId, noticeId, gridName, winner, escrowId],
        );
        assert.equal((await post(winner, 'built', version('0'.repeat(64)))).statusCode, 409, 'no accepted design');
        const firstHash = await design('First door');
        const currentHash = await design('Revised door');
        assert.notEqual(firstHash, currentHash);
        const active = await contract();
        assert.equal(active.status, 'active');
        assert.equal(active.design_sha256, currentHash);
        assert.equal(active.returned_count, 0);
        const mine = await app.inject({ method: 'GET', url: '/api/v1/procurement/contracts/mine?first_design_cas=1', headers: { 'x-test-did': winner } });
        assert.equal(mine.statusCode, 200, mine.body);
        const ownCard = mine.json<{ first_design_cas_version: number; contracts: Array<{ contract_id: string; design_sha256: string; returned_count: number }> }>();
        assert.equal(ownCard.first_design_cas_version, 1);
        assert.equal(ownCard.contracts.length, 1);
        assert.equal(ownCard.contracts[0]!.contract_id, contractId);
        assert.equal(ownCard.contracts[0]!.design_sha256, currentHash);
        assert.equal(ownCard.contracts[0]!.returned_count, 0);
        assert.equal((await post(winner, 'built', version(firstHash))).statusCode, 409, 'stale accepted design');
        assert.equal((await post(`${winner}-foreign`, 'built', version(currentHash))).statusCode, 409, 'foreign Nous');
        assert.equal((await post(winner.replace('-winner', '-Winner'), 'built', version(currentHash))).statusCode, 409, 'case-equivalent foreign winner');
        assert.equal(await store.markFirstDesignBuilt({ gridName: `${gridName}-foreign`, contractId, builderDid: winner, expectedDesignSha256: currentHash, currentTick: 42, nowS: 42 }), false, 'foreign Grid');
        assert.deepEqual(await contract(), active, 'refused requests change no contract fields');

        const [a, b] = await Promise.all([post(winner, 'built', version(currentHash)), post(winner, 'built', version(currentHash))]);
        assert.deepEqual([a.statusCode, b.statusCode].sort(), [200, 409], 'two concurrent requests transition only once');
        assert.deepEqual((a.statusCode === 200 ? a : b).json(), { ok: true, status: 'built', design_sha256: currentHash, returned_count: 0 });
        const built = await contract();
        assert.equal(built.status, 'built');
        assert.equal(built.design_sha256, currentHash);
        assert.notEqual(built.built_at_s, null);
        assert.equal(built.paid_wei, null);
        assert.equal(built.attested_tick, null);
        assert.equal((await post(winner, 'built', version(currentHash))).statusCode, 409, 'ack retry does not transition again');
        assert.deepEqual(await contract(), built);

        // Simulate the persisted state after a crew return; the original protocol remains usable.
        await pool.query(`UPDATE procurement_contracts SET status = 'active', built_at_s = NULL, returned_count = 1 WHERE contract_id = ? AND grid_name = ?`, [contractId, gridName]);
        const returned = await contract();
        assert.equal((await post(winner, 'built', version(currentHash))).statusCode, 409, 'a prior-round submission is stale after return');
        assert.deepEqual(await contract(), returned);
        const legacy = await post(winner, 'built', {});
        assert.equal(legacy.statusCode, 200, legacy.body);
        assert.deepEqual(legacy.json(), { ok: true, status: 'built' });
        const legacyBuilt = await contract();
        assert.equal(legacyBuilt.status, 'built');
        assert.equal(legacyBuilt.returned_count, 1);
        assert.equal(legacyBuilt.design_sha256, currentHash);
        assert.equal(legacyBuilt.paid_wei, null);
        assert.equal(legacyBuilt.attested_tick, null);
        console.log(`${TAG} P-GOALBUILD-01/02 real MySQL: stale/foreign/returned denied, one concurrent transition, exact receipt and legacy retry preserved`);
    } finally {
        await app.close();
        await pool.query('DELETE FROM procurement_contracts WHERE contract_id = ? AND grid_name = ?', [contractId, gridName]);
        await pool.query('DELETE FROM procurement_notices WHERE notice_id = ? AND grid_name = ?', [noticeId, gridName]);
    }
}


/** P-GRIDPROC-01/02: exercise all four versioned writes and the immutable receipt table on MySQL. */
async function checkProcurementReceipts(pool: Pool): Promise<void> {
    const gridName = `procure-gate-${randomUUID().slice(0, 12)}`;
    const winner = `did:civic:noesis:${gridName}-winner`;
    const outsider = `did:civic:noesis:${gridName}-other`;
    const app = Fastify({ logger: false });
    const parcel = `${gridName}:infrastructure:0001`;
    let lifetime = 10;
    app.addHook('onRequest', async req => {
        const did = req.headers['x-test-did'];
        req.didContext = typeof did === 'string' ? { did, tier: 'civic_member' } : null;
    });
    registerProcurementRoutes(app, { pool, gridName, currentTick: () => 1, lifetimeTick: () => lifetime,
        parcels: { registry: { isOpenCivicParcel: (id: string) => id === parcel } } } as unknown as GridServices);
    const store = new ProcurementStore(pool);
    const request = (method: 'GET' | 'POST', url: string, did: string, payload?: object) => app.inject({
        method, url, headers: { 'x-test-did': did }, ...(payload ? { payload } : {}),
    });
    const mine = '/api/v1/procurement/contracts/mine?procurement_cas=1';
    const verifyReceipt = async (key: string, expected: unknown) => {
        const route = `${mine}&receipt_operation_key=${key}`;
        const own = await request('GET', route, winner);
        assert.equal(own.statusCode, 200, own.body);
        assert.deepEqual(own.json().receipt, expected);
        const foreign = await request('GET', route, outsider);
        assert.equal(foreign.statusCode, 404, foreign.body);
        assert.deepEqual(foreign.json(), { error: 'procurement_receipt_not_found' });
    };
    const balance = async () => {
        const [rows] = await pool.query<RowDataPacket[]>('SELECT balance_wei FROM civic_treasury WHERE grid_name = ?', [gridName]);
        return String(rows[0]!.balance_wei);
    };
    const notice = async (build: boolean) => {
        const id = randomUUID();
        await store.issueNotice({ gridName, noticeId: id, polisAuthorizationRef: `test:${id}`, title: 'CI notice', spec: 'CI public work',
            budgetWei: 100n, zone: 'infrastructure', functionType: 'hall', deadlineTick: 10, currentTick: 1,
            ...(build ? { parcelId: parcel, structureName: 'CI hall' } : {}) });
        const route = `/api/v1/procurement/notices/${id}`;
        const get = await request('GET', `${route}?procurement_cas=1`, winner);
        assert.equal(get.statusCode, 200, get.body);
        return { route, id, sha: get.json().notice_sha256 as string };
    };
    // P-GRIDPROC-03: a transaction that has only an earlier valid bearer/role
    // observation must lose the race when the registry freeze commits first.
    const deniedAfterFreeze = async (key:string, invoke:()=>Promise<unknown>) => {
        const freeze=await pool.getConnection();
        try {
            await freeze.beginTransaction();
            await freeze.execute('UPDATE civic_did_registry SET frozen=1 WHERE grid_name=? AND civic_did=?',[gridName,winner]);
            const denied=assert.rejects(invoke(),/procurement_role_changed/);
            await freeze.commit();
            await denied;
        } finally { freeze.release(); }
        await pool.execute('UPDATE civic_did_registry SET frozen=0 WHERE grid_name=? AND civic_did=?',[gridName,winner]);
        await duringPendingExile(pool,gridName,'did:noesis:nous:winner',async()=>{
            await assert.rejects(invoke(),/procurement_role_changed/);
        });
        assert.equal((await request('GET',`${mine}&receipt_operation_key=${key}`,winner)).statusCode,404);
    };
    try {
        for(const [did,role] of [[winner,'winner'],[outsider,'other']]) {
            await pool.execute(`INSERT INTO civic_did_registry (grid_name,civic_did,existence_did,credential_json,status,issued_at_tick)
                VALUES (?,?,?,?,'active',1)`,[gridName,did,`did:noesis:nous:${role}`,'{}']);
        }
        await pool.query('INSERT INTO civic_treasury (grid_name,balance_wei,last_updated_tick) VALUES (?,500,1)', [gridName]);
        const bid = await notice(false);
        const bidKey = randomUUID();
        const bidBody = { procurement_cas_version: 1, operation_key: bidKey, expected_notice_sha256: bid.sha, price_wei: '90', artifact_spec: 'CI artifact' };
        const staleBid = await request('POST', `${bid.route}/bids`, winner, { ...bidBody, expected_notice_sha256: 'a'.repeat(64) });
        assert.equal(staleBid.statusCode, 409, staleBid.body);
        const deniedBid=randomUUID();
        await deniedAfterFreeze(deniedBid,()=>store.placeBid({gridName,bidId:randomUUID(),noticeId:bid.id,bidderDid:winner,priceWei:90n,artifactSpec:'CI artifact',currentTick:lifetime,cas:{operationKey:deniedBid,noticeHash:bid.sha,currentTick:()=>lifetime}}));
        assert.equal(await balance(),'500');
        const bids = await Promise.all([request('POST', `${bid.route}/bids`, winner, bidBody), request('POST', `${bid.route}/bids`, winner, bidBody)]);
        assert.deepEqual(bids.map(r => r.statusCode).sort(), [201, 409]);
        const acceptedBid = bids.find(r => r.statusCode === 201)!.json().receipt;
        await verifyReceipt(bidKey, acceptedBid);
        const take = await notice(true);
        const takeKey = randomUUID();
        const takeBody = { procurement_cas_version: 1, operation_key: takeKey, expected_notice_sha256: take.sha };
        lifetime = 11;
        assert.equal((await request('POST', `${take.route}/take`, winner, takeBody)).statusCode, 409);
        lifetime = 10;
        const duplicateKey = await request('POST', `${take.route}/take`, winner, { ...takeBody, operation_key: bidKey });
        assert.equal(duplicateKey.statusCode, 409, duplicateKey.body);
        assert.equal(await balance(), '500', 'receipt conflict rolls back treasury debit and escrow');
        const deniedTake=randomUUID();
        await deniedAfterFreeze(deniedTake,()=>store.takeAtBudget({gridName,noticeId:take.id,takerDid:winner,bidId:randomUUID(),contractId:randomUUID(),escrowId:randomUUID(),currentTick:lifetime,nowS:1,isBuildable:id=>id===parcel,cas:{operationKey:deniedTake,noticeHash:take.sha,currentTick:()=>lifetime}}));
        assert.equal(await balance(),'500');
        const takes = await Promise.all([request('POST', `${take.route}/take`, winner, takeBody), request('POST', `${take.route}/take`, winner, takeBody)]);
        assert.deepEqual(takes.map(r => r.statusCode).sort(), [201, 409]);
        const acceptedTake = takes.find(r => r.statusCode === 201)!.json().receipt;
        await verifyReceipt(takeKey, acceptedTake);
        assert.equal(await balance(), '400');
        const contract = acceptedTake.contract_id as string;
        const route = `/api/v1/procurement/contracts/${contract}`;
        const designKey = randomUUID();
        const design = { procurement_cas_version: 1, operation_key: designKey, expected_design_sha256: null, expected_returned_count: 0,
            items: [{ kind: 'door', pos: [-19.85, 1.1, 0], size: [0.3, 2.2, 1.2], label: 'CI door' }] };
        assert.equal((await request('POST', `${route}/design`, outsider, design)).statusCode, 409);
        const deniedDesign=randomUUID();
        const parsed=parseHallDesign(design.items);
        assert.equal(parsed.ok,true);
        if(!parsed.ok)throw new Error(parsed.reason);
        await deniedAfterFreeze(deniedDesign,()=>store.changeDesignVersion({gridName,contractId:contract,holderDid:winner,currentTick:lifetime,nowS:1,cas:{operationKey:deniedDesign,designHash:null,returnedCount:0},design:{text:parsed.text,hash:parsed.sha256,items:parsed.items.length}}));
        const designs = await Promise.all([request('POST', `${route}/design`, winner, design), request('POST', `${route}/design`, winner, design)]);
        assert.deepEqual(designs.map(r => r.statusCode).sort(), [200, 409]);
        const acceptedDesign = designs.find(r => r.statusCode === 200)!.json().receipt;
        await verifyReceipt(designKey, acceptedDesign);
        const builtKey = randomUUID();
        const built = { procurement_cas_version: 1, operation_key: builtKey, expected_design_sha256: acceptedDesign.design_sha256, expected_returned_count: 0 };
        assert.equal((await request('POST', `${route}/built`, winner, { ...built, expected_returned_count: 1 })).statusCode, 409);
        assert.equal((await request('POST', `${route}/built`, winner, { ...built, operation_key: designKey })).statusCode, 409);
        const deniedBuilt=randomUUID();
        await deniedAfterFreeze(deniedBuilt,()=>store.changeDesignVersion({gridName,contractId:contract,holderDid:winner,currentTick:lifetime,nowS:1,cas:{operationKey:deniedBuilt,designHash:acceptedDesign.design_sha256,returnedCount:0}}));
        const builds = await Promise.all([request('POST', `${route}/built`, winner, built), request('POST', `${route}/built`, winner, built)]);
        assert.deepEqual(builds.map(r => r.statusCode).sort(), [200, 409]);
        const acceptedBuilt = builds.find(r => r.statusCode === 200)!.json().receipt;
        await verifyReceipt(builtKey, acceptedBuilt);
        // Simulate a crew return; historical acknowledgements remain immutable and the old round fails.
        await pool.query("UPDATE procurement_contracts SET status='active', returned_count=1 WHERE grid_name=? AND contract_id=?", [gridName, contract]);
        assert.equal((await request('POST', `${route}/built`, winner, { ...built, operation_key: randomUUID() })).statusCode, 409);
        const correctedKey = randomUUID();
        const corrected = await request('POST', `${route}/design`, winner, { ...design, operation_key: correctedKey, expected_design_sha256: acceptedDesign.design_sha256, expected_returned_count: 1 });
        assert.equal(corrected.statusCode, 200, corrected.body);
        const correctedBuilt = await request('POST', `${route}/built`, winner, { ...built, operation_key: randomUUID(), expected_returned_count: 1 });
        assert.equal(correctedBuilt.statusCode, 200, correctedBuilt.body);
        await verifyReceipt(builtKey, acceptedBuilt);
        await verifyReceipt(designKey, acceptedDesign);
        assert.equal(await balance(), '400');
        console.log(`${TAG} P-GRIDPROC-01/02 real MySQL: exact reads and writes, transaction rollback on reused key, one winner at each concurrent transition, immutable round receipts`);
    } finally {
        await app.close();
        for (const table of ['procurement_action_receipts','procurement_contracts','procurement_bids','procurement_notices','labor_escrow','civic_treasury','civic_did_registry']) {
            await pool.query(`DELETE FROM ${table} WHERE grid_name = ?`, [gridName]);
        }
    }
}

async function main(): Promise<void> {
    const db = new DatabaseConnection({
        host:     process.env['MYSQL_HOST']     ?? '127.0.0.1',
        port:     parseInt(process.env['MYSQL_PORT'] ?? '3306', 10),
        user:     process.env['MYSQL_USER']     ?? 'root',
        password: process.env['MYSQL_PASSWORD'] ?? 'root',
        database: process.env['MYSQL_DATABASE'] ?? 'noesis_grid',
    });
    const pool = db.getPool();
    const [pre] = await pool.query('SELECT COUNT(*) AS n FROM civic_parcels WHERE grid_name = ?', [G]);
    if (Number((pre as Array<{ n: number }>)[0]!.n) !== 0) {
        await db.close();
        throw new Error(`${TAG} this database already has Genesis parcels; run on an empty gate database`);
    }
    const NOUS = `did:civic:noesis:crewgate${Date.now().toString(36)}`;
    const OFFICE = 'genesis:business:0002';    // owned, no structure — must be left alone
    const HOME = 'genesis:residential:0001';   // owned and built on by its owner — must be left alone
    const row = async (id: string) => {
        const [r] = await pool.query('SELECT owner_civic_did, structure_name, structure_type, visibility, built_at_tick FROM civic_parcels WHERE parcel_id = ?', [id]);
        return (r as Array<Record<string, unknown>>)[0]!;
    };
    try {
        // 1. Genesis as the old plan seeded it: only the four venue floors built; one office bought,
        //    one ready-built home bought and built on by its owner.
        const store = new ParcelStore(pool, G);
        const old = buildGenesisCoreParcels(G).map((p) => (p.zoneId === 'infrastructure' ? p : { ...p, structure: null }));
        assert.equal(await store.insertParcels(old), 53);
        await pool.query('UPDATE civic_parcels SET owner_civic_did = ?, acquired_at_tick = 1 WHERE parcel_id IN (?, ?)', [NOUS, OFFICE, HOME]);
        await pool.query(`UPDATE civic_parcels SET structure_name = 'Mine', structure_type = 'home', visibility = 'open', built_at_tick = 2 WHERE parcel_id = ?`, [HOME]);
        console.log(`${TAG} 1/6 Genesis seeded by the old plan (53 parcels, 4 built), one office and one home owned`);

        // 2. The boot: hydrate, reconcile. 53 − 4 floors − the 2 owned = 47 (Wing D's 12 homes too, D-NH-16).
        const reg = new ParcelRegistry(G);
        assert.equal(await store.seedGenesisCore(reg), 0, 'seeding a seeded Grid inserts nothing');
        await store.hydrate(reg);
        const res = await store.reconcileCrewBuilt(reg);
        assert.deepEqual(res, { set: 47, ownedUnbuilt: [OFFICE] });
        console.log(`${TAG} 2/6 reconcile set 47 rooms; left alone: ${res.ownedUnbuilt.join(', ')} (owned, no structure)`);

        // 3. What a restart loads: founding rooms on every unowned crew parcel; the owned two unchanged; no parcel empty.
        const back = new ParcelRegistry(G);
        await store.hydrate(back);
        for (const p of back.list()) {
            if (p.id === OFFICE) assert.equal(p.structure, null);
            else if (p.id === HOME) assert.equal(p.structure?.name, 'Mine');
            else if (crewBuiltStructureOf(p.id) === null) assert.fail(`${p.id} has no crew room (every Genesis Core parcel has one since 2026-12-07)`);
            else if (p.zoneId !== 'infrastructure') assert.deepEqual(plain(p.structure), plain(foundingStructureOf(p.id)), `${p.id} is its crew room`);
        }
        const view = (r: ParcelRegistry) => plain(r.list().map((p) => [p.id, p.ownerDid, p.structure]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
        assert.deepEqual(view(back), view(reg), 'memory = database');
        console.log(`${TAG} 3/6 a restart loads the same registry; Wing D (12) is built`);

        // 4. A second boot writes nothing.
        const again = new ParcelRegistry(G);
        await store.hydrate(again);
        assert.deepEqual(await store.reconcileCrewBuilt(again), { set: 0, ownedUnbuilt: [OFFICE] });
        console.log(`${TAG} 4/6 a second reconcile sets 0`);

        // 5. Memory read a crew parcel as unowned and empty, then it was bought in the database: untouched.
        const LATE = 'genesis:shopping:0003';
        await pool.query('UPDATE civic_parcels SET structure_name = NULL, structure_type = NULL, visibility = NULL, built_at_tick = NULL WHERE parcel_id = ?', [LATE]);
        const stale = new ParcelRegistry(G);
        await store.hydrate(stale);
        await pool.query('UPDATE civic_parcels SET owner_civic_did = ? WHERE parcel_id = ?', [NOUS, LATE]);
        assert.equal((await store.reconcileCrewBuilt(stale)).set, 0, 'the guarded UPDATE refuses a parcel bought meanwhile');
        assert.equal((await row(LATE)).structure_type, null);
        assert.equal(stale.get(LATE)!.structure, null, 'memory is not changed when the database refused');
        console.log(`${TAG} 5/6 a parcel bought after memory was read is not touched`);

        // 6. A reclaim and a gift: the crew rooms go back to the Polis built, not as empty land.
        await store.persistReclaim(stale.get(OFFICE)!, 9);
        assert.deepEqual(await row(OFFICE), { owner_civic_did: null, structure_name: 'business-venue-0002', structure_type: 'venue', visibility: 'open', built_at_tick: 0 });
        const home = stale.get(HOME)!;
        await store.giveToPolis(home, NOUS, parcelDutyCredit(home.priceWei), 9);
        assert.deepEqual(await row(HOME), { owner_civic_did: null, structure_name: 'residential-home-0001', structure_type: 'home', visibility: 'private', built_at_tick: 0 });
        console.log(`${TAG} 6/6 a reclaimed office and a given home return as the crew built them`);

        await checkFirstDesignCas(pool);
        await checkProcurementReceipts(pool);
    } finally {
        await pool.query('DELETE FROM civic_parcel_roles WHERE parcel_id LIKE ?', [`${G}:%`]);
        await pool.query('DELETE FROM civic_parcels WHERE grid_name = ?', [G]);
        await db.close();
    }
    console.log(`${TAG} OK`);
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
