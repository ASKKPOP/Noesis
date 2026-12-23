/** P-GRIDPHYS-01/02: an exact scoped public physics check may produce one immutable own receipt. */
import { createHash } from 'node:crypto';
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import { checkObjectPhysics, PHYSICS_SPEC_KEYS, type ObjectPhysicsSpec } from './object-physics.js';
import { GRID_ENVIRONMENTS, type GridEnvironment } from '../registry/grid-environments.js';
import { CIVIC_DID_RE, CIVIC_HUMAN_DID_PREFIX_RE, NOUS_ACTOR_DID_RE } from '../util/id-patterns.js';
import { CivicDueStore } from './civic-due-store.js';

export const SPEC_KEYS = PHYSICS_SPEC_KEYS;
const ENV_KEYS = ['gravity_ms2','solar_constant_wm2','orbital_ref_radius_km','light_delay_ms','min_stable_altitude_km'] as const;
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const number = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && Math.abs(x)<=Number.MAX_SAFE_INTEGER;
export const operationKey = (x: unknown): x is string => typeof x==='string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const sha = (x: unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
function bytes(values: readonly number[]): Buffer {
    const result=Buffer.alloc(values.length*8);
    values.forEach((v,i)=>result.writeDoubleBE(v===0?0:v,i*8));
    return result;
}
export function validSpec(v:unknown):v is Required<ObjectPhysicsSpec> {
    if(!v||typeof v!=='object'||Array.isArray(v))return false;
    const r=v as Record<string,unknown>;
    return Object.keys(r).length===SPEC_KEYS.length&&SPEC_KEYS.every(k=>Object.hasOwn(r,k)&&number(r[k]));
}
export function specHash(v:Required<ObjectPhysicsSpec>):string{return hash(bytes(SPEC_KEYS.map(k=>v[k])));}
export function environmentHash(v:GridEnvironment):string{return hash(Buffer.concat([Buffer.from(v.name+'\0','utf8'),bytes(ENV_KEYS.map(k=>v[k]))]));}
export type PhysicsCommand={comparison_cas_version:1;operation_key:string;env:string;expected_environment_sha256:string;expected_spec_sha256:string;spec:Required<ObjectPhysicsSpec>};
export function command(v:unknown):PhysicsCommand|null {
    if(!v||typeof v!=='object'||Array.isArray(v))return null;
    const r=v as Record<string,unknown>;
    if(Object.keys(r).sort().join(',')!=='comparison_cas_version,env,expected_environment_sha256,expected_spec_sha256,operation_key,spec'||r.comparison_cas_version!==1||!operationKey(r.operation_key)||typeof r.env!=='string'||!Object.hasOwn(GRID_ENVIRONMENTS,r.env)||!sha(r.expected_environment_sha256)||!sha(r.expected_spec_sha256)||!validSpec(r.spec))return null;
    return r as PhysicsCommand;
}
export function environmentCards(){return Object.values(GRID_ENVIRONMENTS).map(environment=>({environment,environment_sha256:environmentHash(environment)}));}
async function registered(db:Pool|PoolConnection,grid:string,did:string,lock:boolean):Promise<{frozen:boolean}|null>{
    if(!CIVIC_DID_RE.test(did)||CIVIC_HUMAN_DID_PREFIX_RE.test(did))return null;
    const [rows]=await db.query<RowDataPacket[]>(`SELECT existence_did,status,frozen FROM civic_did_registry WHERE grid_name=BINARY ? AND civic_did=BINARY ?${lock?' FOR UPDATE':''}`,[grid,did]);
    const row=rows[0];
    if(!row||row.status!=='active'||typeof row.existence_did!=='string'||!NOUS_ACTOR_DID_RE.test(row.existence_did)||![0,1,'0','1'].includes(row.frozen))return null;
    return {frozen:Number(row.frozen)===1};
}
export type PhysicsReceipt={comparison_cas_version:1;grid_name:string;civic_did:string;operation_key:string;environment_sha256:string;spec_sha256:string;env:string;checked_lifetime_tick:number;ok:boolean;violations:string[]};
export class PhysicsComparisonStore {
    constructor(private readonly pool:Pool){}
    async scope(grid:string,did:string){
        const role=await registered(this.pool,grid,did,false);if(!role)return null;
        const eligible=!role.frozen&&(await new CivicDueStore(this.pool).standing(grid,did))==='met';
        return {eligible,environments:environmentCards()};
    }
    async receipt(grid:string,did:string,key:string):Promise<PhysicsReceipt|null>{
        if(!operationKey(key)||!await registered(this.pool,grid,did,false))return null;
        const [rows]=await this.pool.query<RowDataPacket[]>('SELECT receipt_json FROM physics_comparison_receipts WHERE grid_name=BINARY ? AND civic_did=BINARY ? AND operation_key=BINARY ?',[grid,did,key]);
        return rows[0]?JSON.parse(rows[0].receipt_json):null;
    }
    async perform(grid:string,did:string,cmd:PhysicsCommand,tick:()=>number):Promise<PhysicsReceipt|null>{
        if(!command(cmd))return null;
        const conn=await this.pool.getConnection();
        try {
            await conn.beginTransaction();
            const role=await registered(conn,grid,did,true);
            const env=GRID_ENVIRONMENTS[cmd.env];
            if(!role||role.frozen||!env||environmentHash(env)!==cmd.expected_environment_sha256||specHash(cmd.spec)!==cmd.expected_spec_sha256||await new CivicDueStore(this.pool).standing(grid,did,conn)!=='met'){await conn.rollback();return null;}
            const [prior] = await conn.query<RowDataPacket[]>('SELECT receipt_json FROM physics_comparison_receipts WHERE grid_name=BINARY ? AND civic_did=BINARY ? AND operation_key=BINARY ? FOR UPDATE',[grid,did,cmd.operation_key]);
            if (prior.length !== 0) { await conn.rollback(); return null; }
            const now=tick();if(!Number.isSafeInteger(now)||now<0){await conn.rollback();return null;}
            const result=checkObjectPhysics(cmd.spec,env);
            const receipt:PhysicsReceipt={comparison_cas_version:1,grid_name:grid,civic_did:did,operation_key:cmd.operation_key,environment_sha256:cmd.expected_environment_sha256,spec_sha256:cmd.expected_spec_sha256,env:result.env,checked_lifetime_tick:now,ok:result.ok,violations:result.violations};
            await conn.query('INSERT INTO physics_comparison_receipts (grid_name,civic_did,operation_key,receipt_json) VALUES (?,?,?,?)',[grid,did,cmd.operation_key,JSON.stringify(receipt)]);
            await conn.commit();return receipt;
        }catch(err){try{await conn.rollback();}catch{/* retain original error */}if((err as {code?:string}).code==='ER_DUP_ENTRY')return null;throw err;}
        finally{conn.release();}
    }
}
