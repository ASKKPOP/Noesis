/**
 * Phase 11 Wave 1 — whisper-keyring.test.ts
 *
 * JS decrypts the Python-produced fixture (py-encrypted-envelope.json),
 * proving byte-for-byte cross-language compatibility in the Python→JS direction.
 *
 * This is the second half of the A2 assumption proof:
 *   JS-encrypted → Python-decrypted: test_roundtrip.py TestJSEncryptedPythonDecrypts
 *   Python-encrypted → JS-decrypted: THIS FILE
 *
 * D-PQC-01: keys are explicit test private keys (never derived from a DID);
 *   nonce = blake2b(recipient_pub ‖ tick_le64 ‖ counter_le32 ‖ data, key = sender secret, 24 bytes)
 * RESEARCH §2.2 A2: nacl.bindings (crypto_scalarmult_base, crypto_box) byte-compatible with libsodium-wrappers
 */
import { describe, expect, it, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    initSodium,
    keypairFromPrivateKey,
    deriveNonce,
    decryptFrom,
    encryptFor,
    hashCiphertext,
} from '../../src/whisper/crypto.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ── Fixture paths ────────────────────────────────────────────────────────────

const FIXTURES_DIR = join(__dirname, '../../../brain/test/fixtures/whisper');
const PY_FIXTURE_PATH = join(FIXTURES_DIR, 'py-encrypted-envelope.json');
const JS_FIXTURE_PATH = join(FIXTURES_DIR, 'js-encrypted-envelope.json');

beforeAll(async () => {
    await initSodium();
});

const b = (env: Record<string, unknown>, k: string) => new Uint8Array(Buffer.from(env[k] as string, 'base64'));
const read = (p: string) => JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>;

// ── Direction: Python encrypted → JS decrypted ───────────────────────────────

describe('whisper-keyring: Python-encrypted → JS-decrypted (A2 proof, D-PQC-01 keys)', () => {
    it('JS decrypts the Python-encrypted envelope', () => {
        const env = read(PY_FIXTURE_PATH);
        const bob = keypairFromPrivateKey(b(env, 'recipient_private_key_b64'));
        const got = decryptFrom(b(env, 'sender_pub_b64'), bob.privateKey, b(env, 'ciphertext_b64'), b(env, 'nonce_b64'));
        expect(new TextDecoder().decode(got)).toBe('hello from Python');
    });

    it('JS public keys equal the Python ones', () => {
        const env = read(PY_FIXTURE_PATH);
        expect(keypairFromPrivateKey(b(env, 'sender_private_key_b64')).publicKey).toEqual(b(env, 'sender_pub_b64'));
        expect(keypairFromPrivateKey(b(env, 'recipient_private_key_b64')).publicKey).toEqual(b(env, 'recipient_pub_b64'));
    });

    it('JS nonce equals the Python one', () => {
        const env = read(PY_FIXTURE_PATH);
        const n = deriveNonce(b(env, 'sender_private_key_b64'), b(env, 'recipient_pub_b64'),
            env['tick'] as number, env['counter'] as number, b(env, 'plaintext_b64'));
        expect(n).toEqual(b(env, 'nonce_b64'));
    });

    it('ciphertext_hash matches SHA256(ciphertext)', () => {
        const env = read(PY_FIXTURE_PATH);
        expect(hashCiphertext(b(env, 'ciphertext_b64'))).toBe(env['ciphertext_hash']);
    });
});

// ── Direction: JS fixture is reproducible from its inputs ────────────────────

describe('whisper-keyring: JS fixture is reproducible', () => {
    it('re-encrypting gives the recorded ciphertext and hash', () => {
        const env = read(JS_FIXTURE_PATH);
        const alice = keypairFromPrivateKey(b(env, 'sender_private_key_b64'));
        const data = b(env, 'plaintext_b64');
        const nonce = deriveNonce(alice.privateKey, b(env, 'recipient_pub_b64'), env['tick'] as number, env['counter'] as number, data);
        expect(nonce).toEqual(b(env, 'nonce_b64'));
        const ct = encryptFor(b(env, 'recipient_pub_b64'), alice.privateKey, data, nonce);
        expect(ct).toEqual(b(env, 'ciphertext_b64'));
        expect(hashCiphertext(ct)).toBe(env['ciphertext_hash']);
    });
});
