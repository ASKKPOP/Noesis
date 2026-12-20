import { randomUUID } from 'node:crypto';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { GridServices } from '../../api/server.js';
import { brainBearerKeyring } from '../../api/brain-bearer-key.js';
import { verifyJwtWith } from '../../crypto/suite.js';
import { NOUS_EXISTENCE_DID_RE } from '../../util/id-patterns.js';
import { lockActiveNous } from '../../civic-presence/room-visit.js';
import { approvedNow, dayOf, hash, PUBLICATION_POLICY, publicWorkBody, receiptMatches, sameBinding, withdrawal,
    type Binding, type BrainCommand, type Consent, type OwnerCommand, type Receipt, type Source } from './logic.js';

type Outcome = {ok:true; value:unknown; posted?:Receipt} | {ok:false; code:403|404|409|503; error:string};
const deny=():Outcome=>({ok:false,code:403,error:'publication_denied'});
const conflict=():Outcome=>({ok:false,code:409,error:'publication_conflict'});
const okay=(value:unknown,posted?:Receipt):Outcome=>({ok:true,value,posted});
const publicConsent=({owner:_,...c}:Consent)=>c;
const publicReceipt=(r:Receipt)=>({send_key:r.send_key,post_id:r.post_id,posted_tick:r.posted_tick,content_hash:r.content_hash});

/** Check the actual paired owner, approved registration, current Brain key and live account in the same transaction. */
async function pairedOwner(conn:PoolConnection,grid:string,sender:string):Promise<{owner:string;brain:string;key:RowDataPacket}|null>{
    const [rows]=await conn.execute<RowDataPacket[]>(`
        SELECT r.registrant_did AS owner_did, r.nous_did AS brain_did, c.civic_did, t.public_key_jwk,t.pq_public_key_jwk,t.pq_rebind_kid
        FROM civic_did_registry c
        JOIN nous_registrations r ON r.target_grid = c.grid_name AND BINARY r.nous_did = c.existence_did
        JOIN nous_sponsors s ON s.grid_name = c.grid_name AND BINARY s.human_did = r.registrant_did AND BINARY s.nous_did = r.nous_did
        JOIN brain_tokens t ON t.grid_name=c.grid_name AND BINARY t.brain_did=r.nous_did
          AND t.revoked=0 AND t.expires_at>UNIX_TIMESTAMP() AND BINARY t.operator_did=r.registrant_did
          AND BINARY JSON_UNQUOTE(JSON_EXTRACT(t.public_key_jwk,'$.x'))=r.brain_key_x
        JOIN human_users h ON h.grid_name=c.grid_name AND BINARY h.did=r.registrant_did AND h.banned=0 AND h.frozen=0
        WHERE c.grid_name = BINARY ? AND c.civic_did = BINARY ? AND c.status='active' AND c.frozen=0
          AND r.status='approved' AND r.nous_type='A' FOR UPDATE`,[grid,sender]);
    const row=rows[0];
    return rows.length===1 && row?.civic_did===sender && typeof row.owner_did==='string' && NOUS_EXISTENCE_DID_RE.test(row.brain_did)
        ? {owner:row.owner_did,brain:row.brain_did,key:row}:null;
}
async function publicSource(conn:PoolConnection,grid:string,sender:string,src:Source):Promise<string|null>{
    const [rows]=await conn.execute<RowDataPacket[]>(
        'SELECT card_json,card_hash,version,owner_civic_did,stage FROM works WHERE grid_name=BINARY ? AND work_id=BINARY ? FOR UPDATE',[grid,src.work_id]);
    const row=rows[0];
    if(!row || row.owner_civic_did!==sender || Number(row.version)!==src.work_revision || row.stage!=='done'
        || typeof row.card_json!=='string' || hash(row.card_json)!==row.card_hash) return null;
    return publicWorkBody(JSON.parse(row.card_json),grid,sender,src);
}
async function charter(conn:PoolConnection,grid:string,sender:string,community:string):Promise<string|null>{
    const [groups]=await conn.execute<RowDataPacket[]>(
        'SELECT status,charter_hash,charter_json FROM communities WHERE grid_name=BINARY ? AND community_id=BINARY ? FOR UPDATE',[grid,community]);
    const group=groups[0];
    if(!group || group.status!=='active' || typeof group.charter_hash!=='string') return null;
    const ch=typeof group.charter_json==='string'?JSON.parse(group.charter_json):group.charter_json;
    if(ch?.membership!=='open')return null;
    const [members]=await conn.execute<RowDataPacket[]>(
        'SELECT status FROM community_members WHERE grid_name=BINARY ? AND community_id=BINARY ? AND member_civic_did=BINARY ? FOR UPDATE',[grid,community,sender]);
    return members[0]?.status==='active'?group.charter_hash:null;
}
async function loadConsent(conn:PoolConnection,grid:string,sender:string,key:string):Promise<Consent|null>{
    const [rows]=await conn.execute<RowDataPacket[]>(
        'SELECT consent_json FROM community_publisher_consents WHERE grid_name=BINARY ? AND sender_civic_did=BINARY ? AND send_key=BINARY ? FOR UPDATE',[grid,sender,key]);
    return rows[0]?JSON.parse(rows[0].consent_json):null;
}
async function loadReceipt(conn:PoolConnection,grid:string,sender:string,key:string):Promise<Receipt|null>{
    const [rows]=await conn.execute<RowDataPacket[]>(
        'SELECT receipt_json FROM community_publisher_receipts WHERE grid_name=BINARY ? AND sender_civic_did=BINARY ? AND send_key=BINARY ? FOR UPDATE',[grid,sender,key]);
    return rows[0]?JSON.parse(rows[0].receipt_json):null;
}
export async function ownerCommand(conn:PoolConnection,services:GridServices,owner:string,cmd:OwnerCommand):Promise<Outcome>{
    const grid=services.gridName;
    if(!await lockActiveNous(conn,grid,cmd.sender))return deny();
    const pair=await pairedOwner(conn,grid,cmd.sender);
    if(pair?.owner!==owner)return deny();
    const now=services.lifetimeTick!();
    if(cmd.action==='preview'){
        const ch=await charter(conn,grid,cmd.sender,cmd.community_id);
        const body=await publicSource(conn,grid,cmd.sender,cmd);
        return ch&&body?okay({sender:cmd.sender,community_id:cmd.community_id,work_id:cmd.work_id,work_revision:cmd.work_revision,
            policy:PUBLICATION_POLICY,charter_hash:ch,content_hash:hash(body),body,preview_tick:now}):deny();
    }
    const consent=await loadConsent(conn,grid,cmd.sender,cmd.send_key);
    const receipt=await loadReceipt(conn,grid,cmd.sender,cmd.send_key);
    if(cmd.action==='status')return consent?.owner===owner?okay({consent:publicConsent(consent),receipt:receipt?publicReceipt(receipt):null}):deny();
    if(cmd.action==='revoke'){
        if(!consent || consent.owner!==owner)return conflict();
        if(consent.state==='revoked' && consent.revision===cmd.revision+1)
            return okay({revision:consent.revision,state:consent.state,receipt:receipt?publicReceipt(receipt):null});
        if(consent.revision!==cmd.revision || consent.state!=='approved')return conflict();
        const next:Consent={...consent,revision:consent.revision+1,state:'revoked'};
        await conn.execute('UPDATE community_publisher_consents SET consent_json=? WHERE grid_name=BINARY ? AND sender_civic_did=BINARY ? AND send_key=BINARY ?',
            [JSON.stringify(next),grid,cmd.sender,cmd.send_key]);
        return okay({revision:next.revision,state:next.state,receipt:receipt?publicReceipt(receipt):null});
    }
    if(consent) {
        return consent.owner===owner && consent.state==='approved' && sameBinding(consent,cmd)
            ? okay({revision:consent.revision,state:consent.state,receipt:receipt?publicReceipt(receipt):null}):conflict();
    }
    if(receipt || !Number.isSafeInteger(now) || now<0 || cmd.expiry_tick<=now)return conflict();
    const ch=await charter(conn,grid,cmd.sender,cmd.community_id);
    const body=await publicSource(conn,grid,cmd.sender,cmd);
    if(ch!==cmd.charter_hash || !body || hash(body)!==cmd.content_hash)return deny();
    const {action:_,revision:__,...binding}=cmd;
    const next:Consent={...binding,owner,approved_tick:now,revision:1,state:'approved'};
    await conn.execute('INSERT INTO community_publisher_consents (grid_name,sender_civic_did,send_key,consent_json) VALUES (?,?,?,?)',
        [grid,cmd.sender,cmd.send_key,JSON.stringify(next)]);
    return okay({revision:next.revision,state:next.state,receipt:null});
}

export async function brainCommand(conn:PoolConnection,services:GridServices,sender:string,brain:string,authorization:string|undefined,cmd:BrainCommand):Promise<Outcome>{
    const grid=services.gridName;
    if(sender!==cmd.sender || !await lockActiveNous(conn,grid,sender))return deny();
    const pair=await pairedOwner(conn,grid,sender);
    if(!pair || pair.brain!==brain || !authorization?.startsWith('Bearer '))return deny();
    try {
        const decode=(v:unknown)=>typeof v==='string'?JSON.parse(v):v;
        const held=await brainBearerKeyring({publicKeyJwk:decode(pair.key.public_key_jwk),pqPublicKeyJwk:decode(pair.key.pq_public_key_jwk),pqRebindKid:pair.key.pq_rebind_kid});
        if(!held)return deny();
        const {payload}=await verifyJwtWith(held,authorization.slice('Bearer '.length));
        if(payload.iss!==brain || payload.sub!==sender)return deny();
    }catch{return deny();}
    const consent=await loadConsent(conn,grid,sender,cmd.send_key);
    if(!consent || consent.owner!==pair.owner)return deny();
    const receipt=await loadReceipt(conn,grid,sender,cmd.send_key);
    if(cmd.action==='status')return okay({consent:publicConsent(consent),receipt:receipt?publicReceipt(receipt):null});
    if(cmd.action==='withdraw'){
        const decision=withdrawal(consent,cmd,cmd.revision);
        if(decision==='reject')return conflict();
        const next:Consent=decision==='revoke'?{...consent,revision:consent.revision+1,state:'revoked'}:consent;
        if(decision==='revoke')await conn.execute('UPDATE community_publisher_consents SET consent_json=? WHERE grid_name=BINARY ? AND sender_civic_did=BINARY ? AND send_key=BINARY ?',
            [JSON.stringify(next),grid,sender,cmd.send_key]);
        return okay({consent:publicConsent(next),receipt:receipt?publicReceipt(receipt):null});
    }
    // Exact receipt reconciliation survives expiry/revocation. There is no second write.
    if(receipt)return receiptMatches(receipt,cmd,cmd.revision)?okay(publicReceipt(receipt),receipt):conflict();
    const ch=await charter(conn,grid,sender,cmd.community_id);
    const body=await publicSource(conn,grid,sender,cmd);
    const now=services.lifetimeTick!();
    if(!approvedNow(consent,cmd,cmd.revision,body,ch,!!ch,true,now) || body===null)return deny();
    const [existing]=await conn.execute<RowDataPacket[]>(
        'SELECT send_key FROM community_publisher_receipts WHERE grid_name=BINARY ? AND sender_civic_did=BINARY ? AND community_id=BINARY ? AND (grid_day=? OR content_hash=BINARY ?) FOR UPDATE',
        [grid,sender,cmd.community_id,dayOf(now),cmd.content_hash]);
    if(existing.length)return conflict();
    const {action:_,revision,...binding}=cmd;
    const made:Receipt={...binding,approved_revision:revision,post_id:randomUUID(),posted_tick:now};
    await conn.execute('INSERT INTO civic_community_posts (post_id,grid_name,community_id,poster_civic_did,body,posted_tick) VALUES (?,?,?,?,?,?)',
        [made.post_id,grid,made.community_id,sender,body,now]);
    await conn.execute('INSERT INTO community_publisher_receipts (grid_name,sender_civic_did,send_key,community_id,grid_day,content_hash,receipt_json) VALUES (?,?,?,?,?,?,?)',
        [grid,sender,made.send_key,made.community_id,dayOf(now),made.content_hash,JSON.stringify(made)]);
    return okay(publicReceipt(made),made);
}
