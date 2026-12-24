/** P-MOVGRID-01/02. Current own route/entry projection and prospective exact movement receipt. */
import { createHash } from 'node:crypto';
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { FastifyRequest,FastifyReply } from 'fastify';
import type { GridServices } from '../api/server.js';
import type { AuditEntry } from '../audit/types.js';
import { appendZoningStructureJoined } from '../audit/append-zoning-structure-joined.js';
import { appendZoningStructureLeft } from '../audit/append-zoning-structure-left.js';
import { mayEnter } from '../civic/parcel-registry.js';
import { CIVIC_DID_RE, CIVIC_HUMAN_DID_PREFIX_RE, NOUS_ACTOR_DID_RE } from '../util/id-patterns.js';
import { lifetimeTickFn } from '../util/lifetime-tick.js';
import { CivicDueStore } from './civic-due-store.js';
import { operationKey } from './physics-comparison.js';
export type MovementAction = 'act_move' | 'parcel_join' | 'parcel_leave';
const ACTIONS:readonly MovementAction[]=['act_move','parcel_join','parcel_leave'];
const sha=(s:string)=>createHash('sha256').update(s).digest('hex');
const isSha=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const regionId=(v:unknown):v is string=>typeof v==='string'&&/^[a-z0-9_-]{1,128}$/.test(v);
const parcelId=(v:unknown):v is string=>typeof v==='string'&&/^[a-z0-9_-]+:[a-z0-9_]+:\d{4}$/.test(v);
export const actionValid=(v:unknown):v is MovementAction=>ACTIONS.includes(v as MovementAction);
export const targetValid=(a:MovementAction,v:unknown):v is string=>a==='act_move'?regionId(v):parcelId(v);
const exactNumber=(v:number)=>{const b=Buffer.alloc(8);b.writeDoubleBE(v===0?0:v);return b.toString('hex');};
export interface MovementProjection {
    action:MovementAction;target:string;origin_region:string|null;hidden:boolean;eligible:boolean;
    permission:'public_region'|'owner'|'open'|'allowlist'|'present'|'none';structure_visibility:'open'|'private'|null;
    present:boolean;travel_cost_ticks:number;travel_budget_ticks:number;cost_wei:'0';
}
export function projectionHash(p:MovementProjection):string {return sha(JSON.stringify([p.action,p.target,p.origin_region,p.hidden,p.eligible,p.permission,p.structure_visibility,p.present,exactNumber(p.travel_cost_ticks),p.travel_budget_ticks,p.cost_wei]));}
interface Role{existence:string;frozen:boolean}
async function role(db:Pool|PoolConnection,grid:string,did:string,lock:boolean):Promise<Role|null>{
    if(!CIVIC_DID_RE.test(did)||CIVIC_HUMAN_DID_PREFIX_RE.test(did))return null;
    const [rows]=await db.query<RowDataPacket[]>(`SELECT existence_did,status,frozen FROM civic_did_registry WHERE grid_name=BINARY ? AND civic_did=BINARY ?${lock?' FOR UPDATE':''}`,[grid,did]);
    const r=rows[0];if(!r||r.status!=='active'||typeof r.existence_did!=='string'||!NOUS_ACTOR_DID_RE.test(r.existence_did)||![0,1,'0','1'].includes(r.frozen))return null;
    return {existence:r.existence_did,frozen:Number(r.frozen)===1};
}
export function movementProjection(services:GridServices,did:string,identity:Role,standing:boolean,action:MovementAction,target:string):MovementProjection|null {
    return checkMovement(services,did,identity,standing,action,target)?.projection ?? null;
}
function checkMovement(services:GridServices,did:string,identity:Role,standing:boolean,action:MovementAction,target:string):{projection:MovementProjection;capacityBlocked:boolean}|null {
    if(!targetValid(action,target))return null;
    const nous=services.registry?.get(identity.existence);
    if(!nous||nous.status!=='active')return null;
    const eligibleRole=!identity.frozen&&standing&&!nous.quarantineFlag;
    const base={action,target,hidden:nous.hiddenFlag===true,cost_wei:'0' as const};
    if(action==='act_move'){
        const from=services.space.getPosition(identity.existence),dest=services.space.getRegion(target),source=from&&services.space.getRegion(from.regionId);
        const runner=services.coordinator?.getRunnerByCivicDid(did);
        if(!from||!source||!dest||source.regionType!=='public'||dest.regionType!=='public'||!regionId(from.regionId)||nous.region!==from.regionId||runner?.nousDid!==identity.existence||!runner.executeComparisonMove)return null;
        const cost=services.space.getTravelCost(from.regionId,target);
        if(cost===null||!Number.isFinite(cost)||cost<0||cost>Number.MAX_SAFE_INTEGER||!Number.isSafeInteger(dest.capacity)||dest.capacity<=0)return null;
        const authorized=eligibleRole&&from.regionId!==target;
        const capacityBlocked=authorized&&services.space.getNousInRegion(target).length>=dest.capacity;
        const projection:MovementProjection={...base,origin_region:from.regionId,eligible:authorized&&!capacityBlocked,permission:'public_region',structure_visibility:null,present:false,travel_cost_ticks:cost,travel_budget_ticks:Math.ceil(cost)};
        return {projection,capacityBlocked};
    }
    const registry=services.parcels?.registry,parcel=registry?.get(target);if(!registry||!parcel)return null;
    const present=registry.occupants(target).includes(did),visibility=parcel.structure?.visibility??null;
    let permission:MovementProjection['permission']='none';
    if(action==='parcel_leave')permission=present?'present':'none';
    else if(mayEnter(parcel,did)&&!(parcel.condition==='derelict'&&parcel.ownerDid!==did))permission=parcel.ownerDid===did?'owner':visibility==='open'?'open':'allowlist';
    // Join never creates a duplicate occupant. Leave is allowed for a recorded occupant even if current entry consent changed.
    const eligible=eligibleRole&&(action==='parcel_join'?!present&&permission!=='none':present);
    return {projection:{...base,origin_region:null,eligible,permission,structure_visibility:visibility,present,travel_cost_ticks:0,travel_budget_ticks:0},capacityBlocked:false};
}
export interface MovementCommand{movement_cas_version:1;operation_key:string;action:MovementAction;target:string;expected_projection_sha256:string}
export function movementCommand(v:unknown):MovementCommand|null{
    if(!v||typeof v!=='object'||Array.isArray(v))return null;
    const r=v as Record<string,unknown>;
    if(Object.keys(r).sort().join(',')!=='action,expected_projection_sha256,movement_cas_version,operation_key,target'||r.movement_cas_version!==1||!operationKey(r.operation_key)||!actionValid(r.action)||!targetValid(r.action,r.target)||!isSha(r.expected_projection_sha256))return null;
    return {movement_cas_version:1,operation_key:r.operation_key,action:r.action,target:r.target,expected_projection_sha256:r.expected_projection_sha256};
}
interface MovementAttempt{movement_cas_version:1;grid_name:string;civic_did:string;operation_key:string;action:MovementAction;target:string;projection_sha256:string;executed_lifetime_tick:number;travel_budget_ticks:number;cost_wei:'0'}
export type MovementReceipt = MovementAttempt & (
    | {status:'completed';audit_event_hash:string}
    | {action:'act_move';status:'failed';failure_reason:'destination_full'}
);
function effect(services:GridServices,did:string,identity:Role,p:MovementProjection,auditTick:number):AuditEntry|null{
    if(p.action==='act_move'){
        const runner=services.coordinator?.getRunnerByCivicDid(did);
        if(runner?.nousDid!==identity.existence||!runner.executeComparisonMove)return null;
        const entry=runner.executeComparisonMove(p.target,auditTick);
        if(!entry||entry.eventType!=='nous.moved'||entry.actorDid!==identity.existence||entry.payload.fromRegion!==p.origin_region||entry.payload.toRegion!==p.target||entry.payload.travelCost!==p.travel_cost_ticks||services.space.getPosition(identity.existence)?.regionId!==p.target)return null;
        return entry;
    }
    const registry=services.parcels?.registry;if(!registry)return null;
    const joining=p.action==='parcel_join';
    const changed=joining?registry.join(p.target,did):registry.leave(p.target,did);
    if(!changed.ok||registry.occupants(p.target).includes(did)!==joining)return null;
    const payload={parcel_id:p.target,tick:auditTick,visitor_civic_did_hash:sha(did)};
    return joining?appendZoningStructureJoined(services.audit,payload):appendZoningStructureLeft(services.audit,payload);
}
export class MovementComparisonStore {
    constructor(private readonly pool:Pool,private readonly services:GridServices){}
    private async precheck(did:string,action:MovementAction,target:string){
        const identity=await role(this.pool,this.services.gridName,did,false);if(!identity)return null;
        const projection=movementProjection(this.services,did,identity,(await new CivicDueStore(this.pool).standing(this.services.gridName,did))==='met',action,target);
        return projection && {projection,existence:identity.existence};
    }
    async scope(did:string,action:MovementAction,target:string){
        return (await this.precheck(did,action,target))?.projection ?? null;
    }
    async receipt(did:string,key:string):Promise<MovementReceipt|'pending'|null>{
        if(!operationKey(key)||!await role(this.pool,this.services.gridName,did,false))return null;
        const [rows]=await this.pool.query<RowDataPacket[]>('SELECT receipt_json FROM movement_comparison_operations WHERE grid_name=BINARY ? AND civic_did=BINARY ? AND operation_key=BINARY ?',[this.services.gridName,did,key]);
        return rows[0]?(rows[0].receipt_json===null?'pending':JSON.parse(rows[0].receipt_json)):null;
    }
    async perform(did:string,cmd:MovementCommand):Promise<MovementReceipt|null>{
        if(!movementCommand(cmd))return null;
        const before=await this.precheck(did,cmd.action,cmd.target);
        if(!before?.projection.eligible||projectionHash(before.projection)!==cmd.expected_projection_sha256)return null;
        const tick=lifetimeTickFn(this.services);if(!tick)return null;
        const grid=this.services.gridName;
        // World occupancy/position is memory-backed. Durable reservation first: a crash between
        // the effect and receipt never permits a second execution or asserts a success.
        try{await this.pool.query('INSERT INTO movement_comparison_operations (grid_name,civic_did,operation_key,receipt_json) VALUES (?,?,?,NULL)',[grid,did,cmd.operation_key]);}catch(err){if((err as {code?:string}).code==='ER_DUP_ENTRY')return null;throw err;}
        const conn=await this.pool.getConnection();
        try{
            await conn.beginTransaction();
            const identity=await role(conn,grid,did,true);
            const standing=(await new CivicDueStore(this.pool).standing(grid,did,conn))==='met';
            const checked=identity&&checkMovement(this.services,did,identity,standing,cmd.action,cmd.target);
            const now=tick(),auditTick=this.services.currentTick?.()??this.services.clock.state.tick;
            if(!identity||identity.existence!==before.existence||!checked||!Number.isSafeInteger(now)||now<0||!Number.isSafeInteger(auditTick)||auditTick<0){await conn.rollback();return null;}
            const {projection:actual,capacityBlocked}=checked;
            // P-HFAIL-01. Only a newly full destination may differ from the admitted scope.
            if((!actual.eligible&&!capacityBlocked)||projectionHash({...actual,eligible:true})!==cmd.expected_projection_sha256){await conn.rollback();return null;}
            const attempt:MovementAttempt={movement_cas_version:1,grid_name:grid,civic_did:did,operation_key:cmd.operation_key,action:cmd.action,target:cmd.target,projection_sha256:cmd.expected_projection_sha256,executed_lifetime_tick:now,travel_budget_ticks:actual.travel_budget_ticks,cost_wei:'0'};
            let receipt:MovementReceipt;
            if(capacityBlocked){
                receipt={...attempt,action:'act_move',status:'failed',failure_reason:'destination_full'};
            }else{
                const event=effect(this.services,did,identity,actual,auditTick);
                if(!event||!isSha(event.eventHash)){await conn.rollback();return null;}
                receipt={...attempt,status:'completed',audit_event_hash:event.eventHash};
            }
            const [result]=await conn.query<ResultSetHeader>('UPDATE movement_comparison_operations SET receipt_json=? WHERE grid_name=BINARY ? AND civic_did=BINARY ? AND operation_key=BINARY ? AND receipt_json IS NULL',[JSON.stringify(receipt),grid,did,cmd.operation_key]);
            if(result.affectedRows!==1)throw new Error('movement receipt reservation missing');
            await conn.commit();return receipt;
        }catch(err){try{await conn.rollback();}catch{/* preserve first error */}throw err;}finally{conn.release();}
    }
}
export async function movementRead(req:FastifyRequest,reply:FastifyReply,services:GridServices,query:{movement_cas?:unknown;action?:unknown;target?:unknown;receipt_operation_key?:unknown}){
    const did=req.didContext?.did;if(!did||req.didContext?.tier!=='civic_member')return reply.code(401).send({error:'civic_did_required'});
    if(query.movement_cas!=='1')return reply.code(400).send({error:'invalid_movement_version'});
    const tick=lifetimeTickFn(services);if(!tick||!services.pool)return reply.code(503).send({error:'movement_unavailable'});
    const store=new MovementComparisonStore(services.pool,services);reply.header('cache-control','private, no-store');
    if(query.receipt_operation_key!==undefined){
        if(!operationKey(query.receipt_operation_key)||query.action!==undefined||query.target!==undefined)return reply.code(400).send({error:'invalid_movement_query'});
        const receipt=await store.receipt(did,query.receipt_operation_key);
        return receipt==='pending'?reply.code(409).send({error:'movement_receipt_pending'}):receipt?reply.send({receipt}):reply.code(404).send({error:'movement_receipt_not_found'});
    }
    if(!actionValid(query.action)||!targetValid(query.action,query.target))return reply.code(400).send({error:'invalid_movement_query'});
    const projection=await store.scope(did,query.action,query.target),now=tick(),clockTick=services.currentTick?.()??services.clock.state.tick;
    if(!projection)return reply.code(404).send({error:'movement_projection_unavailable'});
    if(!Number.isSafeInteger(now)||now<0||!Number.isSafeInteger(clockTick)||clockTick<0||clockTick>now)return reply.code(503).send({error:'movement_unavailable'});
    return reply.send({movement_cas_version:1,grid_name:services.gridName,civic_did:did,lifetime_tick:now,clock_tick:clockTick,projection,projection_sha256:projectionHash(projection)});
}
export async function movementWrite(req:FastifyRequest,reply:FastifyReply,services:GridServices,action:MovementAction,target?:string){
    const did=req.didContext?.did;if(!did||req.didContext?.tier!=='civic_member')return reply.code(401).send({error:'civic_did_required'});
    const cmd=movementCommand(req.body);if(!cmd||cmd.action!==action||(target!==undefined&&cmd.target!==target))return reply.code(400).send({error:'invalid_movement_command'});
    if(!services.pool||(services.stage0ProtectedActivation&&!await services.stage0ProtectedActivation()))return reply.code(503).send({error:'movement_unavailable'});reply.header('cache-control','private, no-store');
    const receipt=await new MovementComparisonStore(services.pool,services).perform(did,cmd);
    return receipt?reply.code(201).send({receipt}):reply.code(409).send({error:'movement_conflict'});
}
