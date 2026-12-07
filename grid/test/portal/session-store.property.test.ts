/**
 * Portal sessions as opaque ids (D-PQC-04): P-SESSION-01, P-SESSION-02, P-SESSION-03, on the real
 * session-store.ts (memory backend, a clock the test moves) against an independent model.
 *
 * A stateful run interleaves creating sessions, reading real, tampered, forged, malformed and
 * old-style JWT tokens, signing out and moving the clock; every read must agree with the model.
 * FC_SEED repeats a run (printed either way); FC_RUNS sets the cases per property (default 1000).
 */
import { createHash, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it, beforeEach, afterAll } from 'vitest';
import * as fc from 'fast-check';
import { SignJWT } from 'jose';
import {
    configureSessionStore, createSession, memoryBackend, readSession, revokeSession, SessionInvalidError,
    type SessionBackend,
} from '../../src/api/portal/session-store.js';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.FC_RUNS ? Number(process.env.FC_RUNS) : 1000;
console.log(`[portal session properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };

let now = 1_700_000_000_000;
let seenKeys: string[] = [];

/** The memory backend, recording every key it is handed (to check only hashes reach storage). */
function recordingBackend(): SessionBackend {
    const b = memoryBackend();
    return {
        put: (h, r) => { seenKeys.push(h); return b.put(h, r); },
        get: (h) => { seenKeys.push(h); return b.get(h); },
        delete: (h) => { seenKeys.push(h); return b.delete(h); },
        prune: (n) => b.prune(n),
        listByDid: (d, n) => b.listByDid(d, n),
    };
}

beforeEach(() => {
    seenKeys = [];
    configureSessionStore(recordingBackend(), () => now);
});
afterAll(() => configureSessionStore(memoryBackend(), () => Date.now()));

async function reads(token: unknown): Promise<Record<string, unknown> | null> {
    try {
        return (await readSession(token)).payload;
    } catch (e) {
        expect(e).toBeInstanceOf(SessionInvalidError);
        return null;
    }
}

const claimsArb = fc.dictionary(
    fc.constantFrom('did', 'eth_address', 'grid_name', 'region', 'iss', 'court_conviction_ref'),
    fc.oneof(fc.string(), fc.integer(), fc.boolean()),
);

const fakeJwt = (() => {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    return (claims: Record<string, unknown>) =>
        new SignJWT(claims).setProtectedHeader({ alg: 'ES256' }).setIssuedAt().setExpirationTime('24h').sign(privateKey);
})();

type Cmd =
    | { k: 'create'; claims: Record<string, unknown>; ttl: number }
    | { k: 'read'; i: number }
    | { k: 'tamper'; i: number; at: number }
    | { k: 'forge'; body: string }
    | { k: 'junk'; s: string }
    | { k: 'jwt'; claims: Record<string, unknown> }
    | { k: 'revoke'; i: number }
    | { k: 'tick'; ms: number };

const cmdArb: fc.Arbitrary<Cmd> = fc.oneof(
    fc.record({ k: fc.constant('create' as const), claims: claimsArb, ttl: fc.integer({ min: 0, max: 5 }) }),
    fc.record({ k: fc.constant('read' as const), i: fc.nat() }),
    fc.record({ k: fc.constant('read' as const), i: fc.nat() }),
    fc.record({ k: fc.constant('tamper' as const), i: fc.nat(), at: fc.nat() }),
    fc.record({ k: fc.constant('forge' as const), body: fc.stringMatching(/^[A-Za-z0-9_-]{43}$/) }),
    fc.record({ k: fc.constant('junk' as const), s: fc.string() }),
    fc.record({ k: fc.constant('jwt' as const), claims: claimsArb }),
    fc.record({ k: fc.constant('revoke' as const), i: fc.nat() }),
    fc.record({ k: fc.constant('tick' as const), ms: fc.integer({ min: 0, max: 3000 }) }),
);

describe('P-SESSION-01 / P-SESSION-02 / P-SESSION-03 — sessions agree with the model at every step', () => {
    it('stateful: create, read, tamper, forge, sign out, time passes', async () => {
        await fc.assert(fc.asyncProperty(fc.array(cmdArb, { minLength: 1, maxLength: 30 }), async (cmds) => {
            // The model: what the Grid handed out, with claims, end time (ms) and sign-out.
            const model: Array<{ token: string; claims: Record<string, unknown>; iat: number; exp: number; out: boolean }> = [];
            const pick = (i: number) => (model.length ? model[i % model.length]! : null);
            const expected = (token: string) => {
                const m = model.find((x) => x.token === token);
                return m && !m.out && now < m.exp * 1000 ? { ...m.claims, iat: m.iat, exp: m.exp } : null;
            };
            for (const c of cmds) {
                switch (c.k) {
                    case 'create': {
                        // whole seconds so iat/exp are exact
                        now = Math.floor(now / 1000) * 1000;
                        const token = await createSession(c.claims, c.ttl);
                        expect(token).toMatch(/^ps1_[A-Za-z0-9_-]{43}$/);
                        expect(model.some((m) => m.token === token)).toBe(false);
                        model.push({ token, claims: c.claims, iat: now / 1000, exp: now / 1000 + c.ttl, out: false });
                        break;
                    }
                    case 'read': {
                        const m = pick(c.i);
                        if (!m) break;
                        expect(await reads(m.token)).toEqual(expected(m.token));
                        break;
                    }
                    case 'tamper': {
                        const m = pick(c.i);
                        if (!m) break;
                        const at = 4 + (c.at % 43);
                        const ch = m.token[at] === 'A' ? 'B' : 'A';
                        const t = m.token.slice(0, at) + ch + m.token.slice(at + 1);
                        expect(await reads(t)).toEqual(expected(t));
                        break;
                    }
                    case 'forge': {
                        const t = 'ps1_' + c.body;
                        expect(await reads(t)).toEqual(expected(t));
                        break;
                    }
                    case 'junk':
                        expect(await reads(c.s)).toEqual(c.s.startsWith('ps1_') ? expected(c.s) : null);
                        break;
                    case 'jwt':
                        expect(await reads(await fakeJwt(c.claims))).toBeNull();
                        break;
                    case 'revoke': {
                        const m = pick(c.i);
                        if (!m) break;
                        await revokeSession(m.token);
                        m.out = true;
                        expect(await reads(m.token)).toBeNull();
                        break;
                    }
                    case 'tick':
                        now += c.ms;
                        break;
                }
            }
            // At the end every session reads exactly as the model says.
            for (const m of model) expect(await reads(m.token)).toEqual(expected(m.token));
        }), opts);
    });
});

describe('P-SESSION-01 — the table holds only hashes of tokens, never a token', () => {
    it('every key the backend sees is the SHA-256 of a token, never the token', async () => {
        await fc.assert(fc.asyncProperty(fc.array(claimsArb, { minLength: 1, maxLength: 5 }), async (cs) => {
            seenKeys = [];
            const tokens: string[] = [];
            for (const c of cs) tokens.push(await createSession(c));
            for (const t of tokens) { await readSession(t); await revokeSession(t); }
            const hashes = new Set(tokens.map((t) => createHash('sha256').update(t).digest('hex')));
            for (const k of seenKeys) {
                expect(k).toMatch(/^[0-9a-f]{64}$/);
                expect(hashes.has(k)).toBe(true);
                expect(tokens).not.toContain(k);
            }
        }), opts);
    });
});

describe('P-SESSION-02 — claims come back exactly, and a stored copy is not shared', () => {
    it('reading returns the stored claims plus iat/exp; changing the caller\'s object changes nothing', async () => {
        await fc.assert(fc.asyncProperty(claimsArb, fc.integer({ min: 1, max: 86400 }), async (claims, ttl) => {
            now = Math.floor(now / 1000) * 1000;
            const mine = structuredClone(claims);
            const t = await createSession(mine, ttl);
            (mine as Record<string, unknown>)['did'] = 'did:noesis:human:someone-else';
            const { payload } = await readSession(t);
            expect(payload).toEqual({ ...claims, iat: now / 1000, exp: now / 1000 + ttl });
            (payload as Record<string, unknown>)['did'] = 'changed';
            expect((await readSession(t)).payload).toEqual({ ...claims, iat: now / 1000, exp: now / 1000 + ttl });
        }), opts);
    });
});
