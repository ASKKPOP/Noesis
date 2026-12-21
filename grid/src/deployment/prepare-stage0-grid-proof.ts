/** Protected deploy-controller command, executed by the exact verified Grid image
 * in an ephemeral host-helper container. It queries the fixed Docker Unix socket. */
import http from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { canonicalStringify } from '../export/canonical-json.js';
import { coversGridImageCode, prepareGridDeploymentEvidence, sameDockerObservation, type DockerObservation, type DockerImageDescriptor } from './stage0-grid-proof.js';

const ID=/^[a-f0-9]{64}$/;
const DIGEST=/^sha256:[a-f0-9]{64}$/;
function docker(path:string):Promise<unknown>{
    return new Promise((resolve,reject)=>{
        const request=http.request({socketPath:'/var/run/docker.sock',path,method:'GET',timeout:10_000},response=>{
            if(response.statusCode!==200){response.resume();reject(new Error('docker_observation_refused'));return;}
            const parts:Buffer[]=[];let length=0;
            response.on('data',(part:Buffer)=>{length+=part.length;if(length>2*1024*1024){response.destroy();reject(new Error('docker_observation_too_large'));}else parts.push(part);});
            response.on('end',()=>{try{resolve(JSON.parse(Buffer.concat(parts).toString('utf8')));}catch(error){reject(error);}});
            response.on('error',reject);
        });
        request.on('timeout',()=>request.destroy(new Error('docker_observation_timeout')));
        request.on('error',reject);request.end();
    });
}
function record(value:unknown):Record<string,unknown>{
    if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('stage0_docker_object_invalid');
    return value as Record<string,unknown>;
}
function stringList(value:unknown):string[]{
    if(!Array.isArray(value)||!value.every((entry:unknown):entry is string=>typeof entry==='string'))throw new Error('stage0_docker_list_invalid');
    return value;
}
function descriptor(value:unknown):DockerImageDescriptor|null{
    if(value==null)return null;
    const entry=record(value);
    if(typeof entry.digest!=='string'||!DIGEST.test(entry.digest)||typeof entry.mediaType!=='string'||typeof entry.size!=='number'||!Number.isSafeInteger(entry.size)||entry.size<=0)throw new Error('stage0_image_manifest_descriptor_invalid');
    return {digest:entry.digest,mediaType:entry.mediaType,size:entry.size};
}
async function observe(id:string):Promise<DockerObservation>{
    const container=record(await docker(`/containers/${id}/json`));
    if(container.Id!==id||typeof container.Image!=='string'||!DIGEST.test(container.Image))throw new Error('stage0_container_identity_changed');
    const image=record(await docker(`/images/${container.Image}/json`));
    if(image.Id!==container.Image)throw new Error('stage0_image_identity_changed');
    const changes=await docker(`/containers/${id}/changes`);
    if(changes!==null&&!Array.isArray(changes))throw new Error('stage0_container_diff_unavailable');
    const codeChanges=(changes??[]).map((value:unknown)=>{
        const entry=record(value);
        if(typeof entry.Path!=='string'||!entry.Path.startsWith('/')||typeof entry.Kind!=='number'||![0,1,2].includes(entry.Kind))throw new Error('stage0_container_diff_invalid');
        return entry.Path;
    }).filter(coversGridImageCode).sort();
    if(!Array.isArray(container.Mounts))throw new Error('stage0_mounts_unavailable');
    const config=record(container.Config),state=record(container.State),host=record(container.HostConfig);
    if(typeof config.Hostname!=='string'||typeof config.User!=='string'||typeof state.Running!=='boolean'||typeof host.Privileged!=='boolean')throw new Error('stage0_container_config_invalid');
    return {containerId:id,hostname:config.Hostname,imageId:container.Image,containerManifest:descriptor(container.ImageManifestDescriptor),imageManifest:descriptor(image.Descriptor),running:state.Running,user:config.User,
        privileged:host.Privileged,capAdd:host.CapAdd==null?null:stringList(host.CapAdd),
        mountDestinations:stringList(container.Mounts.map((entry:unknown)=>record(entry).Destination)),repoDigests:stringList(image.RepoDigests),codeChanges};
}
async function main():Promise<void>{
    const [id,envelopePath,signaturePath,manifestPath,output,...extra]=process.argv.slice(2);
    if(!id||!ID.test(id)||!envelopePath||!signaturePath||!manifestPath||!output||extra.length)throw new Error('stage0_grid_proof_arguments');
    const [envelope,signature,manifest]=await Promise.all([readFile(envelopePath),readFile(signaturePath),readFile(manifestPath)]);
    const before=await observe(id);
    const evidence=prepareGridDeploymentEvidence(envelope,signature,manifest,before);
    if(!evidence||!sameDockerObservation(before,await observe(id)))throw new Error('stage0_grid_proof_hold');
    await writeFile(output,canonicalStringify(evidence),{flag:'wx',mode:0o400});
}
void main().catch(()=>{console.error('stage0_grid_deployment_evidence_hold');process.exitCode=1;});
