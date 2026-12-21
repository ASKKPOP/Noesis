/**
 * D-PQC-02 (post-quantum plan P1, crypto agility) — the ONE place in grid/src that names a
 * signature algorithm. Every signature the Grid makes or checks goes through here, so moving to
 * ML-DSA (P2) is a new row in SUITES and a config change, not a hunt through the code.
 * CI gate: scripts/check-crypto-suite.mjs fails when an algorithm name appears anywhere else.
 *
 * - A suite id names an algorithm: its JOSE `alg` and its key type.
 * - A role is a job a key does. Each role has the suites it accepts and the suite it signs with
 *   (GRID_SIG_SUITE, e.g. `credential=es256+ml-dsa-65`; unset = the defaults below). The session
 *   role signs nothing since D-PQC-04 and the pass role since D-PQC-05 (Portal sessions and visitor
 *   passes are opaque ids); both stay so their old key files still parse.
 * - A Grid key lives in a key file `<GRID_KEYS_DIR>/<role>/<kid>.json`
 *   `{v, role, suite, kid, created_at, jwk}`; `kid` is the RFC 7638 thumbprint of the public key.
 *   The newest file of the configured suite signs; every file of the role still verifies, so an
 *   old credential stays checkable after the suite changes.
 * - Session and credential are different roles, so they never share a key.
 *
 * D-PQC-03 (P2, hybrid signatures): a role may sign with a SET of suites, one classical and one
 * post-quantum (ML-DSA, FIPS 204), e.g. `credential=es256+ml-dsa-65`. A hybrid signature is one
 * signature per suite of the set over the same bytes, and it is accepted only when every suite of
 * the set the CHECKER requires has a valid signature (P-HYBRID-01); the required set comes from the
 * checker's configuration, never from what was sent (P-HYBRID-02). Credentials and inspector
 * verdicts are hybrid by default.
 *
 * D-PQC-06 (P2, Brain tokens): the `brain-token` role holds a Brain's ML-DSA-44 bearer-token key,
 * bound next to its Ed25519 `brain` key; once bound, that Brain's bearer tokens verify only under it
 * (api/brain-bearer-key.ts). The Grid never signs with it and keeps no key file for it.
 *
 * D-PQC-09 (P3, hybrid key agreement): a Brain's ML-KEM-768 key (FIPS 203; JWK kty "AKP", alg
 * "ML-KEM-768", pub = the 1184-byte encapsulation key) is bound next to its brain key and served by
 * the key directory. The Grid never decapsulates; it checks the key's shape here and holds the
 * reference implementation of the hybrid combiner (whisper/hybrid.ts) for the shared vectors.
 *
 * Properties P-SUITE-01..04, P-HYBRID-01..03, P-BRAINPQ-01..03, P-KEMPQ-01..05 (verification/PROPERTIES.md).
 */
import {
    randomUUID, createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign as nodeSign, verify as nodeVerify,
    type KeyObject,
} from 'node:crypto';
import * as nodeCrypto from 'node:crypto';
import { mkdir, open, link, unlink, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
    SignJWT, jwtVerify, CompactSign, compactVerify, generateKeyPair, exportJWK, importJWK,
    calculateJwkThumbprint, decodeProtectedHeader,
    type CryptoKey, type JWK, type JWTPayload, type JWTVerifyResult, type JWTVerifyGetKey,
} from 'jose';
import { ecosystemAccepts, ecosystemAlgs, type JoseEcosystemRole } from './ecosystem.js';

/** `sig`: the raw signature length in bytes (null: variable, DER). `pq`: post-quantum (ML-DSA,
 *  FIPS 204; JWK kty "AKP", no curve). */
export const SUITES = {
    es256: { alg: 'ES256', kty: 'EC', crv: 'P-256', node: 'ec', pq: false, sig: 64 },
    ed25519: { alg: 'EdDSA', kty: 'OKP', crv: 'Ed25519', node: 'ed25519', pq: false, sig: 64 },
    'ml-dsa-44': { alg: 'ML-DSA-44', kty: 'AKP', crv: null, node: 'ml-dsa-44', pq: true, sig: 2420 },
    'ml-dsa-65': { alg: 'ML-DSA-65', kty: 'AKP', crv: null, node: 'ml-dsa-65', pq: true, sig: 3309 },
} as const;
export type SuiteId = keyof typeof SUITES;
/** The suites a role signs with: at most one classical and one post-quantum, never empty. */
export type SuiteSet = readonly SuiteId[];

/** session: Portal session cookies (and the government session that rides on them).
 *  credential: W3C VCs the registry issues. pass: Immigration visitor passes (signs nothing since D-PQC-05).
 *  brain: keys a Brain holds (bearer tokens, signed registration bodies, the visitor challenge).
 *  brain-token: a Brain's ML-DSA-44 bearer-token key (D-PQC-06), bound next to its brain key; once
 *  bound, that Brain's bearer tokens verify only under it. The Grid never signs with this role.
 *  oath: the existence key that signs the civic oath (a Brain's key, or an older ES256 key).
 *  inspector: the Portal inspector's verdict key. */
export type Role = 'session' | 'credential' | 'pass' | 'brain' | 'brain-token' | 'oath' | 'inspector';
export const ROLES: readonly Role[] = ['session', 'credential', 'pass', 'brain', 'brain-token', 'oath', 'inspector'];

export const ROLE_SUITES: Readonly<Record<Role, readonly SuiteId[]>> = {
    session: ['es256', 'ed25519'],
    credential: ['es256', 'ed25519', 'ml-dsa-65'],
    pass: ['ed25519'],
    brain: ['ed25519'],
    'brain-token': ['ml-dsa-44'],
    oath: ['ed25519', 'es256'],
    inspector: ['ed25519', 'ml-dsa-65'],
};
/** P2 (D-PQC-03): credentials and inspector verdicts outlive their keys and move money, so they
 *  are hybrid by default; the rest keep one classical suite until their own step. */
export const DEFAULT_SUITES: Readonly<Record<Role, SuiteSet>> = {
    session: ['es256'], credential: ['es256', 'ml-dsa-65'], pass: ['ed25519'], brain: ['ed25519'], 'brain-token': ['ml-dsa-44'],
    oath: ['ed25519'], inspector: ['ed25519', 'ml-dsa-65'],
};
export class SuiteConfigError extends Error {
    constructor(message: string) { super(message); this.name = 'SuiteConfigError'; }
}

/** A well-formed suite set for `role`: non-empty, every suite one the role accepts, no repeats, at
 *  most one classical and one post-quantum suite. Throws SuiteConfigError otherwise. */
export function checkSuiteSet(role: Role, suites: readonly string[]): SuiteSet {
    if (suites.length === 0) throw new SuiteConfigError(`role ${role}: empty suite set`);
    for (const s of suites) {
        if (!(s in SUITES)) throw new SuiteConfigError(`unknown suite "${s}"`);
        if (!ROLE_SUITES[role].includes(s as SuiteId)) throw new SuiteConfigError(`role ${role} does not accept suite ${s}`);
    }
    if (new Set(suites).size !== suites.length) throw new SuiteConfigError(`role ${role}: a suite named twice`);
    const pq = suites.filter((s) => SUITES[s as SuiteId].pq).length;
    if (pq > 1 || suites.length - pq > 1) throw new SuiteConfigError(`role ${role}: at most one classical and one post-quantum suite`);
    return suites as SuiteSet;
}

/** GRID_SIG_SUITE → the suite set each role signs with (`role=a` or `role=a+b`). Unknown roles or
 *  suites, or a set `checkSuiteSet` refuses, stop the Grid (no silent fallback). */
export function parseSuiteConfig(text: string | undefined): Record<Role, SuiteSet> {
    const out: Record<Role, SuiteSet> = { ...DEFAULT_SUITES };
    for (const part of (text ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
        const [role, set] = part.split('=').map((s) => s.trim());
        if (!ROLES.includes(role as Role)) throw new SuiteConfigError(`GRID_SIG_SUITE: unknown role "${role}"`);
        try {
            out[role as Role] = checkSuiteSet(role as Role, (set ?? '').split('+').map((s) => s.trim()).filter(Boolean));
        } catch (err) {
            throw new SuiteConfigError(`GRID_SIG_SUITE: ${(err as Error).message}`);
        }
    }
    return out;
}

/** True when `alg` is the JOSE alg of a suite `role` accepts (header peek only; never a verdict). */
export function roleAcceptsAlg(role: Role, alg: unknown): boolean {
    return ROLE_SUITES[role].some((s) => SUITES[s].alg === alg);
}

/** The suite of a public JWK, or null when it is none we know. An ML-DSA JWK (kty AKP) names its
 *  parameter set by `alg`. */
export function suiteOfJwk(jwk: Record<string, unknown> | null | undefined): SuiteId | null {
    if (!jwk) return null;
    for (const id of Object.keys(SUITES) as SuiteId[]) {
        const s = SUITES[id];
        if (jwk['kty'] !== s.kty) continue;
        if (s.crv === null ? jwk['alg'] === s.alg : jwk['crv'] === s.crv) return id;
    }
    return null;
}

/** The public key material of a JWK: `x` for EC/OKP, `pub` for ML-DSA. */
function publicMaterial(jwk: Record<string, unknown> | null | undefined): unknown {
    return jwk?.['kty'] === 'AKP' ? jwk['pub'] : jwk?.['x'];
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

export type SigningKey = SuiteKey & { readonly privateKey: CryptoKey };

export interface Keyring {
    readonly role: Role;
    /** The key new single signatures use (the first suite of the set). */
    readonly signer: SigningKey;
    /** One key per suite of the configured set, in set order (hybrid signatures use them all). */
    readonly signers: readonly SigningKey[];
    /** Every key of the role, signer included, by kid. */
    readonly byKid: ReadonlyMap<string, SuiteKey>;
}

export async function kidOf(publicJwk: JWK): Promise<string> {
    return calculateJwkThumbprint(publicJwk, 'sha256');
}

function publicPart(jwk: JWK): JWK {
    const { d: _d, p: _p, q: _q, dp: _dp, dq: _dq, qi: _qi, kid: _kid, alg: _alg, priv: _priv, ...pub } = jwk as JWK & { priv?: string };
    // An ML-DSA JWK names its parameter set by `alg`, so it keeps it (and it is in its thumbprint).
    return jwk.kty === 'AKP' && typeof jwk.alg === 'string' ? { ...pub, alg: jwk.alg } : pub;
}

async function keyFromJwk(role: Role, suite: SuiteId, jwk: JWK): Promise<SuiteKey> {
    const alg = SUITES[suite].alg;
    if (suiteOfJwk(jwk as Record<string, unknown>) !== suite) {
        throw new SuiteConfigError(`a ${role} key is not a ${suite} key`);
    }
    const pub = publicPart(jwk);
    const kid = await kidOf(pub);
    const publicKey = await importJWK(pub, alg) as CryptoKey;
    // Extractable as before P1 (a key made here is written to its key file from this object).
    const secret = (jwk as JWK & { priv?: unknown }).priv ?? jwk.d;
    const privateKey = typeof secret === 'string' ? await importJWK(jwk, alg, { extractable: true }) as CryptoKey : undefined;
    return { role, suite, kid, alg, publicKey, ...(privateKey ? { privateKey } : {}), publicJwk: { ...pub, kid, alg } };
}

async function newKey(role: Role, suite: SuiteId): Promise<{ key: SuiteKey; jwk: JWK }> {
    const s = SUITES[suite];
    const { privateKey } = await generateKeyPair(s.alg, { extractable: true, ...(s.kty === 'OKP' && s.crv ? { crv: s.crv } : {}) });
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

function ring(role: Role, signers: SuiteKey[], keys: SuiteKey[]): Keyring {
    for (const s of signers) if (!s.privateKey) throw new SuiteConfigError(`${role} signer has no private key`);
    const signing = signers as SigningKey[];
    return { role, signer: signing[0]!, signers: signing, byKid: new Map([...keys, ...signers].map((k) => [k.kid, k])) };
}

/**
 * The keyring of `role` from `<dir>/<role>/`: every key file there verifies; for each suite of
 * `suites` the newest key of that suite signs, and one is made (0600) when there is none. `dir`
 * null → keys for this process only (tests, DB-less runs).
 */
export async function loadKeyring(role: Role, dir: string | null, suites: SuiteSet | SuiteId = DEFAULT_SUITES[role]): Promise<Keyring> {
    const set = checkSuiteSet(role, typeof suites === 'string' ? [suites] : suites);
    if (dir === null) {
        const made = await Promise.all(set.map(async (s) => (await newKey(role, s)).key));
        return ring(role, made, made);
    }
    const roleDir = join(dir, role);
    let names: string[] = [];
    try { names = (await readdir(roleDir)).filter((n) => n.endsWith('.json')); } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw new KeyFileError(roleDir, err);
    }
    const loaded = await Promise.all(names.sort().map((n) => readKeyFile(role, join(roleDir, n))));
    const keys = loaded.map((l) => l.key);
    const signers: SuiteKey[] = [];
    for (const suite of set) {
        const newest = loaded.filter((l) => l.key.suite === suite).sort((a, b) => b.created.localeCompare(a.created))[0];
        if (newest) { signers.push(newest.key); continue; }
        const { key, jwk } = await newKey(role, suite);
        await writeKeyFile(roleDir, { v: 1, role, suite, kid: key.kid, created_at: new Date().toISOString(), jwk });
        signers.push(key);
    }
    return ring(role, signers, keys);
}

/** A keyring holding the keys the caller already has (key files, test keys): the
 *  first signs single signatures, all of them sign a hybrid one (their suites must form a set). */
export async function keyringFromJwk(role: Role, ...privateJwks: JWK[]): Promise<Keyring> {
    const keys: SuiteKey[] = [];
    for (const jwk of privateJwks) {
        const suite = suiteOfJwk(jwk as Record<string, unknown>);
        if (!suite || !ROLE_SUITES[role].includes(suite)) throw new SuiteConfigError(`not a ${role} key of an accepted suite`);
        keys.push(await keyFromJwk(role, suite, jwk));
    }
    checkSuiteSet(role, keys.map((k) => k.suite));
    return ring(role, keys, keys);
}

/** A fresh private JWK for `role` in `suite` (to be stored by the caller). */
export async function generatePrivateJwk(role: Role, suite: SuiteId = DEFAULT_SUITES[role][0]!): Promise<JWK> {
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

/**
 * D-PQC-10 (P-ALGSET-01): verify a JWT signed by an ecosystem's key (Google's ID token) under the
 * role's algorithm set in crypto/ecosystem.ts. The header's `alg` is checked against the set before
 * any key is looked up, and the library is handed the same set, so a key is only ever used for an
 * algorithm of the set: `none`, HMAC and unknown algorithms never reach it. Throws on anything else.
 */
export async function verifyEcosystemJwt(role: JoseEcosystemRole, token: string, keys: JWTVerifyGetKey): Promise<JWTVerifyResult> {
    let header: { alg?: unknown };
    try { header = decodeProtectedHeader(token); } catch { throw new SuiteVerifyError(); }
    if (!ecosystemAccepts(role, header.alg)) throw new SuiteVerifyError();
    return jwtVerify(token, keys, { algorithms: ecosystemAlgs(role) });
}

/** D-PQC-03: a hybrid proof set — one compact JWS over `payload` per suite of the keyring's set. */
export async function signProofSet(k: Keyring, payload: Uint8Array): Promise<string[]> {
    return Promise.all(k.signers.map((s) => new CompactSign(payload).setProtectedHeader({ alg: s.alg, kid: s.kid }).sign(s.privateKey)));
}

/** The suites a keyring's hybrid signatures carry (its configured set). */
export function suiteSetOf(k: Keyring): SuiteSet {
    return k.signers.map((s) => s.suite);
}

/**
 * P-HYBRID-01/02: verify a proof set against the set the CHECKER requires. Accepted only when there
 * is exactly one JWS per required suite, every JWS passes P-SUITE-01 under a key of this keyring
 * and verifies, its key's suite is that required suite, and all sign the same bytes. A missing,
 * extra, repeated or unverifiable proof refuses the whole set. Returns the payload.
 */
export async function verifyProofSet(k: Omit<Keyring, 'signer' | 'signers'>, jwss: readonly unknown[], required: SuiteSet): Promise<Uint8Array> {
    if (required.length === 0 || jwss.length !== required.length) throw new SuiteVerifyError();
    const seen = new Set<SuiteId>();
    let payload: Uint8Array | null = null;
    for (const jws of jwss) {
        if (typeof jws !== 'string') throw new SuiteVerifyError();
        let header: { alg?: unknown; kid?: unknown };
        try { header = decodeProtectedHeader(jws); } catch { throw new SuiteVerifyError(); }
        const key = pickKey(k as Keyring, header);
        if (!required.includes(key.suite) || seen.has(key.suite)) throw new SuiteVerifyError();
        seen.add(key.suite);
        let out: Uint8Array;
        try { out = (await compactVerify(jws, key.publicKey, { algorithms: [key.alg] })).payload; } catch { throw new SuiteVerifyError(); }
        if (payload !== null && Buffer.compare(Buffer.from(payload), Buffer.from(out)) !== 0) throw new SuiteVerifyError();
        payload = out;
    }
    if (payload === null || !required.every((s) => seen.has(s))) throw new SuiteVerifyError();
    return payload;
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
    const material = publicMaterial(publicJwk);
    if (!suite || !ROLE_SUITES[role].includes(suite) || typeof material !== 'string' || material.length === 0) return null;
    try {
        const key = await keyFromJwk(role, suite, publicPart(publicJwk as JWK));
        return { role, signers: [], byKid: new Map([[key.kid, key]]) } as Omit<Keyring, 'signer'>;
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
    const material = publicMaterial(publicJwk);
    return suite !== null && ROLE_SUITES[role].includes(suite) && typeof material === 'string' && material.length > 0;
}

/** A detached signature check (base64url) against a held public JWK of `role`. False on any error. */
export function verifyDetached(role: Role, publicJwk: Record<string, unknown> | null | undefined, message: Buffer, sigB64url: string): boolean {
    try {
        if (!publicJwk || !isRoleJwk(role, publicJwk)) return false;
        const suite = suiteOfJwk(publicJwk)!;
        if (typeof sigB64url !== 'string' || sigB64url.length === 0 || sigB64url.length > Math.ceil(SUITES[suite].sig * 4 / 3) + 4) return false;
        const { kty, crv, x, y, pub, alg } = publicJwk as Record<string, string>;
        const key = createPublicKey({ key: (kty === 'AKP' ? { kty, alg, pub } : { kty, crv, x, ...(y ? { y } : {}) }) as import('node:crypto').JsonWebKey, format: 'jwk' });
        return verifyNodeSignature(role, key, message, Buffer.from(sigB64url, 'base64url'));
    } catch {
        return false;
    }
}

/** A node:crypto key pair in a suite `role` accepts (the Portal inspector keys, placeholder keys). */
export function generateNodeKeyPair(role: Role, suite: SuiteId = DEFAULT_SUITES[role][0]!): { privateKey: KeyObject; publicKey: KeyObject } {
    if (!ROLE_SUITES[role].includes(suite)) throw new SuiteConfigError(`role ${role} does not accept suite ${suite}`);
    if (suite === 'es256') return generateKeyPairSync('ec', { namedCurve: SUITES.es256.crv });
    if (suite === 'ed25519') return generateKeyPairSync('ed25519');
    // ML-DSA key types (Node ≥ 24.6) are newer than this @types/node's overloads.
    return Reflect.apply(generateKeyPairSync, null, [SUITES[suite].node]);
}

/** The suite of a node:crypto key, or null when it is none we know. */
export function suiteOfKeyObject(key: KeyObject): SuiteId | null {
    for (const id of Object.keys(SUITES) as SuiteId[]) {
        if (SUITES[id].node !== key.asymmetricKeyType) continue;
        if (id === 'es256' && key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') continue;
        return id;
    }
    return null;
}

/** True when a node:crypto key is of a suite `role` accepts. */
export function isRoleKeyObject(role: Role, key: KeyObject): boolean {
    const suite = suiteOfKeyObject(key);
    return suite !== null && ROLE_SUITES[role].includes(suite);
}

/** A detached signature with a node:crypto private key of `role` (JOSE encodings: ES256 is raw r‖s). */
export function signNodeSignature(role: Role, privateKey: KeyObject, message: Buffer): Buffer {
    const suite = suiteOfKeyObject(privateKey);
    if (!suite || !ROLE_SUITES[role].includes(suite)) throw new SuiteConfigError(`not a ${role} key of an accepted suite`);
    return suite === 'es256'
        ? nodeSign('sha256', message, { key: privateKey, dsaEncoding: 'ieee-p1363' })
        : nodeSign(null, message, privateKey);
}

/** A detached signature check with a node:crypto public key of `role`: the key's suite must be one
 *  the role accepts and the signature that suite's length. False on any error. */
export function verifyNodeSignature(role: Role, publicKey: KeyObject, message: Buffer, sig: Buffer): boolean {
    try {
        const suite = suiteOfKeyObject(publicKey);
        if (!suite || !ROLE_SUITES[role].includes(suite) || sig.length !== SUITES[suite].sig) return false;
        return suite === 'es256'
            ? nodeVerify('sha256', message, { key: publicKey, dsaEncoding: 'ieee-p1363' }, sig)
            : nodeVerify(null, message, publicKey, sig);
    } catch {
        return false;
    }
}

/** The independently pinned software-release key has its own fixed signature policy. */
export function verifyReleaseSignature(publicKey: KeyObject, message: Buffer, signature: Buffer): boolean {
    try {
        return publicKey.type === 'public' && suiteOfKeyObject(publicKey) === 'ed25519' &&
            signature.length === SUITES.ed25519.sig && nodeVerify(null, message, publicKey, signature);
    } catch {
        return false;
    }
}

/**
 * P-HYBRID-01/02 for detached signatures (inspector verdicts): accepted only when there is exactly
 * one signature per key the checker holds, each verifies under its key, and the checker's keys form
 * a suite set of `role`. `keys` and `sigs` pair up in order; their count is the checker's, never the
 * sender's.
 */
export function verifyHybridNode(role: Role, keys: readonly KeyObject[], message: Buffer, sigs: readonly (Buffer | null | undefined)[]): boolean {
    if (keys.length === 0 || sigs.length !== keys.length) return false;
    const suites = keys.map(suiteOfKeyObject);
    if (suites.some((s) => s === null)) return false;
    try { checkSuiteSet(role, suites as SuiteId[]); } catch { return false; }
    return keys.every((k, i) => { const s = sigs[i]; return Buffer.isBuffer(s) && verifyNodeSignature(role, k, message, s); });
}

// ── D-PQC-09: ML-KEM-768 (hybrid whispers and P2P offers) ───────────────────────────────────────

/** The ML-KEM-768 JWK fields, and its sizes in bytes (FIPS 203). */
export const KEM = { alg: 'ML-KEM-768', kty: 'AKP', node: 'ml-kem-768' } as const;
export const KEM_SEED_BYTES = 64;
export const KEM_PUBLIC_BYTES = 1184;
export const KEM_CIPHERTEXT_BYTES = 1088;
export const KEM_SHARED_BYTES = 32;
/** DER wrappers of a raw key: SPKI of the encapsulation key, PKCS#8 (seed-only form) of d || z. */
const KEM_SPKI_PREFIX = Buffer.from('308204b2300b0609608648016503040402038204a100', 'hex');
const KEM_PKCS8_SEED_PREFIX = Buffer.from('3054020100300b060960864801650304040204428040', 'hex');

/** The 1184-byte encapsulation key of an ML-KEM-768 JWK `{kty, alg, pub}` (no other field), or
 *  null when it is anything else — including a `pub` that is not its key's one base64url spelling. */
export function kemPublicBytesFromJwk(jwk: unknown): Buffer | null {
    if (typeof jwk !== 'object' || jwk === null || Array.isArray(jwk)) return null;
    const o = jwk as Record<string, unknown>;
    const keys = Object.keys(o).sort();
    if (keys.length !== 3 || keys[0] !== 'alg' || keys[1] !== 'kty' || keys[2] !== 'pub') return null;
    if (o.kty !== KEM.kty || o.alg !== KEM.alg || typeof o.pub !== 'string') return null;
    if (!/^[A-Za-z0-9_-]+$/.test(o.pub)) return null;
    const raw = Buffer.from(o.pub, 'base64url');
    if (raw.length !== KEM_PUBLIC_BYTES || raw.toString('base64url') !== o.pub) return null;
    try {
        createPublicKey({ key: Buffer.concat([KEM_SPKI_PREFIX, raw]), format: 'der', type: 'spki' });
    } catch {
        return null; // the modulus check of FIPS 203 §7.2 (OpenSSL)
    }
    return raw;
}

/** True when `jwk` is an ML-KEM-768 public key in its stored form `{kty, alg, pub}`. */
export function isKemJwk(jwk: unknown): jwk is { kty: 'AKP'; alg: 'ML-KEM-768'; pub: string } {
    return kemPublicBytesFromJwk(jwk) !== null;
}

/** The stored JWK of a 1184-byte encapsulation key: kty, alg, pub — in that order. */
export function kemPublicJwk(pub: Buffer): { kty: 'AKP'; alg: 'ML-KEM-768'; pub: string } {
    return { kty: KEM.kty, alg: KEM.alg, pub: pub.toString('base64url') };
}

/** RFC 7638 thumbprint (SHA-256) of an ML-KEM-768 JWK: `{alg, kty, pub}`, sorted, no spaces. */
export function kemKidOf(jwk: { kty: string; alg: string; pub: string }): string {
    const canonical = JSON.stringify({ alg: jwk.alg, kty: jwk.kty, pub: jwk.pub });
    return createHash('sha256').update(canonical, 'utf8').digest('base64url');
}

/** The ML-KEM-768 key of a 64-byte seed d || z (FIPS 203 KeyGen_internal; the same in every language). */
export function kemKeyFromSeed(seed: Buffer): { privateKey: KeyObject; publicBytes: Buffer } {
    if (seed.length !== KEM_SEED_BYTES) throw new SuiteConfigError('an ML-KEM-768 seed is 64 bytes');
    const privateKey = createPrivateKey({ key: Buffer.concat([KEM_PKCS8_SEED_PREFIX, seed]), format: 'der', type: 'pkcs8' });
    const spki = createPublicKey(privateKey).export({ format: 'der', type: 'spki' });
    return { privateKey, publicBytes: Buffer.from(spki.subarray(KEM_SPKI_PREFIX.length)) };
}

// crypto.encapsulate / decapsulate (Node ≥ 24.7) are newer than this @types/node: declared here,
// possibly undefined, so an older Node is refused with a clear error instead of a TypeError.
declare module 'node:crypto' {
    export const encapsulate: ((key: KeyObject) => { sharedKey: Buffer; ciphertext: Buffer }) | undefined;
    export const decapsulate: ((key: KeyObject, ciphertext: Buffer) => Buffer) | undefined;
}
const kemApi = { encapsulate: nodeCrypto.encapsulate, decapsulate: nodeCrypto.decapsulate };

/** { shared, ciphertext } for a 1184-byte encapsulation key; fresh randomness each call. */
export function kemEncapsulate(pub: Buffer): { shared: Buffer; ciphertext: Buffer } {
    if (pub.length !== KEM_PUBLIC_BYTES) throw new SuiteConfigError('an ML-KEM-768 public key is 1184 bytes');
    if (!kemApi.encapsulate) throw new SuiteConfigError('this Node has no crypto.encapsulate (needs Node >= 24.7)');
    const key = createPublicKey({ key: Buffer.concat([KEM_SPKI_PREFIX, pub]), format: 'der', type: 'spki' });
    const { sharedKey, ciphertext } = kemApi.encapsulate(key);
    return { shared: Buffer.from(sharedKey), ciphertext: Buffer.from(ciphertext) };
}

/** The shared secret of a ciphertext (implicit rejection: a bad ciphertext gives an unrelated secret). */
export function kemDecapsulate(privateKey: KeyObject, ciphertext: Buffer): Buffer {
    if (ciphertext.length !== KEM_CIPHERTEXT_BYTES) throw new SuiteConfigError('an ML-KEM-768 ciphertext is 1088 bytes');
    if (!kemApi.decapsulate) throw new SuiteConfigError('this Node has no crypto.decapsulate (needs Node >= 24.7)');
    return Buffer.from(kemApi.decapsulate(privateKey, ciphertext));
}
