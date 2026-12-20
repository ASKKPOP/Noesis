import { describe,it,expect } from 'vitest';
import Fastify from 'fastify';
import fc from 'fast-check';
import type {Pool} from 'mysql2/promise';
import type {GridServices} from '../../src/api/server.js';
import { registerPhysicsRoutes } from '../../src/api/routes/physics.js';
import { command,environmentHash,specHash,validSpec } from '../../src/economy/physics-comparison.js';
import { GRID_ENVIRONMENTS } from '../../src/registry/grid-environments.js';
const DID='did:civic:noesis:fixture';const KEY='11111111-1111-4111-8111-111111111111';
const spec={mass_kg:1000,massIn_kg:1000,massOut_kg:900,energyIn_J:5000,energyOut_J:4000,load_N:100,yield_N:300,dissipated_W:50,radiated_W:80,generation_W:200,consumption_W:150,altitude_km:420};
const body={comparison_cas_version:1,operation_key:KEY,env:'Earth-orbit',expected_environment_sha256:environmentHash(GRID_ENVIRONMENTS['Earth-orbit']!),expected_spec_sha256:specHash(spec),spec};
describe('P-GRIDPHYS-01/02 scoped real physics evidence',()=>{
    it('authenticated exact projection, actual pass/failure, immutable own receipt and no duplicate operation',async()=>{
        let actor=DID,frozen=false,denied=false;const receipts=new Map<string,string>();
        const query=async(sql:string,p:unknown[])=>{
            if(sql.includes('civic_did_registry'))return [[{existence_did:'did:noesis:nous:fixture',status:'active',frozen:frozen?1:0}],[]];
            if(sql.includes('FROM civic_dues'))return [denied?[{status:'delinquent',open_due:1}]:[],[]];
            if(sql.startsWith('SELECT receipt_json'))return [receipts.has(`${p[1]}|${p[2]}`)?[{receipt_json:receipts.get(`${p[1]}|${p[2]}`)}]:[],[]];
            if(sql.startsWith('INSERT INTO physics_comparison_receipts')){const k=`${p[1]}|${p[2]}`;if(receipts.has(k))throw Object.assign(new Error('duplicate'),{code:'ER_DUP_ENTRY'});receipts.set(k,String(p[3]));return [{affectedRows:1},[]];}
            throw new Error('unexpected statement');
        };
        const pool={query,getConnection:async()=>({query,beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release:()=>{}})} as unknown as Pool;
        const app=Fastify();app.addHook('onRequest',async req=>{req.didContext={did:actor,tier:'civic_member'}});registerPhysicsRoutes(app,{pool,gridName:'genesis',lifetimeTick:()=>100} as GridServices);
        try{
            const view=await app.inject('/api/v1/physics/environments?comparison_cas=1');expect(view.statusCode).toBe(200);expect(view.json()).toMatchObject({civic_did:DID,lifetime_tick:100,eligible:true,count:3});
            const post=(v:unknown)=>app.inject({method:'POST',url:'/api/v1/physics/check',payload:v as Record<string,unknown>});
            expect((await post({...body,expected_spec_sha256:'a'.repeat(64)})).statusCode).toBe(409);
            const good=await post(body);expect(good.statusCode).toBe(201);expect(good.json().receipt).toMatchObject({ok:true,violations:[],civic_did:DID,operation_key:KEY});expect((await post(body)).statusCode).toBe(409);
            expect((await app.inject(`/api/v1/physics/environments?comparison_cas=1&receipt_operation_key=${KEY}`)).json()).toEqual(good.json());
            actor='did:civic:noesis:other';expect((await app.inject(`/api/v1/physics/environments?comparison_cas=1&receipt_operation_key=${KEY}`)).statusCode).toBe(404);actor=DID;
            const bad={...spec,load_N:500};const broken={...body,operation_key:'22222222-2222-4222-8222-222222222222',spec:bad,expected_spec_sha256:specHash(bad)};expect((await post(broken)).json().receipt).toMatchObject({ok:false,violations:['structural']});
            frozen=true;expect((await app.inject('/api/v1/physics/environments?comparison_cas=1')).json().eligible).toBe(false);expect((await post({...body,operation_key:'33333333-3333-4333-8333-333333333333'})).statusCode).toBe(409);
            frozen=false;denied=true;expect((await app.inject('/api/v1/physics/environments?comparison_cas=1')).json().eligible).toBe(false);
        }finally{await app.close();}
    });
    it('P-GRIDPHYS-01 generated numeric exactness and P-GRIDPHYS-02 operation shape',()=>{
        const seed=Number(process.env.PBT_SEED??1729),numRuns=Number(process.env.PBT_RUNS??1000);console.log(`[P-GRIDPHYS-01/02] seed=${seed} runs=${numRuns}`);
        fc.assert(fc.property(fc.integer({min:0,max:100000}),fc.boolean(),fc.boolean(),(n,valid,key)=>{const s={...spec,mass_kg:valid?n:'private'};expect(validSpec(s)).toBe(valid);expect(command({...body,operation_key:key?KEY:'bad',spec:s})!==null).toBe(valid&&key);}),{seed,numRuns});
    });
});
