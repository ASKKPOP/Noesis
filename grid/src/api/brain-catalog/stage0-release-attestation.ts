import { createHash, createPublicKey, type KeyObject } from 'node:crypto';
import { SUITES, verifyReleaseSignature } from '../../crypto/suite.js';
import { canonicalStringify } from '../../export/canonical-json.js';
import { CATALOG } from './index.js';
import { privacyProjectionFixture } from './privacy-projections.js';
import { STAGE0_ACTION_POLICY, stage0PolicyViolations } from './stage0-policy.js';
import { requiredReadinessCases, STAGE0_MODE, STAGE0_RUNTIMES, type HandlerIdentity } from './stage0-readiness-contract.js';
import type { ExecutorReadiness } from './stage0-readiness.js';

export const STAGE0_ATTESTATION_DOMAIN = 'NOESIS-STAGE0-RELEASE-v1\n';
/** Mirrors the existing pinned BrainRelease.swift release verification key. */
export const STAGE0_RELEASE_PUBLIC_KEY_BASE64 = 'gmJfQJAHn7iM88988dRJlnX/hH3m9SFCmxIuIlFawys=';
const releaseKey = createPublicKey({ key: { kty: SUITES.ed25519.kty, crv: SUITES.ed25519.crv,
    x: Buffer.from(STAGE0_RELEASE_PUBLIC_KEY_BASE64, 'base64').toString('base64url') }, format: 'jwk' });
const maxEnvelopeBytes = 2 * 1024 * 1024;
const hashPattern = /^[0-9a-f]{64}$/;
const gitPattern = /^[0-9a-f]{40}$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const artifactRoles = ['grid', 'rust', 'python'] as const;
const inventory = STAGE0_ACTION_POLICY.filter(row => row.classification === 'outside');

export function sha256(bytes: Buffer | string): string { return createHash('sha256').update(bytes).digest('hex'); }

/** Regenerate the same bytes as both existing Stage 0 generators. */
export function generatedStage0Bytes(): { policy: Buffer; privacy: Buffer } {
    const violations = stage0PolicyViolations(CATALOG);
    if (violations.length) throw new Error('stage0_policy_drift');
    const policy = STAGE0_ACTION_POLICY.map(row => ({ ...row,
        inputSchema: CATALOG.find(entry => entry.kind === 'act' && entry.name === row.name)!.input }));
    return { policy: Buffer.from(JSON.stringify(policy, null, 2) + '\n'),
        privacy: Buffer.from(JSON.stringify(privacyProjectionFixture(CATALOG), null, 2) + '\n') };
}

const generated = generatedStage0Bytes();
export const STAGE0_GENERATED_DIGESTS = Object.freeze({ policyDigest: sha256(generated.policy), privacyDigest: sha256(generated.privacy) });

export interface ReleaseArtifactIdentity { readonly sha256: string; readonly bytes: number }
/** This identity comes from independently known installed/paired release artifacts. Never extract it from an untrusted envelope. */
export interface Stage0ReleaseIdentity {
    readonly gitCommit: string;
    readonly gitTree: string;
    readonly policyDigest: string;
    readonly privacyDigest: string;
    readonly artifacts: Readonly<Record<typeof artifactRoles[number], ReleaseArtifactIdentity>>;
}
export interface Stage0AttestationRow {
    readonly binding: HandlerIdentity;
    readonly evidence: ExecutorReadiness['evidence'];
}
export interface Stage0ReleaseAttestation extends Stage0ReleaseIdentity {
    readonly format: 1;
    readonly designRevision: 9;
    readonly releaseRevision: number;
    readonly runtimeSources: Readonly<Record<'rust' | 'python', string>>;
    readonly executors: readonly Stage0AttestationRow[];
}
export interface Stage0ReleaseHighWaterMark {
    readonly revision: number;
    readonly envelopeSha256: string | null;
}

const positive = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const isHash = (value: unknown): value is string => typeof value === 'string' && hashPattern.test(value);
const isGit = (value: unknown): value is string => typeof value === 'string' && gitPattern.test(value) && value !== '0'.repeat(40);
const nonempty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 2048;
function keys(value: unknown, expected: readonly string[]): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value) &&
        Object.keys(value).length === expected.length && expected.every(key => Object.hasOwn(value,key));
}

function validIdentity(value: unknown): value is Stage0ReleaseIdentity {
    if (!keys(value, ['gitCommit','gitTree','policyDigest','privacyDigest','artifacts']) || !isGit(value.gitCommit) || !isGit(value.gitTree) ||
        value.policyDigest !== STAGE0_GENERATED_DIGESTS.policyDigest || value.privacyDigest !== STAGE0_GENERATED_DIGESTS.privacyDigest ||
        !keys(value.artifacts, artifactRoles)) return false;
    const digests: string[] = [];
    for (const role of artifactRoles) {
        const artifact = value.artifacts[role];
        if (!keys(artifact,['sha256','bytes']) || !isHash(artifact.sha256) || !positive(artifact.bytes)) return false;
        digests.push(artifact.sha256);
    }
    return new Set(digests).size === artifactRoles.length;
}

/** P-GOALATTEST-01. The signed document must cover the exact complete reviewed inventory. */
function completeEvidence(rows: unknown, sources: unknown): rows is readonly Stage0AttestationRow[] {
    if (!Array.isArray(rows) || rows.length !== 68 || inventory.length !== 34 || !keys(sources, STAGE0_RUNTIMES) ||
        !STAGE0_RUNTIMES.every(runtime => isHash(sources[runtime]))) return false;
    const remaining = new Set(STAGE0_RUNTIMES.flatMap(runtime => inventory.map(action => `${runtime}:${action.executor.id}`)));
    const runIds = new Set<string>(), selectors = new Set<string>();
    for (const row of rows) {
        if (!keys(row,['binding','evidence']) || !keys(row.binding,['runtime','mode','executorId','action','route','schemaHash','handler','role','trigger','deadline','receiptCheck'])) return false;
        const binding = row.binding;
        if ((binding.runtime !== 'rust' && binding.runtime !== 'python') || binding.mode !== STAGE0_MODE ||
            !remaining.delete(`${binding.runtime}:${binding.executorId}`)) return false;
        const action = inventory.find(candidate => candidate.executor.id === binding.executorId);
        if (!action || binding.action !== action.name || binding.route !== action.route || binding.schemaHash !== action.schemaHash ||
            ![binding.handler,binding.role,binding.trigger,binding.receiptCheck].every(nonempty) || !keys(binding.deadline,['kind','source']) ||
            (binding.deadline.kind !== 'bounded' && binding.deadline.kind !== 'not-applicable') || !nonempty(binding.deadline.source)) return false;
        const cases = new Set<string>(requiredReadinessCases({ kind:binding.deadline.kind, source:binding.deadline.source }));
        if (!Array.isArray(row.evidence) || row.evidence.length !== cases.size) return false;
        const artifacts = new Set<string>();
        for (const evidence of row.evidence) {
            if (!keys(evidence,['case','fixture','sourceDigest','artifactDigest','fixtureRunId','outputDigest']) || typeof evidence.case !== 'string' ||
                !cases.delete(evidence.case) || !nonempty(evidence.fixture) || evidence.sourceDigest !== sources[binding.runtime] || !isHash(evidence.artifactDigest) ||
                typeof evidence.fixtureRunId !== 'string' || !uuidPattern.test(evidence.fixtureRunId) || !isHash(evidence.outputDigest)) return false;
            const selector = `${binding.runtime}:${evidence.fixture}`;
            if (runIds.has(evidence.fixtureRunId) || selectors.has(selector)) return false;
            runIds.add(evidence.fixtureRunId); selectors.add(selector); artifacts.add(evidence.artifactDigest);
        }
        if (cases.size !== 0 || artifacts.size !== 1) return false;
    }
    return remaining.size === 0 && runIds.size === 68 * 11;
}

/** Canonical domain-separated bytes for the trusted CI signing step. No readiness or signature is minted here. */
export function encodeStage0ReleaseEnvelope(payload: Stage0ReleaseAttestation): Buffer {
    return Buffer.from(STAGE0_ATTESTATION_DOMAIN + canonicalStringify(payload));
}

function parseEnvelope(bytes: Buffer, expected?: Stage0ReleaseIdentity): Stage0ReleaseAttestation | null {
    const prefix = Buffer.from(STAGE0_ATTESTATION_DOMAIN);
    if (bytes.length > maxEnvelopeBytes || !bytes.subarray(0,prefix.length).equals(prefix) || (expected !== undefined && !validIdentity(expected))) return null;
    const value: unknown = JSON.parse(bytes.subarray(prefix.length).toString('utf8'));
    if (!keys(value,['format','designRevision','releaseRevision','gitCommit','gitTree','policyDigest','privacyDigest','artifacts','runtimeSources','executors']) ||
        value.format !== 1 || value.designRevision !== 9 || !positive(value.releaseRevision)) return null;
    const identity = { gitCommit:value.gitCommit, gitTree:value.gitTree, policyDigest:value.policyDigest, privacyDigest:value.privacyDigest, artifacts:value.artifacts };
    if (!validIdentity(identity) || (expected !== undefined && canonicalStringify(identity) !== canonicalStringify(expected)) || !completeEvidence(value.executors,value.runtimeSources)) return null;
    if (!keys(value.runtimeSources, STAGE0_RUNTIMES) || !isHash(value.runtimeSources.rust) || !isHash(value.runtimeSources.python)) return null;
    const payload: Stage0ReleaseAttestation = { ...identity, format: 1, designRevision: 9, releaseRevision: value.releaseRevision,
        runtimeSources: { rust: value.runtimeSources.rust, python: value.runtimeSources.python }, executors: value.executors };
    // Reject alternate JSON encodings, duplicate object keys, trailing bytes and malformed UTF-8.
    return bytes.equals(encodeStage0ReleaseEnvelope(payload)) ? payload : null;
}

/** P-GOALATTEST-02/03. The dependency is a locally trusted pinned Ed25519 key, never an envelope field.
 * This pure verifier returns a new high-water mark only; a caller must persist that mark atomically before activation.
 * A rejection never resets the prior mark. The explicit revision-zero state is for trusted first installation only. */
export function verifyStage0ReleaseWithTrustedKey(bytes: Buffer, signature: Buffer, expected: Stage0ReleaseIdentity,
    previous: Stage0ReleaseHighWaterMark, trustedKey: KeyObject): Stage0ReleaseHighWaterMark | null {
    try {
        if (!validIdentity(expected) || !keys(previous,['revision','envelopeSha256']) || !(previous.revision === 0 && previous.envelopeSha256 === null ||
            positive(previous.revision) && isHash(previous.envelopeSha256)) || bytes.length > maxEnvelopeBytes || !verifyReleaseSignature(trustedKey,bytes,signature)) return null;
        const payload = parseEnvelope(bytes,expected);
        if (!payload || payload.releaseRevision < previous.revision) return null;
        const envelopeSha256 = sha256(bytes);
        if (payload.releaseRevision === previous.revision && previous.envelopeSha256 !== envelopeSha256) return null;
        return Object.freeze({ revision:payload.releaseRevision,envelopeSha256 });
    } catch { return null; }
}

/** Offline production-key verification. No activation path imports this candidate yet. */
export function verifyStage0Release(bytes: Buffer, signature: Buffer, expected: Stage0ReleaseIdentity,
    previous: Stage0ReleaseHighWaterMark): Stage0ReleaseHighWaterMark | null {
    return verifyStage0ReleaseWithTrustedKey(bytes,signature,expected,previous,releaseKey);
}

/** Shape check for an unsigned producer's own result; this conveys no release authority. */
export function validUnsignedStage0Release(bytes: Buffer, expected: Stage0ReleaseIdentity): boolean {
    try { return validIdentity(expected) && parseEnvelope(bytes,expected) !== null; } catch { return false; }
}

/** Inspect a completely verified signed document for deployment evidence. This does not
 * establish any installed artifact's identity or grant activation. */
export function inspectStage0ReleaseWithTrustedKey(bytes: Buffer, signature: Buffer, trustedKey: KeyObject): Stage0ReleaseAttestation | null {
    try { return bytes.length <= maxEnvelopeBytes && verifyReleaseSignature(trustedKey,bytes,signature) ? parseEnvelope(bytes) : null; }
    catch { return null; }
}
export function inspectStage0Release(bytes: Buffer, signature: Buffer): Stage0ReleaseAttestation | null {
    return inspectStage0ReleaseWithTrustedKey(bytes,signature,releaseKey);
}
