/**
 * grid/src/whisper/hybrid.ts — D-PQC-09 (post-quantum plan P3): the hybrid key agreement for
 * whispers and P2P offers, X25519 and ML-KEM-768 together.
 *
 * The running Grid never holds a whisper key and never opens a message: it only checks the shape
 * of a hybrid blob before relaying it (`isWhisperV2`, `isP2pV2`). The seal/open functions are the
 * reference implementation the Python Brain (crypto/hybrid.py) and the Rust Brain
 * (brain-rs/src/hybrid.rs) are tested against, byte for byte, through
 * brain/parity/fixtures/hybrid_kem.json.
 *
 *   ss_x  = X25519(my secret, their public)                 32 bytes, refused if all zero
 *   ss_m, ct_m = ML-KEM-768.Encaps(recipient's KEM key)     32 bytes, 1088 bytes
 *   info  = label ‖ pk_a ‖ pk_r ‖ SHA-256(ek_r) ‖ SHA-256(ct_m)
 *   key ‖ nonce = HKDF-SHA256(salt = none, ikm = ss_x ‖ ss_m, info, 44 bytes)
 *   sealed = ChaCha20-Poly1305(key, nonce, aad = magic, message)
 *
 * Whisper (label `noesis-whisper-v2`, magic `NWv2`): pk_a is the sender's static X25519 key;
 * blob = magic ‖ ct_m ‖ sealed. P2P (label `noesis-p2p-sdp-v2`, magic `NPv2`): pk_a is an
 * ephemeral X25519 key; blob = magic ‖ epk ‖ ct_m ‖ sealed.
 *
 * No wall clock and no Math.random here (D-11-13): randomness comes only from ML-KEM
 * encapsulation and X25519 key generation in node:crypto.
 */
import {
    createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, diffieHellman,
    generateKeyPairSync, hkdfSync, type KeyObject,
} from 'node:crypto';
import { KEM_CIPHERTEXT_BYTES, KEM_PUBLIC_BYTES, KEM_SHARED_BYTES, kemDecapsulate, kemEncapsulate, kemKeyFromSeed } from '../crypto/suite.js';

export const WHISPER_LABEL = Buffer.from('noesis-whisper-v2', 'ascii');
export const P2P_LABEL = Buffer.from('noesis-p2p-sdp-v2', 'ascii');
export const WHISPER_MAGIC = Buffer.from('NWv2', 'ascii');
export const P2P_MAGIC = Buffer.from('NPv2', 'ascii');
const X = 32;
const TAG = 16;
/** The shortest blob each shape can have (an empty message). */
export const WHISPER_V2_MIN_BYTES = 4 + KEM_CIPHERTEXT_BYTES + TAG;
export const P2P_V2_MIN_BYTES = 4 + X + KEM_CIPHERTEXT_BYTES + TAG;

const X25519_SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex');
const X25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex');

export class HybridError extends Error {
    constructor(reason: string) {
        super(reason);
        this.name = 'HybridError';
    }
}

function x25519Private(secret: Buffer): KeyObject {
    if (secret.length !== X) throw new HybridError('X25519 keys are 32 bytes');
    return createPrivateKey({ key: Buffer.concat([X25519_PKCS8_PREFIX, secret]), format: 'der', type: 'pkcs8' });
}

/** The X25519 public key of a 32-byte secret. */
export function x25519PublicOf(secret: Buffer): Buffer {
    const spki = createPublicKey(x25519Private(secret)).export({ format: 'der', type: 'spki' });
    return Buffer.from(spki.subarray(X25519_SPKI_PREFIX.length));
}

function x25519(secret: Buffer, pub: Buffer): Buffer {
    if (pub.length !== X) throw new HybridError('X25519 keys are 32 bytes');
    let shared: Buffer;
    try {
        shared = diffieHellman({
            privateKey: x25519Private(secret),
            publicKey: createPublicKey({ key: Buffer.concat([X25519_SPKI_PREFIX, pub]), format: 'der', type: 'spki' }),
        });
    } catch {
        throw new HybridError('X25519 gave the all-zero secret (a low-order public key)');
    }
    if (shared.equals(Buffer.alloc(X))) throw new HybridError('X25519 gave the all-zero secret (a low-order public key)');
    return shared;
}

const sha256 = (b: Buffer): Buffer => createHash('sha256').update(b).digest();

/** The 32-byte key and 12-byte nonce of one message. */
export function combine(ssX: Buffer, ssM: Buffer, label: Buffer, pkA: Buffer, pkR: Buffer, ekR: Buffer, ctM: Buffer): { key: Buffer; nonce: Buffer } {
    const info = Buffer.concat([label, pkA, pkR, sha256(ekR), sha256(ctM)]);
    const okm = Buffer.from(hkdfSync('sha256', Buffer.concat([ssX, ssM]), Buffer.alloc(0), info, 44));
    return { key: okm.subarray(0, 32), nonce: okm.subarray(32) };
}

function aeadSeal(key: Buffer, nonce: Buffer, aad: Buffer, data: Buffer): Buffer {
    const c = createCipheriv('chacha20-poly1305', key, nonce, { authTagLength: TAG });
    c.setAAD(aad, { plaintextLength: data.length });
    return Buffer.concat([c.update(data), c.final(), c.getAuthTag()]);
}

function aeadOpen(key: Buffer, nonce: Buffer, aad: Buffer, sealed: Buffer, what: string): Buffer {
    if (sealed.length < TAG) throw new HybridError(`${what} did not open`);
    const d = createDecipheriv('chacha20-poly1305', key, nonce, { authTagLength: TAG });
    d.setAAD(aad, { plaintextLength: sealed.length - TAG });
    d.setAuthTag(sealed.subarray(sealed.length - TAG));
    try {
        return Buffer.concat([d.update(sealed.subarray(0, sealed.length - TAG)), d.final()]);
    } catch {
        throw new HybridError(`${what} did not open`);
    }
}

function checkEncaps(ek: Buffer, ssM: Buffer, ctM: Buffer): void {
    if (ek.length !== KEM_PUBLIC_BYTES) throw new HybridError('an ML-KEM-768 public key is 1184 bytes');
    if (ssM.length !== KEM_SHARED_BYTES || ctM.length !== KEM_CIPHERTEXT_BYTES) throw new HybridError('bad encapsulation');
}

/** The recipient's private side: its X25519 secret and the seed of its ML-KEM-768 key. */
export interface HybridRecipient { readonly x25519Secret: Buffer; readonly kemSeed: Buffer }

// ── Whispers ────────────────────────────────────────────────────────────────────────────────

/** A whisper sealed with a given encapsulation (the vectors' deterministic part). */
export function whisperSealWith(senderSecret: Buffer, recipientPub: Buffer, recipientEk: Buffer, data: Buffer, ssM: Buffer, ctM: Buffer): Buffer {
    checkEncaps(recipientEk, ssM, ctM);
    const { key, nonce } = combine(x25519(senderSecret, recipientPub), ssM, WHISPER_LABEL, x25519PublicOf(senderSecret), recipientPub, recipientEk, ctM);
    return Buffer.concat([WHISPER_MAGIC, ctM, aeadSeal(key, nonce, WHISPER_MAGIC, data)]);
}

export function whisperSeal(senderSecret: Buffer, recipientPub: Buffer, recipientEk: Buffer, data: Buffer): Buffer {
    const { shared, ciphertext } = kemEncapsulate(recipientEk);
    return whisperSealWith(senderSecret, recipientPub, recipientEk, data, shared, ciphertext);
}

/** True when `blob` has the shape of a hybrid whisper (magic and minimum length). */
export function isWhisperV2(blob: Buffer): boolean {
    return blob.length >= WHISPER_V2_MIN_BYTES && blob.subarray(0, 4).equals(WHISPER_MAGIC);
}

export function whisperOpen(recipient: HybridRecipient, senderPub: Buffer, blob: Buffer): Buffer {
    if (!isWhisperV2(blob)) throw new HybridError('not a hybrid whisper');
    const ctM = blob.subarray(4, 4 + KEM_CIPHERTEXT_BYTES);
    const kem = kemKeyFromSeed(recipient.kemSeed);
    const ssM = kemDecapsulate(kem.privateKey, ctM);
    const { key, nonce } = combine(x25519(recipient.x25519Secret, senderPub), ssM, WHISPER_LABEL,
        senderPub, x25519PublicOf(recipient.x25519Secret), kem.publicBytes, ctM);
    return aeadOpen(key, nonce, WHISPER_MAGIC, blob.subarray(4 + KEM_CIPHERTEXT_BYTES), 'hybrid whisper');
}

// ── P2P SDP offers and answers ──────────────────────────────────────────────────────────────

export function p2pSealWith(ephemeralSecret: Buffer, recipientPub: Buffer, recipientEk: Buffer, data: Buffer, ssM: Buffer, ctM: Buffer): Buffer {
    checkEncaps(recipientEk, ssM, ctM);
    const epk = x25519PublicOf(ephemeralSecret);
    const { key, nonce } = combine(x25519(ephemeralSecret, recipientPub), ssM, P2P_LABEL, epk, recipientPub, recipientEk, ctM);
    return Buffer.concat([P2P_MAGIC, epk, ctM, aeadSeal(key, nonce, P2P_MAGIC, data)]);
}

export function p2pSeal(recipientPub: Buffer, recipientEk: Buffer, data: Buffer): Buffer {
    const { shared, ciphertext } = kemEncapsulate(recipientEk);
    const pkcs8 = generateKeyPairSync('x25519').privateKey.export({ format: 'der', type: 'pkcs8' });
    return p2pSealWith(Buffer.from(pkcs8.subarray(X25519_PKCS8_PREFIX.length)), recipientPub, recipientEk, data, shared, ciphertext);
}

/** True when `blob` has the shape of a hybrid P2P blob (magic and minimum length). */
export function isP2pV2(blob: Buffer): boolean {
    return blob.length >= P2P_V2_MIN_BYTES && blob.subarray(0, 4).equals(P2P_MAGIC);
}

export function p2pOpen(recipient: HybridRecipient, blob: Buffer): Buffer {
    if (!isP2pV2(blob)) throw new HybridError('not a hybrid P2P blob');
    const epk = blob.subarray(4, 4 + X);
    const ctM = blob.subarray(4 + X, 4 + X + KEM_CIPHERTEXT_BYTES);
    const kem = kemKeyFromSeed(recipient.kemSeed);
    const ssM = kemDecapsulate(kem.privateKey, ctM);
    const { key, nonce } = combine(x25519(recipient.x25519Secret, epk), ssM, P2P_LABEL,
        epk, x25519PublicOf(recipient.x25519Secret), kem.publicBytes, ctM);
    return aeadOpen(key, nonce, P2P_MAGIC, blob.subarray(4 + X + KEM_CIPHERTEXT_BYTES), 'hybrid P2P blob');
}

// H4 transports the existing authenticated operator command to its registered Brain.
// Separate HKDF label and AEAD magic prohibit use as a whisper or P2P offer.
export const H4_LABEL = Buffer.from('noesis-h4-telos-v1', 'ascii');
export const H4_MAGIC = Buffer.from('NHv1', 'ascii');

export function h4Seal(recipientPub: Buffer, recipientEk: Buffer, data: Buffer): Buffer {
    const { shared, ciphertext } = kemEncapsulate(recipientEk);
    checkEncaps(recipientEk, shared, ciphertext);
    const pkcs8 = generateKeyPairSync('x25519').privateKey.export({ format: 'der', type: 'pkcs8' });
    const ephemeral = Buffer.from(pkcs8.subarray(X25519_PKCS8_PREFIX.length));
    const epk = x25519PublicOf(ephemeral);
    const { key, nonce } = combine(x25519(ephemeral, recipientPub), shared, H4_LABEL, epk, recipientPub, recipientEk, ciphertext);
    return Buffer.concat([H4_MAGIC, epk, ciphertext, aeadSeal(key, nonce, H4_MAGIC, data)]);
}

/** Reference decoder for cross-runtime verification; the running Grid never holds recipient secrets. */
export function h4Open(recipient: HybridRecipient, blob: Buffer): Buffer {
    if (blob.length < P2P_V2_MIN_BYTES || !blob.subarray(0, 4).equals(H4_MAGIC)) throw new HybridError('not an H4 hybrid blob');
    const epk = blob.subarray(4, 4 + X);
    const ctM = blob.subarray(4 + X, 4 + X + KEM_CIPHERTEXT_BYTES);
    const kem = kemKeyFromSeed(recipient.kemSeed);
    const shared = kemDecapsulate(kem.privateKey, ctM);
    const { key, nonce } = combine(x25519(recipient.x25519Secret, epk), shared, H4_LABEL,
        epk, x25519PublicOf(recipient.x25519Secret), kem.publicBytes, ctM);
    return aeadOpen(key, nonce, H4_MAGIC, blob.subarray(4 + X + KEM_CIPHERTEXT_BYTES), 'H4 hybrid blob');
}
