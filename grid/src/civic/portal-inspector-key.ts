/**
 * D-MONEY-12 (operator 2026-12-01, "Portal holds the key"): the inspector of IMPORTANT build jobs is
 * the Portal administrator, and the Portal holds the signing key — one Ed25519 key made on the
 * server the first time it is needed, kept like the Immigration key: a file only the server can read
 * (mode 0600, created with O_EXCL), path GRID_PORTAL_INSPECTOR_KEY_PATH. It never leaves the server:
 * a tier-5 Portal administrator decides, the Portal signs the verdict with this key, and the Grid
 * checks it with the public half, which anyone may read (GET /api/v1/portal/inspector-key).
 * P-DEBTWORK-11.
 */
import { createPrivateKey, createPublicKey, sign, type KeyObject } from 'node:crypto';
import { generateNodeKeyPair, isRoleKeyObject } from '../crypto/suite.js';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export interface PortalInspector {
    /** Sign a verdict's text with the Portal's key (base64). */
    sign(text: string): string;
    /** The public half, for checking. */
    readonly publicKey: KeyObject;
    /** The public half as base64 SPKI DER (one line), as published. */
    readonly publicKeyB64: string;
}

function fromPrivate(privateKey: KeyObject): PortalInspector {
    if (!isRoleKeyObject('inspector', privateKey)) throw new Error('portal inspector key is not of an inspector suite');
    const publicKey = createPublicKey(privateKey);
    return {
        sign: (text) => sign(null, Buffer.from(text, 'utf8'), privateKey).toString('base64'),
        publicKey,
        publicKeyB64: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    };
}

/** An error about the key file that never carries its contents. */
export class PortalInspectorKeyError extends Error {
    constructor(readonly path: string, cause: unknown) {
        const code = (cause as NodeJS.ErrnoException)?.code;
        super(`portal inspector key at ${path} unusable (${code ?? (cause as Error)?.name ?? 'error'})`);
        this.name = 'PortalInspectorKeyError';
    }
}

export async function loadOrCreatePortalInspector(path: string): Promise<PortalInspector> {
    let text: string | null = null;
    try {
        text = await readFile(path, 'utf8');
    } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw new PortalInspectorKeyError(path, err);
    }
    if (text !== null) {
        try { return fromPrivate(createPrivateKey(text)); } catch (err) { throw new PortalInspectorKeyError(path, err); }
    }
    const { privateKey } = generateNodeKeyPair('inspector');
    await mkdir(dirname(path), { recursive: true });
    try {
        await writeFile(path, privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(), { mode: 0o600, flag: 'wx' });
    } catch (err) {
        // Another process made the key between our read and our create: use that one.
        if ((err as NodeJS.ErrnoException).code === 'EEXIST') return loadOrCreatePortalInspector(path);
        throw new PortalInspectorKeyError(path, err);
    }
    return fromPrivate(privateKey);
}

/** A key for this process only (no path configured: tests and DB-less runs). */
export function ephemeralPortalInspector(): PortalInspector {
    return fromPrivate(generateNodeKeyPair('inspector').privateKey);
}

let cached: Promise<PortalInspector> | null = null;
/** The Grid's one Portal inspector, from GRID_PORTAL_INSPECTOR_KEY_PATH (made on first use). */
export function portalInspector(): Promise<PortalInspector> {
    if (!cached) {
        const path = process.env.GRID_PORTAL_INSPECTOR_KEY_PATH;
        if (path) {
            cached = loadOrCreatePortalInspector(path);
        } else {
            console.warn('[portal-inspector] GRID_PORTAL_INSPECTOR_KEY_PATH unset: a key for this process only');
            cached = Promise.resolve(ephemeralPortalInspector());
        }
        cached.catch((err: unknown) => { console.error(`[portal-inspector] ${(err as Error).message}`); cached = null; });
    }
    return cached;
}
