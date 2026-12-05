#!/usr/bin/env node
/**
 * grid/scripts/gen-whisper-jsfixture.mjs
 *
 * Phase 11 Wave 1 — JS fixture generator for cross-language byte-compat test.
 *
 * Produces brain/test/fixtures/whisper/js-encrypted-envelope.json using
 * test DIDs (NOT real Nous identities) with deterministic inputs.
 *
 * Fixture parameters (D-PQC-01 key model, 2026-12-05):
 *   sender:    did:noesis:alice_test, private key = bytes 1..32   (TEST VECTOR ONLY)
 *   recipient: did:noesis:bob_test,   private key = bytes 33..64  (TEST VECTOR ONLY)
 *   tick:      42
 *   counter:   0
 *   message:   "hello from JS" (UTF-8)
 * Keys are explicit test bytes, never derived from the DIDs.
 *
 * GENERATED — DO NOT EDIT; regenerate via:
 *   node grid/scripts/gen-whisper-jsfixture.mjs
 * (Run from repo root)
 *
 * Cross-lang proof: brain/test/whisper/test_roundtrip.py loads this fixture
 * and asserts Python can decrypt it and computes the same public keys and nonce.
 *
 * Note: This script replicates grid/src/whisper/crypto.ts logic inline to avoid
 * TypeScript compilation at runtime. Both must stay in sync.
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import sodium from 'libsodium-wrappers';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ── Initialize libsodium ─────────────────────────────────────────────────────

await sodium.ready;

// ── Helpers (mirrors grid/src/whisper/crypto.ts) ─────────────────────────────

function sha256(input) {
    const h = createHash('sha256');
    if (typeof input === 'string') {
        h.update(input, 'utf8');
    } else {
        h.update(input);
    }
    return new Uint8Array(h.digest());
}

function keypairFromPrivateKey(privateKey) {
    return { publicKey: sodium.crypto_scalarmult_base(privateKey), privateKey };
}

function deriveNonce(nonceKey, recipientPub, tick, counter, data) {
    const input = new Uint8Array(32 + 8 + 4 + data.length);
    input.set(recipientPub, 0);
    new DataView(input.buffer).setBigUint64(32, BigInt(tick), true /* LE */);
    new DataView(input.buffer).setUint32(40, counter, true /* LE */);
    input.set(data, 44);
    return sodium.crypto_generichash(24, input, nonceKey);  // keyed blake2b
}

function encryptFor(recipientPub, senderPriv, plaintext, nonce) {
    return sodium.crypto_box_easy(plaintext, nonce, recipientPub, senderPriv);
}

function hashCiphertext(ciphertext) {
    const h = sha256(ciphertext);
    return Array.from(h).map(b => b.toString(16).padStart(2, '0')).join('');
}

// ── Fixture parameters ────────────────────────────────────────────────────────

const SENDER_DID = 'did:noesis:alice_test';
const RECIPIENT_DID = 'did:noesis:bob_test';
const SENDER_PRIVATE_KEY = Uint8Array.from({ length: 32 }, (_, i) => i + 1);      // test vector only
const RECIPIENT_PRIVATE_KEY = Uint8Array.from({ length: 32 }, (_, i) => i + 33);  // test vector only
const TICK = 42;
const COUNTER = 0;
const PLAINTEXT = new TextEncoder().encode('hello from JS');

// ── Keys and nonce ───────────────────────────────────────────────────────────

const senderKp = keypairFromPrivateKey(SENDER_PRIVATE_KEY);
const recipientKp = keypairFromPrivateKey(RECIPIENT_PRIVATE_KEY);
const nonce = deriveNonce(senderKp.privateKey, recipientKp.publicKey, TICK, COUNTER, PLAINTEXT);

// ── Encrypt ──────────────────────────────────────────────────────────────────

const ciphertext = encryptFor(recipientKp.publicKey, senderKp.privateKey, PLAINTEXT, nonce);
const ciphertextHash = hashCiphertext(ciphertext);

// ── Encode to base64 ─────────────────────────────────────────────────────────

const toB64 = (u8) => Buffer.from(u8).toString('base64');

const envelope = {
    _generated: {
        note: 'GENERATED — DO NOT EDIT; regenerate via: node grid/scripts/gen-whisper-jsfixture.mjs',
        generator: 'grid/scripts/gen-whisper-jsfixture.mjs',
        phase: '11-mesh-whisper',
        wave: 1,
        purpose: 'JS->Python byte-compat roundtrip fixture (RESEARCH §2.2 A2 proof; D-PQC-01 key model)',
    },
    sender_did: SENDER_DID,
    recipient_did: RECIPIENT_DID,
    sender_private_key_b64: toB64(SENDER_PRIVATE_KEY),
    recipient_private_key_b64: toB64(RECIPIENT_PRIVATE_KEY),
    tick: TICK,
    counter: COUNTER,
    plaintext_b64: toB64(PLAINTEXT),
    nonce_b64: toB64(nonce),
    ciphertext_b64: toB64(ciphertext),
    ciphertext_hash: ciphertextHash,
    sender_pub_b64: toB64(senderKp.publicKey),
    recipient_pub_b64: toB64(recipientKp.publicKey),
};

// ── Write fixture ────────────────────────────────────────────────────────────

const outDir = join(__dirname, '../../brain/test/fixtures/whisper');
mkdirSync(outDir, { recursive: true });
const outPath = join(outDir, 'js-encrypted-envelope.json');
writeFileSync(outPath, JSON.stringify(envelope, null, 2) + '\n', 'utf8');
console.log(`\u2705 JS fixture written to ${outPath}`);
console.log(`   sender_did:      ${SENDER_DID}`);
console.log(`   recipient_did:   ${RECIPIENT_DID}`);
console.log(`   plaintext:       "hello from JS"`);
console.log(`   ciphertext_hash: ${ciphertextHash}`);
console.log(`   sender_pub_hex:  ${Buffer.from(senderKp.publicKey).toString('hex')}`);
