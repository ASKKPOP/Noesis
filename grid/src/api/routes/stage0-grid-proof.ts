import type { FastifyInstance } from 'fastify';
import type { GridServices } from '../server.js';
import type { DIDContext } from '../preHandlers/types.js';
import type { CitizenState } from '../preHandlers/insideGate.js';
import { CIVIC_DID_RE, CIVIC_HUMAN_DID_PREFIX_RE, NOUS_OR_SYSTEM_DID_WITH_COLONS_RE } from '../../util/id-patterns.js';
import { currentProtectedGridProof,GRID_PROOF_ROUTE,type GridReleaseProofFields } from '../../deployment/stage0-grid-proof.js';

const CHALLENGE=/^[0-9a-f]{64}$/;
type Standing=(ctx:DIDContext)=>Promise<CitizenState>;

/** P-GRIDPROOF-02. operatorDid on this context is attached by tryDid only for a
 * verified Brain bearer. A Civic-DID session alone or a visitor pass cannot read proof. */
async function currentBrain(services:GridServices,ctx:DIDContext|null|undefined,standing:Standing):Promise<boolean>{
    if(!ctx||ctx.tier!=='civic_member'||!CIVIC_DID_RE.test(ctx.did)||CIVIC_HUMAN_DID_PREFIX_RE.test(ctx.did)||
        typeof ctx.operatorDid!=='string'||!NOUS_OR_SYSTEM_DID_WITH_COLONS_RE.test(ctx.operatorDid)||!services.civicDidStore||!services.brainTokenStore)return false;
    const [member,registration]=await Promise.all([services.civicDidStore.get(services.gridName,ctx.did),services.brainTokenStore.getByDid(ctx.operatorDid)]);
    return !!member&&member.gridName===services.gridName&&member.civicDid===ctx.did&&member.existenceDid===ctx.operatorDid&&member.status==='active'&&member.frozen===false&&
        !!registration&&registration.brainDid===ctx.operatorDid&&registration.revoked===false&&await standing(ctx)==='citizen';
}

export function registerStage0GridProofRoute(app:FastifyInstance,services:GridServices,standing:Standing,
    proof:()=>Promise<GridReleaseProofFields|null>=currentProtectedGridProof):void{
    app.get(GRID_PROOF_ROUTE,async(req,reply)=>{
        reply.header('Cache-Control','no-store').header('Vary','Authorization');
        if(!services.civicDidStore||!services.brainTokenStore)return reply.code(503).send({error:'stage0_grid_proof_unavailable'});
        try{
            const ctx=req.didContext;
            if(!ctx||!await currentBrain(services,ctx,standing))return reply.code(403).send({error:'current_brain_required'});
            const q=req.query;
            if(!q||typeof q!=='object'||Array.isArray(q)||Object.keys(q).length!==1||!Object.hasOwn(q,'challenge'))return reply.code(400).send({error:'stage0_grid_proof_bad_challenge'});
            const challenge=(q as {challenge:unknown}).challenge;
            if(typeof challenge!=='string'||!CHALLENGE.test(challenge))return reply.code(400).send({error:'stage0_grid_proof_bad_challenge'});
            const current=await proof();
            if(!current)return reply.code(503).send({error:'stage0_grid_proof_unavailable'});
            if(!await currentBrain(services,ctx,standing))return reply.code(403).send({error:'current_brain_required'});
            return reply.send({proof_version:1,civic_did:ctx.did,challenge,grid_name:services.gridName,
                git_commit:current.git_commit,git_tree:current.git_tree,policy_digest:current.policy_digest,privacy_digest:current.privacy_digest,
                artifact:current.artifact,revision:current.revision,envelope_sha256:current.envelope_sha256});
        }catch{return reply.code(503).send({error:'stage0_grid_proof_unavailable'});}
    });
}
