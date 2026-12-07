/**
 * grid/src/whisper/crypto.ts
 *
 * Phase 11 Wave 1 — D-11-02, D-11-03, D-11-13; key model amended by D-PQC-01 (2026-12-05).
 * libsodium-wrappers wrapper: key pairs, nonce derivation, AEAD encrypt/decrypt, ciphertext hash.
 *
 * The running Grid never holds a whisper key: it only relays ciphertext. This module is the
 * reference implementation the Brain (brain/src/noesis_brain/whisper) is tested against, byte
 * for byte, through the fixtures in brain/test/fixtures/whisper.
 *
 * SECURITY:
 *   - A private key is a secret its Brain holds (in production its enrolled Ed25519 key converted
 *     to X25519). It is NEVER derived from a DID: until D-PQC-01 the seed was SHA-256(DID), so
 *     anyone could compute any Nous's private key (finding F-1 of the post-quantum analysis).
 *   - Nonce = keyed BLAKE2b(recipient_pub ‖ tick_le64 ‖ counter_le32 ‖ message), key = the
 *     sender's 32-byte secret, 24-byte output. The same nonce comes back only for the same
 *     message to the same recipient (same ciphertext), so a tick that restarts from 0 after a
 *     Grid restart cannot make two messages share a nonce.
 *   - No Date.now, Math.random, performance.now in this file; fresh key pairs come from
 *     libsodium's own CSPRNG (crypto_box_keypair).
 *   - crypto_box_easy / crypto_box_open_easy (XSalsa20-Poly1305) — AEAD.
 *   - MAC failure in decryptFrom throws — never returns garbage.
 *
 * Initialization:
 *   initSodium() memoizes the ready promise. Must be resolved before any call.
 */
import sodium from 'libsodium-wrappers';
import { createHash } from 'node:crypto';

// ── Initialization ────────────────────────────────────────────────────────────

let _readyPromise: Promise<typeof sodium> | null = null;

/**
 * The fully-ready sodium object, captured from `await sodium.ready`.
 *
 * libsodium-wrappers is a CJS module that mutates its own exports object
 * asynchronously after `.ready` resolves. Under some ESM-interop layers
 * (e.g. vitest/esbuild) the default-import binding `sodium` can reflect a
 * pre-ready snapshot whose crypto functions are still undefined, while the
 * value the `.ready` promise resolves to is the fully-populated object.
 *
 * We therefore capture and use that resolved reference for all operations.
 */
let _sodium: typeof sodium | null = null;

/**
 * Memoized sodium ready promise. Second call resolves instantly via cached promise.
 * Must be awaited before any libsodium operation.
 *
 * Captures the fully-ready sodium object so synchronous callers use a reference
 * that is guaranteed to have the crypto functions populated, independent of the
 * default-import binding's interop behavior.
 */
export function initSodium(): Promise<typeof sodium> {
    if (_readyPromise) return _readyPromise;
    _readyPromise = sodium.ready.then(() => {
        // `sodium.ready` resolves to undefined; the populated API lives on the
        // module object itself once ready, so capture `sodium`. If an interop
        // layer ever resolves the promise with the object, prefer it.
        _sodium = sodium;
        return _sodium;
    });
    return _readyPromise;
}

// Kick off initialization eagerly at import time (fire-and-forget). Production
// callers still await initSodium() before use; this just ensures libsodium's
// lazy self-init has started as early as possible. Module stays CommonJS-safe
// (no top-level await).
void initSodium();

/**
 * Returns the fully-ready sodium object captured by initSodium().
 * Throws a clear error if called before initSodium() has resolved, instead of
 * the opaque "x is not a function" produced by a stale default-import binding.
 */
function s(): typeof sodium {
    if (_sodium === null) {
        throw new Error('sodium not initialized — await initSodium() before calling whisper crypto functions');
    }
    return _sodium;
}

// Callers must await initSodium() before using any synchronous function in this module.

// ── SHA-256 helper (Node built-in; libsodium-wrappers non-sumo lacks crypto_hash_sha256) ──

function sha256(input: Uint8Array | string): Uint8Array {
    const h = createHash('sha256');
    if (typeof input === 'string') {
        h.update(input, 'utf8');
    } else {
        h.update(input);
    }
    return new Uint8Array(h.digest());
}

// ── Key pairs ─────────────────────────────────────────────────────────────────

export interface WhisperKeypair { publicKey: Uint8Array; privateKey: Uint8Array }

/** A fresh X25519 key pair from libsodium's CSPRNG. */
export function generateKeypair(): WhisperKeypair {
    const kp = s().crypto_box_keypair();
    return { publicKey: kp.publicKey, privateKey: kp.privateKey };
}

/**
 * The key pair whose 32-byte X25519 private key is `privateKey` (a secret the Brain holds).
 * Matches Python `nacl.bindings.crypto_scalarmult_base(private_key)`.
 */
export function keypairFromPrivateKey(privateKey: Uint8Array): WhisperKeypair {
    if (privateKey.length !== 32) throw new Error('privateKey must be 32 bytes');
    return { publicKey: s().crypto_scalarmult_base(privateKey), privateKey: Uint8Array.from(privateKey) };
}

// ── Nonce derivation ──────────────────────────────────────────────────────────

/**
 * Derive the 24-byte nonce for one message:
 *   blake2b(recipientPub_32 ‖ tick_le64 ‖ counter_le32 ‖ data, key = nonceKey_32, 24 bytes)
 *
 * Matches Python: hashlib.blake2b(buf, digest_size=24, key=sender_secret).digest()
 * `nonceKey` is the sender's secret (its X25519 private key); never put on the wire.
 */
export function deriveNonce(
    nonceKey: Uint8Array,
    recipientPub: Uint8Array,
    tick: number,
    counter: number,
    data: Uint8Array,
): Uint8Array {
    if (nonceKey.length !== 32) throw new Error('nonceKey must be 32 bytes');
    if (recipientPub.length !== 32) throw new Error('recipientPub must be 32 bytes');
    if (!Number.isSafeInteger(tick) || tick < 0) throw new Error('tick must be a non-negative integer');
    if (!Number.isInteger(counter) || counter < 0 || counter > 0xffffffff) throw new Error('counter must fit in 32 bits');
    const input = new Uint8Array(32 + 8 + 4 + data.length);
    input.set(recipientPub, 0);
    new DataView(input.buffer).setBigUint64(32, BigInt(tick), /* littleEndian */ true);
    new DataView(input.buffer).setUint32(40, counter, /* littleEndian */ true);
    input.set(data, 44);
    // crypto_generichash = BLAKE2b; 24-byte output, keyed by the sender's secret.
    return s().crypto_generichash(24, input, nonceKey);
}

// ── AEAD encrypt / decrypt ────────────────────────────────────────────────────

/**
 * Encrypt plaintext for recipient using sender's private key (X25519 key agreement,
 * XSalsa20-Poly1305 AEAD). Returns ciphertext only — nonce NOT prepended.
 *
 * ciphertext.length === plaintext.length + crypto_box_MACBYTES (16)
 *
 * Parameter order: (recipientPub, senderPriv, plaintext, nonce)
 * Synchronous — safe to call after initSodium() has resolved.
 */
export function encryptFor(
    recipientPub: Uint8Array,
    senderPriv: Uint8Array,
    plaintext: Uint8Array,
    nonce: Uint8Array,
): Uint8Array {
    return s().crypto_box_easy(plaintext, nonce, recipientPub, senderPriv);
}

/**
 * Decrypt ciphertext from sender using recipient's private key.
 * Throws on MAC failure — never returns garbage.
 *
 * Parameter order: (senderPub, recipientPriv, ciphertext, nonce)
 * Synchronous — safe to call after initSodium() has resolved.
 */
export function decryptFrom(
    senderPub: Uint8Array,
    recipientPriv: Uint8Array,
    ciphertext: Uint8Array,
    nonce: Uint8Array,
): Uint8Array {
    // crypto_box_open_easy throws on MAC failure (libsodium convention)
    return s().crypto_box_open_easy(ciphertext, nonce, senderPub, recipientPriv);
}

// ── Ciphertext hash ───────────────────────────────────────────────────────────

/**
 * Hash ciphertext bytes via SHA-256, returning 64-char lowercase hex.
 * Nonce is NOT included — allows determinism test to compare hash across runs.
 * Uses Node's built-in crypto.createHash('sha256') — matches Python hashlib.sha256.
 *
 * Synchronous — safe to call after initSodium() has resolved.
 */
export function hashCiphertext(ciphertext: Uint8Array): string {
    const h = sha256(ciphertext);
    return Array.from(h).map(b => b.toString(16).padStart(2, '0')).join('');
}
