/**
 * D-MONEY-12 (operator 2026-12-01, "Portal holds the key"): the inspector of IMPORTANT build jobs is
 * the Portal administrator, and the Portal holds the signing keys — made on the server the first
 * time they are needed, kept in files only the server can read (mode 0600,
 * created with O_EXCL). They never leave the server: a tier-5 Portal administrator decides, the
 * Portal signs the verdict, and the Grid checks it with the public halves, which anyone may read
 * (GET /api/v1/portal/inspector-key). P-DEBTWORK-11.
 *
 * D-PQC-03 (post-quantum plan P2): two keys, both required on every verdict (hybrid): the classical
 * one at GRID_PORTAL_INSPECTOR_KEY_PATH (Ed25519, as before, so its public half is unchanged) and a
 * post-quantum one (ML-DSA-65) in the file next to it, `<name>.<suite>.pem`. P-HYBRID-01.
 */
import { createPrivateKey, createPublicKey, type KeyObject } from 'node:crypto';
import { DEFAULT_SUITES, SUITES, generateNodeKeyPair, isRoleKeyObject, signNodeSignature, suiteOfKeyObject, type SuiteId } from '../crypto/suite.js';
import type { InspectorKeys } from './crew-inspector.js';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { logger } from '../util/logger.js';

const CLASSICAL: SuiteId = DEFAULT_SUITES.inspector.find((s) => !SUITES[s].pq)!;
const PQ: SuiteId = DEFAULT_SUITES.inspector.find((s) => SUITES[s].pq)!;

export interface PortalInspector {
    /** Sign a verdict's (v2) text with both keys (base64 each). */
    sign(text: string): { signature: string; signaturePq: string };
    /** The public halves, for checking. */
    readonly keys: InspectorKeys & { readonly pq: KeyObject };
    /** The public halves as base64 SPKI DER (one line each), as published. */
    readonly publicKeyB64: string;
    readonly publicKeyPqB64: string;
}

function fromPrivate(classical: KeyObject, pq: KeyObject): PortalInspector {
    if (suiteOfKeyObject(classical) !== CLASSICAL || !isRoleKeyObject('inspector', classical)) throw new Error('portal inspector key is not of the classical inspector suite');
    if (suiteOfKeyObject(pq) !== PQ || !isRoleKeyObject('inspector', pq)) throw new Error('portal inspector post-quantum key is not of the post-quantum inspector suite');
    const pub = createPublicKey(classical);
    const pubPq = createPublicKey(pq);
    return {
        sign: (text) => ({
            signature: signNodeSignature('inspector', classical, Buffer.from(text, 'utf8')).toString('base64'),
            signaturePq: signNodeSignature('inspector', pq, Buffer.from(text, 'utf8')).toString('base64'),
        }),
        keys: { classical: pub, pq: pubPq },
        publicKeyB64: pub.export({ format: 'der', type: 'spki' }).toString('base64'),
        publicKeyPqB64: pubPq.export({ format: 'der', type: 'spki' }).toString('base64'),
    };
}

/** An error about a key file that never carries its contents. */
export class PortalInspectorKeyError extends Error {
    constructor(readonly path: string, cause: unknown) {
        const code = (cause as NodeJS.ErrnoException)?.code;
        super(`portal inspector key at ${path} unusable (${code ?? (cause as Error)?.name ?? 'error'})`);
        this.name = 'PortalInspectorKeyError';
    }
}

/** The post-quantum key's file, next to the classical one. */
export function pqKeyPath(path: string): string {
    return `${path.replace(/\.pem$/, '')}.${PQ}.pem`;
}

async function loadOrCreateKey(path: string, suite: SuiteId): Promise<KeyObject> {
    let text: string | null = null;
    try {
        text = await readFile(path, 'utf8');
    } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw new PortalInspectorKeyError(path, err);
    }
    if (text !== null) {
        try { return createPrivateKey(text); } catch (err) { throw new PortalInspectorKeyError(path, err); }
    }
    const { privateKey } = generateNodeKeyPair('inspector', suite);
    await mkdir(dirname(path), { recursive: true });
    try {
        await writeFile(path, privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(), { mode: 0o600, flag: 'wx' });
    } catch (err) {
        // Another process made the key between our read and our create: use that one.
        if ((err as NodeJS.ErrnoException).code === 'EEXIST') return loadOrCreateKey(path, suite);
        throw new PortalInspectorKeyError(path, err);
    }
    return privateKey;
}

export async function loadOrCreatePortalInspector(path: string): Promise<PortalInspector> {
    const classical = await loadOrCreateKey(path, CLASSICAL);
    const pq = await loadOrCreateKey(pqKeyPath(path), PQ);
    try { return fromPrivate(classical, pq); } catch (err) { throw new PortalInspectorKeyError(path, err); }
}

/** Keys for this process only (no path configured: tests and DB-less runs). */
export function ephemeralPortalInspector(): PortalInspector {
    return fromPrivate(generateNodeKeyPair('inspector', CLASSICAL).privateKey, generateNodeKeyPair('inspector', PQ).privateKey);
}

let cached: Promise<PortalInspector> | null = null;
/** The Grid's one Portal inspector, from GRID_PORTAL_INSPECTOR_KEY_PATH (made on first use). */
export function portalInspector(): Promise<PortalInspector> {
    if (!cached) {
        const path = process.env.GRID_PORTAL_INSPECTOR_KEY_PATH;
        if (path) {
            cached = loadOrCreatePortalInspector(path);
        } else {
            console.warn('[portal-inspector] GRID_PORTAL_INSPECTOR_KEY_PATH unset: keys for this process only');
            cached = Promise.resolve(ephemeralPortalInspector());
        }
        cached.catch((err: unknown) => {
            logger.error(
                {
                    event: 'portal_inspector_key_load_failed',
                    error_message: err instanceof Error ? err.message : String(err),
                },
                'failed to load portal inspector key',
            );
            cached = null;
        });
    }
    return cached;
}
