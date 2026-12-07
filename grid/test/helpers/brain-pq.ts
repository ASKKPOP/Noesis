/**
 * Test helpers for D-PQC-06 (a Brain's ML-DSA-44 bearer-token key): keys from seeds (the Brains'
 * key files are seeds), compact JWS made by hand as the Brains make them, and an in-memory
 * BrainTokenStore with the same bind-once rule as the MySQL one.
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { kidOf, kemKeyFromSeed, kemPublicJwk } from '../../src/crypto/suite.js';
import type { BrainTokenRecord, BrainTokenStore, FirstKeyAllowance } from '../../src/db/stores/brain-token-store.js';

export interface TestKey { readonly priv: KeyObject; readonly jwk: Record<string, string>; readonly alg: string }

/** An Ed25519 Brain key ({kty, crv, x, alg} as the Brains publish it). */
export function edKey(): TestKey {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const x = publicKey.export({ format: 'jwk' }).x as string;
    return { priv: privateKey, jwk: { kty: 'OKP', crv: 'Ed25519', x, alg: 'EdDSA' }, alg: 'EdDSA' };
}

/** The ML-DSA-44 key of a 32-byte seed (PKCS#8 seed form), JWK {kty, alg, pub} as the Brains publish it. */
export function pqKey(seed: Buffer): TestKey {
    const der = Buffer.concat([Buffer.from('3034020100300b06096086480165030403110422802' + '0', 'hex'), seed]);
    const priv = createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
    const pub = createPublicKey(priv).export({ format: 'jwk' }) as { pub: string };
    return { priv, jwk: { kty: 'AKP', alg: 'ML-DSA-44', pub: pub.pub }, alg: 'ML-DSA-44' };
}

const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64url');

/** A compact JWT `{"alg","kid","typ":"JWT"}.payload.sig`, as both Brains build it. */
export async function brainJwt(k: TestKey, payload: Record<string, unknown>, o: { kid?: string | null } = {}): Promise<string> {
    const kid = o.kid === undefined ? await kidOf(k.jwk) : o.kid;
    const header = kid === null ? { alg: k.alg, typ: 'JWT' } : { alg: k.alg, kid, typ: 'JWT' };
    const input = `${b64(JSON.stringify(header))}.${b64(JSON.stringify(payload))}`;
    return `${input}.${sign(null, Buffer.from(input), k.priv).toString('base64url')}`;
}

/** The register-pq body: both signatures over the same text. */
export function pqBindBody(did: string, ed: TestKey, pq: TestKey, issuedAt: number, o: { edSigner?: TestKey; pqSigner?: TestKey } = {}) {
    const message = Buffer.from(JSON.stringify({ purpose: 'noesis-brain-pq-key-v1', brain_did: did, pq_public_key_jwk: pq.jwk, issued_at: issuedAt }), 'utf8');
    return {
        brain_did: did,
        pq_public_key_jwk: pq.jwk,
        issued_at: issuedAt,
        signature: sign(null, message, (o.edSigner ?? ed).priv).toString('base64url'),
        signature_pq: sign(null, message, (o.pqSigner ?? pq).priv).toString('base64url'),
    };
}

/** D-PQC-09: the ML-KEM-768 key of a 64-byte seed, JWK {kty, alg, pub} as the Brains publish it. */
export function kemKey(seed: Buffer): { jwk: { kty: 'AKP'; alg: 'ML-KEM-768'; pub: string }; seed: Buffer } {
    return { jwk: kemPublicJwk(kemKeyFromSeed(seed).publicBytes), seed };
}

/** The register-kem body: the Ed25519 signature, and the ML-DSA-44 one when `pqSigner` is given. */
export function kemBindBody(did: string, ed: TestKey, kemJwk: Record<string, string>, issuedAt: number, o: { pqSigner?: TestKey | null } = {}) {
    const message = Buffer.from(JSON.stringify({ purpose: 'noesis-brain-kem-key-v1', brain_did: did, kem_public_key_jwk: kemJwk, issued_at: issuedAt }), 'utf8');
    return {
        brain_did: did,
        kem_public_key_jwk: kemJwk,
        issued_at: issuedAt,
        signature: sign(null, message, ed.priv).toString('base64url'),
        ...(o.pqSigner ? { signature_pq: sign(null, message, o.pqSigner.priv).toString('base64url') } : {}),
    };
}

/**
 * An in-memory BrainTokenStore: insert-once (keeping an ML-DSA key issued with, D-PQC-07), bind-once
 * unless an administrator allowed the key (D-PQC-08), a first key only as an administrator allowed it
 * (D-SEC-13), as brain-token-store.ts.
 */
export function memoryBrainStore() {
    const rows = new Map<string, BrainTokenRecord>();
    const allowances = new Map<string, FirstKeyAllowance>();
    const store = {
        rows,
        allowances,
        async insert(rec: BrainTokenRecord) { if (!rows.has(rec.brainDid)) rows.set(rec.brainDid, { ...rec, pqPublicKeyJwk: rec.pqPublicKeyJwk ? { ...rec.pqPublicKeyJwk } : null }); },
        async getByDid(did: string) { const r = rows.get(did); return r ? { ...r } : null; },
        async isRevoked(did: string) { return rows.get(did)?.revoked ?? false; },
        async revoke(did: string) { const r = rows.get(did); if (!r || r.revoked) return false; r.revoked = true; return true; },
        // As the SQL: `pq_rebind_kid = kid OR (pq_public_key_jwk IS NULL AND pq_rebind_kid IS NULL)`.
        async bindPqKey(did: string, jwk: Record<string, unknown>, kid: string) {
            const r = rows.get(did);
            const bound = r?.pqPublicKeyJwk !== null && r?.pqPublicKeyJwk !== undefined;
            const pinned = r?.pqRebindKid ?? null;
            if (!r || r.revoked || !(pinned === kid || (!bound && pinned === null))) return false;
            r.pqPublicKeyJwk = { ...jwk };
            r.pqRebindKid = null;
            return true;
        },
        // D-PQC-09: as brain-token-store.ts bindKemKey (a live row without a KEM key; bound for good).
        async bindKemKey(did: string, jwk: Record<string, unknown>) {
            const r = rows.get(did);
            if (!r || r.revoked || (r.kemPublicKeyJwk !== null && r.kemPublicKeyJwk !== undefined)) return false;
            r.kemPublicKeyJwk = { ...jwk };
            return true;
        },
        // D-PQC-08: as brain-token-store.ts allowPqRebind (a live row with a key bound).
        async allowPqRebind(did: string, kid: string) {
            const r = rows.get(did);
            if (!r || r.revoked || r.pqPublicKeyJwk === null || r.pqPublicKeyJwk === undefined) return false;
            r.pqRebindKid = kid;
            return true;
        },
        // D-SEC-13: as allowFirstKey / getFirstKeyAllowance / insertFirstKey.
        async allowFirstKey(did: string, a: FirstKeyAllowance) { allowances.set(did, { ...a }); },
        async getFirstKeyAllowance(did: string) { const a = allowances.get(did); return a ? { ...a } : null; },
        async insertFirstKey(rec: BrainTokenRecord, x: string) {
            const a = allowances.get(rec.brainDid);
            if (!a || a.x !== x || rows.has(rec.brainDid)) return false;
            rows.set(rec.brainDid, { ...rec, pqPublicKeyJwk: null, pqRebindKid: a.pqKid });
            allowances.delete(rec.brainDid);
            return true;
        },
    };
    return store as typeof store & BrainTokenStore;
}
