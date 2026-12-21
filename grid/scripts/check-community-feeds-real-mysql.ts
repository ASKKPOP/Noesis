/** CI-only: fresh migration and upgrade preserve Portal posts/replies, while civic reads stay scoped. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseConnection } from '../src/db/connection.js';
import { MigrationRunner } from '../src/db/migration-runner.js';
import { CommunityStore } from '../src/community/community-store.js';
import { AuditChain } from '../src/audit/chain.js';
import type { Charter } from '../src/community/types.js';

const config = {
    host: process.env.MYSQL_HOST ?? '127.0.0.1',
    port: Number(process.env.MYSQL_PORT ?? 3306),
    user: process.env.MYSQL_USER ?? 'root',
    password: process.env.MYSQL_PASSWORD ?? 'root',
    database: process.env.MYSQL_DATABASE ?? 'noesis_grid'
};
const tag='[check-community-feeds-real-mysql]';
const name='community_check_'+randomUUID().replaceAll('-','');
const grid='genesis';
const founder='did:civic:noesis:founder';
const member='did:civic:noesis:member';
const foreign='did:civic:noesis:foreign';
const charter:Charter={membership:'open',subgovernance:'founder_led',conduct_rules:'synthetic',exit_terms:'anytime'};
async function main() {
    const admin=new DatabaseConnection(config);
    let db:DatabaseConnection|undefined;
    let created=false;
    try {
        await admin.execute(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4`);
        created=true;
        db=new DatabaseConnection({...config,database:name});
        const runner=new MigrationRunner(db);
        await runner.run();
        // Upgrade rehearsal on its own database. Only the newly created test DB is altered.
        await runner.rollback(124);
        await db.execute('INSERT INTO community_posts(grid_name,author_did,content) VALUES(?,?,?)',[grid,founder,'Portal fixture']);
        const posts=await db.query<{id:number;content:string}>('SELECT id,content FROM community_posts');
        assert.equal(posts.length,1);
        await db.execute('INSERT INTO community_replies(grid_name,post_id,author_did,content) VALUES(?,?,?,?)',[grid,posts[0].id,member,'Portal reply fixture']);
        await runner.run();
        assert.deepEqual(await db.query('SELECT id,content FROM community_posts'),posts);
        assert.deepEqual(await db.query('SELECT content FROM community_replies'),[{content:'Portal reply fixture'}]);
        // Synthetic fixture only: no production Civic-DID issuance is exercised.
        await db.execute(`INSERT INTO civic_did_registry(grid_name,civic_did,existence_did,credential_json,status,issued_at_tick)
            VALUES(?,?,?,?,'active',1)`,[grid,member,'did:noesis:nous:community-fixture','{}']);
        const audit=new AuditChain();
        const store=new CommunityStore(db.getPool(),audit);
        const a=await store.found({gridName:grid,founderDid:founder,name:'A',purpose:'fixture',charter,weiPaid:0,tick:1});
        const b=await store.found({gridName:grid,founderDid:foreign,name:'B',purpose:'fixture',charter,weiPaid:0,tick:1});
        const aHash=(await store.getCommunity(grid,a))!.charter_hash;
        const bHash=(await store.getCommunity(grid,b))!.charter_hash;
        const requests=[a,b].map((communityId,i)=>({gridName:grid,communityId,memberDid:member,operationKey:randomUUID(),charterHash:i===0?aHash:bHash,gridDay:0,lifetimeTick:()=>2879}));
        // Test the true uniqueness constraint with two simultaneous connections and two different groups.
        const results=await Promise.all(requests.map(r=>store.joinOpenWithReceipt(r)));
        assert.equal(results.filter(Boolean).length,1);
        const winner=results.find(Boolean)!;
        const definitelyJoined=requests.find(r=>r.communityId===winner.community_id)!;
        assert.deepEqual(await store.openJoinReceipt(grid,member,winner.community_id,definitelyJoined.operationKey),winner);
        assert.equal(await store.openJoinReceipt(grid,foreign,winner.community_id,definitelyJoined.operationKey),null);
        await store.post({gridName:grid,communityId:winner.community_id,posterDid:member,body:'Civic fixture',tick:2879});
        const loser=requests.find(r=>r.communityId!==winner.community_id)!;
        assert.equal(await store.readPosts({gridName:grid,communityId:loser.communityId,memberDid:member,limit:10}),null);
        assert.deepEqual((await store.readPosts({gridName:grid,communityId:winner.community_id,memberDid:member,limit:10}))?.map(p=>p.body),['Civic fixture']);
        assert.equal((await store.joinOpenWithReceipt({...loser,gridDay:1,lifetimeTick:()=>2880}))?.grid_day,1);
        assert.equal(audit.query({eventType:'community.posted'}).length,1);
        assert.deepEqual(await db.query('SELECT id,content FROM community_posts'),posts);
        assert.deepEqual(await db.query('SELECT content FROM community_replies'),[{content:'Portal reply fixture'}]);
        console.log(tag,'PASS fresh/upgrade, Portal preservation, scoped feed, day uniqueness, exact receipt');
    } finally {
        await db?.close();
        if(created) await admin.execute(`DROP DATABASE \`${name}\``);
        await admin.close();
    }
}
void main().catch(error=>{console.error(tag,error);process.exitCode=1;});
