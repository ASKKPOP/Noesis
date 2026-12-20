/** Generates a deterministic synthetic protocol vector. This key has no release authority. */
import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { STAGE0_ACTION_POLICY } from '../src/api/brain-catalog/stage0-policy.js';
import { requiredReadinessCases, STAGE0_MODE, STAGE0_RUNTIMES, type HandlerIdentity } from '../src/api/brain-catalog/stage0-readiness-contract.js';
import { encodeStage0ReleaseEnvelope, sha256, STAGE0_GENERATED_DIGESTS, type Stage0ReleaseAttestation, type Stage0ReleaseIdentity } from '../src/api/brain-catalog/stage0-release-attestation.js';

const seed = sha256('Noesis synthetic test vector key, never release authority');
const key = createPrivateKey({key:Buffer.from('302e020100300506032b657004220420'+seed,'hex'),format:'der',type:'pkcs8'});
const publicKey = createPublicKey(key).export({format:'jwk'}).x!;
const identity: Stage0ReleaseIdentity = { gitCommit:'1'.repeat(40),gitTree:'2'.repeat(40),...STAGE0_GENERATED_DIGESTS,
    artifacts:{grid:{sha256:sha256('test grid'),bytes:101},rust:{sha256:sha256('test rust'),bytes:102},python:{sha256:sha256('test python'),bytes:103}} };
const runtimeSources = { rust:sha256('test rust sources'),python:sha256('test python sources') };
let run=0;
const payload:Stage0ReleaseAttestation={...identity,format:1,designRevision:9,releaseRevision:2,runtimeSources,
    executors:STAGE0_RUNTIMES.flatMap(runtime=>STAGE0_ACTION_POLICY.filter(row=>row.classification==='outside').map(action=>{
        const binding:HandlerIdentity={runtime,mode:STAGE0_MODE,executorId:action.executor.id,action:action.name,route:action.route,schemaHash:action.schemaHash,
            handler:'Synthetic 검증 fixture',role:'No civic authority',trigger:'test only',deadline:{kind:'not-applicable',source:'test only'},receiptCheck:'test receipt'};
        return {binding,evidence:requiredReadinessCases(binding.deadline).map(testCase=>({case:testCase,fixture:`${action.name}_${testCase}`,
            sourceDigest:runtimeSources[runtime],artifactDigest:sha256(`test fixture ${runtime}`),fixtureRunId:`12000000-0000-4000-8000-${(++run).toString(16).padStart(12,'0')}`,
            outputDigest:sha256(`synthetic test output ${run}`)}))};
    }))};
const message=encodeStage0ReleaseEnvelope(payload);
process.stdout.write(JSON.stringify({notice:'SYNTHETIC TEST VECTOR; NO RELEASE AUTHORITY',seedHex:seed,publicKeyHex:Buffer.from(publicKey,'base64url').toString('hex'),
    signatureHex:sign(null,message,key).toString('hex'),messageSha256:sha256(message),identity,message:message.toString('utf8')},null,2)+'\n');
