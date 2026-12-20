/** Second offline check: exact unsigned producer envelope against measured paired artifacts. */
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open, readFile } from 'node:fs/promises';
import { validUnsignedStage0Release, STAGE0_GENERATED_DIGESTS } from '../src/api/brain-catalog/stage0-release-attestation.js';

async function measure(path: string) {
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
        const before = await file.stat();
        if (!before.isFile() || before.size <= 0 || !Number.isSafeInteger(before.size)) {
            throw new Error('invalid_paired_artifact');
        }
        const hash = createHash('sha256');
        let count = 0;
        for await (const chunk of file.createReadStream({ autoClose: false })) {
            hash.update(chunk);
            count += chunk.length;
        }
        const after = await file.stat();
        if (count !== before.size || after.size !== before.size ||
            after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs) {
            throw new Error('paired_artifact_changed');
        }
        return { sha256: hash.digest('hex'), bytes: count };
    } finally {
        await file.close();
    }
}

async function main() {
    const [gitCommit, gitTree, revision, grid, rust, python, envelope, ...rest] = process.argv.slice(2);
    if (!gitCommit || !gitTree || !revision || !grid || !rust || !python || !envelope || rest.length ||
        !/^[a-f0-9]{40}$/.test(gitCommit) || !/^[a-f0-9]{40}$/.test(gitTree) ||
        !/^[1-9][0-9]*$/.test(revision) || !Number.isSafeInteger(Number(revision))) {
        throw new Error('invalid_prepared_release_inputs');
    }
    const [g, r, p] = await Promise.all([measure(grid), measure(rust), measure(python)]);
    const identity = await measure(envelope);
    if (identity.bytes > 2 * 1024 * 1024) throw new Error('prepared_release_envelope_exceeds_bound');
    const bytes = await readFile(envelope);
    if (bytes.length !== identity.bytes || createHash('sha256').update(bytes).digest('hex') !== identity.sha256) {
        throw new Error('prepared_release_envelope_changed');
    }
    if (!validUnsignedStage0Release(bytes, {
        gitCommit, gitTree, ...STAGE0_GENERATED_DIGESTS, artifacts: { grid: g, rust: r, python: p },
    })) {
        throw new Error('prepared_release_envelope_mismatch');
    }
    // The canonical parser above has accepted all exact readiness rows and cases.
    const payload = JSON.parse(bytes.subarray(Buffer.byteLength('NOESIS-STAGE0-RELEASE-v1\n')).toString('utf8'));
    if (payload.releaseRevision !== Number(revision)) throw new Error('prepared_release_revision_mismatch');
}

void main().catch(error => {
    console.error(error instanceof Error ? error.message : 'stage0_prepared_release_hold');
    process.exitCode = 1;
});
