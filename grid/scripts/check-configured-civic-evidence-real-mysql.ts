/** Actual MySQL transaction and private authorization path through complaint, charge, trial and sanction. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {DatabaseConnection} from '../src/db/connection.js';
import {AuditChain} from '../src/audit/chain.js';
import {CivicEvidenceStore,canonical} from '../src/police/civic-evidence.js';
import {executePolice,policeCandidates} from '../src/police/configured-police.js';
import {CourtService} from '../src/court/court-service.js';
import {expireConfiguredFreezes} from '../src/police/freeze-expiry.js';
import {CivicDidStore} from '../src/civic-registry/civic-did-store.js';
const command=(source_sha256:string,operation_key=randomUUID())=>({civic_cas_version:1 as const,operation_key,expected_source_sha256:source_sha256});
async function main(){
 const db=new DatabaseConnection({host:process.env.MYSQL_HOST??'127.0.0.1',port:Number(process.env.MYSQL_PORT??3306),user:process.env.MYSQL_USER??'root',password:process.env.MYSQL_PASSWORD??'root',database:process.env.MYSQL_DATABASE??'noesis_grid'});
 try{
  for(const kind of ['warning','exile','fine','freeze','freeze_presence'] as const){
   const sanctionKind=kind==='freeze_presence'?'freeze':kind;
   const grid='civic_fixture_'+randomUUID().slice(0,8),pool=db.getPool(),audit=new AuditChain();
   const did=(name:string)=>'did:civic:noesis:'+name,officer=did('officer'),complainant=did('complainant'),accused=did('accused'),foreign=did('foreign');
   const jurors=['jury1','jury2','jury3'].map(did),law=randomUUID(),proposal=randomUUID(),appointment=randomUUID();
   let tick=100;const now=()=>tick,store=new CivicEvidenceStore(pool,audit),court=new CourtService({pool,audit,gridName:grid,nowTick:now});
   for(const actor of [officer,complainant,accused,...jurors])await db.execute("INSERT INTO civic_did_registry(grid_name,civic_did,existence_did,credential_json,status,issued_at_tick) VALUES(?,?,?,?,'active',1)",[grid,actor,'did:noesis:nous:'+actor.split(':').at(-1),'{}']);
   await db.execute("INSERT INTO police_officers(grid_name,officer_civic_did,status,law_id,appointed_at_tick) VALUES(?,?,'active',?,1)",[grid,officer,appointment]);
   const lawBody={id:law,title:'Exact enacted fixture rule',description:'Lawful evidence source fixture',status:'active',severity:'warning',ruleLogic:{condition:{type:'true'},action:'deny',sanction_on_violation:'warning'},sentencing:{kind:sanctionKind,amount_wei:kind==='fine'?'100':null,duration_ticks:sanctionKind==='freeze'?10:null}};
   await db.execute('INSERT INTO grid_laws(grid_name,law_id,law,removed,superseded) VALUES(?,?,?,0,0)',[grid,law,canonical(lawBody)]);
   await db.execute("INSERT INTO governance_proposals(grid_name,proposal_id,proposer_did,title_hash,body_text,deadline_tick,status,outcome,opened_at_tick,tallied_at_tick) VALUES(?,?,?,?,?,10,'tallied','passed',1,10)",[grid,proposal,officer,'f'.repeat(32),canonical(lawBody)]);
   const auditEvent=audit.append('nous.direct_message','did:noesis:nous:complainant',{targetDid:'did:noesis:nous:accused',channel:'direct',tick:1});
   const sel={accused_civic_did:accused,cited_law_id:law,evidence_event_ids:[auditEvent.id!]};
   assert.equal(await store.preview(grid,foreign,sel),null);
   const preview=await store.preview(grid,complainant,sel);assert(preview);
   await assert.rejects(store.fileComplaint(grid,complainant,command('f'.repeat(64)),sel,now));
   const cmd=command(preview.source_sha256),complaint=await store.fileComplaint(grid,complainant,cmd,sel,now);
   await assert.rejects(store.fileComplaint(grid,complainant,cmd,sel,now));
   assert.deepEqual(await store.ownReceipt(grid,complainant,cmd.operation_key),complaint);
   assert.equal(await store.ownReceipt(grid,foreign,cmd.operation_key),null);
   const intake=(await policeCandidates(pool,grid,officer))?.find(c=>c.target_id===complaint.result_id);assert(intake);
   const investigated=await executePolice(pool,audit,grid,officer,intake.action,intake.target_id,{police_cas_version:1,operation_key:randomUUID(),expected_officer_law_id:intake.officer_law_id,expected_source_sha256:intake.source_sha256},tick);
   assert.equal(await store.charges(grid,complainant),null);
   const chargeView=(await store.charges(grid,officer,investigated.result_id))?.[0];assert(chargeView);
   assert(chargeView.source_json.includes('Lawful evidence source fixture'));
   const chargeCommand=command(chargeView.source_sha256);
   const race=await Promise.allSettled([store.fileCharge(grid,officer,chargeCommand,investigated.result_id,now),store.fileCharge(grid,officer,chargeCommand,investigated.result_id,now)]);
   assert.equal(race.filter(r=>r.status==='fulfilled').length,1);
   const charge=await store.ownReceipt(grid,officer,chargeCommand.operation_key);assert(charge);
   await court.sweep();
   const trial=await court.store.getCaseBySubject(grid,'trial',charge.result_id);assert(trial?.status==='voting');
   assert.deepEqual(await store.duties(grid,accused,tick),[]);assert.equal(await store.duties(grid,foreign,tick),null);
   for(const juror of jurors){
    const duty=(await store.duties(grid,juror,tick,trial.case_id))?.[0];assert(duty);
    assert(duty.source_json.includes('Lawful evidence source fixture'));
    await assert.rejects(store.vote(grid,foreign,command(duty.source_sha256),trial.case_id,'guilty',now));
    const voteCommand=command(duty.source_sha256),vote=await store.vote(grid,juror,voteCommand,trial.case_id,'guilty',now);
    assert.deepEqual(await store.ownReceipt(grid,juror,voteCommand.operation_key),vote);
    await assert.rejects(store.vote(grid,juror,voteCommand,trial.case_id,'guilty',now));
   }
   // Nothing can execute before the court has committed its conviction.
   assert.deepEqual(await store.sanctions(grid,officer),[]);
   tick++;await court.sweep();assert((await court.store.getCase(grid,trial.case_id))?.outcome==='convicted');
   const sanctionView=(await store.sanctions(grid,officer,charge.result_id))?.[0];assert(sanctionView);
   if(kind==='fine')await db.execute('INSERT INTO nous_accounts(grid_name,civic_did,balance_wei,session_cap_wei,session_expiry,created_at,updated_at) VALUES(?,?,150,0,0,1,1)',[grid,accused]);
   const sanctionCmd=command(sanctionView.source_sha256),execution=await store.executeSanction(grid,officer,sanctionCmd,charge.result_id,now);
   assert.equal(execution.choice,sanctionKind);assert.deepEqual(await store.ownReceipt(grid,officer,sanctionCmd.operation_key),execution);
   await assert.rejects(store.executeSanction(grid,officer,sanctionCmd,charge.result_id,now));
   const rows=await db.query<{sanction_type:string;amount_wei:string|null;duration_ticks:number|null}>('SELECT sanction_type,amount_wei,duration_ticks FROM police_sanctions WHERE grid_name=? AND charge_id=?',[grid,charge.result_id]);
   assert.equal(rows.length,1);assert.equal(rows[0].sanction_type,sanctionKind);assert.equal(rows[0].amount_wei,kind==='fine'?'100':null);assert.equal(rows[0].duration_ticks==null?null:Number(rows[0].duration_ticks),sanctionKind==='freeze'?10:null);
   if(kind==='fine'){
    const balances=await db.query<{balance_wei:string}>('SELECT balance_wei FROM nous_accounts WHERE grid_name=? AND civic_did=?',[grid,accused]);assert.equal(BigInt(balances[0].balance_wei),50n);
    const treasury=await db.query<{balance_wei:string}>('SELECT balance_wei FROM civic_treasury WHERE grid_name=?',[grid]);assert.equal(BigInt(treasury[0].balance_wei),100n);
   }
   if(sanctionKind==='freeze'){
    if(kind==='freeze_presence')await new CivicDidStore(pool).markFrozen(grid,accused,tick+1);
    await expireConfiguredFreezes(pool,grid,tick+9);
    let reg=await db.query<{frozen:number}>('SELECT frozen FROM civic_did_registry WHERE grid_name=? AND civic_did=?',[grid,accused]);assert.equal(Number(reg[0].frozen),1);
    await expireConfiguredFreezes(pool,grid,tick+10);
    reg=await db.query<{frozen:number}>('SELECT frozen FROM civic_did_registry WHERE grid_name=? AND civic_did=?',[grid,accused]);assert.equal(Number(reg[0].frozen),kind==='freeze_presence'?1:0);
   }
   assert.equal(audit.query({eventType:'police.complaint_filed'}).length,1);assert.equal(audit.query({eventType:'police.charges_filed'}).length,1);assert.equal(audit.query({eventType:'police.sanction_executed'}).length,1);
  }
  console.log('[check-configured-civic-evidence-real-mysql] PASS exact private role-scoped complaint, charge, trial vote, all 4 sanctions, conservation and independent freeze standing');
 } finally{await db.close()}
}
void main().catch(e=>{console.error(e);process.exitCode=1});
