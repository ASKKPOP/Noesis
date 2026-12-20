/** CI-only exact own appeal, pending appeal-jury case and immutable receipt in one MySQL transaction. */
import assert from 'node:assert/strict';
import { randomUUID,createHash } from 'node:crypto';
import { DatabaseConnection } from '../src/db/connection.js';
import { AppealCasStore } from '../src/police/appeal-cas.js';

const sha=(s:string)=>createHash('sha256').update(s).digest('hex');
async function main(){
    const db=new DatabaseConnection({host:process.env.MYSQL_HOST??'127.0.0.1',port:Number(process.env.MYSQL_PORT??3306),
        user:process.env.MYSQL_USER??'root',password:process.env.MYSQL_PASSWORD??'root',database:process.env.MYSQL_DATABASE??'noesis_grid'});
    const grid='appeal_fixture_'+randomUUID().slice(0,8),did='did:civic:noesis:appellant',other='did:civic:noesis:other';
    const sanction=randomUUID(),charge=randomUUID(),trial=randomUUID(),law=randomUUID();
    try{
        // Only synthetic CI registry and court rows. This is not a Civic-DID issuance or live conviction.
        for(const who of [did,other])await db.execute(`INSERT INTO civic_did_registry(grid_name,civic_did,existence_did,credential_json,status,issued_at_tick)
            VALUES(?,?,?,?,'active',1)`,[grid,who,'did:noesis:nous:'+who.split(':').at(-1),'{}']);
        await db.execute(`INSERT INTO police_charges (charge_id,grid_name,investigation_id,accused_civic_did,alleged_law_id,evidence_summary_hash,
            recommended_sanction,status,filed_at_tick,resolved_at_tick) VALUES(?,?,?,?,?,?,'warning','executed',2,3)`,
            [charge,grid,randomUUID(),did,law,sha('synthetic evidence')]);
        await db.execute(`INSERT INTO police_sanctions (sanction_id,grid_name,charge_id,accused_civic_did,sanction_type,executed_at_tick)
            VALUES(?,?,?,?,'warning',4)`,[sanction,grid,charge,did]);
        await db.execute(`INSERT INTO court_cases (case_id,grid_name,kind,subject_id,charge_id,status,jury_target,opened_tick,outcome,decided_tick)
            VALUES(?,?,'trial',?,?,'decided',5,3,'convicted',4)`,[trial,grid,charge,charge]);
        const store=new AppealCasStore(db.getPool());
        await db.execute('UPDATE civic_did_registry SET frozen=1 WHERE grid_name=? AND civic_did=?',[grid,did]);
        const scope=await store.scope(grid,did,sanction);
        assert.equal(scope?.length,1);
        assert.deepEqual(await store.scope(grid,other,sanction),[]);
        const operationKey=randomUUID(),grounds='Synthetic appeal grounds';
        const cmd={appeal_cas_version:1 as const,operation_key:operationKey,sanction_id:sanction,expected_sanction_sha256:scope![0].sanction_sha256,grounds};
        assert.equal(await store.file(grid,other,cmd,()=>10),null);
        assert.equal(await store.file(grid,did,{...cmd,expected_sanction_sha256:'f'.repeat(64)},()=>10),null);
        const results=await Promise.all([store.file(grid,did,cmd,()=>10),store.file(grid,did,cmd,()=>10)]);
        const admitted=results.filter(r=>r!==null);
        assert.equal(admitted.length,1);
        const receipt=admitted[0]!;
        assert.deepEqual(await store.receipt(grid,did,operationKey),receipt);
        assert.equal(await store.receipt(grid,other,operationKey),null);
        assert.equal(receipt.grounds_sha256,sha(grounds));
        const stored=await db.query<{grounds:string;status:string}>('SELECT grounds,status FROM police_appeals WHERE grid_name=? AND sanction_id=?',[grid,sanction]);
        assert.deepEqual(stored,[{grounds,status:'pending'}]);
        const pending=await db.query('SELECT case_id,kind,subject_id,status,jury_target FROM court_cases WHERE grid_name=? AND kind=\'appeal\'',[grid]);
        assert.deepEqual(pending,[{case_id:receipt.case_id,kind:'appeal',subject_id:receipt.appeal_id,status:'jury_pending',jury_target:7}]);
        assert.deepEqual(await store.scope(grid,did,sanction),[]);
        console.log('[check-appeal-cas-real-mysql] PASS exact appeal/case/receipt, unique own and private grounds');
    }finally{await db.close();}
}
void main().catch(err=>{console.error(err);process.exitCode=1;});
