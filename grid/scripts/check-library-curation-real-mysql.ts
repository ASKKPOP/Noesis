/** P-CURDUTY-01/02/03: real MySQL lifetime authority, CAS and immutable receipt. */
import { duringPendingExile } from './check-configured-exile-fixture.js';
import assert from 'node:assert/strict';
import { createHash,randomUUID } from 'node:crypto';
import { DatabaseConnection } from '../src/db/connection.js';
import { AuditChain } from '../src/audit/chain.js';
import { LibraryStore } from '../src/library/library-store.js';
import { applyCuration,curationEntry,curationTerm,curationReceipt,entryHash,type CurationGrant } from '../src/library/configured-curation.js';
async function main(){
    const db=new DatabaseConnection({host:process.env.MYSQL_HOST??'127.0.0.1',port:Number(process.env.MYSQL_PORT??3306),user:process.env.MYSQL_USER??'root',password:process.env.MYSQL_PASSWORD??'root',database:process.env.MYSQL_DATABASE??'noesis_grid'});
    const pool=db.getPool(),grid='curation_'+randomUUID().slice(0,8),me='did:civic:noesis:genesis:nous:curator',audit=new AuditChain();
    try{
        await pool.execute("INSERT INTO civic_did_registry(grid_name,civic_did,existence_did,credential_json,status,issued_at_tick) VALUES(?,?,?,'{}','active',1)",[grid,me,'did:noesis:nous:curator']);
        const store=new LibraryStore(pool,audit);
        // A legacy election is deliberately insufficient.
        await store.electCurator({gridName:grid,curatorDid:me,termStartTick:1,termEndTick:100,tick:1});
        assert.equal(await curationTerm(pool,grid,me,15),null);
        await store.electCurator({gridName:grid,curatorDid:me,termStartTick:1,termEndTick:100,tick:1,lifetimeStart:10,lifetimeEnd:20});
        const term=await curationTerm(pool,grid,me,15);assert.ok(term);assert.equal(await curationTerm(pool,grid,me,20),null);
        const make=async(title:string)=>{
            const id=randomUUID(),body='Public source '+title,hash=createHash('sha256').update(title+'\n'+body).digest('hex');
            await pool.execute("INSERT INTO library_entries(entry_id,grid_name,contributor_civic_did,content_hash,title,body,category,status,contributed_tick) VALUES(?,?,?,?,?,?,'observation','published',1)",[id,grid,me,hash,title,body]);
            return (await curationEntry(pool,grid,id))!;
        };
        const entry=await make('A'),related=await make('B');
        const grant:CurationGrant={curation_cas_version:1,operation_key:randomUUID(),term_key:term.term_key,expected_entry_sha256:entryHash(entry),action:'pin',category:null,related_entry_id:null,expected_related_sha256:null};
        const raced=await Promise.allSettled([applyCuration(pool,audit,grid,me,entry.entry_id,grant,()=>15),applyCuration(pool,audit,grid,me,entry.entry_id,grant,()=>15)]);
        assert.equal(raced.filter(r=>r.status==='fulfilled').length,1);
        const receipt=await curationReceipt(pool,grid,me,grant.operation_key);assert.ok(receipt);assert.equal(receipt.result_entry_sha256,entryHash((await curationEntry(pool,grid,entry.entry_id))!));
        assert.equal((await curationEntry(pool,grid,entry.entry_id))?.pinned,true);
        const link:CurationGrant={...grant,operation_key:randomUUID(),expected_entry_sha256:entryHash((await curationEntry(pool,grid,entry.entry_id))!),action:'link',related_entry_id:related.entry_id,expected_related_sha256:entryHash(related)};
        await applyCuration(pool,audit,grid,me,entry.entry_id,link,()=>15);
        await assert.rejects(()=>applyCuration(pool,audit,grid,me,entry.entry_id,{...link,operation_key:randomUUID()},()=>15));
        const flag:CurationGrant={...grant,operation_key:randomUUID(),expected_entry_sha256:entryHash(related),action:'flag'};
        let count=0;
        await assert.rejects(()=>applyCuration(pool,audit,grid,me,related.entry_id,flag,()=>++count===1?19:20));
        assert.equal((await curationEntry(pool,grid,related.entry_id))?.status,'published');
        assert.equal(await curationReceipt(pool,grid,me,flag.operation_key),null);
        await duringPendingExile(pool,grid,'did:noesis:nous:curator',async()=>{
            await assert.rejects(()=>applyCuration(pool,audit,grid,me,related.entry_id,flag,()=>15),/curation_term_changed/);
            assert.equal((await curationEntry(pool,grid,related.entry_id))?.status,'published');
            assert.equal(await curationReceipt(pool,grid,me,flag.operation_key),null);
        });
        await pool.execute("UPDATE civic_did_registry SET frozen=1 WHERE grid_name=? AND civic_did=?",[grid,me]);
        await assert.rejects(()=>applyCuration(pool,audit,grid,me,related.entry_id,flag,()=>15));
        console.log('[check-library-curation-real-mysql] term, atomic race, link and expiry rollback verified');
    }finally{
        for(const table of ['library_curation_receipts','library_entry_links','library_entries','library_curators','civic_did_registry'])await pool.execute(`DELETE FROM ${table} WHERE grid_name=?`,[grid]);
        await pool.end();
    }
}
main().catch(error=>{console.error(error);process.exitCode=1});
