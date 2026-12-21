/** Actual automatic hearing, role, lifetime boundary, atomic receipt and sole proposal producer. */
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseConnection } from '../src/db/connection.js';
import { MySqlGovBillStore } from '../src/gov/gov-bill-store.js';
import { MySqlPolisHearings, hearingHash, AUTOMATIC_HEARING_LAW } from '../src/gov/polis-automatic-hearing.js';
import { AuditChain } from '../src/audit/chain.js';
import { GovernanceStore } from '../src/governance/store.js';
const sha=(s:string)=>createHash('sha256').update(s).digest('hex');
async function main(){
    const db=new DatabaseConnection({host:process.env.MYSQL_HOST??'127.0.0.1',port:Number(process.env.MYSQL_PORT??3306),user:process.env.MYSQL_USER??'root',password:process.env.MYSQL_PASSWORD??'root',database:process.env.MYSQL_DATABASE??'noesis_grid'});
    const grid='hearing_'+randomUUID().slice(0,8),bill_id=randomUUID();
    const store=new MySqlGovBillStore(db.getPool(),grid),audit=new AuditChain();
    let now=100,offset=0;
    const service=()=>new MySqlPolisHearings(db.getPool(),grid,audit,()=>now);
    const author='did:civic:noesis:author',c1='did:civic:noesis:cosponsor1',c2='did:civic:noesis:cosponsor2';
    const did='did:noesis:nous:author', title='Open deck', body_text='{"action":"open_deck","deck":2}';
    const deps={audit,store:new GovernanceStore(db,grid,()=>offset),registry:{get:(id:string)=>({did:id,status:'active'}),isTombstoned:()=>false},currentTick:()=>now-offset};
    try{
        for(const [civic,existence] of [[author,did],[c1,'did:noesis:nous:cosponsor1'],[c2,'did:noesis:nous:cosponsor2']]) await db.execute(`INSERT INTO civic_did_registry(grid_name,civic_did,existence_did,credential_json,status,issued_at_tick) VALUES(?,?,?,?,'active',1)`,[grid,civic,existence,'{}']);
        await db.execute(`INSERT INTO grid_config (grid_name,config_key,config_value) VALUES(?, 'gov_debate_window_ticks', '2')`,[grid]);
        await store.insertBill({bill_id,author_civic_did:author,title,title_hash:sha(title),body_text,body_hash:sha(body_text),category:'zoning',created_at_tick:1});
        await store.addCosponsor({bill_id,cosponsor_civic_did:c1,cosponsored_at_tick:1});
        await store.setBillStatus(bill_id,'cosponsored');
        await service().sweep();assert.equal((await service().views(author,false)).length,0);
        await store.addCosponsor({bill_id,cosponsor_civic_did:c2,cosponsored_at_tick:2});
        await db.execute(`UPDATE civic_did_registry SET frozen=1 WHERE grid_name=? AND civic_did=?`,[grid,c2]);
        await service().sweep();assert.equal((await service().views(author,false)).length,0);
        await db.execute(`UPDATE civic_did_registry SET frozen=0 WHERE grid_name=? AND civic_did=?`,[grid,c2]);
        // Two sweeps cannot create a second hearing, including distinct service instances.
        await Promise.allSettled([service().sweep(),service().sweep()]);await service().sweep();
        const [h]=await service().views(c1,false);assert(h);assert.equal(h.deadline_tick,102);assert.equal(h.opened_tick,100);
        const session=await store.getSession(h.session_id);assert.equal(session?.speaker_civic_did,AUTOMATIC_HEARING_LAW);
        assert.equal(audit.query({eventType:'gov.session_opened'}).length,1);
        assert.deepEqual(await service().views(author,true),[]);
        const operation=randomUUID(),hash=hearingHash(h),arg='I support this exact bill as written.';
        await assert.rejects(service().argument(c1,h.session_id,operation,'f'.repeat(64),arg),/hearing_changed/);
        await assert.rejects(service().argument(c1,h.session_id,operation,hash,'private string'),/invalid_hearing_argument/);
        now=102;await service().sweep();assert.equal((await store.getSession(h.session_id))?.status,'open');
        const attempts=await Promise.allSettled([service().argument(c1,h.session_id,operation,hash,arg),service().argument(c1,h.session_id,operation,hash,arg)]);
        assert.equal(attempts.filter(r=>r.status==='fulfilled').length,1);
        const receipt=await service().argumentReceipt(c1,operation);assert(receipt);assert.equal(receipt.posted_tick,102);assert.equal(await service().argumentReceipt(c2,operation),null);
        now=103;offset=102;await service().sweep();assert.equal((await store.getSession(h.session_id))?.status,'closed');
        assert.equal(audit.query({eventType:'gov.session_closed'}).length,1);
        await assert.rejects(service().argument(c2,h.session_id,randomUUID(),hash,arg),/hearing_changed/);
        assert.deepEqual(await service().views(c2,true),[]);
        const [proposal]=await service().views(author,true);assert(proposal);assert.equal(proposal.closed_tick,103);
        const ph=hearingHash(proposal),key=randomUUID();
        await assert.rejects(service().propose(deps,c1,'did:noesis:nous:cosponsor1',h.session_id,key,ph,body_text),/hearing_role_changed/);
        await assert.rejects(service().propose(deps,author,did,h.session_id,key,ph,'{}'),/hearing_changed/);
        await db.execute(`UPDATE civic_did_registry SET frozen=1 WHERE grid_name=? AND civic_did=?`,[grid,c2]);
        await assert.rejects(service().propose(deps,author,did,h.session_id,key,ph,body_text),/hearing_role_changed/);
        await db.execute(`UPDATE civic_did_registry SET frozen=0 WHERE grid_name=? AND civic_did=?`,[grid,c2]);
        const beforeProposal=audit.all();
        const pr=await service().propose(deps,author,did,h.session_id,key,ph,body_text);
        assert.equal(pr.opened_tick,103);assert.equal(pr.deadline_tick,105);assert.equal(pr.proposal_sha256,sha(body_text));
        assert.deepEqual(await service().proposalReceipt(author,key),pr);assert.equal(await service().proposalReceipt(c2,key),null);
        assert.equal((await store.getBill(bill_id))?.proposal_id,pr.proposal_id);
        assert.equal((await deps.store.getProposal(pr.proposal_id))?.proposer_did,did);
        assert.equal(audit.query({eventType:'proposal.opened'}).length,1);
        await assert.rejects(service().propose(deps,author,did,h.session_id,key,ph,body_text),/hearing_changed/);
        await service().sweep();assert.equal(audit.query({eventType:'gov.session_opened'}).length,1);assert.equal(audit.query({eventType:'gov.session_closed'}).length,1);
        assert.equal(audit.query({eventType:'proposal.opened'}).length,1);assert.equal(audit.verify().valid,true);
        // Simulate a crash after the atomic proposal commit but before its append reaches the audit store.
        const restored=new AuditChain();restored.loadEntries(beforeProposal);
        const recovering=new MySqlPolisHearings(db.getPool(),grid,restored,()=>now);
        await recovering.sweep();await recovering.sweep();
        assert.equal(restored.query({eventType:'proposal.opened'}).length,1);
        assert.deepEqual(restored.query({eventType:'proposal.opened'})[0].payload,audit.query({eventType:'proposal.opened'})[0].payload);
        assert.equal(restored.verify().valid,true);
        now=106;
        // The vote engine's already persisted tally is the input to the law-book projection.
        await deps.store.updateProposalTallied({proposal_id:pr.proposal_id,outcome:'passed',tallied_at_tick:now-offset});
        await service().sweep();await service().sweep();
        assert.equal((await store.getBill(bill_id))?.status,'enacted');
        assert.equal((await store.getLaw(pr.proposal_id))?.bill_id,bill_id);
        assert.equal(audit.query({eventType:'gov.law_enacted'}).length,1);
        console.log('PASS lawful distinct Nous authorization, lifetime debate boundaries, exactly one testimony and proposal, own immutable receipts');
    }finally{await db.close();}
}
void main().catch(e=>{console.error(e);process.exitCode=1});
