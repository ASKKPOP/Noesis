/**
 * D-PQC-02 (post-quantum plan P1, crypto agility) — the ONE place in grid/src that names a
 * signature algorithm. Every signature the Grid makes or checks goes through here, so moving to
 * ML-DSA (P2) is a new row in SUITES and a config change, not a hunt through the code.
 * CI gate: scripts/check-crypto-suite.mjs fails when an algorithm name appears anywhere else.
 *
 * - A suite id names an algorithm: its JOSE `alg` and its key type.
 * - A role is a job a key does. Each role has the suites it accepts and the suite it signs with
 *   (GRID_SIG_SUITE, e.g. `session=ed25519,credential=es256`; unset = the defaults below).
 * - A Grid key lives in a key file `<GRID_KEYS_DIR>/<role>/<kid>.json`
 *   `{v, role, suite, kid, created_at, jwk}`; `kid` is the RFC 7638 thumbprint of the public key.
 *   The newest file of the configured suite signs; every file of the role still verifies, so an
 *   old credential stays checkable after the suite changes.
 * - Session and credential are different roles, so they never share a key.
 *
 * Properties P-SUITE-01..03 (verification/PROPERTIES.md).
 */
import { randomUUID, createPublicKey, generateKeyPairSync, verify as nodeVerify, type KeyObject } from 'node:crypto';
import { mkdir, open, link, unlink, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
    SignJWT, jwtVerify, CompactSign, compactVerify, generateKeyPair, exportJWK, importJWK,
    calculateJwkThumbprint, decodeProtectedHeader,
    type CryptoKey, type JWK, type JWTPayload, type JWTVerifyResult,
} from 'jose';

export const SUITES = {
    es256: { alg: 'ES256', kty: 'EC', crv: 'P-256', node: 'ec' },
    ed25519: { alg: 'EdDSA', kty: 'OKP', crv: 'Ed25519', node: 'ed25519' },
} as const;
export type SuiteId = keyof typeof SUITES;

/** session: Portal session cookies (and the government session that rides on them).
 *  credential: W3C VCs the registry issues. pass: Immigration visitor passes.
 *  brain: keys a Brain holds (bearer tokens, signed registration bodies, the visitor challenge).
 *  oath: the existence key that signs the civic oath (a Brain's key, or an older ES256 key).
 *  inspector: the Portal inspector's verdict key. */
export type Role = 'session' | 'credential' | 'pass' | 'brain' | 'oath' | 'inspector';
export const ROLES: readonly Role[] = ['session', 'credential', 'pass', 'brain', 'oath', 'inspector'];

export const ROLE_SUITES: Readonly<Record<Role, readonly SuiteId[]>> = {
    session: ['es256', 'ed25519'],
    credential: ['es256', 'ed25519'],
    pass: ['ed25519'],
    brain: ['ed25519'],
    oath: ['ed25519', 'es256'],
    inspector: ['ed25519'],
};
export const DEFAULT_SUITE: Readonly<Record<Role, SuiteId>> = {
    session: 'es256', credential: 'es256', pass: 'ed25519', brain: 'ed25519', oath: 'ed25519', inspector: 'ed25519',
};
export class SuiteConfigError extends Error {
    constructor(message: string) { super(message); this.name = 'SuiteConfigError'; }
}

/** GRID_SIG_SUITE → the suite each role signs with. Unknown roles or suites, or a suite the role
 *  does not accept, stop the Grid (no silent fallback). */
export function parseSuiteConfig(text: string | undefined): Record<Role, SuiteId> {
    const out: Record<Role, SuiteId> = { ...DEFAULT_SUITE };
    for (const part of (text ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
        const [role, suite] = part.split('=').map((s) => s.trim());
        if (!ROLES.includes(role as Role)) throw new SuiteConfigError(`GRID_SIG_SUITE: unknown role "${role}"`);
        if (!suite || !(suite in SUITES)) throw new SuiteConfigError(`GRID_SIG_SUITE: unknown suite "${suite ?? ''}"`);
        if (!ROLE_SUITES[role as Role].includes(suite as SuiteId)) {
            throw new SuiteConfigError(`GRID_SIG_SUITE: role ${role} does not accept suite ${suite}`);
        }
        out[role as Role] = suite as SuiteId;
    }
    return out;
}

/** True when `alg` is the JOSE alg of a suite `role` accepts (header peek only; never a verdict). */
export function roleAcceptsAlg(role: Role, alg: unknown): boolean {
    return ROLE_SUITES[role].some((s) => SUITES[s].alg === alg);
}

/** The suite of a public JWK, or null when it is none we know. */
export function suiteOfJwk(jwk: Record<string, unknown> | null | undefined): SuiteId | null {
    if (!jwk) return null;
    for (const id of Object.keys(SUITES) as SuiteId[]) {
        if (jwk['kty'] === SUITES[id].kty && jwk['crv'] === SUITES[id].crv) return id;
    }
    return null;
}

/** P-SUITE-01, the decision itself (pure): may a token with this header be checked against this key
 *  for this role? Only when the key belongs to the role, its suite is one the role accepts, the
 *  header's `alg` is that suite's, and the header's `kid` names this key. A token without `kid`
 *  (made before key ids: an older Brain, a pass or session from before P1) is accepted only when
 *  the key is the role's only key (`onlyKey`), so it can never pick among keys. The Grid always
 *  writes `kid`. The signature check comes after and never widens this. */
export function headerAccepted(
    role: Role,
    header: { alg?: unknown; kid?: unknown },
    key: { role: Role; suite: SuiteId; kid: string },
    onlyKey: boolean,
): boolean {
    if (key.role !== role) return false;
    if (!ROLE_SUITES[role].includes(key.suite)) return false;
    if (header.alg !== SUITES[key.suite].alg) return false;
    if (header.kid === undefined) return onlyKey;
    return header.kid === key.kid;
}

export interface SuiteKey {
    readonly role: Role;
    readonly suite: SuiteId;
    readonly kid: string;
    readonly alg: string;
    readonly publicKey: CryptoKey;
    readonly privateKey?: CryptoKey;
    /** The public half as a JWK with kid and alg (safe to publish). */
    readonly publicJwk: JWK;
}

export interface Keyring {
    readonly role: Role;
    /** The key new signatures use. */
    readonly signer: SuiteKey & { readonly privateKey: CryptoKey };
    /** Every key of the role, signer included, by kid. */
    readonly byKid: ReadonlyMap<string, SuiteKey>;
}

export async function kidOf(publicJwk: JWK): Promise<string> {
    return calculateJwkThumbprint(publicJwk, 'sha256');
}

function publicPart(jwk: JWK): JWK {
    const { d: _d, p: _p, q: _q, dp: _dp, dq: _dq, qi: _qi, kid: _kid, alg: _alg, ...pub } = jwk;
    return pub;
}

async function keyFromJwk(role: Role, suite: SuiteId, jwk: JWK): Promise<SuiteKey> {
    const alg = SUITES[suite].alg;
    if (jwk.kty !== SUITES[suite].kty || jwk.crv !== SUITES[suite].crv) {
        throw new SuiteConfigError(`a ${role} key is not a ${suite} key`);
    }
    const pub = publicPart(jwk);
    const kid = await kidOf(pub);
    const publicKey = await importJWK(pub, alg) as CryptoKey;
    // Extractable as before P1 (a key made here is written to its key file from this object).
    const privateKey = typeof jwk.d === 'string' ? await importJWK(jwk, alg, { extractable: true }) as CryptoKey : undefined;
    return { role, suite, kid, alg, publicKey, ...(privateKey ? { privateKey } : {}), publicJwk: { ...pub, kid, alg } };
}

async function newKey(role: Role, suite: SuiteId): Promise<{ key: SuiteKey; jwk: JWK }> {
    const s = SUITES[suite];
    const { privateKey } = await generateKeyPair(s.alg, { extractable: true, ...(s.kty === 'OKP' ? { crv: s.crv } : {}) });
    const jwk = await exportJWK(privateKey);
    return { key: await keyFromJwk(role, suite, jwk), jwk };
}

interface KeyFile { v: 1; role: Role; suite: SuiteId; kid: string; created_at: string; jwk: JWK }

/** An error about a key file that never carries its contents. */
export class KeyFileError extends Error {
    constructor(readonly path: string, cause: unknown) {
        const code = (cause as NodeJS.ErrnoException)?.code;
        super(`key file ${path} unusable (${code ?? (cause as Error)?.message ?? 'error'})`);
        this.name = 'KeyFileError';
    }
}

async function readKeyFile(role: Role, path: string): Promise<{ key: SuiteKey; created: string }> {
    let f: KeyFile;
    try { f = JSON.parse(await readFile(path, 'utf8')) as KeyFile; } catch (err) {
        throw new KeyFileError(path, (err as NodeJS.ErrnoException)?.code ? err : new Error('not JSON'));
    }
    if (f.v !== 1 || f.role !== role || !(f.suite in SUITES) || !ROLE_SUITES[role].includes(f.suite)) {
        throw new KeyFileError(path, new Error(`not a ${role} key of an accepted suite`));
    }
    const key = await keyFromJwk(role, f.suite, f.jwk).catch((err: unknown) => { throw new KeyFileError(path, err); });
    if (key.kid !== f.kid || !key.privateKey) throw new KeyFileError(path, new Error('kid does not match the key'));
    return { key, created: f.created_at };
}

/** Writes a key file whole or not at all (temp file, fsync, link — never replaces one). */
async function writeKeyFile(dir: string, f: KeyFile): Promise<void> {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const tmp = join(dir, `.${f.kid}.${randomUUID()}.tmp`);
    const fh = await open(tmp, 'wx', 0o600);
    try {
        await fh.writeFile(JSON.stringify(f));
        await fh.sync();
    } finally {
        await fh.close();
    }
    try {
        await link(tmp, join(dir, `${f.kid}.json`));
    } finally {
        await unlink(tmp).catch(() => undefined);
    }
}

function ring(role: Role, signer: SuiteKey, keys: SuiteKey[]): Keyring {
    if (!signer.privateKey) throw new SuiteConfigError(`${role} signer has no private key`);
    return { role, signer: signer as Keyring['signer'], byKid: new Map([...keys, signer].map((k) => [k.kid, k])) };
}

/**
 * The keyring of `role` from `<dir>/<role>/`: every key file there verifies; the newest one of
 * `suite` signs, and one is made (0600) when there is none. `dir` null → a key for this process
 * only (tests, DB-less runs).
 */
export async function loadKeyring(role: Role, dir: string | null, suite: SuiteId = DEFAULT_SUITE[role]): Promise<Keyring> {
    if (!ROLE_SUITES[role].includes(suite)) throw new SuiteConfigError(`role ${role} does not accept suite ${suite}`);
    if (dir === null) {
        const { key } = await newKey(role, suite);
        return ring(role, key, [key]);
    }
    const roleDir = join(dir, role);
    let names: string[] = [];
    try { names = (await readdir(roleDir)).filter((n) => n.endsWith('.json')); } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw new KeyFileError(roleDir, err);
    }
    const loaded = await Promise.all(names.sort().map((n) => readKeyFile(role, join(roleDir, n))));
    const keys = loaded.map((l) => l.key);
    const newest = loaded.filter((l) => l.key.suite === suite).sort((a, b) => b.created.localeCompare(a.created))[0];
    if (newest) return ring(role, newest.key, keys);
    const { key, jwk } = await newKey(role, suite);
    await writeKeyFile(roleDir, { v: 1, role, suite, kid: key.kid, created_at: new Date().toISOString(), jwk });
    return ring(role, key, keys);
}

/** A keyring holding one key the caller already has (the Immigration key file, a test key). */
export async function keyringFromJwk(role: Role, privateJwk: JWK): Promise<Keyring> {
    const suite = suiteOfJwk(privateJwk as Record<string, unknown>);
    if (!suite || !ROLE_SUITES[role].includes(suite)) throw new SuiteConfigError(`not a ${role} key of an accepted suite`);
    const key = await keyFromJwk(role, suite, privateJwk);
    return ring(role, key, [key]);
}

/** A fresh private JWK for `role` in `suite` (to be stored by the caller). */
export async function generatePrivateJwk(role: Role, suite: SuiteId = DEFAULT_SUITE[role]): Promise<JWK> {
    return (await newKey(role, suite)).jwk;
}

/** The public keys of a keyring, as a JWKS anyone may read. */
export function publicJwks(k: Keyring): { keys: JWK[] } {
    return { keys: [...k.byKid.values()].map((key) => key.publicJwk) };
}

export async function signJwt(
    k: Keyring, claims: JWTPayload, o: { typ?: string; expiresIn?: string | number; issuedAt?: boolean } = {},
): Promise<string> {
    let jwt = new SignJWT(claims).setProtectedHeader({ alg: k.signer.alg, kid: k.signer.kid, ...(o.typ ? { typ: o.typ } : {}) });
    if (o.issuedAt !== false) jwt = jwt.setIssuedAt();
    if (o.expiresIn !== undefined) jwt = jwt.setExpirationTime(o.expiresIn);
    return jwt.sign(k.signer.privateKey);
}

function pickKey(k: Keyring, header: { alg?: unknown; kid?: unknown }): SuiteKey {
    let key: SuiteKey | undefined;
    if (typeof header.kid === 'string') key = k.byKid.get(header.kid);
    else if (header.kid === undefined && k.byKid.size === 1) key = [...k.byKid.values()][0];
    if (!key || !headerAccepted(k.role, header, key, k.byKid.size === 1)) throw new SuiteVerifyError();
    return key;
}

export class SuiteVerifyError extends Error {
    constructor() { super('signature not accepted'); this.name = 'SuiteVerifyError'; }
}

/** Verify a JWT made by one of this keyring's keys (P-SUITE-01). Throws on anything else. */
export async function verifyJwt(
    k: Keyring, token: string, o: { typ?: string; currentDate?: Date } = {},
): Promise<JWTVerifyResult> {
    const key = pickKey(k, decodeProtectedHeader(token));
    return jwtVerify(token, key.publicKey, { algorithms: [key.alg], ...o });
}

/** A compact JWS over `payload` (the VC proof). */
export async function signCompact(k: Keyring, payload: Uint8Array): Promise<string> {
    return new CompactSign(payload).setProtectedHeader({ alg: k.signer.alg, kid: k.signer.kid }).sign(k.signer.privateKey);
}

/** Verify a compact JWS made by one of this keyring's keys; returns the payload bytes. */
export async function verifyCompact(k: Keyring, jws: string): Promise<Uint8Array> {
    const key = pickKey(k, decodeProtectedHeader(jws));
    return (await compactVerify(jws, key.publicKey, { algorithms: [key.alg] })).payload;
}

/** A key someone else holds (a Brain's registered JWK), as a one-key keyring for `role`. Null when
 *  the JWK is not of a suite the role accepts. */
export async function publicKeyring(role: Role, publicJwk: Record<string, unknown>): Promise<Omit<Keyring, 'signer'> | null> {
    const suite = suiteOfJwk(publicJwk);
    if (!suite || !ROLE_SUITES[role].includes(suite) || typeof publicJwk['x'] !== 'string' || publicJwk['x'].length === 0) return null;
    try {
        const key = await keyFromJwk(role, suite, publicPart(publicJwk as JWK));
        return { role, byKid: new Map([[key.kid, key]]) };
    } catch {
        return null;
    }
}

/** Verify a JWT signed by a held key (`publicKeyring`). */
export async function verifyJwtWith(k: Omit<Keyring, 'signer'>, token: string, o: { currentDate?: Date } = {}): Promise<JWTVerifyResult> {
    const key = pickKey(k as Keyring, decodeProtectedHeader(token));
    return jwtVerify(token, key.publicKey, { algorithms: [key.alg], ...o });
}

/** Verify a compact JWS signed by a held key; returns the payload bytes. */
export async function verifyCompactWith(k: Omit<Keyring, 'signer'>, jws: string): Promise<Uint8Array> {
    const key = pickKey(k as Keyring, decodeProtectedHeader(jws));
    return (await compactVerify(jws, key.publicKey, { algorithms: [key.alg] })).payload;
}

/** True when `publicJwk` is a key of a suite `role` accepts (shape only). */
export function isRoleJwk(role: Role, publicJwk: Record<string, unknown> | null | undefined): boolean {
    const suite = suiteOfJwk(publicJwk);
    const x = publicJwk?.['x'];
    return suite !== null && ROLE_SUITES[role].includes(suite) && typeof x === 'string' && x.length > 0;
}

/** A detached signature check (base64url) against a held public JWK of `role`. False on any error. */
export function verifyDetached(role: Role, publicJwk: Record<string, unknown> | null | undefined, message: Buffer, sigB64url: string): boolean {
    try {
        if (!publicJwk || !isRoleJwk(role, publicJwk)) return false;
        if (typeof sigB64url !== 'string' || sigB64url.length === 0 || sigB64url.length > 200) return false;
        const { kty, crv, x, y } = publicJwk as Record<string, string>;
        const key = createPublicKey({ key: { kty, crv, x, ...(y ? { y } : {}) }, format: 'jwk' });
        const sig = Buffer.from(sigB64url, 'base64url');
        // JOSE signatures: ES256 is raw r‖s (IEEE P1363), Ed25519 has no digest parameter.
        return suiteOfJwk(publicJwk) === 'es256'
            ? nodeVerify('sha256', message, { key, dsaEncoding: 'ieee-p1363' }, sig)
            : nodeVerify(null, message, key, sig);
    } catch {
        return false;
    }
}

/** A node:crypto key pair in `role`'s signing suite (the Portal inspector key, placeholder keys). */
export function generateNodeKeyPair(role: Role, suite: SuiteId = DEFAULT_SUITE[role]): { privateKey: KeyObject; publicKey: KeyObject } {
    if (!ROLE_SUITES[role].includes(suite)) throw new SuiteConfigError(`role ${role} does not accept suite ${suite}`);
    return suite === 'es256'
        ? generateKeyPairSync('ec', { namedCurve: SUITES.es256.crv })
        : generateKeyPairSync('ed25519');
}

/** True when a node:crypto key is of a suite `role` accepts. */
export function isRoleKeyObject(role: Role, key: KeyObject): boolean {
    return ROLE_SUITES[role].some((s) => SUITES[s].node === key.asymmetricKeyType
        && (s !== 'es256' || key.asymmetricKeyDetails?.namedCurve === 'prime256v1'));
}
