/** Protected deploy-controller command, executed by the exact verified Grid image
 * in an ephemeral host-helper container. It queries the fixed Docker Unix socket. */
import http from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { canonicalStringify } from '../export/canonical-json.js';
import { coversGridImageCode, prepareGridDeploymentEvidence, type DockerObservation } from './stage0-grid-proof.js';

const ID=/^[a-f0-9]{64}$/;
const DIGEST=/^sha256:[a-f0-9]{64}$/;
function docker(path:string):Promise<any>{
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
async function observe(id:string):Promise<DockerObservation>{
    const container=await docker(`/containers/${id}/json`);
    if(container.Id!==id||typeof container.Image!=='string'||!DIGEST.test(container.Image))throw new Error('stage0_container_identity_changed');
    const image=await docker(`/images/${container.Image}/json`);
    if(image.Id!==container.Image)throw new Error('stage0_image_identity_changed');
    const changes=await docker(`/containers/${id}/changes`);
    if(changes!==null&&!Array.isArray(changes))throw new Error('stage0_container_diff_unavailable');
    const codeChanges=(changes??[]).map((entry:any)=>{
        if(typeof entry?.Path!=='string'||!entry.Path.startsWith('/')||![0,1,2].includes(entry.Kind))throw new Error('stage0_container_diff_invalid');
        return entry.Path;
    }).filter(coversGridImageCode).sort();
    if(!Array.isArray(container.Mounts))throw new Error('stage0_mounts_unavailable');
    return {containerId:id,hostname:container.Config?.Hostname,imageId:container.Image,running:container.State?.Running,user:container.Config?.User,
        privileged:container.HostConfig?.Privileged,capAdd:container.HostConfig?.CapAdd??null,
        mountDestinations:container.Mounts.map((entry:any)=>entry.Destination),repoDigests:image.RepoDigests,codeChanges};
}
async function main():Promise<void>{
    const [id,envelopePath,signaturePath,manifestPath,output,...extra]=process.argv.slice(2);
    if(!id||!ID.test(id)||!envelopePath||!signaturePath||!manifestPath||!output||extra.length)throw new Error('stage0_grid_proof_arguments');
    const [envelope,signature,manifest]=await Promise.all([readFile(envelopePath),readFile(signaturePath),readFile(manifestPath)]);
    const before=await observe(id);
    const evidence=prepareGridDeploymentEvidence(envelope,signature,manifest,before);
    if(!evidence||canonicalStringify(before)!==canonicalStringify(await observe(id)))throw new Error('stage0_grid_proof_hold');
    await writeFile(output,canonicalStringify(evidence),{flag:'wx',mode:0o400});
}
void main().catch(()=>{console.error('stage0_grid_deployment_evidence_hold');process.exitCode=1;});
