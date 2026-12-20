/**
 * Real-MySQL gate for the Work Card (P-WORK-01..09).
 *
 * The property tests run WorkService against an in-memory store. Only a real database
 * shows what MysqlWorkStore's statements do: that the card comes back byte for byte (so
 * its hash still fits), that a write lands only on the version it was based on — also
 * when several are sent at once — and that the lists select and order what they claim.
 * Run after the migration chain (check-migrations-real-mysql.ts; same env variables).
 *
 * Usage (CI: .github/workflows/real-mysql-migrations.yml):
 *   cd grid && npx tsx scripts/check-works-real-mysql.ts
 */
import { duringPendingExile } from './check-configured-exile-fixture.js';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseConnection } from '../src/db/connection.js';
import { AuditChain } from '../src/audit/chain.js';
import { MysqlWorkStore } from '../src/work/mysql-work-store.js';
import { WorkService } from '../src/work/work-service.js';
import type { MemberKind } from '../src/work/work-logic.js';
import type { WorkCas } from '../src/work/work-cas.js';

const TAG = '[check-works-real-mysql]';
const sha = (s: string): string => createHash('sha256').update(s).digest('hex');

async function main(): Promise<void> {
    const db = new DatabaseConnection({
        host:     process.env['MYSQL_HOST']     ?? '127.0.0.1',
        port:     parseInt(process.env['MYSQL_PORT'] ?? '3306', 10),
        user:     process.env['MYSQL_USER']     ?? 'root',
        password: process.env['MYSQL_PASSWORD'] ?? 'root',
        database: process.env['MYSQL_DATABASE'] ?? 'noesis_grid',
    });
    const pool = db.getPool();
    const G = `works_${Date.now().toString(36)}`;     // a Grid of its own: a re-run starts clean
    const ADA = 'did:civic:noesis:human:ada', BO = 'did:civic:noesis:human:bo';
    const SOPHIA = 'did:civic:noesis:sophia', HERMES = 'did:civic:noesis:hermes';
    const kinds = new Map<string, MemberKind>([[ADA, 'person'], [BO, 'person'], [SOPHIA, 'nous'], [HERMES, 'nous']]);
    const audit = new AuditChain();
    const store = new MysqlWorkStore(pool);
    const svc = new WorkService({ gridName: G, store, audit, memberKind: async (d) => kinds.get(d) ?? null, newId: randomUUID });
    const ok = async (p: ReturnType<WorkService['write']>) => {
        const r = await p;
        assert.equal(r.ok, true, r.ok ? '' : `refused: ${r.error}`);
        if (!r.ok) throw new Error(r.error);
        return r.card;
    };

    try {
        // 1. A card is stored and read back byte for byte, with wording MySQL might rewrite.
        const goal = '읽을 곳 🌍 — "quotes", \\ backslash, <b>tags</b>,   spaces';
        let card = await ok(svc.create(ADA, { goal, for_whom: 'new residents', builder: SOPHIA }, 10));
        const id = card.work_id;
        const [raw] = await pool.query('SELECT card_json, card_hash, stage, version, owner_civic_did, builder_civic_did FROM works WHERE grid_name = ? AND work_id = ?', [G, id]);
        const r0 = (raw as Array<Record<string, unknown>>)[0]!;
        assert.equal(r0.card_json, JSON.stringify(card));
        assert.equal(r0.card_hash, sha(String(r0.card_json)));
        assert.deepEqual([r0.stage, r0.version, r0.owner_civic_did, r0.builder_civic_did], ['goal', 1, ADA, SOPHIA]);
        assert.deepEqual(await svc.get(id), card);
        assert.equal((await svc.get(id))!.goal, goal);
        console.log(`${TAG} 1/6 a card is stored once and read back byte for byte; its hash fits`);

        // 2. A write lands only on the version it was based on.
        const stale = await svc.write(SOPHIA, id, 0, { op: 'answer', accept: true }, 11);
        assert.deepEqual(stale, { ok: false, error: 'stale_version', version: 1 });
        assert.equal(await store.replace(7, { card: { ...card, version: 8 }, json: '{}', hash: sha('{}') }), false);
        assert.deepEqual(await svc.get(id), card, 'a refused replace changed the row');
        card = await ok(svc.write(SOPHIA, id, 1, { op: 'answer', accept: true, reason: 'yes' }, 11));
        assert.equal(card.version, 2);
        console.log(`${TAG} 2/6 a write on a stale version changes nothing`);

        // 3. Several writes sent at once on the same version: exactly one is applied.
        const define = { op: 'define', for_what: 'a', how: 'b', which: ['block:venue'], checks: ['c1', 'c2'] };
        const racers = await Promise.all([ADA, SOPHIA, ADA, SOPHIA, ADA, SOPHIA, ADA, SOPHIA].map((who, i) =>
            svc.write(who, id, 2, { ...define, for_what: `writer ${i}` }, 12)));
        const won = racers.filter((r) => r.ok);
        assert.equal(won.length, 1, `${won.length} of 8 concurrent writes were applied`);
        card = (await svc.get(id))!;
        assert.equal(card.version, 3);
        assert.deepEqual(card, won[0]!.ok ? won[0]!.card : null);
        assert.equal(audit.all().filter((e) => e.eventType === 'work.stage_changed' && e.payload.to_stage === 'plan').length, 1);
        console.log(`${TAG} 3/6 of 8 writes sent at once on one version, exactly one is applied and audited`);

        // 4. The rest of the loop, on the real table.
        card = await ok(svc.write(SOPHIA, id, 3, { op: 'set_plan', steps: [{ do: 'buy a parcel', by_tick: 30 }, { do: 'build', by_tick: 50 }] }, 13));
        card = await ok(svc.write(ADA, id, 4, { op: 'approve_plan' }, 14));
        card = await ok(svc.write(SOPHIA, id, 5, { op: 'complete_step', step: 1 }, 15));
        card = await ok(svc.write(SOPHIA, id, 6, { op: 'complete_step', step: 2, note: 'done' }, 16));
        card = await ok(svc.write(SOPHIA, id, 7, { op: 'record_check', check: 1, passed: true, evidence: 'e1' }, 17));
        card = await ok(svc.write(SOPHIA, id, 8, { op: 'record_check', check: 2, passed: true, evidence: 'e2' }, 18));
        assert.equal((await svc.write(SOPHIA, id, 9, { op: 'verify', confirm: true, reason: 'mine' }, 19)).ok, false, 'the builder verified its own work');
        assert.equal((await svc.write(BO, id, 9, { op: 'verify', confirm: true, reason: 'me' }, 19)).ok, false, 'a person verified');
        card = await ok(svc.write(HERMES, id, 9, { op: 'verify', confirm: true, reason: 'seen' }, 19));
        card = await ok(svc.write(SOPHIA, id, 10, { op: 'deploy', where: 'parcel 12', changed: 'a venue' }, 20));
        card = await ok(svc.write(SOPHIA, id, 11, { op: 'announce', goal_info: 'open', guide: 'walk in', presentation: 'two steps' }, 21));
        assert.deepEqual([card.stage, card.version], ['done', 12]);
        const [fin] = await pool.query('SELECT card_json, card_hash, stage, version, updated_tick FROM works WHERE grid_name = ? AND work_id = ?', [G, id]);
        const f0 = (fin as Array<Record<string, unknown>>)[0]!;
        assert.equal(f0.card_json, JSON.stringify(card));
        assert.equal(f0.card_hash, sha(String(f0.card_json)));
        assert.deepEqual([f0.stage, f0.version, Number(f0.updated_tick)], ['done', 12, 21]);
        const path = audit.all().filter((e) => e.eventType === 'work.stage_changed').map((e) => e.payload.to_stage);
        assert.deepEqual(path, ['goal', 'define', 'plan', 'build', 'test', 'verify', 'deploy', 'notice', 'done']);
        const last = audit.all().filter((e) => e.eventType === 'work.stage_changed').pop()!;
        assert.equal(last.payload.card_hash, f0.card_hash);
        console.log(`${TAG} 4/6 one Work goes round the whole loop; row columns, card and audit agree`);

        // 5. Lists: by stage, latest change first, bounded.
        const second = await ok(svc.create(HERMES, { goal: 'second', for_whom: 'w' }, 40));
        const third = await ok(svc.create(HERMES, { goal: 'third', for_whom: 'w' }, 30));
        assert.deepEqual((await svc.list({ limit: 10 })).map((w) => w.work_id), [second.work_id, third.work_id, id]);
        assert.deepEqual((await svc.list({ stage: 'done', limit: 10 })).map((w) => w.work_id), [id]);
        assert.deepEqual((await svc.list({ stage: 'define', limit: 1 })).map((w) => w.work_id), [second.work_id]);
        assert.deepEqual(await svc.list({ stage: 'verify', limit: 10 }), []);
        // By role: what an owner, a builder and a would-be verifier are shown.
        assert.deepEqual((await svc.list({ owner: ADA, limit: 10 })).map((w) => w.work_id), [id]);
        assert.deepEqual((await svc.list({ owner: HERMES, limit: 10 })).map((w) => w.work_id), [second.work_id, third.work_id]);
        assert.deepEqual((await svc.list({ builder: SOPHIA, limit: 10 })).map((w) => w.work_id), [id]);
        assert.deepEqual((await svc.list({ stage: 'done', notBuilder: HERMES, limit: 10 })).map((w) => w.work_id), [id]);
        assert.deepEqual(await svc.list({ stage: 'done', notBuilder: SOPHIA, limit: 10 }), []);
        assert.deepEqual((await svc.list({ stage: 'define', builder: HERMES, limit: 10 })).map((w) => w.work_id), [second.work_id, third.work_id]);
        console.log(`${TAG} 5/6 lists select by stage and by role, latest change first, within the limit`);

        // 6. Grids are apart: another Grid neither sees nor can write this Work.
        const other = new WorkService({ gridName: `${G}_b`, store, audit, memberKind: async (d) => kinds.get(d) ?? null, newId: randomUUID });
        assert.equal(await other.get(id), null);
        assert.deepEqual(await other.list({ limit: 10 }), []);
        assert.deepEqual(await other.write(HERMES, second.work_id, 1, define, 41), { ok: false, error: 'unknown_work' });
        console.log(`${TAG} 6/6 a Work belongs to its Grid`);
        // P-GRIDWORKCAS-01/02/03: actual versioned transitions, concurrent duplicate keys, old receipts, and clock boot fencing.
        // Configured Work CAS resolves and locks actual registry authority. Legacy
        // Work membership simulation above remains independent of this SQL gate.
        for (const [cid, existence] of [[SOPHIA,'did:noesis:nous:sophia'],[HERMES,'did:noesis:nous:hermes'],[ADA,'did:noesis:human:ada'],[BO,'did:noesis:human:bo']]) {
            await pool.execute(`INSERT INTO civic_did_registry (grid_name,civic_did,existence_did,credential_json,status,issued_at_tick)
                VALUES (?,?,?,?,'active',1)`,[G,cid,existence,'{}']);
        }
        const live = { epoch: 0, started_at: 12345, lifetime_origin: 200, tick: 5 };
        const casService = new WorkService({ gridName: G, store, audit, memberKind: async d => kinds.get(d) ?? null, newId: randomUUID, currentClock: () => ({ ...live }) });
        const clockToken = sha(`${G}\0${SOPHIA}\0${live.epoch}`).slice(0,24);
        const create: WorkCas = { action:'work_create', operationKey:randomUUID(),baseHash:null,
            request:{goal:`Check the Grid clock (epoch 0, invitation ${clockToken})`,for_whom:'members',builder:HERMES} };
        // The injected initial membership reader remains deliberately stale; the
        // SQL transaction must deny a frozen/foreign/non-Nous actor or builder.
        for (const [did, field, invalid, restored] of [
            [SOPHIA,'frozen',1,0], [SOPHIA,'status','revoked','active'],
            [SOPHIA,'existence_did','did:noesis:human:stale-actor','did:noesis:nous:sophia'],
            [HERMES,'existence_did','did:noesis:robot:invalid','did:noesis:nous:hermes'],
        ] as const) {
            const denied: WorkCas = {...create,operationKey:randomUUID()};
            // Field is from a closed, fixed literal fixture above.
            await pool.execute(`UPDATE civic_did_registry SET ${field}=? WHERE grid_name=? AND civic_did=?`,[invalid,G,did]);
            assert.equal((await casService.create(SOPHIA,denied.request,5,denied)).ok,false,'locked membership must deny stale authority');
            assert.equal(await store.readReceipt(G,SOPHIA,denied.operationKey),null);
            await pool.execute(`UPDATE civic_did_registry SET ${field}=? WHERE grid_name=? AND civic_did=?`,[restored,G,did]);
        }
        for (const passport of ['did:noesis:nous:sophia','did:noesis:nous:hermes']) {
            const denied:WorkCas={...create,operationKey:randomUUID()};
            await duringPendingExile(pool,G,passport,async()=>{
                assert.equal((await casService.create(SOPHIA,denied.request,5,denied)).ok,false);
                assert.equal(await store.readReceipt(G,SOPHIA,denied.operationKey),null);
            });
        }
        const creates = await Promise.all([casService.create(SOPHIA,create.request,5,create),casService.create(SOPHIA,create.request,5,create)]);
        assert.equal(creates.filter(r=>r.ok).length,1,'one create and receipt per operation key');
        const created = creates.find(r=>r.ok)!;
        if (!created.ok || !created.receipt) throw new Error('missing create receipt');
        const clockId=created.card.work_id;
        assert.deepEqual((await store.get(G,clockId))!.clockBinding,{epoch:0,started_at:12345,lifetime_origin:200});
        assert.deepEqual(await store.readReceipt(G,SOPHIA,create.operationKey),created.receipt);
        assert.equal(await store.readReceipt(G,HERMES,create.operationKey),null);
        const transition = async (did:string, action:string, request:Record<string,unknown>, opKey=randomUUID()) => {
            const base = (await store.get(G,clockId))!;
            const cas: WorkCas={action,operationKey:opKey,baseHash:base.hash,request};
            const races=await Promise.all([casService.write(did,clockId,base.card.version,{},live.tick,cas),casService.write(did,clockId,base.card.version,{},live.tick,cas)]);
            const accepted=races.filter(r=>r.ok);
            assert.equal(accepted.length,1,`${action} applies exactly once`);
            const winner=accepted[0]!;
            if(!winner.ok||!winner.receipt) throw new Error('missing action receipt');
            assert.deepEqual(await store.readReceipt(G,did,opKey),winner.receipt);
            return winner;
        };
        const answerBase=(await store.get(G,clockId))!;
        const deniedAnswer:WorkCas={action:'work_answer',operationKey:randomUUID(),baseHash:answerBase.hash,request:{accept:true,reason:'yes'}};
        // Force a concurrent freeze to take the registry lock first. The store's
        // locking read waits, sees the committed freeze, and effects/receipt stay absent.
        const freeze=await pool.getConnection();
        try{
            await freeze.beginTransaction();
            await freeze.execute('UPDATE civic_did_registry SET frozen=1 WHERE grid_name=? AND civic_did=?',[G,HERMES]);
            const pending=casService.write(HERMES,clockId,answerBase.card.version,{},live.tick,deniedAnswer);
            await freeze.commit();
            assert.equal((await pending).ok,false);
            assert.deepEqual(await store.get(G,clockId),answerBase);
            assert.equal(await store.readReceipt(G,HERMES,deniedAnswer.operationKey),null);
        }finally{freeze.release();}
        await pool.execute('UPDATE civic_did_registry SET frozen=0 WHERE grid_name=? AND civic_did=?',[G,HERMES]);
        await duringPendingExile(pool,G,'did:noesis:nous:hermes',async()=>{
            assert.equal((await casService.write(HERMES,clockId,answerBase.card.version,{},live.tick,deniedAnswer)).ok,false);
            assert.deepEqual(await store.get(G,clockId),answerBase);
            assert.equal(await store.readReceipt(G,HERMES,deniedAnswer.operationKey),null);
        });
        await transition(HERMES,'work_answer',{accept:true,reason:'yes'});
        await transition(SOPHIA,'work_define',{for_what:'Check that the simulated Grid clock is running.',how:'Read the Grid clock endpoint and record its observed tick.',which:['/api/v1/grid/clock'],checks:['Record the observed Grid tick']});
        const plan=await transition(HERMES,'work_plan',{steps:[{do:'Record the observed Grid tick',by_tick:10}]});
        const before = (await store.get(G,clockId))!;
        const reused:WorkCas={ action:'work_plan_approve',operationKey:create.operationKey,baseHash:before.hash,request:{} };
        assert.equal((await casService.write(SOPHIA,clockId,before.card.version,{},live.tick,reused)).ok,false,'reused owner key must roll back approval');
        assert.deepEqual(await store.get(G,clockId),before);
        await transition(SOPHIA,'work_plan_approve',{});
        const buildBase=(await store.get(G,clockId))!;
        const build:WorkCas={action:'work_build',operationKey:randomUUID(),baseHash:buildBase.hash,request:{step:1,note:'Read the Grid clock at its authenticated endpoint.'}};
        live.tick=11;
        assert.equal((await casService.write(HERMES,clockId,buildBase.card.version,{},live.tick,build)).ok,false,'deadline closed');
        live.tick=9; live.started_at=99999; live.lifetime_origin=300;
        assert.equal((await casService.write(HERMES,clockId,buildBase.card.version,{},live.tick,build)).ok,false,'same epoch on another boot denied');
        assert.deepEqual(await store.get(G,clockId),buildBase);
        live.tick=10;live.started_at=12345;live.lifetime_origin=200;
        await transition(HERMES,'work_build',build.request);
        await transition(HERMES,'work_test',{check:1,passed:true,evidence:'/api/v1/grid/clock reached at least tick 10.'});
        await transition(SOPHIA,'work_verify',{confirm:true,reason:'Independently read the Grid clock at or beyond the recorded tick.'});
        await transition(HERMES,'work_deploy',{where:'This Work Card, in its recorded build notes and test evidence.',changed:'The completed plan and passing checks are recorded here, with independent verification.'});
        await transition(HERMES,'work_notice',{goal_info:'Clock checked',guide:'Card',presentation:'Evidence'});
        assert.deepEqual(await store.readReceipt(G,HERMES,plan.receipt!.operation_key),plan.receipt,'historical receipt immutable after completion');
        assert.deepEqual(await store.readReceipt(G,SOPHIA,create.operationKey),created.receipt);
        console.log(`${TAG} P-GRIDWORKCAS-01/02/03 actual MySQL concurrent all ten actions, rollback on reused key, boot/deadline guards and immutable receipts`);
        console.log(`${TAG} OK`);
    } finally {
        await pool.query('DELETE FROM work_action_receipts WHERE grid_name = ?', [G]);
        await pool.query('DELETE FROM works WHERE grid_name LIKE ?', [`${G}%`]);
        await pool.query('DELETE FROM civic_did_registry WHERE grid_name = ?', [G]);
        await pool.end();
    }
}

main().catch((err) => {
    console.error(`${TAG} FAIL`, err);
    process.exit(1);
});
