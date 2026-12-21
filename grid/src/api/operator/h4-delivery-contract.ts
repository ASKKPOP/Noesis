/** P-H4QUEUE-01/02/03: exact scoped private command and one-use authorization receipt. */
import { createHash } from 'node:crypto';
import { OPERATOR_ID_REGEX } from '../types.js';
import { CIVIC_DID_RE, NOUS_EXISTENCE_DID_RE } from '../../util/id-patterns.js';
import { isRoleJwk, kemPublicBytesFromJwk } from '../../crypto/suite.js';
import { initSodium } from '../../whisper/crypto.js';
import { h4Seal } from '../../whisper/hybrid.js';

export const H4_WINDOW_SECONDS = 30;
const MAX_COMMAND_BYTES = 256 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const h4Uuid = (v:unknown):v is string => typeof v==='string' && UUID.test(v);
export const h4Hash = (v:unknown):v is string => typeof v==='string' && /^[a-f0-9]{64}$/.test(v);
export const h4Uint = (v:unknown):v is number => typeof v==='number' && Number.isSafeInteger(v) && v>=0;
export const h4Sha = (v:Buffer|string) => createHash('sha256').update(v).digest('hex');
const fields = (v:unknown, keys:readonly string[]):v is Record<string,unknown> =>
    typeof v==='object' && v!==null && !Array.isArray(v) && Object.keys(v).length===keys.length && keys.every(k=>Object.hasOwn(v,k));

export interface H4GoalLists { short_term:string[]; medium_term:string[]; long_term:string[] }
export interface H4Request { force_telos_version:1; request_id:string; expected_revision:number; new_telos:H4GoalLists }
export interface H4Issuer { grid_name:string; target_did:string; operator_id:string; tier:4|5 }
export interface H4Recipient { civic_did:string; key_sha256:string; x:Buffer; kem:Buffer }
export interface H4Claim {
    force_telos_version:1; grid_name:string; target_did:string; civic_did:string; operator_id:string; tier:4|5;
    request_id:string; expected_revision:number; key_sha256:string; command_sha256:string; claim_id:string;
    claimed_at:number; claim_expires_at:number;
}
export interface H4Receipt {
    force_telos_version:1; grid_name:string; target_did:string; request_id:string; claim_id:string;
    command_sha256:string; expected_revision:number; applied_at:number; revision:number;
    telos_hash_before:string; telos_hash_after:string;
}
const LISTS = ['short_term','medium_term','long_term'] as const;
const validGoal = (v:unknown):v is string=>typeof v==='string' && v.trim().length>0 &&
    [...v].length<=4000 && Buffer.from(v,'utf8').toString('utf8')===v;

export function h4Request(value:unknown):H4Request|null {
    if(!fields(value,['force_telos_version','request_id','expected_revision','new_telos'])||
        value.force_telos_version!==1||!h4Uuid(value.request_id)||!h4Uint(value.expected_revision)||
        value.expected_revision>=Number.MAX_SAFE_INTEGER||!fields(value.new_telos,LISTS))return null;
    const lists=value.new_telos;
    if(!LISTS.every(k=>Array.isArray(lists[k])))return null;
    const short=lists.short_term,medium=lists.medium_term,long=lists.long_term;
    if(!Array.isArray(short)||!Array.isArray(medium)||!Array.isArray(long)||
        short.length+medium.length+long.length>1000||
        !short.every(validGoal)||!medium.every(validGoal)||!long.every(validGoal))return null;
    const result:H4Request={force_telos_version:1,request_id:value.request_id,expected_revision:value.expected_revision,
        new_telos:{short_term:short,medium_term:medium,long_term:long}};
    return Buffer.byteLength(JSON.stringify(result),'utf8')<=MAX_COMMAND_BYTES?result:null;
}
export function h4ClaimRequest(value:unknown):boolean {
    return fields(value,['force_telos_version'])&&value.force_telos_version===1;
}
export function h4Issuer(grid:string,target:string,id:string,tier:number):H4Issuer|null {
    return grid.length>0 && NOUS_EXISTENCE_DID_RE.test(target)&&OPERATOR_ID_REGEX.test(id)&&(tier===4||tier===5)
        ? {grid_name:grid,target_did:target,operator_id:id,tier}:null;
}
export async function h4Recipient(civic:string, ed:Record<string,unknown>, kem:Record<string,unknown>):Promise<H4Recipient|null>{
    const publicKem=kemPublicBytesFromJwk(kem);
    if(!CIVIC_DID_RE.test(civic)||!isRoleJwk('brain',ed)||typeof ed.x!=='string'||!publicKem||typeof kem.pub!=='string')return null;
    const key=Buffer.from(ed.x,'base64url');
    if(key.length!==32||key.toString('base64url')!==ed.x)return null;
    try{
        const sodium=await initSodium();
        const x=Buffer.from(sodium.crypto_sign_ed25519_pk_to_curve25519(key));
        return {civic_did:civic,key_sha256:h4Sha(JSON.stringify([ed.x,kem.pub])),x,kem:publicKem};
    }catch{return null;}
}
export function sealH4Command(issuer:H4Issuer,recipient:H4Recipient,input:H4Request):Buffer{
    const inner={purpose:'noesis-h4-telos-command-v1',issuer,
        recipient:{civic_did:recipient.civic_did,key_sha256:recipient.key_sha256},
        command:{force_telos_version:1,grid_name:issuer.grid_name,target_did:issuer.target_did,
            request_id:input.request_id,expected_revision:input.expected_revision,new_telos:input.new_telos}};
    return h4Seal(recipient.x,recipient.kem,Buffer.from(JSON.stringify(inner),'utf8'));
}
export function sealH4Claim(claim:H4Claim,recipient:H4Recipient):Buffer{
    const {force_telos_version,...scope}=claim;
    return h4Seal(recipient.x,recipient.kem,Buffer.from(JSON.stringify({purpose:'noesis-h4-telos-claim-v1',...scope}),'utf8'));
}
export function h4Receipt(value:unknown):H4Receipt|null {
    if(!fields(value,['force_telos_version','grid_name','target_did','request_id','claim_id','command_sha256',
        'expected_revision','applied_at','revision','telos_hash_before','telos_hash_after'])||
        value.force_telos_version!==1||typeof value.grid_name!=='string'||!value.grid_name||
        typeof value.target_did!=='string'||!NOUS_EXISTENCE_DID_RE.test(value.target_did)||
        !h4Uuid(value.request_id)||!h4Uuid(value.claim_id)||!h4Hash(value.command_sha256)||
        !h4Uint(value.expected_revision)||value.expected_revision>=Number.MAX_SAFE_INTEGER||!h4Uint(value.applied_at)||
        !h4Uint(value.revision)||(value.revision!==value.expected_revision&&value.revision!==value.expected_revision+1)||
        !h4Hash(value.telos_hash_before)||!h4Hash(value.telos_hash_after)||
        (value.revision===value.expected_revision&&value.telos_hash_before!==value.telos_hash_after))return null;
    return {force_telos_version:1,grid_name:value.grid_name,target_did:value.target_did,request_id:value.request_id,
        claim_id:value.claim_id,command_sha256:value.command_sha256,expected_revision:value.expected_revision,
        applied_at:value.applied_at,revision:value.revision,telos_hash_before:value.telos_hash_before,telos_hash_after:value.telos_hash_after};
}
export function exactH4Receipt(claim:H4Claim,receipt:H4Receipt):boolean{
    return receipt.grid_name===claim.grid_name&&receipt.target_did===claim.target_did&&receipt.request_id===claim.request_id&&
        receipt.claim_id===claim.claim_id&&receipt.command_sha256===claim.command_sha256&&receipt.expected_revision===claim.expected_revision&&
        claim.claim_expires_at===claim.claimed_at+H4_WINDOW_SECONDS&&receipt.applied_at>=claim.claimed_at&&receipt.applied_at<=claim.claim_expires_at;
}
