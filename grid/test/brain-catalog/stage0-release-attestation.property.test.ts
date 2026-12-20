import { generateKeyPairSync, sign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { STAGE0_ACTION_POLICY } from '../../src/api/brain-catalog/stage0-policy.js';
import { requiredReadinessCases, STAGE0_MODE, STAGE0_RUNTIMES, type HandlerIdentity } from '../../src/api/brain-catalog/stage0-readiness-contract.js';
import { STAGE0_RUNTIME_FIXTURES } from '../../src/api/brain-catalog/stage0-readiness-evidence.js';
import { encodeStage0ReleaseEnvelope, generatedStage0Bytes, sha256, STAGE0_GENERATED_DIGESTS, STAGE0_RELEASE_PUBLIC_KEY_BASE64,
    validUnsignedStage0Release, verifyStage0Release, verifyStage0ReleaseWithTrustedKey, type Stage0ReleaseAttestation,
    type Stage0ReleaseHighWaterMark, type Stage0ReleaseIdentity } from '../../src/api/brain-catalog/stage0-release-attestation.js';
import { prepareStage0ReleaseAttestation } from '../../src/api/brain-catalog/stage0-release-producer.js';

const seed = Number(process.env.PBT_SEED ?? 1729), numRuns = Number(process.env.PBT_RUNS ?? 1000);
console.log(`[P-GOALATTEST-01/02/03] seed=${seed} cases=${numRuns}`);
const key = generateKeyPairSync('ed25519'), other = generateKeyPairSync('ed25519');
const identity: Stage0ReleaseIdentity = { gitCommit:'1'.repeat(40),gitTree:'2'.repeat(40),...STAGE0_GENERATED_DIGESTS,
    artifacts:{grid:{sha256:sha256('grid'),bytes:1},rust:{sha256:sha256('rust'),bytes:2},python:{sha256:sha256('python'),bytes:3}} };
const INITIAL: Stage0ReleaseHighWaterMark = { revision:0,envelopeSha256:null };
const source = { rust:sha256('rust fixture sources'),python:sha256('python fixture sources') };

/** Hypothetical full inventory, signed with an ephemeral test key only. It is never readiness certification. */
function syntheticPayload(releaseRevision: number): Stage0ReleaseAttestation {
    let run = 0;
    return { ...identity,format:1,designRevision:9,releaseRevision,runtimeSources:source,
        executors:STAGE0_RUNTIMES.flatMap(runtime => STAGE0_ACTION_POLICY.filter(row => row.classification === 'outside').map(action => {
            const binding:HandlerIdentity = { runtime,mode:STAGE0_MODE,executorId:action.executor.id,action:action.name,route:action.route,schemaHash:action.schemaHash,
                handler:'test handler',role:'test role',trigger:'test trigger',deadline:{kind:'not-applicable',source:'test bound'},receiptCheck:'test exact receipt' };
            return { binding,evidence:requiredReadinessCases(binding.deadline).map(testCase => {
                const n=++run;
                return { case:testCase,fixture:`${action.name}_${testCase}`,sourceDigest:source[runtime],artifactDigest:sha256('test artifact '+runtime),
                    fixtureRunId:`12000000-0000-4000-8000-${n.toString(16).padStart(12,'0')}`,outputDigest:sha256(`test output ${n}`) };
            }) };
        })) };
}
const payload = syntheticPayload(2);
const valid = encodeStage0ReleaseEnvelope(payload);
const validSig = sign(null,valid,key.privateKey);
const signing = (value: Stage0ReleaseAttestation) => { const bytes=encodeStage0ReleaseEnvelope(value); return {bytes,signature:sign(null,bytes,key.privateKey)}; };

const damageKinds = ['missing-row','duplicate-row','missing-case','duplicate-case','wrong-route','wrong-schema','wrong-runtime','wrong-mode','wrong-deadline',
    'wrong-source','mixed-artifact','duplicate-run','duplicate-selector','wrong-output'] as const;
function damage(kind: typeof damageKinds[number], rowIndex: number, caseIndex: number): Stage0ReleaseAttestation {
    const executors = [...payload.executors];
    const original = executors[rowIndex]!;
    const row = { binding:{...original.binding},evidence:original.evidence.map(evidence=>({...evidence})) };
    const receipt = row.evidence[caseIndex]!;
    executors[rowIndex]=row;
    switch(kind){
        case 'missing-row': executors.splice(rowIndex,1); break;
        case 'duplicate-row': executors[rowIndex]=executors[(rowIndex+1)%68]!; break;
        case 'missing-case': row.evidence.splice(caseIndex,1); break;
        case 'duplicate-case': row.evidence[caseIndex]=row.evidence[(caseIndex+1)%11]!; break;
        case 'wrong-route': row.binding={...row.binding,route:'POST /wrong'}; break;
        case 'wrong-schema': row.binding={...row.binding,schemaHash:'f'.repeat(64)}; break;
        case 'wrong-runtime': row.binding={...row.binding,runtime:row.binding.runtime==='rust'?'python':'rust'}; break;
        case 'wrong-mode': row.binding={...row.binding,mode:'legacy' as HandlerIdentity['mode']}; break;
        case 'wrong-deadline': row.binding={...row.binding,deadline:{kind:'bounded',source:'test'}}; break;
        case 'wrong-source': row.evidence[caseIndex]={...receipt,sourceDigest:'e'.repeat(64)}; break;
        case 'mixed-artifact': row.evidence[caseIndex]={...receipt,artifactDigest:'f'.repeat(64)}; break;
        case 'duplicate-run': row.evidence[caseIndex]={...receipt,fixtureRunId:executors[(rowIndex+1)%68]!.evidence[caseIndex]!.fixtureRunId}; break;
        case 'duplicate-selector': row.evidence[caseIndex]={...receipt,fixture:row.evidence[(caseIndex+1)%11]!.fixture}; break;
        case 'wrong-output': row.evidence[caseIndex]={...receipt,outputDigest:''}; break;
    }
    return { ...payload,executors };
}

describe('release attestation offline boundary',()=>{
    it('P-GOALATTEST-01 rejects every signed incomplete or mixed evidence variant with a trusted test key',()=>{
        expect(validUnsignedStage0Release(valid,identity)).toBe(true);
        expect(verifyStage0ReleaseWithTrustedKey(valid,validSig,identity,INITIAL,key.publicKey)).toEqual({revision:2,envelopeSha256:sha256(valid)});
        for(const kind of damageKinds){const candidate=signing(damage(kind,34,4));
            expect(validUnsignedStage0Release(candidate.bytes,identity),kind).toBe(false);
            expect(verifyStage0ReleaseWithTrustedKey(candidate.bytes,candidate.signature,identity,INITIAL,key.publicKey),kind).toBeNull();}
    });
    it('P-GOALATTEST-02 pins the existing key and rejects unrelated signatures and alternate JSON',async()=>{
        const appSource=await readFile(new URL('../../../apps/nous-mac/Sources/NousMac/BrainRelease.swift',import.meta.url),'utf8');
        expect(appSource).toContain(`publicKeyBase64 = "${STAGE0_RELEASE_PUBLIC_KEY_BASE64}"`);
        expect(verifyStage0Release(valid,validSig,identity,INITIAL)).toBeNull();
        expect(verifyStage0ReleaseWithTrustedKey(valid,sign(null,valid,other.privateKey),identity,INITIAL,key.publicKey)).toBeNull();
        const changed=Buffer.concat([valid,Buffer.from('\n')]);
        expect(verifyStage0ReleaseWithTrustedKey(changed,sign(null,changed,key.privateKey),identity,INITIAL,key.publicKey)).toBeNull();
        const duplicate=Buffer.from(valid.toString().replace('"format":1','"format":1,"format":1'));
        expect(verifyStage0ReleaseWithTrustedKey(duplicate,sign(null,duplicate,key.privateKey),identity,INITIAL,key.publicKey)).toBeNull();
        const unrelated=Buffer.from('a signed Python release archive');
        expect(verifyStage0ReleaseWithTrustedKey(unrelated,sign(null,unrelated,key.privateKey),identity,INITIAL,key.publicKey)).toBeNull();
        const paths=['../../../brain/src/noesis_brain/tools','../../../brain-rs/server/src'];
        const bytes=generatedStage0Bytes();
        for(const path of paths){
            expect((await readFile(new URL(path+'/stage0_policy.generated.json',import.meta.url))).equals(bytes.policy)).toBe(true);
            expect((await readFile(new URL(path+'/stage0_privacy.generated.json',import.meta.url))).equals(bytes.privacy)).toBe(true);
        }
    });
    it('P-GOALATTEST-01 actual producer never accepts caller-supplied evidence and holds incomplete reviewed registrations',async()=>{
        const root=fileURLToPath(new URL('../../../',import.meta.url));
        const bad={grid:'/missing',rust:'/missing',python:'/missing'};
        await expect(prepareStage0ReleaseAttestation(root,'bad commit',1,bad)).rejects.toThrow('stage0_invalid_release_identity');
        if(STAGE0_RUNTIME_FIXTURES.length!==68) await expect(prepareStage0ReleaseAttestation(root,identity.gitCommit,1,bad)).rejects.toThrow('stage0_hold:');
    });
});

it('P-GOALATTEST-01 generated exact row/case and receipt mutations never achieve full shape',()=>{
    fc.assert(fc.property(fc.constantFrom(...damageKinds),fc.integer({min:0,max:67}),fc.integer({min:0,max:10}),(kind,row,testCase)=>{
        expect(validUnsignedStage0Release(encodeStage0ReleaseEnvelope(damage(kind,row,testCase)),identity)).toBe(false);
    }),{seed,numRuns});
},120000);

const signed=[1,2,3].map(revision=>signing(syntheticPayload(revision)));
const conflicting=signing({...syntheticPayload(2),executors:syntheticPayload(2).executors.map((row,i)=>i===0?{...row,binding:{...row.binding,handler:'changed signed handler'}}:row)});
const variants=[...signed,conflicting];
const badSignature=Buffer.from(validSig);badSignature[0]^=1;
const contexts: Stage0ReleaseIdentity[] = [identity,{...identity,gitCommit:'3'.repeat(40)},{...identity,gitTree:'4'.repeat(40)},
    {...identity,policyDigest:'1'.repeat(64)},{...identity,privacyDigest:'2'.repeat(64)},
    ...(['rust','python','grid'] as const).map(role=>({...identity,artifacts:{...identity.artifacts,[role]:{...identity.artifacts[role],sha256:'f'.repeat(64)}}}))];

it('P-GOALATTEST-03 explicit state rejects corrupt bootstrap, rollback and same-revision equivocation',()=>{
    const accepted=verifyStage0ReleaseWithTrustedKey(valid,validSig,identity,INITIAL,key.publicKey)!;
    expect(verifyStage0ReleaseWithTrustedKey(valid,validSig,identity,accepted,key.publicKey)).toEqual(accepted);
    expect(verifyStage0ReleaseWithTrustedKey(signed[0]!.bytes,signed[0]!.signature,identity,accepted,key.publicKey)).toBeNull();
    expect(verifyStage0ReleaseWithTrustedKey(conflicting.bytes,conflicting.signature,identity,accepted,key.publicKey)).toBeNull();
    expect(verifyStage0ReleaseWithTrustedKey(signed[2]!.bytes,signed[2]!.signature,identity,accepted,key.publicKey)?.revision).toBe(3);
    for(const state of [{revision:0,envelopeSha256:sha256(valid)},{revision:2,envelopeSha256:null},{revision:-1,envelopeSha256:null},{revision:2,envelopeSha256:'bad'}]){
        expect(verifyStage0ReleaseWithTrustedKey(valid,validSig,identity,state,key.publicKey)).toBeNull();
    }
});

it('P-GOALATTEST-02/P-GOALATTEST-03 generated restart, replay, rollback, equivocation and pair-mismatch sequences preserve a monotonic receipt',()=>{
    fc.assert(fc.property(fc.array(fc.record({ variant:fc.integer({min:0,max:3}),context:fc.integer({min:0,max:contexts.length-1}),badSig:fc.boolean() }),{minLength:1,maxLength:3}),steps=>{
        let mark:Stage0ReleaseHighWaterMark=INITIAL;
        for(const step of steps){
            const {bytes,signature}=variants[step.variant]!;
            const revision=step.variant===3?2:step.variant+1, digest=sha256(bytes), previous=mark;
            const expected=step.context===0&&!step.badSig&&(revision>previous.revision||revision===previous.revision&&digest===previous.envelopeSha256);
            const result=verifyStage0ReleaseWithTrustedKey(bytes,step.badSig?badSignature:signature,contexts[step.context]!,mark,key.publicKey);
            expect(result!==null).toBe(expected);
            if(result){expect(result.revision).toBeGreaterThanOrEqual(previous.revision);expect(result.envelopeSha256).toBe(digest);mark=JSON.parse(JSON.stringify(result));}
            else expect(mark).toEqual(previous);
        }
    }),{seed,numRuns});
},120000);
