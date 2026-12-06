/**
 * D-PQC-09 — the Grid's reference of the hybrid key agreement (src/whisper/hybrid.ts) and its
 * ML-KEM-768 primitives (src/crypto/suite.ts) compute what the Python Brain and the Rust Brain
 * compute: every case of brain/parity/fixtures/hybrid_kem.json (P-KEMPQ-02), what must not open
 * does not (P-KEMPQ-01), and blobs sealed by Python and Rust with their own randomness open here.
 *
 * HYBRID_KEM_RECORD_GRID=<file> writes the `made_by_grid` section (blobs sealed here with Node's
 * randomness) for the Python recorder to copy into the fixture.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isKemJwk, kemDecapsulate, kemKeyFromSeed, kemKidOf, kemPublicBytesFromJwk, kemPublicJwk } from '../../src/crypto/suite.js';
import * as h from '../../src/whisper/hybrid.js';

const here = dirname(fileURLToPath(import.meta.url));
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const fx = JSON.parse(readFileSync(join(here, '../../../brain/parity/fixtures/hybrid_kem.json'), 'utf8')) as Json;
const hex = (s: string): Buffer => Buffer.from(s, 'hex');

const parties = (fx.keys as Json[]).map((k) => {
    const kemSeed = hex(k.kem_seed);
    const kem = kemKeyFromSeed(kemSeed);
    return { kemSeed, ek: kem.publicBytes, xSecret: hex(k.x25519_secret), xPublic: hex(k.x25519_public) };
});
const recipient = (i: number) => ({ x25519Secret: parties[i]!.xSecret, kemSeed: parties[i]!.kemSeed });

describe('P-KEMPQ-02 — the Grid computes what both Brains compute (hybrid_kem.json)', () => {
    it('keys: JWK, kid, encapsulation, X25519 public', () => {
        expect(fx.keys.length).toBeGreaterThanOrEqual(4);
        for (const [n, k] of (fx.keys as Json[]).entries()) {
            const kem = kemKeyFromSeed(hex(k.kem_seed));
            expect(kemPublicJwk(kem.publicBytes), `key ${n}`).toEqual(k.kem_jwk);
            expect(JSON.stringify(kemPublicJwk(kem.publicBytes))).toBe(JSON.stringify(k.kem_jwk));
            expect(kemKidOf(k.kem_jwk), `kid ${n}`).toBe(k.kem_kid);
            expect(isKemJwk(k.kem_jwk)).toBe(true);
            expect(kemPublicBytesFromJwk(k.kem_jwk)!.equals(kem.publicBytes)).toBe(true);
            expect(kemDecapsulate(kem.privateKey, hex(k.encaps.ct_m)).toString('hex'), `encaps ${n}`).toBe(k.encaps.ss_m);
            expect(h.x25519PublicOf(hex(k.x25519_secret)).toString('hex')).toBe(k.x25519_public);
        }
    });

    it('whispers and P2P blobs are byte for byte, and open', () => {
        for (const [n, w] of (fx.whispers as Json[]).entries()) {
            const s = parties[w.sender]!, r = parties[w.recipient]!;
            const blob = h.whisperSealWith(s.xSecret, r.xPublic, r.ek, Buffer.from(w.message, 'utf8'), hex(w.ss_m), hex(w.ct_m));
            expect(blob.toString('hex'), `whisper ${n}`).toBe(w.blob);
            expect(h.isWhisperV2(blob)).toBe(true);
            expect(h.whisperOpen(recipient(w.recipient), s.xPublic, blob).toString('utf8')).toBe(w.message);
        }
        for (const [n, p] of (fx.p2p as Json[]).entries()) {
            const r = parties[p.recipient]!;
            const blob = h.p2pSealWith(hex(p.ephemeral_secret), r.xPublic, r.ek, Buffer.from(p.message, 'utf8'), hex(p.ss_m), hex(p.ct_m));
            expect(blob.toString('hex'), `p2p ${n}`).toBe(p.blob);
            expect(h.isP2pV2(blob)).toBe(true);
            expect(h.p2pOpen(recipient(p.recipient), blob).toString('utf8')).toBe(p.message);
        }
    });

    it('P-KEMPQ-01 — tampered blobs, the wrong party, one half alone, low-order keys, bad JWKs: refused', () => {
        const w = fx.refused.whisper as Json;
        const sender = parties[w.sender]!.xPublic;
        for (const [name, b] of Object.entries(w.blobs as Record<string, string>)) {
            expect(() => h.whisperOpen(recipient(w.recipient), sender, hex(b)), name).toThrow(h.HybridError);
        }
        const good = hex(fx.whispers[1].blob);
        expect(() => h.whisperOpen(recipient(w.recipient), parties[w.wrong_sender]!.xPublic, good)).toThrow(h.HybridError);
        expect(() => h.whisperOpen(recipient(w.wrong_recipient), sender, good)).toThrow(h.HybridError);
        const mixA = { x25519Secret: parties[w.recipient]!.xSecret, kemSeed: parties[w.wrong_recipient]!.kemSeed };
        const mixB = { x25519Secret: parties[w.wrong_recipient]!.xSecret, kemSeed: parties[w.recipient]!.kemSeed };
        expect(() => h.whisperOpen(mixA, sender, good)).toThrow(h.HybridError);
        expect(() => h.whisperOpen(mixB, sender, good)).toThrow(h.HybridError);

        const p = fx.refused.p2p as Json;
        for (const [name, b] of Object.entries(p.blobs as Record<string, string>)) {
            expect(() => h.p2pOpen(recipient(p.recipient), hex(b)), name).toThrow(h.HybridError);
        }
        const goodP = hex(fx.p2p[1].blob);
        expect(() => h.p2pOpen(recipient(p.wrong_recipient), goodP)).toThrow(h.HybridError);

        for (const lo of fx.refused.low_order_publics as string[]) {
            expect(() => h.whisperSeal(parties[0]!.xSecret, hex(lo), parties[1]!.ek, Buffer.from('x'))).toThrow(h.HybridError);
            expect(() => h.p2pSeal(hex(lo), parties[1]!.ek, Buffer.from('x'))).toThrow(h.HybridError);
        }
        for (const [name, jwk] of Object.entries(fx.bad_jwks as Json)) {
            expect(isKemJwk(jwk), name).toBe(false);
        }
        // The Grid stores only {kty, alg, pub}: an extra field is refused here too.
        expect(isKemJwk({ ...fx.keys[0].kem_jwk, kid: 'x' })).toBe(false);
    });

    it('blobs Python and Rust sealed with their own randomness open here', () => {
        for (const by of ['made_by_grid', 'made_by_rust'] as const) {
            const sec = fx[by] as Json;
            expect(sec.whispers.length, by).toBeGreaterThan(0);
            for (const w of sec.whispers as Json[]) {
                expect(h.whisperOpen(recipient(w.recipient), parties[w.sender]!.xPublic, hex(w.blob)).toString('utf8')).toBe(w.message);
            }
            for (const p of sec.p2p as Json[]) {
                expect(h.p2pOpen(recipient(p.recipient), hex(p.blob)).toString('utf8')).toBe(p.message);
            }
        }
        // Python's own blobs used Python's randomness for every encapsulation already (fx.whispers).
    });

    it.runIf(Boolean(process.env.HYBRID_KEM_RECORD_GRID))('records made_by_grid', () => {
        const messages = ['', 'from the grid', 'νοῦς — 마음 🧠'];
        const whispers = messages.map((m, n) => {
            const s = n % parties.length, r = (n + 1) % parties.length;
            const blob = h.whisperSeal(parties[s]!.xSecret, parties[r]!.xPublic, parties[r]!.ek, Buffer.from(m, 'utf8'));
            return { sender: s, recipient: r, message: m, blob: blob.toString('hex') };
        });
        const p2p = messages.map((m, n) => {
            const r = (n + 1) % parties.length;
            return { recipient: r, message: m, blob: h.p2pSeal(parties[r]!.xPublic, parties[r]!.ek, Buffer.from(m, 'utf8')).toString('hex') };
        });
        writeFileSync(process.env.HYBRID_KEM_RECORD_GRID!, JSON.stringify({ whispers, p2p }));
    });
});
