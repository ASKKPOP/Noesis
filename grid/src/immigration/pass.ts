/**
 * D-V3-48 Area B / Task B1 — the visitor pass (Ruling R-B2).
 *
 * An EdDSA JWT signed with this Grid's immigration key, claims {sub: existence-DID, grid, pid, exp},
 * 24 h by default, recorded in immigration_passes so it can be revoked. A person carries it in the
 * httpOnly cookie `noesis_pass`; a Nous's Brain carries nothing — its pass is found by its DID
 * (R-B1, `hasLivePass`).
 *
 * verifyPass returns null for anything that is not a live pass of THIS Grid: a bad signature, a
 * token of another Grid (other key, or other `grid` claim), a malformed claim, an expired or revoked
 * pass, a pass whose stored row does not match its claims, or any store error (fail-closed).
 *
 * The key is never logged. GRID_IMMIGRATION_KEY_PATH holds it as a private JWK (mode 0600); it is
 * generated on first boot when the file does not exist.
 */
import { randomUUID } from 'node:crypto';
import { readFile, mkdir, open, link, unlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { SignJWT, jwtVerify, generateKeyPair, exportJWK, importJWK, type CryptoKey, type JWK } from 'jose';
import { EXISTENCE_DID_RE } from '../util/id-patterns.js';
import type { PassBasis, PassStore } from './pass-store.js';

export const PASS_COOKIE = 'noesis_pass';
export const DEFAULT_PASS_TTL_MS = 24 * 60 * 60 * 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ImmigrationKey { readonly privateKey: CryptoKey; readonly publicKey: CryptoKey }

export async function generateImmigrationKey(): Promise<ImmigrationKey> {
    const { privateKey, publicKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });
    return { privateKey, publicKey };
}

/** Loads the key at `path`, or generates and writes one (0600) when the file does not exist. */
export async function loadOrCreateImmigrationKey(path: string): Promise<ImmigrationKey> {
    let text: string | null = null;
    try {
        text = await readFile(path, 'utf8');
    } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
    if (text !== null) {
        let jwk: JWK;
        try { jwk = JSON.parse(text) as JWK; } catch (err) { throw new ImmigrationKeyError(path, err); }
        if (jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519' || typeof jwk.d !== 'string' || typeof jwk.x !== 'string') {
            throw new Error('immigration key file is not an Ed25519 private JWK');
        }
        const privateKey = await importJWK(jwk, 'EdDSA') as CryptoKey;
        const publicKey = await importJWK({ kty: 'OKP', crv: 'Ed25519', x: jwk.x }, 'EdDSA') as CryptoKey;
        return { privateKey, publicKey };
    }
    const key = await generateImmigrationKey();
    const jwk = await exportJWK(key.privateKey);
    await mkdir(dirname(path), { recursive: true });
    // P-IMMKEY-01/02: the key file appears whole or not at all. Write a private temp file beside it, flush it,
    // then link() it in: link creates the name atomically with the full contents and fails with EEXIST when a
    // key is already there (never replacing it). A plain create-then-write ('wx') let a racing process read an
    // empty or half-written file, and a crash mid-write left a truncated key behind.
    const tmp = join(dirname(path), `.${basename(path)}.${randomUUID()}.tmp`);
    const fh = await open(tmp, 'wx', 0o600);
    try {
        await fh.writeFile(JSON.stringify(jwk));
        await fh.sync();
    } finally {
        await fh.close();
    }
    try {
        await link(tmp, path);
    } catch (err) {
        // Another process made the key between our read and our link: use that one.
        if ((err as NodeJS.ErrnoException).code === 'EEXIST') return loadOrCreateImmigrationKey(path);
        throw err;
    } finally {
        await unlink(tmp).catch(() => undefined);
    }
    return key;
}

/** An error about the key file that never carries its contents (a JSON parse error quotes them). */
export class ImmigrationKeyError extends Error {
    constructor(readonly path: string, cause: unknown) {
        const code = (cause as NodeJS.ErrnoException)?.code;
        super(`immigration key at ${path} unusable (${code ?? (cause instanceof SyntaxError ? 'not JSON' : (cause as Error)?.name ?? 'error')})`);
        this.name = 'ImmigrationKeyError';
    }
}

export interface PassService {
    /** basis 'citizen': a citizen person's pass — valid only while the holder stays a citizen here. */
    issuePass(did: string, grid: string, basis?: PassBasis): Promise<{ token: string; pid: string; expiresAt: number }>;
    verifyPass(token: string): Promise<{ did: string; pid: string; basis: PassBasis } | null>;
    revokePass(pid: string): Promise<void>;
    /** Revoke every live VISITOR pass the DID holds here (on naturalisation). Returns how many. Throws on store error. */
    revokeVisitorPasses(did: string): Promise<number>;
    /** R-B1: the DID holds a live VISITOR pass of this Grid (a Brain's pass, found by its DID). Throws on store error. */
    hasLivePass(did: string): Promise<boolean>;
    /** P-IMMINFO-01: how many distinct DIDs hold a live VISITOR pass of this Grid now. Throws on store error. */
    visitorsPresent(): Promise<number>;
}

export function createPassService(deps: {
    readonly gridName: string;
    readonly store: PassStore;
    readonly key: ImmigrationKey | Promise<ImmigrationKey>;
    readonly now: () => number;
    readonly ttlMs?: number;
    /** Called once for each pass actually revoked (the border audits immigration.pass_revoked). */
    readonly onRevoked?: (row: import('./pass-store.js').PassRow) => void;
}): PassService {
    const grid = deps.gridName.toLowerCase();
    const ttl = deps.ttlMs ?? DEFAULT_PASS_TTL_MS;
    return {
        async issuePass(did, gridArg, basis = 'visitor') {
            if (typeof did !== 'string' || !EXISTENCE_DID_RE.test(did)) throw new Error('invalid_did');
            if (gridArg.toLowerCase() !== grid) throw new Error('wrong_grid');
            const { privateKey } = await deps.key;
            const issuedAt = deps.now();
            const expiresAt = issuedAt + ttl;
            const pid = randomUUID();
            await deps.store.insert({ passId: pid, existenceDid: did, gridName: grid, issuedAt, expiresAt, revokedAt: null, basis });
            const token = await new SignJWT({ grid, pid })
                .setProtectedHeader({ alg: 'EdDSA', typ: 'noesis-pass' })
                .setSubject(did)
                .setExpirationTime(Math.floor(expiresAt / 1000))
                .sign(privateKey);
            return { token, pid, expiresAt };
        },

        async verifyPass(token) {
            if (typeof token !== 'string' || token.length === 0 || token.length > 4096) return null;
            try {
                const { publicKey } = await deps.key;
                const now = deps.now();
                const { payload } = await jwtVerify(token, publicKey, {
                    algorithms: ['EdDSA'], typ: 'noesis-pass', currentDate: new Date(now),
                });
                const { sub, grid: claimGrid, pid } = payload as { sub?: unknown; grid?: unknown; pid?: unknown };
                if (typeof sub !== 'string' || !EXISTENCE_DID_RE.test(sub)) return null;
                if (claimGrid !== grid) return null;
                if (typeof pid !== 'string' || !UUID_RE.test(pid)) return null;
                const row = await deps.store.get(pid);
                if (!row || row.existenceDid !== sub || row.gridName !== grid) return null;
                if (row.revokedAt !== null || row.expiresAt <= now) return null;
                return { did: sub, pid, basis: row.basis };
            } catch {
                return null; // bad signature, expired, malformed, or the store failed: no pass.
            }
        },

        async revokePass(pid) {
            const row = await deps.store.get(pid);
            if (!row || row.gridName !== grid) return;
            if (await deps.store.revoke(pid, deps.now())) deps.onRevoked?.(row);
        },

        async revokeVisitorPasses(did) {
            let n = 0;
            for (const row of await deps.store.liveFor(did, grid, deps.now())) {
                if (row.basis !== 'visitor') continue;
                if (await deps.store.revoke(row.passId, deps.now())) { deps.onRevoked?.(row); n++; }
            }
            return n;
        },

        async hasLivePass(did) {
            return (await deps.store.liveFor(did, grid, deps.now())).some((r) => r.basis === 'visitor');
        },

        visitorsPresent() {
            return deps.store.countVisitorsPresent(grid, deps.now());
        },
    };
}
