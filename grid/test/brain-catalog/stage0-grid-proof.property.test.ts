import { createPrivateKey,createPublicKey,sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import Fastify from 'fastify';
import { exportJWK,generateKeyPair,SignJWT } from 'jose';
import fc from 'fast-check';
import { expect,it } from 'vitest';
import { encodeStage0ReleaseEnvelope,sha256,STAGE0_ATTESTATION_DOMAIN,verifyStage0ReleaseWithTrustedKey,validUnsignedStage0Release,type Stage0ReleaseAttestation } from '../../src/api/brain-catalog/stage0-release-attestation.js';
import { currentProtectedGridProof,GRID_PROOF_ROUTE,protectedGridEvidenceMetadata,prepareGridDeploymentEvidence,sameDockerObservation,verifyGridDeploymentEvidenceWithTrustedKey,type DockerObservation,type GridDeploymentEvidence } from '../../src/deployment/stage0-grid-proof.js';
import { registerStage0GridProofRoute } from '../../src/api/routes/stage0-grid-proof.js';
import { tryDid } from '../../src/api/preHandlers/tryDid.js';
import type { GridServices } from '../../src/api/server.js';
import type { CitizenState } from '../../src/api/preHandlers/insideGate.js';

const seed=Number(process.env.PBT_SEED??1729),numRuns=Number(process.env.PBT_RUNS??1000);
console.log(`[P-GRIDPROOF-01/02] seed=${seed} runs=${numRuns}`);
const vector=JSON.parse(readFileSync(new URL('../../../verification/fixtures/stage0-release-attestation-v1.json',import.meta.url),'utf8'));
const key=createPrivateKey({key:Buffer.from('302e020100300506032b657004220420'+vector.seedHex,'hex'),format:'der',type:'pkcs8'}),pub=createPublicKey(key);
const imageId='sha256:'+sha256('synthetic image config');
const manifest=Buffer.from(JSON.stringify({schemaVersion:2,mediaType:'application/vnd.oci.image.manifest.v1+json',config:{mediaType:'application/vnd.oci.image.config.v1+json',digest:imageId,size:123},layers:[{mediaType:'application/vnd.oci.image.layer.v1.tar+gzip',digest:'sha256:'+sha256('test layer'),size:456}]}));
const payload:Stage0ReleaseAttestation=JSON.parse(vector.message.slice(STAGE0_ATTESTATION_DOMAIN.length));
const exact={...payload,artifacts:{...payload.artifacts,grid:{sha256:sha256(manifest),bytes:manifest.length}}};
const envelope=encodeStage0ReleaseEnvelope(exact);const signature=sign(null,envelope,key);
const id='a'.repeat(64),host=id.slice(0,12);
const container:DockerObservation={containerId:id,hostname:host,imageId,containerManifest:null,imageManifest:null,repoDigests:[`registry.test/grid@sha256:${sha256(manifest)}`],running:true,user:'nous',privileged:false,capAdd:null,mountDestinations:['/var/lib/noesis-grid','/ops'],codeChanges:[]};
const proof:GridDeploymentEvidence={format:1,container,envelope:envelope.toString('base64'),signature:signature.toString('base64'),manifest:manifest.toString('base64')};
const valid=verifyGridDeploymentEvidenceWithTrustedKey(proof,host,pub)!;

it('P-GRIDPROOF-01 verifies the exact signed Grid manifest/config/repository digest only for the measured container',async()=>{
    expect(valid).toEqual({git_commit:exact.gitCommit,git_tree:exact.gitTree,policy_digest:exact.policyDigest,privacy_digest:exact.privacyDigest,artifact:exact.artifacts.grid,revision:exact.releaseRevision,envelope_sha256:sha256(envelope)});
    // The test key cannot generate trusted host evidence or prove current production deployment.
    expect(prepareGridDeploymentEvidence(envelope,signature,manifest,container)).toBeNull();
    expect(verifyStage0ReleaseWithTrustedKey(envelope,signature,undefined as never,{revision:0,envelopeSha256:null},pub)).toBeNull();
    expect(validUnsignedStage0Release(envelope,undefined as never)).toBe(false);
    expect(await currentProtectedGridProof()).toBeNull();
    const wrongLength=encodeStage0ReleaseEnvelope({...exact,artifacts:{...exact.artifacts,grid:{...exact.artifacts.grid,bytes:manifest.length+1}}});
    expect(verifyGridDeploymentEvidenceWithTrustedKey({...proof,envelope:wrongLength.toString('base64'),signature:sign(null,wrongLength,key).toString('base64')},host,pub)).toBeNull();
    const partial=encodeStage0ReleaseEnvelope({...exact,executors:exact.executors.slice(1)});
    expect(verifyGridDeploymentEvidenceWithTrustedKey({...proof,envelope:partial.toString('base64'),signature:sign(null,partial,key).toString('base64')},host,pub)).toBeNull();
    const index=Buffer.from(JSON.stringify({schemaVersion:2,mediaType:'application/vnd.oci.image.index.v1+json',manifests:[]}));
    const signedIndex=encodeStage0ReleaseEnvelope({...exact,artifacts:{...exact.artifacts,grid:{sha256:sha256(index),bytes:index.length}}});
    expect(verifyGridDeploymentEvidenceWithTrustedKey({...proof,manifest:index.toString('base64'),envelope:signedIndex.toString('base64'),signature:sign(null,signedIndex,key).toString('base64')},host,pub)).toBeNull();
});

it('P-GRIDPROOF-03 accepts only the signed classic config or exact containerd platform identity',()=>{
    const descriptor={digest:`sha256:${sha256(manifest)}`,mediaType:'application/vnd.oci.image.manifest.v1+json',size:manifest.length};
    const modern={...container,imageId:descriptor.digest,containerManifest:descriptor,imageManifest:descriptor};
    expect(verifyGridDeploymentEvidenceWithTrustedKey({...proof,container:modern},host,pub)).toEqual(valid);
    const modes=['classic','manifest','foreign'] as const;
    const descriptors=['absent','exact','wrongDigest','wrongSize','wrongMedia'] as const;
    fc.assert(fc.property(fc.constantFrom(...modes),fc.constantFrom(...descriptors),fc.constantFrom(...descriptors),fc.boolean(),fc.string({maxLength:40}),(mode,containerKind,imageKind,repoMatches,nonce)=>{
        const wrongDigest=`sha256:${sha256('foreign'+nonce)}`;
        const observed=(kind:typeof descriptors[number])=>{
            switch(kind){
                case 'absent':return null;
                case 'exact':return descriptor;
                case 'wrongDigest':return {...descriptor,digest:wrongDigest};
                case 'wrongSize':return {...descriptor,size:descriptor.size+1};
                case 'wrongMedia':return {...descriptor,mediaType:'application/vnd.oci.image.index.v1+json'};
            }
        };
        const candidate:DockerObservation={...container,
            imageId:mode==='classic'?imageId:mode==='manifest'?descriptor.digest:wrongDigest,
            containerManifest:observed(containerKind),imageManifest:observed(imageKind),
            repoDigests:repoMatches?container.repoDigests:[`registry.test/grid@${wrongDigest}`]};
        const classic=mode==='classic' && [containerKind,imageKind].every(kind=>kind==='absent'||kind==='exact');
        const containerd=mode==='manifest' && containerKind==='exact' && imageKind==='exact';
        expect(verifyGridDeploymentEvidenceWithTrustedKey({...proof,container:candidate},host,pub)!==null).toBe(repoMatches&&(classic||containerd));
    }),{seed,numRuns});
});

it('P-GRIDPROOF-04 accepts reordered Docker lists and rejects changes to the observed fields',()=>{
    const lists=fc.array(fc.string({minLength:1,maxLength:30}),{minLength:2,maxLength:8});
    fc.assert(fc.property(lists,lists,lists,fc.integer({min:0,max:15}),(mountDestinations,repoDigests,codeChanges,kind)=>{
        const before:DockerObservation={...container,mountDestinations,repoDigests,codeChanges};
        const after={...before,mountDestinations:[...mountDestinations].reverse(),repoDigests:[...repoDigests].reverse(),codeChanges:[...codeChanges].reverse()};
        switch(kind){
            case 1:after.mountDestinations.push(after.mountDestinations[0]!);break;
            case 2:after.mountDestinations.pop();break;
            case 3:after.repoDigests.push('foreign');break;
            case 4:after.repoDigests.pop();break;
            case 5:after.codeChanges.push('/app');break;
            case 6:after.codeChanges.pop();break;
            case 7:after.containerId='b'.repeat(64);break;
            case 8:after.hostname='foreign';break;
            case 9:after.imageId='foreign';break;
            case 10:after.running=false;break;
            case 11:after.user='root';break;
            case 12:after.privileged=true;break;
            case 13:after.capAdd=['SYS_ADMIN'];break;
            case 14:after.containerManifest={digest:'foreign',mediaType:'foreign',size:1};break;
            case 15:after.imageManifest={digest:'foreign',mediaType:'foreign',size:1};break;
        }
        expect(sameDockerObservation(before,after)).toBe(kind===0);
    }),{seed,numRuns});
});

it('P-GRIDPROOF-01 generated stale container, wrong artifact, code overlay, privilege and malformed evidence hold',()=>{
    fc.assert(fc.property(fc.integer({min:0,max:15}),fc.string({maxLength:40}),(kind,nonce)=>{
        const measured={...container};let sample:unknown={...proof,container:measured};let hostname=host;
        switch(kind){
            case 0:break;
            case 1:measured.imageId='sha256:'+sha256('wrong'+nonce);break;
            case 2:measured.repoDigests=[`other.test/grid@sha256:${sha256(nonce)}`];break;
            case 3:hostname='different-'+nonce;break;
            case 4:measured.running=false;break;
            case 5:measured.user='root';break;
            case 6:measured.privileged=true;break;
            case 7:measured.capAdd=['SYS_ADMIN'];break;
            case 8:measured.mountDestinations=['/app/grid'];break;
            case 9:measured.codeChanges=['/app/grid/dist/main.js'];break;
            case 10:sample={...proof,manifest:Buffer.from('different'+nonce).toString('base64')};break;
            case 11:sample={...proof,signature:Buffer.alloc(64,nonce.length).toString('base64')};break;
            case 12:sample={...proof,unexpected:true};break;
            case 13:sample={...proof,envelope:proof.envelope+'='};break;
            case 14:measured.containerId='b'.repeat(64);break;
            case 15:measured.mountDestinations=['/usr/local/bin/node'];break;
        }
        expect(verifyGridDeploymentEvidenceWithTrustedKey(sample,hostname,pub)!==null).toBe(kind===0);
    }),{seed,numRuns});
},120000);

it('P-GRIDPROOF-01 generated protected metadata fails closed for writable or replaced file',()=>{
    fc.assert(fc.property(fc.integer({min:0,max:11}),fc.integer({min:1,max:10000}),(kind,bytes)=>{
        const before={uid:0,mode:0o444,size:bytes,dev:1,ino:2,mtimeMs:3,ctimeMs:4,isFile:()=>true,isDirectory:()=>false};
        const after={...before};const directory={...before,mode:0o755,isFile:()=>false,isDirectory:()=>true};let read=bytes;
        switch(kind){case 0:break;case 1:directory.uid=1;break;case 2:directory.mode=0o777;break;case 3:before.uid=1;break;case 4:before.mode=0o644;break;case 5:after.uid=1;break;case 6:after.mode=0o666;break;case 7:after.ino+=1;break;case 8:after.size+=1;break;case 9:after.mtimeMs+=1;break;case 10:read+=1;break;case 11:after.isFile=()=>false;break;}
        expect(protectedGridEvidenceMetadata(directory,before,after,read)).toBe(kind===0);
    }),{seed,numRuns});
});

const BRAIN='did:noesis:nous:proof-fixture',CIVIC='did:civic:noesis:proof-fixture',GRID='Genesis';
async function fixture(){
    const {publicKey,privateKey}=await generateKeyPair('EdDSA');const jwk=await exportJWK(publicKey);
    const token=await new SignJWT({sub:CIVIC}).setProtectedHeader({alg:'EdDSA'}).setIssuer(BRAIN).setIssuedAt().setExpirationTime('1h').sign(privateKey);
    const wrong=await new SignJWT({sub:'did:civic:noesis:other'}).setProtectedHeader({alg:'EdDSA'}).setIssuer(BRAIN).setIssuedAt().setExpirationTime('1h').sign(privateKey);
    const member={gridName:GRID,civicDid:CIVIC,existenceDid:BRAIN,status:'active',frozen:false};
    const rec={brainDid:BRAIN,publicKeyJwk:jwk,revoked:false,expiresAt:9999999999,operatorDid:null,issuedAt:1};
    let standing:CitizenState='citizen',ready=true,freezeAfterRead=false,reads=0;
    const services={gridName:GRID,civicDidStore:{get:async()=>member,getByExistenceDid:async()=>member},brainTokenStore:{getByDid:async()=>rec,isRevoked:async()=>rec.revoked}}as unknown as GridServices;
    const app=Fastify();app.addHook('onRequest',async req=>{req.didContext=await tryDid(req,{gridName:GRID,civicDidStore:services.civicDidStore,brainTokenStore:services.brainTokenStore});});
    registerStage0GridProofRoute(app,services,async()=>standing,async()=>{reads++;if(freezeAfterRead)member.frozen=true;return ready?valid:null;});
    await app.ready();
    return {app,token,wrong,member,rec,get reads(){return reads;},reset(){member.status='active';member.frozen=false;member.existenceDid=BRAIN;rec.revoked=false;standing='citizen';ready=true;freezeAfterRead=false;},
        setStanding(s:CitizenState){standing=s;},setReady(v:boolean){ready=v;},freezeAfterRead(){freezeAfterRead=true;}};
}

it('P-GRIDPROOF-02 actual Brain JWT authentication, no challenge confusion and final live eligibility',async()=>{
    const f=await fixture();const challenge='c'.repeat(64);const url=`${GRID_PROOF_ROUTE}?challenge=${challenge}`;
    try{
        const get=(token:string|undefined,path=url)=>f.app.inject({method:'GET',url:path,headers:token?{authorization:`Bearer ${token}`}:{}});
        expect((await get(undefined)).statusCode).toBe(403);expect((await get(f.wrong)).statusCode).toBe(403);expect(f.reads).toBe(0);
        const ok=await get(f.token);expect(ok.statusCode).toBe(200);expect(ok.headers['cache-control']).toBe('no-store');
        expect(ok.json()).toEqual({proof_version:1,civic_did:CIVIC,challenge,grid_name:GRID,...valid});
        expect((await get(f.token,`${url}&challenge=${challenge}`)).statusCode).toBe(400);
        expect((await get(f.token,`${url}&other=1`)).statusCode).toBe(400);
        f.freezeAfterRead();expect((await get(f.token)).statusCode).toBe(403);
    }finally{await f.app.close();}
});

it('P-GRIDPROOF-02 generated current authenticated member/challenge/provider decisions',async()=>{
    const f=await fixture();try{
        await fc.assert(fc.asyncProperty(fc.integer({min:0,max:9}),fc.string({maxLength:32}),async(kind,nonce)=>{
            f.reset();const challenge=sha256(nonce);let token=f.token,url=`${GRID_PROOF_ROUTE}?challenge=${challenge}`;
            let expected=200;
            switch(kind){case 0:break;case 1:token=f.wrong;expected=403;break;case 2:f.member.frozen=true;expected=403;break;case 3:f.member.status='revoked';expected=403;break;case 4:f.rec.revoked=true;expected=403;break;case 5:f.setStanding('exiled');expected=403;break;case 6:f.member.existenceDid='did:noesis:nous:other';expected=403;break;case 7:url+=`&extra=1`;expected=400;break;case 8:f.setReady(false);expected=503;break;case 9:f.freezeAfterRead();expected=403;break;}
            const response=await f.app.inject({method:'GET',url,headers:{authorization:`Bearer ${token}`}});
            expect(response.statusCode).toBe(expected);
            if(expected===200)expect(response.json()).toEqual({proof_version:1,civic_did:CIVIC,challenge,grid_name:GRID,...valid});
            else expect(response.json()).not.toHaveProperty('artifact');
        }),{seed,numRuns});
    }finally{await f.app.close();}
},120000);
