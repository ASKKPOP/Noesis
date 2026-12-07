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
 * The reconcile acts on `genesis:` parcels only, so this gate needs a database with no Genesis
 * parcels yet (the CI gate database). It removes the rows it wrote when it ends.
 *
 * Usage (CI: .github/workflows/real-mysql-migrations.yml):
 *   cd grid && npx tsx scripts/check-crew-built-real-mysql.ts
 */
import assert from 'node:assert/strict';
import { DatabaseConnection } from '../src/db/connection.js';
import { ParcelRegistry } from '../src/civic/parcel-registry.js';
import { ParcelStore, buildGenesisCoreParcels } from '../src/civic/parcel-store.js';
import { crewBuiltStructureOf, foundingStructureOf, parcelDutyCredit } from '../src/civic/founding-law.js';

const TAG = '[check-crew-built-real-mysql]';
/** A structure as data (an absent and an undefined field are the same). */
const plain = (v: unknown): unknown => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const G = 'genesis';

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
