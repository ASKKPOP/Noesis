/** Protected deployment evidence, never a Grid self-reported image fingerprint. */
import type { KeyObject } from 'node:crypto';
import { constants,type Stats } from 'node:fs';
import { access,lstat, open } from 'node:fs/promises';
import { hostname } from 'node:os';
import { canonicalStringify } from '../export/canonical-json.js';
import { inspectStage0Release, inspectStage0ReleaseWithTrustedKey, sha256, type Stage0ReleaseAttestation } from '../api/brain-catalog/stage0-release-attestation.js';

export const GRID_PROOF_PATH = '/app/.stage0-release-proof.json';
export const GRID_PROOF_ROUTE = '/api/v1/brain/stage0-release-proof';
const MAX_ENVELOPE = 2 * 1024 * 1024;
const MAX_MANIFEST = 1024 * 1024;
const MAX_FILE = 5 * 1024 * 1024;
const HEX = /^[0-9a-f]{64}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const REPO_DIGEST = /^[a-zA-Z0-9._:/-]+@sha256:[0-9a-f]{64}$/;
const IMAGE_MANIFEST = ['application/vnd.oci.image.manifest.v1+json','application/vnd.docker.distribution.manifest.v2+json'];
const PROTECTED_CODE_ROOTS=['/app','/usr','/lib','/bin','/sbin','/etc'];
export function coversGridImageCode(path:string):boolean {return path==='/'||PROTECTED_CODE_ROOTS.some(root=>path===root||path.startsWith(root+'/'));}
const IMAGE_CONFIG = ['application/vnd.oci.image.config.v1+json','application/vnd.docker.container.image.v1+json'];

export interface DockerImageDescriptor {
    readonly digest: string;
    readonly mediaType: string;
    readonly size: number;
}
export interface DockerObservation {
    readonly containerId: string;
    readonly hostname: string;
    readonly imageId: string;
    readonly containerManifest: DockerImageDescriptor | null;
    readonly imageManifest: DockerImageDescriptor | null;
    readonly repoDigests: readonly string[];
    readonly running: boolean;
    readonly user: string;
    readonly privileged: boolean;
    readonly capAdd: readonly string[] | null;
    readonly mountDestinations: readonly string[];
    readonly codeChanges: readonly string[];
}
/** P-GRIDPROOF-04: compare the complete observations without relying on daemon list order. */
export function sameDockerObservation(before:DockerObservation,after:DockerObservation):boolean {
    const normalize=(value:DockerObservation)=>({
        ...value,
        mountDestinations:[...value.mountDestinations].sort(),
        repoDigests:[...value.repoDigests].sort(),
        codeChanges:[...value.codeChanges].sort(),
        capAdd:value.capAdd===null?null:[...value.capAdd].sort(),
    });
    return canonicalStringify(normalize(before))===canonicalStringify(normalize(after));
}
export interface GridDeploymentEvidence {
    readonly format: 1;
    readonly container: DockerObservation;
    readonly envelope: string;
    readonly signature: string;
    readonly manifest: string;
}
/** Exact snake_case wire fields used by both Brain consumers. The Grid name, caller and
 * challenge are supplied by the authenticated route handler, not by deployment data. */
export interface GridReleaseProofFields {
    readonly git_commit: string;
    readonly git_tree: string;
    readonly policy_digest: string;
    readonly privacy_digest: string;
    readonly artifact: {readonly sha256:string; readonly bytes:number};
    readonly revision: number;
    readonly envelope_sha256: string;
}
const keys = (value:unknown, expected:readonly string[]):value is Record<string,unknown> => value!==null && typeof value==='object' && !Array.isArray(value) && Object.keys(value).length===expected.length && expected.every(key=>Object.hasOwn(value,key));
const text = (value:unknown, pattern:RegExp):value is string => typeof value==='string' && pattern.test(value);
const size = (value:unknown):value is number => Number.isSafeInteger(value) && Number(value)>0;
function decode(value:unknown, max:number):Buffer|null {
    if(typeof value!=='string'||value.length>Math.ceil(max/3)*4)return null;
    const bytes=Buffer.from(value,'base64');
    return bytes.length>0&&bytes.length<=max&&bytes.toString('base64')===value?bytes:null;
}

/** P-GRIDPROOF-01. An OCI index is not the measured platform image manifest. */
function manifestDetails(bytes:Buffer):{configId:string;mediaType:string}|null {
    try {
        if(bytes.length===0||bytes.length>MAX_MANIFEST)return null;
        const textValue=bytes.toString('utf8');
        if(!bytes.equals(Buffer.from(textValue)))return null;
        const value:unknown=JSON.parse(textValue);
        if(!value||typeof value!=='object'||Array.isArray(value))return null;
        const v=value as Record<string,unknown>,config=v.config;
        if(v.schemaVersion!==2||typeof v.mediaType!=='string'||!IMAGE_MANIFEST.includes(v.mediaType)||!config||typeof config!=='object'||Array.isArray(config))return null;
        const c=config as Record<string,unknown>;
        if(!text(c.digest,DIGEST)||!size(c.size)||typeof c.mediaType!=='string'||!IMAGE_CONFIG.includes(c.mediaType)||!Array.isArray(v.layers)||!v.layers.length)return null;
        if(!v.layers.every(layer=>layer&&typeof layer==='object'&&text(layer.digest,DIGEST)&&size(layer.size)&&typeof layer.mediaType==='string'))return null;
        return {configId:c.digest,mediaType:v.mediaType};
    }catch{return null;}
}

function observationMatches(value:unknown,manifest:Buffer,currentHostname:string):value is DockerObservation {
    const details=manifestDetails(manifest);
    if(!details||!keys(value,['containerId','hostname','imageId','containerManifest','imageManifest','repoDigests','running','user','privileged','capAdd','mountDestinations','codeChanges'])||!text(value.containerId,HEX)||
        value.hostname!==value.containerId.slice(0,12)||value.hostname!==currentHostname||value.running!==true||value.user!=='nous'||!text(value.imageId,DIGEST)||
        value.privileged!==false||!(value.capAdd===null||Array.isArray(value.capAdd)&&value.capAdd.length===0)||
        !Array.isArray(value.mountDestinations)||value.mountDestinations.some(p=>typeof p!=='string'||coversGridImageCode(p))||
        !Array.isArray(value.codeChanges)||value.codeChanges.length!==0||!Array.isArray(value.repoDigests)||!value.repoDigests.length||!value.repoDigests.every(d=>text(d,REPO_DIGEST)))return false;
    const manifestId=`sha256:${sha256(manifest)}`;
    const exactDescriptor=(descriptor:unknown)=>keys(descriptor,['digest','mediaType','size'])&&descriptor.digest===manifestId&&descriptor.mediaType===details.mediaType&&descriptor.size===manifest.length;
    // P-GRIDPROOF-03: classic stores use the config digest. Docker's containerd
    // store uses the exact platform manifest digest and exposes both descriptors.
    const classic=value.imageId===details.configId && (value.containerManifest===null||exactDescriptor(value.containerManifest)) && (value.imageManifest===null||exactDescriptor(value.imageManifest));
    const containerd=value.imageId===manifestId && exactDescriptor(value.containerManifest) && exactDescriptor(value.imageManifest);
    return (classic||containerd) && value.repoDigests.some((d:string)=>d.endsWith(`@${manifestId}`));
}

type Inspector=(envelope:Buffer,signature:Buffer)=>Stage0ReleaseAttestation|null;
function readEvidence(raw:unknown,currentHostname:string,inspect:Inspector):GridReleaseProofFields|null {
    if(!keys(raw,['format','container','envelope','signature','manifest'])||raw.format!==1)return null;
    const envelope=decode(raw.envelope,MAX_ENVELOPE),signature=decode(raw.signature,64),manifest=decode(raw.manifest,MAX_MANIFEST);
    if(!envelope||!signature||signature.length!==64||!manifest||!observationMatches(raw.container,manifest,currentHostname))return null;
    const release=inspect(envelope,signature);
    const measured={sha256:sha256(manifest),bytes:manifest.length};
    if(!release||release.artifacts.grid.sha256!==measured.sha256||release.artifacts.grid.bytes!==measured.bytes)return null;
    return {git_commit:release.gitCommit,git_tree:release.gitTree,policy_digest:release.policyDigest,privacy_digest:release.privacyDigest,
        artifact:measured,revision:release.releaseRevision,envelope_sha256:sha256(envelope)};
}

/** Only the protected host preparer calls this using actual inspected fields. It cannot sign or publish. */
export function prepareGridDeploymentEvidence(envelope:Buffer,signature:Buffer,manifest:Buffer,container:DockerObservation):GridDeploymentEvidence|null {
    const raw:GridDeploymentEvidence={format:1,container,envelope:envelope.toString('base64'),signature:signature.toString('base64'),manifest:manifest.toString('base64')};
    return readEvidence(raw,container.hostname,inspectStage0Release)?raw:null;
}

/** Test/integration verifier takes a locally trusted verification key; production provider below pins the release key. */
export function verifyGridDeploymentEvidenceWithTrustedKey(raw:unknown,currentHostname:string,trustedKey:KeyObject):GridReleaseProofFields|null {
    return readEvidence(raw,currentHostname,(bytes,signature)=>inspectStage0ReleaseWithTrustedKey(bytes,signature,trustedKey));
}

type EvidenceStat=Pick<Stats,'uid'|'mode'|'size'|'dev'|'ino'|'ctimeMs'|'mtimeMs'|'isFile'|'isDirectory'>;
/** Shared actual file-boundary check. A mutable or replaced file never establishes proof. */
export function protectedGridEvidenceMetadata(directory:EvidenceStat,before:EvidenceStat,after:EvidenceStat,bytes:number):boolean {
    return directory.isDirectory()&&directory.uid===0&&(directory.mode&0o022)===0&&before.isFile()&&before.uid===0&&(before.mode&0o777)===0o444&&
        before.size>0&&before.size<=MAX_FILE&&after.isFile()&&after.uid===0&&(after.mode&0o777)===0o444&&after.dev===before.dev&&after.ino===before.ino&&after.size===before.size&&after.ctimeMs===before.ctimeMs&&after.mtimeMs===before.mtimeMs&&bytes===before.size;
}

/** The Grid runs as non-root `nous` inside a container. `/app` is root-owned and this
 * fixed non-volume file is inserted only by the deployment controller into the exact
 * measured running container. A new/replaced container starts with no proof. */
export async function currentProtectedGridProof():Promise<GridReleaseProofFields|null> {
    try {
        if(typeof process.getuid!=='function'||process.getuid()===0)return null;
        // A Grid process with Docker control could bypass root-owned file protection.
        try { await access('/var/run/docker.sock',constants.W_OK); return null; }
        catch (error) { if(!['ENOENT','EACCES','EPERM'].includes((error as NodeJS.ErrnoException).code??''))return null; }
        const directory=await lstat('/app');
        if(!directory.isDirectory()||directory.uid!==0||(directory.mode&0o022)!==0)return null;
        const file=await open(GRID_PROOF_PATH,constants.O_RDONLY|constants.O_NOFOLLOW);
        try {
            const before=await file.stat();
            if(!protectedGridEvidenceMetadata(directory,before,before,before.size))return null;
            const bytes=await file.readFile();
            const after=await lstat(GRID_PROOF_PATH);
            if(!protectedGridEvidenceMetadata(directory,before,after,bytes.length))return null;
            const raw:unknown=JSON.parse(bytes.toString('utf8'));
            if(!bytes.equals(Buffer.from(canonicalStringify(raw))))return null;
            return readEvidence(raw,hostname(),inspectStage0Release);
        }finally{await file.close();}
    }catch{return null;}
}
