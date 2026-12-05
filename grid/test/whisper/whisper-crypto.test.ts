/**
 * Tests for grid/src/whisper/crypto.ts — key pairs, nonce derivation, AEAD, ciphertext hash.
 *
 * D-PQC-01 (2026-12-05): a whisper private key is a secret its Brain holds; nothing here
 * derives a key from a DID (finding F-1 of the post-quantum analysis).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import sodium from 'libsodium-wrappers';
import {
    decryptFrom,
    deriveNonce,
    encryptFor,
    generateKeypair,
    hashCiphertext,
    initSodium,
    keypairFromPrivateKey,
} from '../../src/whisper/crypto.js';
import * as cryptoModule from '../../src/whisper/crypto.js';

beforeAll(async () => {
    await initSodium();
});

const KEY_A = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
const KEY_B = Uint8Array.from({ length: 32 }, (_, i) => i + 33);
const enc = (t: string) => new TextEncoder().encode(t);

describe('key pairs', () => {
    it('keypairFromPrivateKey gives a 32-byte public key and keeps the private key', () => {
        const kp = keypairFromPrivateKey(KEY_A);
        expect(kp.publicKey).toHaveLength(32);
        expect(kp.privateKey).toEqual(KEY_A);
    });

    it('keypairFromPrivateKey is deterministic in the private key', () => {
        expect(keypairFromPrivateKey(KEY_A).publicKey).toEqual(keypairFromPrivateKey(KEY_A).publicKey);
        expect(keypairFromPrivateKey(KEY_A).publicKey).not.toEqual(keypairFromPrivateKey(KEY_B).publicKey);
    });

    it('keypairFromPrivateKey agrees with generateKeypair', () => {
        const kp = generateKeypair();
        expect(keypairFromPrivateKey(kp.privateKey).publicKey).toEqual(kp.publicKey);
    });

    it('generateKeypair gives a fresh key each time', () => {
        expect(generateKeypair().privateKey).not.toEqual(generateKeypair().privateKey);
    });

    it('rejects a private key that is not 32 bytes', () => {
        expect(() => keypairFromPrivateKey(new Uint8Array(31))).toThrow();
    });

    it('exports no way to derive a key from a DID', () => {
        expect(Object.keys(cryptoModule)).not.toContain('keypairFromDid');
        expect(Object.keys(cryptoModule)).not.toContain('seedForDid');
    });

    it('no longer yields the legacy key derived from SHA-256(DID)', () => {
        const did = 'did:noesis:alice_test';
        const legacy = sodium.crypto_box_seed_keypair(new Uint8Array(createHash('sha256').update(did).digest()));
        // The only way to get a key pair is from a secret; the DID hash is not one of the inputs.
        expect(keypairFromPrivateKey(KEY_A).publicKey).not.toEqual(legacy.publicKey);
    });
});

describe('deriveNonce', () => {
    const pub = keypairFromPrivateKey(KEY_B).publicKey;

    it('is 24 bytes and deterministic', () => {
        const n = deriveNonce(KEY_A, pub, 42, 0, enc('m'));
        expect(n).toHaveLength(24);
        expect(deriveNonce(KEY_A, pub, 42, 0, enc('m'))).toEqual(n);
    });

    it('changes with every input', () => {
        const base = deriveNonce(KEY_A, pub, 42, 0, enc('m'));
        expect(deriveNonce(KEY_A, pub, 43, 0, enc('m'))).not.toEqual(base);
        expect(deriveNonce(KEY_A, pub, 42, 1, enc('m'))).not.toEqual(base);
        expect(deriveNonce(KEY_B, pub, 42, 0, enc('m'))).not.toEqual(base);
        expect(deriveNonce(KEY_A, keypairFromPrivateKey(KEY_A).publicKey, 42, 0, enc('m'))).not.toEqual(base);
        expect(deriveNonce(KEY_A, pub, 42, 0, enc('n'))).not.toEqual(base);
    });

    it('matches the formula blake2b(pub ‖ tick_le64 ‖ counter_le32 ‖ data, key, 24)', () => {
        const data = enc('a message');
        const buf = new Uint8Array(44 + data.length);
        buf.set(pub, 0);
        new DataView(buf.buffer).setBigUint64(32, 42n, true);
        new DataView(buf.buffer).setUint32(40, 7, true);
        buf.set(data, 44);
        expect(deriveNonce(KEY_A, pub, 42, 7, data)).toEqual(sodium.crypto_generichash(24, buf, KEY_A));
    });

    it('rejects bad inputs', () => {
        expect(() => deriveNonce(new Uint8Array(31), pub, 0, 0, enc('m'))).toThrow();
        expect(() => deriveNonce(KEY_A, new Uint8Array(33), 0, 0, enc('m'))).toThrow();
        expect(() => deriveNonce(KEY_A, pub, -1, 0, enc('m'))).toThrow();
        expect(() => deriveNonce(KEY_A, pub, 0, -1, enc('m'))).toThrow();
        expect(() => deriveNonce(KEY_A, pub, 0, 2 ** 32, enc('m'))).toThrow();
    });
});

describe('encryptFor + decryptFrom', () => {
    const alice = keypairFromPrivateKey(KEY_A);
    const bob = keypairFromPrivateKey(KEY_B);
    const data = enc('hello whisper');
    const nonce = deriveNonce(alice.privateKey, bob.publicKey, 1, 0, data);

    it('round-trips', () => {
        const ct = encryptFor(bob.publicKey, alice.privateKey, data, nonce);
        expect(decryptFrom(alice.publicKey, bob.privateKey, ct, nonce)).toEqual(data);
    });

    it('ciphertext is data.length + 16', () => {
        expect(encryptFor(bob.publicKey, alice.privateKey, data, nonce)).toHaveLength(data.length + 16);
    });

    it('is deterministic', () => {
        expect(encryptFor(bob.publicKey, alice.privateKey, data, nonce))
            .toEqual(encryptFor(bob.publicKey, alice.privateKey, data, nonce));
    });

    it('throws on a tampered ciphertext', () => {
        const ct = encryptFor(bob.publicKey, alice.privateKey, data, nonce);
        ct[0] ^= 0xff;
        expect(() => decryptFrom(alice.publicKey, bob.privateKey, ct, nonce)).toThrow();
    });

    it('throws on a wrong nonce', () => {
        const ct = encryptFor(bob.publicKey, alice.privateKey, data, nonce);
        const wrong = deriveNonce(alice.privateKey, bob.publicKey, 2, 0, data);
        expect(() => decryptFrom(alice.publicKey, bob.privateKey, ct, wrong)).toThrow();
    });

    it('throws for a third party', () => {
        const ct = encryptFor(bob.publicKey, alice.privateKey, data, nonce);
        expect(() => decryptFrom(alice.publicKey, generateKeypair().privateKey, ct, nonce)).toThrow();
    });
});

describe('hashCiphertext', () => {
    it('is 64 lowercase hex chars of SHA-256', () => {
        const ct = enc('abc');
        expect(hashCiphertext(ct)).toBe(createHash('sha256').update(ct).digest('hex'));
    });

    it('differs for different ciphertexts', () => {
        expect(hashCiphertext(enc('a'))).not.toBe(hashCiphertext(enc('b')));
    });
});
