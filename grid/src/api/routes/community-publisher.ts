import type {FastifyInstance,FastifyRequest,FastifyReply} from 'fastify';
import type {GridServices} from '../server.js';
import {COOKIE_NAME,verifySession} from '../portal/auth.js';
import {HUMAN_DID_RE,NOUS_EXISTENCE_DID_RE} from '../../util/id-patterns.js';
import {appendCommunityPosted} from '../../audit/append-community-posted.js';
import {parsePublication,hash,type BrainCommand,type OwnerCommand,type Receipt} from '../../community/publisher/logic.js';
import {brainCommand,ownerCommand} from '../../community/publisher/mysql-store.js';

const OWNER_PATH='/api/v1/portal/community-publisher';
const BRAIN_PATH='/api/v1/civic/community-publisher';

function announceOnce(services:GridServices,receipt:Receipt){
    const audit=services.audit!;
    // The loaded audit chain and append are synchronous on this Grid process.
    // A lost acknowledgment with a durable receipt cannot append a duplicate.
    if(audit.query({eventType:'community.posted'}).some(event=>event.payload.post_id===receipt.post_id))return;
    appendCommunityPosted(audit,{community_id:receipt.community_id,post_id:receipt.post_id,
        poster_did_hash:hash(receipt.sender),tick:receipt.posted_tick});
}

/** Stage 5 candidate; current production assembly has no enabling path. */
export function registerCommunityPublisherRoutes(app:FastifyInstance,services:GridServices){
    const handler=(owner:boolean)=>async(req:FastifyRequest,reply:FastifyReply)=>{
        reply.header('Cache-Control','private, no-store');
        if(services.communityPublisherEnabled!==true || !services.pool || !services.audit || !services.lifetimeTick || (services.stage0ProtectedActivation && !await services.stage0ProtectedActivation())){
            return reply.code(503).send({error:'publisher_unavailable'});
        }
        const ctx=req.didContext;
        if(owner){
            if(ctx?.tier!=='human_visitor' || !HUMAN_DID_RE.test(ctx.did))return reply.code(401).send({error:'owner_required'});
            const session=await verifySession(req.cookies?.[COOKIE_NAME]).catch(()=>null);
            if(session?.payload.did!==ctx.did || session.payload.grid_name!==services.gridName)return reply.code(401).send({error:'owner_required'});
        }else if(ctx?.tier!=='civic_member' || !ctx.operatorDid || !NOUS_EXISTENCE_DID_RE.test(ctx.operatorDid)){
            return reply.code(401).send({error:'brain_required'});
        }
        const cmd=parsePublication(req.body,owner);
        if(!cmd)return reply.code(400).send({error:'invalid_publisher_command'});
        const conn=await services.pool.getConnection().catch(()=>null);
        if(!conn)return reply.code(503).send({error:'publisher_unavailable'});
        try{
            await conn.beginTransaction();
            const result=owner?await ownerCommand(conn,services,ctx!.did,cmd as OwnerCommand)
                :await brainCommand(conn,services,ctx!.did,ctx!.operatorDid!,req.headers.authorization,cmd as BrainCommand);
            if(!result.ok){await conn.rollback();return reply.code(result.code).send({error:result.error});}
            await conn.commit();
            if(result.posted)announceOnce(services,result.posted);
            return reply.send(result.value);
        }catch{
            await conn.rollback().catch(()=>{ req.log.warn({operation:'community_publisher',reason:'rollback_failed'},'configured civic transaction rollback failed'); conn.destroy(); });
            return reply.code(503).send({error:'publisher_unavailable'});
        }finally{conn.release();}
    };
    app.post(OWNER_PATH,handler(true));
    app.post(BRAIN_PATH,handler(false));
}
