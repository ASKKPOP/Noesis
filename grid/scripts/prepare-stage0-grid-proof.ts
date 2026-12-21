/** Protected release host preparation. Reads the fixed local Docker daemon and writes an
 * evidence file exclusively; never signs, changes a container, or activates a release. */
import { execFile } from 'node:child_process';
import { readFile,writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { canonicalStringify } from '../src/export/canonical-json.js';
import { prepareGridDeploymentEvidence,coversGridImageCode,type DockerObservation } from '../src/deployment/stage0-grid-proof.js';
const execute=promisify(execFile);
const docker=async(...args:string[])=>JSON.parse((await execute('docker',['--host','unix:///var/run/docker.sock',...args],{timeout:10000,maxBuffer:1024*1024})).stdout);
async function observe(id:string):Promise<DockerObservation>{
    const container=await docker('container','inspect','--format','{"containerId":{{json .Id}},"hostname":{{json .Config.Hostname}},"imageId":{{json .Image}},"running":{{json .State.Running}},"user":{{json .Config.User}},"privileged":{{json .HostConfig.Privileged}},"capAdd":{{json .HostConfig.CapAdd}},"mountDestinations":[{{range $i,$m := .Mounts}}{{if $i}},{{end}}{{json $m.Destination}}{{end}}]}',id);
    if(container.containerId!==id||typeof container.imageId!=='string'||!/^sha256:[0-9a-f]{64}$/.test(container.imageId))throw new Error('stage0_live_container_mismatch');
    const image=await docker('image','inspect','--format','{"imageId":{{json .Id}},"repoDigests":{{json .RepoDigests}}}',container.imageId);
    if(image.imageId!==container.imageId)throw new Error('stage0_live_image_mismatch');
    const diff=(await execute('docker',['--host','unix:///var/run/docker.sock','container','diff',id],{timeout:10000,maxBuffer:1024*1024})).stdout;
    const codeChanges=diff.split('\n').filter(Boolean).map(line=>{
        if(!/^[ACD] \/.+$/.test(line))throw new Error('stage0_unusable_container_diff');
        return line.slice(2);
    }).filter(coversGridImageCode).sort();
    return {...container,repoDigests:image.repoDigests,codeChanges};
}
async function main():Promise<void>{
    const [containerId,envelopePath,signaturePath,manifestPath,output,...extra]=process.argv.slice(2);
    if(!containerId||!(/^[0-9a-f]{64}$/.test(containerId))||!envelopePath||!signaturePath||!manifestPath||!output||extra.length)throw new Error('usage: prepare-stage0-grid-proof.ts EXACT_CONTAINER_ID SIGNED_ENVELOPE SIGNATURE RAW_SINGLE_PLATFORM_OCI_MANIFEST OUTPUT');
    const [envelope,signature,manifest]=await Promise.all([readFile(envelopePath),readFile(signaturePath),readFile(manifestPath)]);
    const before=await observe(containerId);
    const evidence=prepareGridDeploymentEvidence(envelope,signature,manifest,before);
    if(!evidence||canonicalStringify(before)!==canonicalStringify(await observe(containerId)))throw new Error('stage0_grid_deployment_evidence_hold');
    await writeFile(output,canonicalStringify(evidence),{flag:'wx',mode:0o400});
}
void main().catch(()=>{console.error('stage0_grid_deployment_evidence_hold');process.exitCode=1;});
