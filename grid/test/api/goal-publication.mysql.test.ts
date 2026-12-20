import {expect,it} from 'vitest';
import {exportJWK,generateKeyPair,SignJWT} from 'jose';
import {DatabaseConnection} from '../../src/db/connection.js';
import {MigrationRunner} from '../../src/db/migration-runner.js';
import {BrainTokenStore} from '../../src/db/stores/brain-token-store.js';
import {CivicDidStore} from '../../src/civic-registry/civic-did-store.js';
import {buildServer} from '../../src/api/server.js';
import {WorldClock} from '../../src/clock/ticker.js';
import {SpatialMap} from '../../src/space/map.js';
import {LogosEngine} from '../../src/logos/engine.js';
import {AuditChain} from '../../src/audit/chain.js';
import {COOKIE_NAME,startSession} from '../../src/api/portal/auth.js';
import {hash,PUBLICATION_POLICY} from '../../src/community/publisher/logic.js';

it.runIf(process.env.GOAL_PUBLICATION_MYSQL_TEST==='1')('P-GOALPUBLISH-01/02 and P-GOALPUBCLOSE-01 real MySQL signed owner and Brain exact receipt, quota and revocation',async()=>{
    const db=DatabaseConnection.fromEnv(),pool=db.getPool(),gridName='genesis',audit=new AuditChain();
    const app=buildServer({clock:new WorldClock({tickRateMs:100_000}),space:new SpatialMap(),logos:new LogosEngine(),audit,
        gridName,pool,civicDidStore:new CivicDidStore(pool),brainTokenStore:new BrainTokenStore({gridName,pool}),
        communityPublisherEnabled:true,lifetimeTick:()=>100});
    const owner='did:noesis:human:publisher-fixture',brain='did:noesis:nous:publisher-fixture',sender='did:civic:noesis:publisher-fixture';
    const reviewer='did:civic:noesis:reviewer-fixture';
    const community='b0000000-0000-0000-0000-000000000001',work='b0000000-0000-0000-0000-000000000002';
    const key='b0000000-0000-0000-0000-000000000003',key2='b0000000-0000-0000-0000-000000000004';
    try{
        const migrations=new MigrationRunner(db);
        await migrations.run();
        expect(await migrations.run()).toBe(0);
        const {privateKey,publicKey}=await generateKeyPair('EdDSA',{crv:'Ed25519'});
        const jwk=await exportJWK(publicKey);
        await db.execute('INSERT INTO human_users (grid_name,did,eth_address) VALUES (?,?,?)',[gridName,owner,owner]);
        await db.execute('INSERT INTO nous_sponsors VALUES (?,?,?,0)',[gridName,owner,brain]);
        await db.execute(`INSERT INTO nous_registrations (request_id,nous_type,registrant_did,nous_did,target_grid,status,filed_tick,brain_key_x)
            VALUES ('publisher-reg','A',?,?,?,'approved',0,?)`,[owner,brain,gridName,jwk.x]);
        await db.execute(`INSERT INTO civic_did_registry (grid_name,civic_did,existence_did,credential_json,issued_at_tick) VALUES (?,?,?,'{}',0)`,[gridName,sender,brain]);
        await db.execute(`INSERT INTO brain_tokens (grid_name,brain_did,public_key_jwk,issued_at,expires_at,operator_did) VALUES (?,?,?,1,4000000000,?)`,
            [gridName,brain,JSON.stringify(jwk),owner]);
        const charter=JSON.stringify({membership:'open',subgovernance:'founder_led',conduct_rules:'Respect members',exit_terms:'Free'});
        await db.execute('INSERT INTO communities (community_id,grid_name,founder_civic_did,name,purpose,charter_json,charter_hash,bios_paid,founded_tick) VALUES (?,?,?,?,?,?,?,0,0)',
            [community,gridName,sender,'Fixture','Fixture',charter,hash(charter)]);
        await db.execute("INSERT INTO community_members (grid_name,community_id,member_civic_did,role,status,joined_tick) VALUES (?,?,?,'founder','active',0)",
            [gridName,community,sender]);
        const card=JSON.stringify({grid:gridName,work_id:work,owner:sender,builder:sender,version:9,stage:'done',
            verified:{by:reviewer,tick:10,reason:'Checked'},result:{built_by:sender,verified_by:reviewer},notice:{goal_info:'Fixture'}});
        await db.execute("INSERT INTO works (grid_name,work_id,stage,owner_civic_did,builder_civic_did,version,card_json,card_hash,created_tick,updated_tick) VALUES (?,?,'done',?,?,9,?,?,0,10)",
            [gridName,work,sender,sender,card,hash(card)]);
        const cookie=await startSession({did:owner,grid_name:gridName});
        const jwt=await new SignJWT({sub:sender}).setIssuer(brain).setProtectedHeader({alg:'EdDSA'}).setIssuedAt().setExpirationTime('1h').sign(privateKey);
        const asOwner=(payload:object)=>app.inject({method:'POST',url:'/api/v1/portal/community-publisher',cookies:{[COOKIE_NAME]:cookie},payload});
        const asBrain=(payload:object)=>app.inject({method:'POST',url:'/api/v1/civic/community-publisher',headers:{authorization:'Bearer '+jwt},payload});
        const preview=await asOwner({action:'preview',sender,community_id:community,work_id:work,work_revision:9});
        expect(preview.statusCode,preview.body).toBe(200);
        const binding={sender,community_id:community,work_id:work,work_revision:9,send_key:key,content_hash:preview.json().content_hash,
            charter_hash:hash(charter),policy:PUBLICATION_POLICY,expiry_tick:500};
        expect((await asBrain({...binding,action:'publish',revision:1})).statusCode).toBe(403);
        expect((await asOwner({...binding,action:'approve',revision:0})).statusCode).toBe(200);
        const race=await Promise.all([asBrain({...binding,action:'publish',revision:1}),asBrain({...binding,action:'publish',revision:1})]);
        expect(race.map(r=>r.statusCode)).toEqual([200,200]);
        expect(race[0]!.json()).toEqual(race[1]!.json());
        expect(await db.query('SELECT post_id,body FROM civic_community_posts WHERE grid_name=? AND community_id=?',[gridName,community]))
            .toEqual([{post_id:race[0]!.json().post_id,body:preview.json().body}]);
        expect(audit.query({eventType:'community.posted'})).toHaveLength(1);
        expect((await asOwner({...binding,send_key:key2,action:'approve',revision:0})).statusCode).toBe(200);
        expect((await asBrain({...binding,send_key:key2,action:'publish',revision:1})).statusCode).toBe(409);
        expect((await asBrain({...binding,send_key:key2,action:'withdraw',revision:1,expiry_tick:501})).statusCode).toBe(409);
        const withdraw=await asBrain({...binding,send_key:key2,action:'withdraw',revision:1});
        expect(withdraw.statusCode,withdraw.body).toBe(200);
        expect(withdraw.json().consent).toMatchObject({state:'revoked',revision:2,send_key:key2});
        expect((await asBrain({...binding,send_key:key2,action:'withdraw',revision:1})).json()).toEqual(withdraw.json());
        expect((await asBrain({...binding,send_key:key2,action:'publish',revision:1})).statusCode).toBe(403);
        const published=await asBrain({...binding,action:'withdraw',revision:1});
        expect(published.statusCode,published.body).toBe(200);
        expect(published.json().receipt).toEqual(race[0]!.json());
        expect((await asBrain({action:'status',sender,send_key:key})).json()).toEqual(published.json());
        expect((await asBrain({...binding,action:'publish',revision:1})).json()).toEqual(race[0]!.json());
        expect(audit.query({eventType:'community.posted'})).toHaveLength(1);
    }finally{await app.close();await db.close();}
},120000);
