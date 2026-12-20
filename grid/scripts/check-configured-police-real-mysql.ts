/** CI-only: locked officer, actual complaint/dispute promotion and convicted warning, immutable receipts. */
import assert from 'node:assert/strict';
import { createHash,randomUUID } from 'node:crypto';
import { DatabaseConnection } from '../src/db/connection.js';
import { AuditChain } from '../src/audit/chain.js';
import { duringPendingExile } from './check-configured-exile-fixture.js';
import { executePolice,policeCandidates,policeReceipt } from '../src/police/configured-police.js';

const sha=(text:string)=>createHash('sha256').update(text).digest('hex');
async function main(){
    const db=new DatabaseConnection({host:process.env.MYSQL_HOST??'127.0.0.1',port:Number(process.env.MYSQL_PORT??3306),
        user:process.env.MYSQL_USER??'root',password:process.env.MYSQL_PASSWORD??'root',database:process.env.MYSQL_DATABASE??'noesis_grid'});
    const grid='police_fixture_'+randomUUID().slice(0,8),officer='did:civic:noesis:officer',accused='did:civic:noesis:accused',other='did:civic:noesis:other';
    const law=randomUUID(),complaint=randomUUID(),dispute=randomUUID(),listing=randomUUID(),pending=randomUUID(),charge=randomUUID(),courtCase=randomUUID();
    const pool=db.getPool(),audit=new AuditChain();
    try{
        // Synthetic fixtures only within the CI database; no production issuance, appointment or conviction.
        for(const did of [officer,accused,other])await db.execute(`INSERT INTO civic_did_registry(grid_name,civic_did,existence_did,credential_json,status,issued_at_tick)
            VALUES(?,?,?,?,'active',1)`,[grid,did,'did:noesis:nous:'+did.split(':').at(-1),'{}']);
        await db.execute(`INSERT INTO police_officers(grid_name,officer_civic_did,status,law_id,appointed_at_tick)
            VALUES(?,?,'active',?,1)`,[grid,officer,law]);
        await db.execute(`INSERT INTO police_complaints(complaint_id,grid_name,complainant_civic_did,accused_civic_did,cited_law_id,evidence_chain_hash,status,filed_at_tick)
            VALUES(?,?,?,?,?,?,'filed',2)`,[complaint,grid,other,accused,law,sha('synthetic')]);
        await db.execute(`INSERT INTO marketplace_escrow(escrow_id,listing_id,bid_id,grid_name,buyer_civic_did,seller_civic_did,amount_wei,escrow_status,accepted_at_tick)
            VALUES(?,?,?,?,?,?,1,'frozen',2)`,[randomUUID(),listing,randomUUID(),grid,accused,other]);
        await db.execute(`INSERT INTO marketplace_disputes(dispute_id,listing_id,grid_name,complainant_civic_did_hash,dispute_status,created_at_tick)
            VALUES(?,?,?,?,'pending_police',2)`,[dispute,listing,grid,sha(other)]);
        await db.execute(`INSERT INTO police_investigations(investigation_id,grid_name,source_type,source_ref,status,opened_at_tick)
            VALUES(?,?,'marketplace_dispute',?,'pending',2)`,[pending,grid,dispute]);
        await db.execute(`INSERT INTO police_charges(charge_id,grid_name,investigation_id,accused_civic_did,alleged_law_id,evidence_summary_hash,
            recommended_sanction,status,gov_session_id,filed_at_tick,resolved_at_tick) VALUES(?,?,?,?,?,?,'warning','convicted',?,2,3)`,
            [charge,grid,randomUUID(),accused,law,sha('synthetic'),courtCase]);
        await db.execute(`INSERT INTO court_cases(case_id,grid_name,kind,subject_id,charge_id,status,jury_target,opened_tick,outcome,votes_cast,votes_for,decided_tick)
            VALUES(?,?,'trial',?,?,'decided',3,2,'convicted',3,2,3)`,[courtCase,grid,charge,charge]);
        const candidates=await policeCandidates(pool,grid,officer);
        assert.equal(candidates?.length,3);
        assert.equal(await policeCandidates(pool,grid,other),null);
        const sanction=candidates!.find(c=>c.action==='police_execute_sanction')!;
        const pendingExileCandidate=candidates!.find(c=>c.action==='police_investigate_complaint')!;
        await duringPendingExile(pool,grid,'did:noesis:nous:officer',async()=>{
            await assert.rejects(executePolice(pool,audit,grid,officer,pendingExileCandidate.action,pendingExileCandidate.target_id,{police_cas_version:1,operation_key:randomUUID(),expected_officer_law_id:pendingExileCandidate.officer_law_id,expected_source_sha256:pendingExileCandidate.source_sha256},10),/officer_changed/);
        });
        for(const unresolved of ['fine','freeze']){
            await db.execute('UPDATE police_charges SET recommended_sanction=? WHERE grid_name=? AND charge_id=?',[unresolved,grid,charge]);
            const visible=await policeCandidates(pool,grid,officer);
            assert(!visible?.some(c=>c.action==='police_execute_sanction'));
            await assert.rejects(executePolice(pool,audit,grid,officer,sanction.action,sanction.target_id,{police_cas_version:1,operation_key:randomUUID(),expected_officer_law_id:sanction.officer_law_id,expected_source_sha256:sanction.source_sha256},10),/source_changed/);
        }
        await db.execute("UPDATE police_charges SET recommended_sanction='warning' WHERE grid_name=? AND charge_id=?",[grid,charge]);
        for(const c of candidates!){
            const key=randomUUID(),body={police_cas_version:1 as const,operation_key:key,expected_officer_law_id:c.officer_law_id,expected_source_sha256:c.source_sha256};
            await assert.rejects(executePolice(pool,audit,grid,officer,c.action,c.target_id,{...body,expected_source_sha256:'f'.repeat(64)},10));
            const results=await Promise.allSettled([executePolice(pool,audit,grid,officer,c.action,c.target_id,body,10),executePolice(pool,audit,grid,officer,c.action,c.target_id,body,10)]);
            const accepted=results.find(r=>r.status==='fulfilled');
            assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
            if(accepted?.status!=='fulfilled')throw new Error('missing exact receipt');
            assert.deepEqual(await policeReceipt(pool,grid,officer,key),accepted.value);
            assert.equal(await policeReceipt(pool,grid,other,key),null);
            if(c.action==='police_investigate_dispute')assert.equal(accepted.value.result_id,pending);
        }
        assert.deepEqual(await policeCandidates(pool,grid,officer),[]);
        const investigations=await db.query<{status:string}>('SELECT status FROM police_investigations WHERE grid_name=? AND source_ref=?',[grid,dispute]);
        assert.deepEqual(investigations,[{status:'open'}]);
        assert.deepEqual(await db.query('SELECT status FROM police_charges WHERE grid_name=? AND charge_id=?',[grid,charge]),[{status:'executed'}]);
        assert.deepEqual(await db.query('SELECT sanction_type,amount_wei FROM police_sanctions WHERE grid_name=? AND charge_id=?',[grid,charge]),[{sanction_type:'warning',amount_wei:null}]);
        assert.equal(audit.query({eventType:'police.investigation_opened'}).length,2);
        assert.equal(audit.query({eventType:'police.sanction_executed'}).length,1);
        console.log('[check-configured-police-real-mysql] PASS exact intake, recorded jury warning, scoped receipt transaction');
    }finally{await db.close();}
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
