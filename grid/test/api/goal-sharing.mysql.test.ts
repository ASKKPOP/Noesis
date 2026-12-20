import {randomUUID} from 'node:crypto';
import { expect, it } from 'vitest';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { DatabaseConnection } from '../../src/db/connection.js';
import { MigrationRunner } from '../../src/db/migration-runner.js';
import { BrainTokenStore } from '../../src/db/stores/brain-token-store.js';
import { CivicDidStore } from '../../src/civic-registry/civic-did-store.js';
import { buildServer } from '../../src/api/server.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { SpatialMap } from '../../src/space/map.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { AuditChain } from '../../src/audit/chain.js';
import { ParcelRegistry } from '../../src/civic/parcel-registry.js';
import { foundingStructureOf } from '../../src/civic/founding-law.js';
import type { GridServices } from '../../src/api/server.js';

it.runIf(process.env.GOAL_SHARING_MYSQL_TEST === '1')('P-GOALSHARE-01/02/03 transactional private sharing through actual Grid routes', async () => {
    const db = DatabaseConnection.fromEnv();
    const gridName = 'genesis';
    const pool = db.getPool();
    const civicDidStore = new CivicDidStore(pool);
    const brainTokenStore = new BrainTokenStore({gridName,pool});
    const registry = new ParcelRegistry(gridName);
    const [parcel] = registry.seedZone({zoneId:'business',count:1,priceWei:900,ring:2});
    registry.upsert({...parcel!,structure:foundingStructureOf(parcel!.id)});
    const services = {
        clock: new WorldClock({tickRateMs:100_000}), space:new SpatialMap(), logos:new LogosEngine(),
        audit:new AuditChain(), gridName, pool, civicDidStore, brainTokenStore,
        parcels:{registry}, goalSharingEnabled:true, lifetimeTick:()=>100,
    } as unknown as GridServices;
    const app = buildServer(services);
    async function bearer(name: string) {
        const owner = 'did:noesis:human:sharing-' + name;
        const nous = 'did:noesis:nous:sharing-' + name;
        const civic = 'did:civic:noesis:sharing-' + name;
        const {privateKey,publicKey} = await generateKeyPair('EdDSA',{crv:'Ed25519'});
        const jwk = await exportJWK(publicKey);
        await db.execute('INSERT INTO human_users (grid_name,did,eth_address) VALUES (?,?,?)',[gridName,owner,owner]);
        await db.execute('INSERT INTO nous_sponsors VALUES (?,?,?,0)',[gridName,owner,nous]);
        await db.execute(`INSERT INTO nous_registrations (request_id,nous_type,registrant_did,nous_did,target_grid,status,filed_tick,brain_key_x)
            VALUES (?,'A',?,?,?,'approved',0,?)`,['sharing-'+name,owner,nous,gridName,jwk.x]);
        await db.execute(`INSERT INTO civic_did_registry (grid_name,civic_did,existence_did,credential_json,issued_at_tick)
            VALUES (?,?,?,'{}',0)`,[gridName,civic,nous]);
        await db.execute(`INSERT INTO brain_tokens (grid_name,brain_did,public_key_jwk,issued_at,expires_at,operator_did)
            VALUES (?,?,?,1,4000000000,?)`,[gridName,nous,JSON.stringify(jwk),owner]);
        const jwt = await new SignJWT({sub:civic}).setProtectedHeader({alg:'EdDSA'}).setIssuer(nous)
            .setIssuedAt().setExpirationTime('1h').sign(privateKey);
        return { civic, headers:{authorization:'Bearer '+jwt} };
    }
    try {
        const migrations=new MigrationRunner(db);
        await migrations.run();
        expect(await migrations.run()).toBe(0);
        const iris=await bearer('iris'), peer=await bearer('peer'), stranger=await bearer('stranger');
        const post=(who: typeof iris,path:string,payload:object)=> app.inject({method:'POST',url:path,headers:who.headers,payload});
        const cmd=(who: typeof iris,payload:{action:string;[key:string]:unknown})=>post(who,'/api/v1/civic/goal-sharing',['meeting_status','work_status','work_read','operation_status'].includes(payload.action)?payload:{sharing_version:1,operation_key:randomUUID(),command:payload});
        const enter=(who:typeof iris)=>post(who,'/api/v1/civic/room-visit',{action:'enter',room:'B-01-d1',action_key:'sharing-visit',share_avatar:true,avatar:2});
        expect((await enter(iris)).statusCode).toBe(200);
        expect((await enter(peer)).statusCode).toBe(200);
        const offered=await cmd(iris,{action:'meeting_offer',peer:peer.civic,version:0});
        expect(offered.statusCode,offered.body).toBe(200);
        const confirmation={action:'meeting_confirm',peer:iris.civic,version:1,id:offered.json().receipt.result.id};
        const confirmed=await Promise.all([cmd(peer,confirmation),cmd(peer,confirmation)]);
        expect(confirmed.map(r=>r.statusCode).sort(), confirmed.map(r => r.body).join(' | ')).toEqual([200,409]);
        const key=randomUUID();
        const withdrawal={sharing_version:1,operation_key:key,command:{action:'meeting_withdraw',peer:peer.civic,version:2}};
        const [withdrew, repeat] = await Promise.all([post(iris,'/api/v1/civic/goal-sharing',withdrawal),post(iris,'/api/v1/civic/goal-sharing',withdrawal)]);
        expect(withdrew.statusCode,withdrew.body).toBe(200);
        expect(repeat.statusCode,repeat.body).toBe(200);
        expect(repeat.json()).toEqual(withdrew.json());
        expect((await post(iris,'/api/v1/civic/goal-sharing',withdrawal)).json()).toEqual(withdrew.json());
        expect((await cmd(iris,{action:'operation_status',operation_key:key})).json()).toEqual(withdrew.json());
        const created=await post(iris,'/api/v1/works',{goal:'Review an observed route',for_whom:'The coworker',builder:peer.civic});
        expect(created.statusCode,created.body).toBe(201);
        const card=created.json().work;
        const base={work_id:card.work_id,card_version:card.version};
        const secret='private brief synthetic test';
        const brief={share_ref:'a0000000-0000-0000-0000-000000000002',goal_revision:1,milestone:secret,
            constraints:['follow route'],allowed_evidence:['receipt']};
        expect((await cmd(iris,{...base,action:'work_link',version:0,brief})).statusCode).toBe(200);
        expect((await cmd(peer,{...base,action:'work_read',version:1})).statusCode).toBe(403);
        expect((await cmd(iris,{...base,action:'work_invite',version:1,peer:peer.civic})).statusCode).toBe(200);
        expect((await cmd(peer,{...base,action:'work_accept',version:2})).statusCode).toBe(200);
        expect((await cmd(iris,{...base,action:'work_activate',version:3,peer:peer.civic})).statusCode).toBe(200);
        expect((await cmd(peer,{...base,action:'work_read',version:4})).json().brief.milestone).toBe(secret);
        expect((await cmd(stranger,{...base,action:'work_read',version:4})).statusCode).toBe(403);
        const publicCard=await app.inject({method:'GET',url:'/api/v1/works/'+card.work_id});
        expect(publicCard.statusCode).toBe(200);
        expect(publicCard.body).not.toContain(secret);
        const rows=await db.query<{card_json:string}>('SELECT card_json FROM works WHERE grid_name=? AND work_id=?',[gridName,card.work_id]);
        expect(rows[0]?.card_json).not.toContain(secret);
        expect((await cmd(iris,{...base,action:'work_remove',version:4,peer:peer.civic})).statusCode).toBe(200);
        expect((await cmd(peer,{...base,action:'work_read',version:5})).statusCode).toBe(403);
    } finally {
        await app.close();
        await db.close();
    }
},120000);
