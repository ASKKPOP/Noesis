import {createHash} from 'node:crypto';
import type {PoolConnection,RowDataPacket} from 'mysql2/promise';
import type {GridServices} from '../api/server.js';
import {lockActiveNous} from '../civic-presence/room-visit.js';
import {parseSharingCommand,validId,type SharingCommand,type MeetingCommand,type WorkCommand} from './logic.js';
import {encounterCommand,lockSharingReceiptParticipants,workCommand} from './mysql-store.js';

type Request = {kind:'read';command:SharingCommand} | {kind:'status';key:string} | {kind:'mutation';key:string;command:SharingCommand};
type Outcome = {ok:true;value:unknown} | {ok:false;status:400|403|404|409|503;error:string};
function object(v:unknown):Record<string,unknown>|null{return v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null;}
function keys(v:Record<string,unknown>,expected:string[]){return Object.keys(v).length===expected.length&&expected.every(k=>Object.hasOwn(v,k));}
function readOnly(c:SharingCommand){return c.action==='meeting_status'||c.action==='work_status'||c.action==='work_read';}

export function parseSharingRequest(input:unknown):Request|null{
    const value=object(input);
    if(!value)return null;
    if(value.action==='operation_status'&&keys(value,['action','operation_key'])&&validId(value.operation_key))
        return {kind:'status',key:value.operation_key};
    if(keys(value,['sharing_version','operation_key','command'])&&value.sharing_version===1&&validId(value.operation_key)){
        const command=parseSharingCommand(value.command);
        return command&&!readOnly(command)?{kind:'mutation',key:value.operation_key,command}:null;
    }
    const command=parseSharingCommand(value);
    return command&&readOnly(command)?{kind:'read',command}:null;
}

const digest=(command:SharingCommand)=>createHash('sha256').update(JSON.stringify(command)).digest('hex');
const conflict=():Outcome=>({ok:false,status:409,error:'sharing_conflict'});
const receipt=(key:string,result:unknown)=>({receipt:{operation_key:key,status:'applied',result}});

export async function sharingRequest(conn:PoolConnection,services:GridServices,caller:string,request:Request):Promise<Outcome>{
    const run=(command:SharingCommand)=>command.action.startsWith('meeting_')
        ? encounterCommand(conn,services,caller,command as MeetingCommand)
        : workCommand(conn,services,caller,command as WorkCommand);
    if(request.kind==='read')return run(request.command);
    const grid=services.gridName;
    // Lock the same civic participants as the mutation before acquiring the receipt index lock.
    // Existing receipts remain private even when the original peer or Work role is no longer active.
    const active = request.kind === 'mutation'
        ? await lockSharingReceiptParticipants(conn, services, caller, request.command)
        : await lockActiveNous(conn, grid, caller);
    if (!active) return {ok:false,status:403,error:'access_denied'};
    const [rows]=await conn.execute<RowDataPacket[]>(
        'SELECT command_hash,result_json FROM goal_sharing_receipts WHERE grid_name=BINARY ? AND civic_did=BINARY ? AND operation_key=BINARY ? FOR UPDATE',
        [grid,caller,request.key]);
    const held=rows[0];
    if(held){
        if(request.kind==='mutation'&&held.command_hash!==digest(request.command))return conflict();
        return {ok:true,value:receipt(request.key,JSON.parse(held.result_json))};
    }
    if(request.kind==='status')return {ok:false,status:404,error:'unknown_receipt'};
    const applied=await run(request.command);
    if(!applied.ok)return applied;
    await conn.execute('INSERT INTO goal_sharing_receipts (grid_name,civic_did,operation_key,command_hash,result_json) VALUES (?,?,?,?,?)',
        [grid,caller,request.key,digest(request.command),JSON.stringify(applied.value)]);
    return {ok:true,value:receipt(request.key,applied.value)};
}
