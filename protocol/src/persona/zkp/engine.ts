import crypto from 'crypto';
import { execFileSync } from 'child_process';
import { existsSync, readFileSync } from 'fs';
import { dirname, join } from 'path';
import { ulid } from 'ulid';
import { fileURLToPath } from 'url';
import type { Storage } from '../../storage.js';
import type {
    GenerateZkProofInput,
    VerifyZkProofInput,
    ZkCircuitId,
    ZkProofBundle,
    ZkVerifyResult,
} from '../types.js';
import type { ZkChallenge, ZkChallengeInput, ZkCircuitDefinition } from './types.js';

const DEFAULT_CIRCUITS: ZkCircuitDefinition[] = [
    {
        circuitId: 'age_over_18',
        version: '1.0.0',
        description: 'Prove that user age is above minimum threshold without disclosing DOB.',
        publicInputs: ['minAge', 'referenceDate', 'subjectDid'],
        privateInputs: ['dob'],
        active: true,
    },
    {
        circuitId: 'domain_membership',
        version: '1.0.0',
        description: 'Prove possession of active domain membership claim.',
        publicInputs: ['domain', 'subjectDid'],
        privateInputs: ['membershipClaimSecret'],
        active: true,
    },
    {
        circuitId: 'capability_possession',
        version: '1.0.0',
        description: 'Prove capability possession without exposing token body.',
        publicInputs: ['scope', 'serviceDid'],
        privateInputs: ['capabilityToken'],
        active: true,
    },
    {
        circuitId: 'did_ownership',
        version: '1.0.0',
        description: 'Prove ownership of a DID via Schnorr PoK without exposing private key.',
        publicInputs: ['did', 'challenge', 'roomId'],
        privateInputs: ['privateKey'],
        active: true,
    },
];

const ARTIFACTS_DIR = join(dirname(fileURLToPath(import.meta.url)), 'artifacts');

interface CircuitManifestEntry {
    id: ZkCircuitId;
    version?: string;
    acir?: string;
    vk?: string;
    hash?: string;
}

function canonical(value: unknown): string {
    if (value === null || value === undefined) return JSON.stringify(value);
    if (typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return `[${value.map((v) => canonical(v)).join(',')}]`;
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`).join(',')}}`;
}

interface ProofPayload {
    vaultId?: string;
    circuitId?: string;
    publicInputs?: Record<string, unknown>;
    claimIds?: string[];
    witnessSalt?: string;
    witnessCommitment?: string;
    issuedAt?: number;
}

export class PersonaZkpEngine {
    private signingSecret: string;
    private providerMode: 'mock-noir-bb' | 'noir-bb';
    private noirRunner?: string;
    private warnedNoirFallback = false;
    private circuitManifest = new Map<ZkCircuitId, CircuitManifestEntry>();

    constructor(
        private storage: Storage,
        private identityDid: string,
        secret?: string
    ) {
        const configuredSecret = secret || process.env.SOCIETY_PERSONA_ZKP_SECRET;
        if (!configuredSecret && process.env.NODE_ENV === 'production') {
            throw new Error('SOCIETY_PERSONA_ZKP_SECRET (or explicit signingSecret) is required in production.');
        }
        this.signingSecret = configuredSecret || crypto.randomBytes(32).toString('hex');
        this.providerMode =
            (process.env.SOCIETY_PERSONA_ZKP_PROVIDER as 'mock-noir-bb' | 'noir-bb') ||
            (process.env.NODE_ENV === 'production' ? 'noir-bb' : 'mock-noir-bb');
        this.noirRunner = process.env.SOCIETY_PERSONA_ZKP_RUNNER;
        if (!this.noirRunner) {
            const bundledCandidates = [
                join(process.cwd(), 'scripts', 'persona-zkp-runner.mjs'),
                join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'scripts', 'persona-zkp-runner.mjs'),
            ];
            this.noirRunner = bundledCandidates.find((candidate) => existsSync(candidate));
        }
        if (this.providerMode === 'noir-bb' && !this.noirRunner && process.env.NODE_ENV === 'production') {
            throw new Error('SOCIETY_PERSONA_ZKP_RUNNER is required in production when provider=noir-bb.');
        }
        this.loadCircuitManifest();
        this.assertProductionArtifacts();
        this.seedCircuits();
    }

    listCircuits(): ZkCircuitDefinition[] {
        const rows = this.storage.listPersonaZkpCircuits?.() || [];
        if (rows.length === 0) return DEFAULT_CIRCUITS;
        return rows.map((row) => ({
            circuitId: row.circuitId as ZkCircuitId,
            version: row.version,
            description: String(row.metadata?.description || ''),
            publicInputs: Array.isArray(row.metadata?.publicInputs) ? (row.metadata.publicInputs as string[]) : [],
            privateInputs: Array.isArray(row.metadata?.privateInputs) ? (row.metadata.privateInputs as string[]) : [],
            active: !!row.active,
        }));
    }

    createChallenge(input: ZkChallengeInput): ZkChallenge {
        return {
            id: `zkch_${ulid()}`,
            circuitId: input.circuitId,
            nonce: input.nonce || crypto.randomBytes(16).toString('hex'),
            createdAt: Date.now(),
            context: input.context || {},
        };
    }

    generateProof(vaultId: string, input: GenerateZkProofInput): ZkProofBundle {
        if (!vaultId || typeof vaultId !== 'string') {
            throw new Error('Valid vaultId is required for ZKP proof generation');
        }
        const circuit = this.assertCircuitActive(input.circuitId);
        const issuedAt = Date.now();
        this.evaluateCircuitPredicate(
            circuit,
            input.privateInputs || {},
            input.publicInputs || {},
            issuedAt
        );

        const noirBundle = this.tryGenerateWithNoir(vaultId, input, issuedAt);
        if (noirBundle) {
            this.storage.savePersonaZkpProof?.({
                id: noirBundle.id,
                vaultId: noirBundle.vaultId,
                circuitId: noirBundle.circuitId,
                proofBlob: noirBundle.proof,
                publicInputs: noirBundle.publicInputs,
                claimIds: noirBundle.claimIds,
                createdAt: noirBundle.createdAt,
                expiresAt: noirBundle.expiresAt,
            });
            return noirBundle;
        }

        const witnessSalt = crypto.randomBytes(16).toString('hex');
        const witnessCommitment = crypto
            .createHmac('sha256', witnessSalt)
            .update(canonical(input.privateInputs || {}))
            .digest('hex');

        const payload: ProofPayload = {
            vaultId,
            circuitId: input.circuitId,
            publicInputs: input.publicInputs || {},
            claimIds: input.claimIds || [],
            witnessSalt,
            witnessCommitment,
            issuedAt,
        };
        const payloadStr = canonical(payload);
        const payloadEncoded = Buffer.from(payloadStr, 'utf8').toString('base64url');
        const mac = crypto.createHmac('sha256', this.signingSecret).update(payloadEncoded).digest('base64url');
        const proof = `${payloadEncoded}.${mac}`;

        const bundle: ZkProofBundle = {
            id: `zkp_${ulid()}`,
            vaultId,
            circuitId: input.circuitId,
            proof,
            publicInputs: input.publicInputs || {},
            claimIds: input.claimIds || [],
            createdAt: issuedAt,
            expiresAt: input.expiresAt,
            proofSystem: 'mock-noir-bb',
        };

        this.storage.savePersonaZkpProof?.({
            id: bundle.id,
            vaultId: bundle.vaultId,
            circuitId: bundle.circuitId,
            proofBlob: bundle.proof,
            publicInputs: bundle.publicInputs,
            claimIds: bundle.claimIds,
            createdAt: bundle.createdAt,
            expiresAt: bundle.expiresAt,
        });

        return bundle;
    }

    verifyProof(input: VerifyZkProofInput): ZkVerifyResult {
        const bundle = input.proofBundle;
        this.assertCircuitActive(bundle.circuitId);

        if (input.vaultId !== undefined && input.vaultId !== bundle.vaultId) {
            return { valid: false, reason: 'Vault ID mismatch', circuitId: bundle.circuitId };
        }

        if (bundle.expiresAt !== undefined && (!Number.isFinite(bundle.expiresAt) || Date.now() > bundle.expiresAt)) {
            return { valid: false, reason: 'Proof expired', circuitId: bundle.circuitId };
        }

        const noirResult = this.tryVerifyWithNoir(bundle);
        if (noirResult) {
            if (!noirResult.valid) {
                return noirResult;
            }
            return this.verifyClaimBacking(bundle);
        }

        const parts = bundle.proof.split('.');
        if (parts.length !== 2 || !parts[0] || !parts[1]) {
            return { valid: false, reason: 'Malformed proof', circuitId: bundle.circuitId };
        }

        const payloadEncoded = parts[0];
        const mac = parts[1];
        const expected = crypto
            .createHmac('sha256', this.signingSecret)
            .update(payloadEncoded)
            .digest('base64url');
        const expectedBuf = Buffer.from(expected, 'utf8');
        const actualBuf = Buffer.from(mac, 'utf8');
        if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
            return { valid: false, reason: 'Invalid proof MAC', circuitId: bundle.circuitId };
        }

        let payload: ProofPayload & Record<string, unknown>;
        try {
            const parsed: unknown = JSON.parse(Buffer.from(payloadEncoded, 'base64url').toString('utf8'));
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                return { valid: false, reason: 'Invalid proof payload', circuitId: bundle.circuitId };
            }
            payload = parsed as ProofPayload & Record<string, unknown>;
        } catch {
            return { valid: false, reason: 'Invalid proof payload', circuitId: bundle.circuitId };
        }

        if ('privateInputs' in payload) {
            return { valid: false, reason: 'Cleartext witness rejected', circuitId: bundle.circuitId };
        }
        if (typeof payload.witnessCommitment !== 'string' || payload.witnessCommitment.length !== 64) {
            return { valid: false, reason: 'Missing witness commitment', circuitId: bundle.circuitId };
        }
        if (payload.circuitId !== bundle.circuitId || payload.vaultId !== bundle.vaultId) {
            return { valid: false, reason: 'Proof circuit or vault binding mismatch', circuitId: bundle.circuitId };
        }

        const samePublicInputs = canonical(payload.publicInputs || {}) === canonical(bundle.publicInputs || {});
        if (!samePublicInputs) {
            return { valid: false, reason: 'Public inputs mismatch', circuitId: bundle.circuitId };
        }

        const payloadClaimIds = Array.isArray(payload.claimIds) ? payload.claimIds : [];
        if (canonical(payloadClaimIds) !== canonical(bundle.claimIds || [])) {
            return { valid: false, reason: 'Claim IDs mismatch', circuitId: bundle.circuitId };
        }

        return this.verifyClaimBacking(bundle);
    }

    private verifyClaimBacking(bundle: ZkProofBundle): ZkVerifyResult {
        const claimIds = bundle.claimIds || [];
        const isClaimCircuit = bundle.circuitId === 'domain_membership';
        if (claimIds.length === 0 && !isClaimCircuit) {
            return { valid: true, circuitId: bundle.circuitId };
        }

        if (typeof this.storage.listPersonaClaims !== 'function') {
            return { valid: false, reason: 'Claim storage unavailable', circuitId: bundle.circuitId };
        }

        const now = Date.now();
        const rawClaims = this.storage.listPersonaClaims(bundle.vaultId, { includeRevoked: false }) || [];
        const activeClaims = rawClaims.filter(
            (c) =>
                c.vaultId === bundle.vaultId &&
                c.status === 'active' &&
                c.revokedAt === undefined &&
                (c.expiresAt === undefined || now <= c.expiresAt)
        );
        const subjectDid =
            typeof bundle.publicInputs?.subjectDid === 'string' ? bundle.publicInputs.subjectDid : undefined;

        if (claimIds.length > 0) {
            const claimMap = new Map(activeClaims.map((c) => [c.id, c]));
            for (const claimId of claimIds) {
                const claim = claimMap.get(claimId);
                if (!claim || (subjectDid !== undefined && claim.subjectDid !== subjectDid)) {
                    return { valid: false, reason: `Claim not active: ${claimId}`, circuitId: bundle.circuitId };
                }
            }
            return { valid: true, circuitId: bundle.circuitId };
        }

        const hasMatchingClaim = activeClaims.some(
            (c) => subjectDid === undefined || c.subjectDid === subjectDid
        );
        if (!hasMatchingClaim) {
            return { valid: false, reason: 'No active claim for domain_membership', circuitId: bundle.circuitId };
        }

        return { valid: true, circuitId: bundle.circuitId };
    }

    private evaluateCircuitPredicate(
        circuit: ZkCircuitDefinition,
        privateInputs: Record<string, unknown>,
        publicInputs: Record<string, unknown>,
        issuedAt: number
    ): void {
        for (const requiredKey of circuit.privateInputs) {
            const val = privateInputs[requiredKey];
            if (
                val === undefined ||
                val === null ||
                (typeof val === 'string' && val.trim().length === 0) ||
                (val instanceof Uint8Array && val.byteLength === 0)
            ) {
                throw new Error(`Missing required private input '${requiredKey}' for circuit ${circuit.circuitId}`);
            }
        }

        if (circuit.circuitId === 'age_over_18') {
            const dobRaw = privateInputs.dob;
            const dobDate =
                typeof dobRaw === 'string' || typeof dobRaw === 'number' ? new Date(dobRaw) : new Date(Number.NaN);
            if (Number.isNaN(dobDate.getTime())) {
                throw new Error('Invalid dob private input for age_over_18');
            }
            const refRaw = publicInputs.referenceDate;
            const refDate =
                refRaw !== undefined && (typeof refRaw === 'string' || typeof refRaw === 'number')
                    ? new Date(refRaw)
                    : new Date(issuedAt);
            if (Number.isNaN(refDate.getTime())) {
                throw new Error('Invalid referenceDate public input for age_over_18');
            }
            const minAgeRaw = publicInputs.minAge;
            const minAge =
                minAgeRaw !== undefined ? Number(minAgeRaw) : 18;
            if (!Number.isFinite(minAge) || minAge < 0) {
                throw new Error('Invalid minAge public input for age_over_18');
            }
            let age = refDate.getUTCFullYear() - dobDate.getUTCFullYear();
            const monthDiff = refDate.getUTCMonth() - dobDate.getUTCMonth();
            if (monthDiff < 0 || (monthDiff === 0 && refDate.getUTCDate() < dobDate.getUTCDate())) {
                age -= 1;
            }
            if (dobDate.getTime() > refDate.getTime() || age < minAge) {
                throw new Error(`ZKP predicate unsatisfied: age ${age} < ${minAge}`);
            }
        } else if (circuit.circuitId === 'domain_membership') {
            if (
                typeof privateInputs.membershipClaimSecret !== 'string' ||
                privateInputs.membershipClaimSecret.trim().length === 0
            ) {
                throw new Error('Invalid membershipClaimSecret for domain_membership');
            }
            if (
                publicInputs.domain !== undefined &&
                (typeof publicInputs.domain !== 'string' || publicInputs.domain.trim().length === 0)
            ) {
                throw new Error('Invalid domain public input for domain_membership');
            }
        } else if (circuit.circuitId === 'capability_possession') {
            if (
                typeof privateInputs.capabilityToken !== 'string' ||
                privateInputs.capabilityToken.trim().length === 0
            ) {
                throw new Error('Invalid capabilityToken for capability_possession');
            }
        } else if (circuit.circuitId === 'did_ownership') {
            const pk = privateInputs.privateKey;
            const validPk =
                (typeof pk === 'string' && pk.trim().length > 0) ||
                (pk instanceof Uint8Array && pk.byteLength > 0);
            if (!validPk) {
                throw new Error('Invalid privateKey for did_ownership');
            }
        }
    }

    private assertCircuitActive(circuitId: ZkCircuitId): ZkCircuitDefinition {
        const circuit = this.listCircuits().find((c) => c.circuitId === circuitId);
        if (!circuit) {
            throw new Error(`Unknown ZKP circuit: ${circuitId}`);
        }
        if (!circuit.active) {
            throw new Error(`ZKP circuit is inactive: ${circuitId}`);
        }
        return circuit;
    }

    private seedCircuits(): void {
        for (const circuit of DEFAULT_CIRCUITS) {
            const manifest = this.circuitManifest.get(circuit.circuitId);
            const acirPath = manifest?.acir ? join(ARTIFACTS_DIR, manifest.acir) : undefined;
            const vkPath = manifest?.vk ? join(ARTIFACTS_DIR, manifest.vk) : undefined;
            const artifactReady = !!(
                manifest &&
                acirPath &&
                vkPath &&
                existsSync(acirPath) &&
                existsSync(vkPath) &&
                !String(manifest.acir).includes('placeholder') &&
                !String(manifest.vk).includes('placeholder')
            );
            this.storage.savePersonaZkpCircuit?.({
                circuitId: circuit.circuitId,
                version: circuit.version,
                vkBlob: null,
                metadata: {
                    description: circuit.description,
                    publicInputs: circuit.publicInputs,
                    privateInputs: circuit.privateInputs,
                    artifactType: 'noir-acir-vk',
                    acirPath: manifest?.acir || null,
                    vkPath: manifest?.vk || null,
                    artifactHash: manifest?.hash || null,
                    artifactReady,
                },
                active: circuit.active,
            });
        }
    }

    private tryGenerateWithNoir(
        vaultId: string,
        input: GenerateZkProofInput,
        issuedAt: number
    ): ZkProofBundle | undefined {
        if (this.providerMode !== 'noir-bb') return undefined;
        if (!this.noirRunner) {
            this.warnNoirFallback('Noir runner not configured');
            return undefined;
        }
        try {
            const result = this.runNoirRunner('prove', {
                vaultId,
                circuitId: input.circuitId,
                privateInputs: input.privateInputs || {},
                publicInputs: input.publicInputs || {},
                claimIds: input.claimIds || [],
                issuedAt,
                expiresAt: input.expiresAt,
            });
            return {
                id: `zkp_${ulid()}`,
                vaultId,
                circuitId: input.circuitId,
                proof: String(result.proof || ''),
                publicInputs: (result.publicInputs as Record<string, unknown>) || input.publicInputs || {},
                claimIds: (result.claimIds as string[]) || input.claimIds || [],
                createdAt: issuedAt,
                expiresAt: input.expiresAt,
                proofSystem: 'noir-bb',
            };
        } catch (error) {
            if (process.env.NODE_ENV === 'production') {
                throw new Error(`Noir/Barretenberg prove failed: ${(error as Error).message}`);
            }
            this.warnNoirFallback((error as Error).message);
            return undefined;
        }
    }

    private tryVerifyWithNoir(bundle: ZkProofBundle): ZkVerifyResult | undefined {
        const shouldTryNoir = this.providerMode === 'noir-bb' || bundle.proofSystem === 'noir-bb';
        if (!shouldTryNoir) return undefined;
        if (!this.noirRunner) {
            if (process.env.NODE_ENV === 'production') {
                throw new Error('Noir/Barretenberg verify requires SOCIETY_PERSONA_ZKP_RUNNER.');
            }
            this.warnNoirFallback('Noir runner not configured');
            return undefined;
        }
        try {
            const result = this.runNoirRunner('verify', {
                circuitId: bundle.circuitId,
                proof: bundle.proof,
                publicInputs: bundle.publicInputs || {},
                claimIds: bundle.claimIds || [],
                expiresAt: bundle.expiresAt,
            });
            if (result.valid === true) {
                return { valid: true, circuitId: bundle.circuitId };
            }
            return {
                valid: false,
                reason: String(result.reason || 'Noir/Barretenberg verification failed'),
                circuitId: bundle.circuitId,
            };
        } catch (error) {
            if (process.env.NODE_ENV === 'production') {
                throw new Error(`Noir/Barretenberg verify failed: ${(error as Error).message}`);
            }
            this.warnNoirFallback((error as Error).message);
            return undefined;
        }
    }

    private runNoirRunner(operation: 'prove' | 'verify', payload: Record<string, unknown>): Record<string, unknown> {
        const output = execFileSync(this.noirRunner as string, [operation], {
            input: JSON.stringify(payload),
            encoding: 'utf8',
            stdio: ['pipe', 'pipe', 'pipe'],
        });
        const parsed = JSON.parse(output || '{}');
        if (!parsed || typeof parsed !== 'object') {
            throw new Error('Invalid noir runner JSON output');
        }
        return parsed as Record<string, unknown>;
    }

    private warnNoirFallback(reason: string): void {
        if (this.warnedNoirFallback) return;
        this.warnedNoirFallback = true;
        console.warn(`[persona-zkp] Falling back to mock-noir-bb provider in non-production mode: ${reason}`);
    }

    private loadCircuitManifest(): void {
        const manifestPath = join(ARTIFACTS_DIR, 'circuits.json');
        if (!existsSync(manifestPath)) return;
        try {
            const parsed = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
                circuits?: CircuitManifestEntry[];
            };
            for (const circuit of parsed.circuits || []) {
                if (!circuit?.id) continue;
                this.circuitManifest.set(circuit.id, circuit);
            }
        } catch {
            // Ignore malformed manifest in non-production mode.
        }
    }

    private assertProductionArtifacts(): void {
        if (process.env.NODE_ENV !== 'production') return;
        if (this.providerMode !== 'noir-bb') return;

        const missing: string[] = [];
        for (const circuit of DEFAULT_CIRCUITS) {
            const manifest = this.circuitManifest.get(circuit.circuitId);
            const acirPath = manifest?.acir ? join(ARTIFACTS_DIR, manifest.acir) : '';
            const vkPath = manifest?.vk ? join(ARTIFACTS_DIR, manifest.vk) : '';
            const acirBody = acirPath && existsSync(acirPath) ? readFileSync(acirPath, 'utf8') : '';
            const vkBody = vkPath && existsSync(vkPath) ? readFileSync(vkPath, 'utf8') : '';
            const ok =
                !!manifest &&
                !!acirPath &&
                !!vkPath &&
                existsSync(acirPath) &&
                existsSync(vkPath) &&
                !String(manifest.acir).includes('placeholder') &&
                !String(manifest.vk).includes('placeholder') &&
                !/placeholder|dummy/i.test(acirBody) &&
                !/placeholder|dummy/i.test(vkBody);
            if (!ok) {
                missing.push(circuit.circuitId);
            }
        }

        if (missing.length > 0) {
            throw new Error(`Missing Noir/Barretenberg artifacts for circuits: ${missing.join(', ')}`);
        }
    }
}
