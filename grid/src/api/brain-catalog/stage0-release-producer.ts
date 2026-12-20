/** Trusted offline preparation only. Signing and publication belong to the protected paired-release workflow. */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open, readFile, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { evaluateStage0Readiness } from './stage0-readiness.js';
import { runtimeFixtureRegistrations, STAGE0_RUNTIME_FIXTURES } from './stage0-readiness-evidence.js';
import { encodeStage0ReleaseEnvelope, generatedStage0Bytes, STAGE0_GENERATED_DIGESTS, validUnsignedStage0Release,
    type ReleaseArtifactIdentity, type Stage0ReleaseAttestation, type Stage0ReleaseIdentity } from './stage0-release-attestation.js';

const execute = promisify(execFile);
const gitCommitPattern = /^[0-9a-f]{40}$/;
type ReleaseArtifactPaths = Readonly<Record<'grid' | 'rust' | 'python', string>>;

async function checkoutIdentity(root: string, commit: string): Promise<{ gitCommit: string; gitTree: string }> {
    const git = async (...args: string[]) => (await execute('git',args,{ cwd:root, maxBuffer:4 * 1024 * 1024 })).stdout.trim();
    if (await git('rev-parse','--show-toplevel') !== root || await git('status','--porcelain=v1','--untracked-files=all') !== '') throw new Error('stage0_checkout_not_clean');
    const gitCommit = await git('rev-parse','HEAD'), gitTree = await git('rev-parse','HEAD^{tree}');
    if (gitCommit !== commit || !gitCommitPattern.test(gitTree)) throw new Error('stage0_checkout_commit_mismatch');
    return { gitCommit,gitTree };
}

async function releaseArtifact(path: string): Promise<ReleaseArtifactIdentity> {
    const file = await open(path,constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
        const before = await file.stat();
        if (!before.isFile() || before.size <= 0 || !Number.isSafeInteger(before.size)) throw new Error('stage0_invalid_release_artifact');
        const hash = createHash('sha256');
        let bytes = 0;
        for await (const chunk of file.createReadStream({ autoClose:false })) { hash.update(chunk); bytes += chunk.length; }
        const after = await file.stat();
        if (bytes !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs) throw new Error('stage0_release_artifact_changed');
        return { sha256:hash.digest('hex'),bytes };
    } finally { await file.close(); }
}

async function generateIdentity(root: string, expectedCommit: string, paths: ReleaseArtifactPaths): Promise<Stage0ReleaseIdentity> {
    const checkout = await checkoutIdentity(root,expectedCommit);
    const generated = generatedStage0Bytes();
    for (const directory of ['brain/src/noesis_brain/tools','brain-rs/server/src']) {
        if (!(await readFile(resolve(root,directory,'stage0_policy.generated.json'))).equals(generated.policy) ||
            !(await readFile(resolve(root,directory,'stage0_privacy.generated.json'))).equals(generated.privacy)) throw new Error('stage0_generated_policy_drift');
    }
    const [grid,rust,python] = await Promise.all([releaseArtifact(paths.grid),releaseArtifact(paths.rust),releaseArtifact(paths.python)]);
    return { ...checkout,...STAGE0_GENERATED_DIGESTS,artifacts:{grid,rust,python} };
}

/** P-GOALATTEST-01. The only producer runs the actual reviewed fixtures itself.
 * `paths` must be the direct immutable outputs of protected paired build jobs at expectedCommit.
 * There is no API for a readiness report, declared artifact hash, private key, or runtime subset.
 * No signing or release permission is granted by the returned bytes. */
export async function prepareStage0ReleaseAttestation(root: string, expectedCommit: string, releaseRevision: number, paths: ReleaseArtifactPaths): Promise<Buffer> {
    if (!gitCommitPattern.test(expectedCommit) || !Number.isSafeInteger(releaseRevision) || releaseRevision <= 0) throw new Error('stage0_invalid_release_identity');
    const canonicalRoot = await realpath(root);
    const producerRoot = await realpath(resolve(__dirname,'../../../..'));
    if (producerRoot !== canonicalRoot) throw new Error('stage0_producer_checkout_mismatch');
    // An incomplete reviewed registry cannot pass; do not compile/run hundreds of known partial cases just to hold.
    if (STAGE0_RUNTIME_FIXTURES.length !== 68) throw new Error(`stage0_hold:${STAGE0_RUNTIME_FIXTURES.length}/68 reviewed registrations`);
    const identity = await generateIdentity(canonicalRoot,expectedCommit,paths);
    const report = await evaluateStage0Readiness(runtimeFixtureRegistrations(canonicalRoot,STAGE0_RUNTIME_FIXTURES));
    if (!report.ready || !report.shapeReady || report.unexpected.length || report.executors.length !== 68 ||
        report.executors.some(row => !row.certified || !row.binding || row.evidence.length !== 11)) throw new Error('stage0_runtime_readiness_hold');
    const runtimeSources = {
        rust:report.executors.find(row => row.runtime === 'rust')!.evidence[0]!.sourceDigest,
        python:report.executors.find(row => row.runtime === 'python')!.evidence[0]!.sourceDigest,
    };
    const payload: Stage0ReleaseAttestation = { ...identity,format:1,designRevision:9,releaseRevision,runtimeSources,
        executors:report.executors.map(row => ({ binding:row.binding!,evidence:row.evidence })) };
    const envelope = encodeStage0ReleaseEnvelope(payload);
    const after = await generateIdentity(canonicalRoot,expectedCommit,paths);
    if (!validUnsignedStage0Release(envelope,after)) throw new Error('stage0_paired_release_changed_or_incomplete');
    return envelope;
}
