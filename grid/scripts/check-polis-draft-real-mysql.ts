/** Configured draft source, actor and immutable receipt on disposable MySQL. */
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseConnection } from '../src/db/connection.js';
import { duringPendingExile } from './check-configured-exile-fixture.js';
import { MySqlGovBillStore } from '../src/gov/gov-bill-store.js';
const sha=(s:string)=>createHash('sha256').update(s).digest('hex');
async function main(){
    const db=new DatabaseConnection({host:process.env.MYSQL_HOST??'127.0.0.1',port:Number(process.env.MYSQL_PORT??3306),
        user:process.env.MYSQL_USER??'root',password:process.env.MYSQL_PASSWORD??'root',database:process.env.MYSQL_DATABASE??'noesis_grid'});
    const grid='draft_fixture_'+randomUUID().slice(0,8),did='did:civic:noesis:author';
    const store=new MySqlGovBillStore(db.getPool(),grid),key=randomUUID();
    const input=(deck:number,operation_key=key)=>{
        const title=`Open crew-built deck ${deck}`,body_text=JSON.stringify({action:'open_deck',deck});
        return {bill_id:randomUUID(),author_civic_did:did,title,title_hash:sha(title),body_text,body_hash:sha(body_text),category:'zoning',created_at_tick:2,operation_key,candidate_sha256:sha(body_text),deck};
    };
    const current=async()=>true,missing=()=>true;
    try{
        await db.execute(`INSERT INTO civic_did_registry(grid_name,civic_did,existence_did,credential_json,status,issued_at_tick) VALUES(?,?,?,?,'active',1)`,[grid,did,'did:noesis:nous:author','{}']);
        const a=input(2),b=input(3);
        const receipt=await store.exactDraft(a,current,missing);
        assert.deepEqual(await store.ownDraftReceipt(did,key),receipt);
        assert.equal(await store.ownDraftReceipt('did:civic:noesis:other',key),null);
        await assert.rejects(store.exactDraft(b,current,missing),/draft_operation_conflict/);
        assert.equal(await store.getBill(b.bill_id),null);
        await assert.rejects(store.exactDraft(input(2,randomUUID()),current,missing),/draft_candidate_changed/);
        await assert.rejects(store.exactDraft(input(3,randomUUID()),current,()=>false),/draft_candidate_changed/);
        await db.execute(`UPDATE civic_did_registry SET frozen=1 WHERE grid_name=? AND civic_did=?`,[grid,did]);
        await assert.rejects(store.exactDraft(input(3,randomUUID()),current,missing),/draft_role_changed/);
        await db.execute(`UPDATE civic_did_registry SET frozen=0 WHERE grid_name=? AND civic_did=?`,[grid,did]);
        await duringPendingExile(db.getPool(),grid,'did:noesis:nous:author',async()=>{
            await assert.rejects(store.exactDraft(input(3,randomUUID()),current,missing),/draft_role_changed/);
        });
        await db.execute(`INSERT INTO governance_proposals(grid_name,proposal_id,proposer_did,title_hash,body_text,deadline_tick,opened_at_tick) VALUES(?,?,?,?,?,10,1)`,[grid,randomUUID(),did,'a'.repeat(32),b.body_text]);
        await assert.rejects(store.exactDraft(input(3,randomUUID()),current,missing),/draft_candidate_changed/);
        assert.equal((await store.listBills()).length,1);
        console.log('PASS exact current actor, competing source, duplicate rollback and own immutable receipt');
    }finally{await db.close();}
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
