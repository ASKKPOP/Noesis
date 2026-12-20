import { describe,it,expect } from 'vitest';
import Fastify from 'fastify';
import fc from 'fast-check';
import type {Pool} from 'mysql2/promise';
import type {GridServices} from '../../src/api/server.js';
import { SpatialMap } from '../../src/space/map.js';
import { NousRegistry } from '../../src/registry/registry.js';
import { ParcelRegistry } from '../../src/civic/parcel-registry.js';
import { NousRunner } from '../../src/integration/nous-runner.js';
import { EconomyManager } from '../../src/economy/config.js';
import { AuditChain } from '../../src/audit/chain.js';
import { movementRead,movementCommand,movementProjection,projectionHash,type MovementAction } from '../../src/economy/movement-comparison.js';
import { registerBrainWireRoutes } from '../../src/api/routes/brain-wire.js';
import { registerCivicParcelRoutes } from '../../src/api/routes/civic-parcels.js';
import type { IBrainBridge } from '../../src/integration/types.js';
const DID='did:civic:noesis:fixture',EXISTENCE='did:noesis:nous:fixture',OWNER='did:civic:noesis:owner';
const PARCEL='genesis:residential:0000';const MOVE='11111111-1111-4111-8111-111111111111',JOIN='22222222-2222-4222-8222-222222222222',LEAVE='33333333-3333-4333-8333-333333333333';
async function setup(){
    const audit=new AuditChain(),space=new SpatialMap(),registry=new NousRegistry(),parcels=new ParcelRegistry('genesis');
    space.addRegion({id:'agora',name:'Agora',description:'',regionType:'public',capacity:10,properties:{}});space.addRegion({id:'library',name:'Library',description:'',regionType:'public',capacity:10,properties:{}});space.addRegion({id:'restricted',name:'Restricted',description:'',regionType:'restricted',capacity:10,properties:{}});space.addConnection({fromRegion:'agora',toRegion:'library',travelCost:2,bidirectional:true});space.addConnection({fromRegion:'agora',toRegion:'restricted',travelCost:1,bidirectional:true});
    registry.spawn({did:EXISTENCE,name:'Fixture',publicKey:'fixture',region:'agora'},'genesis.local',0,100);space.placeNous(EXISTENCE,'agora');
    parcels.seedZone({zoneId:'residential',count:1,priceWei:1});const target=parcels.list()[0]!.id;expect(parcels.purchase(target,OWNER,10).ok).toBe(true);expect(parcels.build(target,OWNER,{name:'Private fixture',type:'home',visibility:'private'},1).ok).toBe(true);
    const bridge={connected:false} as IBrainBridge;
    const runner=new NousRunner({nousDid:EXISTENCE,nousName:'Fixture',bridge,space,registry,audit,economy:new EconomyManager({initialSupply:100,minTransfer:1,maxTransfer:1000})});
    let actor=DID,failComplete=false;const rows=new Map<string,string|null>();
    const query=async(sql:string,p:unknown[])=>{
        if(sql.includes('civic_did_registry'))return [[{existence_did:EXISTENCE,status:'active',frozen:0}],[]];
        if(sql.includes('FROM civic_dues'))return [[],[]];
        if(sql.startsWith('SELECT receipt_json')){const k=`${p[1]}|${p[2]}`;return [rows.has(k)?[{receipt_json:rows.get(k)}]:[],[]];}
        if(sql.startsWith('INSERT INTO movement_comparison_operations')){const k=`${p[1]}|${p[2]}`;if(rows.has(k))throw Object.assign(new Error('duplicate'),{code:'ER_DUP_ENTRY'});rows.set(k,null);return [{affectedRows:1},[]];}
        if(sql.startsWith('UPDATE movement_comparison_operations')){if(failComplete)throw new Error('fixture persistence failure');const k=`${p[2]}|${p[3]}`;if(rows.get(k)!==null)return [{affectedRows:0},[]];rows.set(k,String(p[0]));return [{affectedRows:1},[]];}
        throw new Error('unexpected query');
    };
    const pool={query,getConnection:async()=>({query,beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release:()=>{}})} as unknown as Pool;
    const services={audit,space,registry,parcels:{registry:parcels},gridName:'genesis',pool,currentTick:()=>10,lifetimeTick:()=>100,coordinator:{getRunnerByCivicDid:()=>runner}} as GridServices;
    const app=Fastify();app.addHook('onRequest',async req=>{req.didContext={did:actor,tier:'civic_member'};});app.get('/api/v1/grid/regions',async(req,reply)=>movementRead(req,reply,services,req.query as Record<string,unknown>));registerBrainWireRoutes(app,services);registerCivicParcelRoutes(app,services);await app.ready();
    const scope=async(action:MovementAction,t:string)=>app.inject(`/api/v1/grid/regions?movement_cas=1&action=${action}&target=${encodeURIComponent(t)}`);
    const post=async(action:MovementAction,t:string,key:string,hash:string)=>app.inject({method:'POST',url:action==='act_move'?'/api/v1/brain/actions':`/api/v1/civic/parcels/${t}/${action==='parcel_join'?'join':'leave'}`,payload:{movement_cas_version:1,operation_key:key,action,target:t,expected_projection_sha256:hash}});
    return {app,audit,space,registry,parcels,target,scope,post,setActor:(d:string)=>actor=d,fail:()=>failComplete=true,services};
}
describe('P-MOVGRID-01/02 real move and parcel receipts',()=>{
    it('actual move and join/leave each update own state and exactly acknowledge audit evidence',async()=>{
        const f=await setup();try{
            const m=await f.scope('act_move','library');expect(m.json().projection).toMatchObject({eligible:true,travel_cost_ticks:2,travel_budget_ticks:2,cost_wei:'0',origin_region:'agora'});
            expect((await f.scope('act_move','restricted')).statusCode).toBe(404);
            f.registry.setVisibility(EXISTENCE,true);expect((await f.post('act_move','library',MOVE,m.json().projection_sha256)).statusCode).toBe(409);f.registry.setVisibility(EXISTENCE,false);
            const moved=await f.post('act_move','library',MOVE,m.json().projection_sha256);expect(moved.statusCode).toBe(201);expect(f.space.getPosition(EXISTENCE)?.regionId).toBe('library');expect(moved.json().receipt.audit_event_hash).toBe(f.audit.query({eventType:'nous.moved'})[0]!.eventHash);
            expect((await f.post('act_move','library',MOVE,m.json().projection_sha256)).statusCode).toBe(409);
            const denied=await f.scope('parcel_join',f.target);expect(denied.json().projection.eligible).toBe(false);
            expect(f.parcels.setEntryPolicy(f.target,OWNER,{policy:'allowlist',allowlist:[DID]}).ok).toBe(true);
            const approved=await f.scope('parcel_join',f.target);expect(approved.json().projection.permission).toBe('allowlist');expect(approved.json().projection.eligible).toBe(true);
            const joined=await f.post('parcel_join',f.target,JOIN,approved.json().projection_sha256);expect(joined.statusCode).toBe(201);expect(f.parcels.occupants(f.target)).toContain(DID);
            const leave=await f.scope('parcel_leave',f.target);expect(leave.json().projection.present).toBe(true);const left=await f.post('parcel_leave',f.target,LEAVE,leave.json().projection_sha256);expect(left.statusCode).toBe(201);expect(f.parcels.occupants(f.target)).not.toContain(DID);
            for(const key of [MOVE,JOIN,LEAVE]){const r=await f.app.inject(`/api/v1/grid/regions?movement_cas=1&receipt_operation_key=${key}`);expect(r.statusCode).toBe(200);expect(r.json().receipt.operation_key).toBe(key);}
            f.setActor('did:civic:noesis:other');expect((await f.app.inject(`/api/v1/grid/regions?movement_cas=1&receipt_operation_key=${JOIN}`)).statusCode).toBe(404);
        }finally{await f.app.close();}
    });
    it('actual effect followed by failed receipt commit leaves durable pending, never a second move',async()=>{
        const f=await setup();try{const m=await f.scope('act_move','library');f.fail();expect((await f.post('act_move','library',MOVE,m.json().projection_sha256)).statusCode).toBe(500);expect(f.space.getPosition(EXISTENCE)?.regionId).toBe('library');expect((await f.app.inject(`/api/v1/grid/regions?movement_cas=1&receipt_operation_key=${MOVE}`)).json()).toEqual({error:'movement_receipt_pending'});expect((await f.post('act_move','library',MOVE,m.json().projection_sha256)).statusCode).toBe(409);expect(f.audit.query({eventType:'nous.moved'})).toHaveLength(1);}finally{await f.app.close();}
    });
    it('P-MOVGRID-01 generated exact route/consent shape and P-MOVGRID-02 immutable operation key',()=>{
        const seed=Number(process.env.PBT_SEED??1729),numRuns=Number(process.env.PBT_RUNS??1000);console.log(`[P-MOVGRID-01/02] seed=${seed} runs=${numRuns}`);
        fc.assert(fc.property(fc.constantFrom('act_move','parcel_join','parcel_leave'),fc.boolean(),fc.boolean(),fc.boolean(),(action,target,key,hash)=>{
            const t=action==='act_move'?'agora':PARCEL;expect(movementCommand({movement_cas_version:1,operation_key:key?MOVE:'bad',action,target:target?t:'private?/text',expected_projection_sha256:hash?'a'.repeat(64):'bad'})!==null).toBe(target&&key&&hash);
        }),{seed,numRuns});
    });
});
