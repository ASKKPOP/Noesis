/** CI-only real isolation/lock race and durable audit correlation through actual authenticated Grid routes. */
import {randomUUID} from 'node:crypto';
import {it,expect} from 'vitest';
import {exportJWK,generateKeyPair,SignJWT} from 'jose';
import {DatabaseConnection} from '../../src/db/connection.js';
import {MigrationRunner} from '../../src/db/migration-runner.js';
import {BrainTokenStore} from '../../src/db/stores/brain-token-store.js';
import {CivicDidStore} from '../../src/civic-registry/civic-did-store.js';
import {buildServer,type GridServices} from '../../src/api/server.js';
import {WorldClock} from '../../src/clock/ticker.js';
import {SpatialMap} from '../../src/space/map.js';
import {LogosEngine} from '../../src/logos/engine.js';
import {PersistentAuditChain} from '../../src/db/persistent-chain.js';
import {AuditStore} from '../../src/db/stores/audit-store.js';
import {createHumanSanctionStore} from '../../src/api/operator/human-sanction-store.js';
import {startSession} from '../../src/api/portal/auth.js';
import {kemKeyFromSeed,kemPublicJwk} from '../../src/crypto/suite.js';
import {H4DeliveryStore} from '../../src/api/operator/h4-delivery-store.js';
import type {H4Claim,H4Receipt} from '../../src/api/operator/h4-delivery-contract.js';

it.runIf(process.env.H4_DELIVERY_MYSQL_TEST==='1')('P-H4QUEUE-01 P-H4QUEUE-02 P-H4QUEUE-03 real MySQL H4 race and persisted audit',async()=>{
    // Dedicated ephemeral CI service DB only. Never connect to a non-loopback host or application database.
    expect(process.env.MYSQL_HOST).toBe('127.0.0.1');
    expect(process.env.MYSQL_DATABASE).toBe('h4_delivery');
    const db=DatabaseConnection.fromEnv(),grid='genesis',pool=db.getPool(),id=randomUUID().slice(0,8);
    const owner='did:noesis:human:h4-'+id,did='did:noesis:nous:h4-'+id,civic='did:civic:noesis:h4-'+id;
    const operatorId='op:'+randomUUID(),privateMarker='Synthetic private H4 fixture';
    const audit=new PersistentAuditChain(new AuditStore(db),grid);
    const services={
        clock:new WorldClock({tickRateMs:100_000}),space:new SpatialMap(),logos:new LogosEngine(),audit,gridName:grid,pool,
        civicDidStore:new CivicDidStore(pool),brainTokenStore:new BrainTokenStore({gridName:grid,pool}),
        operatorAllowlist:new Map([[owner,{operatorId,tier:4,source:'db'}]]),humanSanctionStore:createHumanSanctionStore(pool,grid),
        h4DeliveryEnabled:true,lifetimeTick:()=>100,
    } as GridServices;
    const app=buildServer(services);
    try{
        const migrations=new MigrationRunner(db);await migrations.run();expect(await migrations.run()).toBe(0);
        const {publicKey,privateKey}=await generateKeyPair('EdDSA');
        const ed=await exportJWK(publicKey),kem=kemPublicJwk(kemKeyFromSeed(Buffer.alloc(64,8)).publicBytes);
        await db.execute('INSERT INTO human_users(grid_name,did,eth_address) VALUES (?,?,?)',[grid,owner,owner]);
        await db.execute('INSERT INTO nous_sponsors VALUES (?,?,?,0)',[grid,owner,did]);
        await db.execute("INSERT INTO nous_registrations(request_id,nous_type,registrant_did,nous_did,target_grid,status,filed_tick,brain_key_x) VALUES (?,'A',?,?,?,'approved',0,?)",[randomUUID(),owner,did,grid,ed.x]);
        await db.execute("INSERT INTO civic_did_registry(grid_name,civic_did,existence_did,credential_json,issued_at_tick) VALUES (?,?,?,'{}',0)",[grid,civic,did]);
        await db.execute('INSERT INTO brain_tokens(grid_name,brain_did,public_key_jwk,kem_public_key_jwk,issued_at,expires_at,operator_did) VALUES (?,?,?,?,1,4000000000,?)',[grid,did,JSON.stringify(ed),JSON.stringify(kem),owner]);
        const addIssuer=()=>db.execute('INSERT INTO system_operators(grid_name,did,operator_id,tier,added_by_operator_id,added_at_ms) VALUES (?,?,?,4,?,1)',[grid,owner,operatorId,operatorId]);
        await addIssuer();
        const session=await startSession({did:owner,eth_address:owner,grid_name:grid},3600);
        const bearer=await new SignJWT({sub:civic}).setProtectedHeader({alg:'EdDSA'}).setIssuer(did).setIssuedAt().setExpirationTime('1h').sign(privateKey);
        const operator={cookie:'noesis_portal_token='+session},brain={authorization:'Bearer '+bearer};
        const command=(requestId:string)=>({force_telos_version:1,request_id:requestId,expected_revision:0,new_telos:{short_term:[privateMarker],medium_term:[],long_term:[]}});
        const enqueue=(requestId:string)=>app.inject({method:'POST',url:`/api/v1/operator/nous/${did}/telos/force`,headers:operator,payload:command(requestId)});
        const claim=()=>app.inject({method:'POST',url:'/api/v1/brain/h4-delivery/claim',headers:brain,payload:{force_telos_version:1}});
        const first=randomUUID();
        const enqueues=await Promise.all([enqueue(first),enqueue(first)]);expect(enqueues.map(r=>r.statusCode).sort()).toEqual([202,409]);
        const persisted=await db.query<{command_ciphertext:Buffer}>('SELECT command_ciphertext FROM h4_delivery WHERE grid_name=? AND request_id=?',[grid,first]);
        expect(persisted).toHaveLength(1);expect(persisted[0]!.command_ciphertext.includes(Buffer.from(privateMarker))).toBe(false);
        // Deletion wins the row lock before the queued authorization; cached grant is deliberately stale.
        const revoke=await pool.getConnection();
        let denied;
        try{
            await revoke.beginTransaction();
            await revoke.query('DELETE FROM system_operators WHERE grid_name=? AND did=?',[grid,owner]);
            const race=claim();
            await revoke.commit();
            denied=await race;
        }finally{revoke.release();}
        expect(denied.statusCode).toBe(204);
        expect(await db.query('SELECT state,command_ciphertext FROM h4_delivery WHERE grid_name=? AND request_id=?',[grid,first])).toEqual([{state:'cancelled',command_ciphertext:null}]);
        await addIssuer();
        const second=randomUUID();expect((await enqueue(second)).statusCode).toBe(202);
        const claims=await Promise.all([claim(),claim()]);expect(claims.map(r=>r.statusCode).sort()).toEqual([200,409]);
        const c=claims.find(r=>r.statusCode===200)!.json() as H4Claim;
        expect(c.request_id).toBe(second);expect(c.claim_expires_at-c.claimed_at).toBe(30);
        await db.execute('DELETE FROM system_operators WHERE grid_name=? AND did=?',[grid,owner]);
        services.h4DeliveryEnabled=false;
        const r:H4Receipt={force_telos_version:1,grid_name:grid,target_did:did,request_id:second,claim_id:c.claim_id,command_sha256:c.command_sha256,
            expected_revision:0,applied_at:c.claimed_at,revision:1,telos_hash_before:'a'.repeat(64),telos_hash_after:'b'.repeat(64)};
        const ack=()=>app.inject({method:'POST',url:`/api/v1/brain/h4-delivery/${second}/receipt`,headers:brain,payload:r});
        const firstAck=await ack();expect(firstAck.statusCode).toBe(202);
        // A process can die after its actual correlated audit row commits but before the
        // H4 reservation links it. Recover from the durable chain exactly as a new process does.
        let persistedAudit:unknown[]=[];
        for(let i=0;i<50&&!persistedAudit.length;i++){
            persistedAudit=await db.query("SELECT h4_correlation_sha256 FROM audit_trail WHERE grid_name=? AND event_type='operator.telos_forced'",[grid]);
            if(!persistedAudit.length)await new Promise(resolve=>setTimeout(resolve,30));
        }
        expect(persistedAudit).toHaveLength(1);
        expect(await db.query('SELECT state FROM h4_delivery WHERE grid_name=? AND request_id=?',[grid,second])).toEqual([{state:'audit_reserved'}]);
        const restartedAudit=new PersistentAuditChain(new AuditStore(db),grid);
        restartedAudit.loadEntries(await new AuditStore(db).loadAll(grid));expect(restartedAudit.verify().valid).toBe(true);
        const restarted=new H4DeliveryStore(pool,{...services,audit:restartedAudit});
        const recovered=await Promise.all([restarted.recoverReserved(did,second),restarted.recoverReserved(did,second)]);
        expect(recovered.every(r=>r.status===200)).toBe(true);
        expect(restartedAudit.query({eventType:'operator.telos_forced'})).toHaveLength(1);
        const complete=await ack();expect(complete.statusCode).toBe(200);
        const trail=await db.query<{event_hash:string;payload:unknown;h4_correlation_sha256:string}>("SELECT event_hash,payload,h4_correlation_sha256 FROM audit_trail WHERE grid_name=? AND event_type='operator.telos_forced'",[grid]);
        expect(trail).toHaveLength(1);expect(complete.json().audit_event_hash).toBe(trail[0]!.event_hash);expect(trail[0]!.h4_correlation_sha256).toMatch(/^[0-9a-f]{64}$/);
        const raw=typeof trail[0]!.payload==='string'?JSON.parse(trail[0]!.payload):trail[0]!.payload;
        expect(raw).toEqual({tier:'H4',action:'force_telos',operator_id:operatorId,target_did:did,telos_hash_before:r.telos_hash_before,telos_hash_after:r.telos_hash_after});
        expect(JSON.stringify(trail)).not.toContain(privateMarker);expect((await ack()).statusCode).toBe(200);
        expect((await claim()).statusCode).toBe(503);
    }finally{await app.close();await db.close();}
},120000);
