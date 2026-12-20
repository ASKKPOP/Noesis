/** Trusted paired-release job only: prepares canonical unsigned bytes; never reads a key. */
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { prepareStage0ReleaseAttestation } from '../src/api/brain-catalog/stage0-release-producer.js';

async function main(): Promise<void> {
    const [commit,revision,grid,rust,python,output,...extra] = process.argv.slice(2);
    if (!commit || !revision || !grid || !rust || !python || !output || extra.length || !/^[1-9][0-9]*$/.test(revision)) {
        throw new Error('usage: prepare-stage0-release-attestation.ts COMMIT REVISION GRID_ARTIFACT RUST_ARTIFACT PYTHON_ARTIFACT OUTPUT');
    }
    const envelope = await prepareStage0ReleaseAttestation(resolve(process.cwd(),'..'),commit,Number(revision),{
        grid:resolve(grid),rust:resolve(rust),python:resolve(python),
    });
    await writeFile(resolve(output),envelope,{ flag:'wx',mode:0o600 });
}
void main().catch(error => { console.error(error instanceof Error ? error.message : 'stage0_attestation_hold'); process.exitCode = 1; });
