/**
 * Visitor passes as opaque ids (D-PQC-05): P-PASS-01, P-PASS-02, P-PASS-03, on the real pass.ts
 * (InMemoryPassStore, a clock the test moves) against an independent model.
 *
 * A stateful run interleaves issuing passes, reading real, tampered, spliced, forged, malformed,
 * old-style JWT and pre-D-PQC-05 tokens, revoking one pass or all of a DID's visitor passes,
 * another Grid's passes in the same store, changing a row's DID, and moving the clock; every read
 * must agree with the model. FC_SEED repeats a run (printed either way); FC_RUNS sets the cases per
 * property (default 1000).
 */
import { createHash, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { SignJWT } from 'jose';
import { createPassService, passTokenHash } from '../../src/immigration/pass.js';
import { InMemoryPassStore, type PassBasis, type PassRow } from '../../src/immigration/pass-store.js';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.FC_RUNS ? Number(process.env.FC_RUNS) : 1000;
console.log(`[pass token properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };

const DIDS = ['did:noesis:human:alice', 'did:noesis:human:bob', 'did:noesis:nous:carol'] as const;
const TTL = 5_000;

/** A store that records every row it is handed (to check only hashes reach storage). */
class RecordingStore extends InMemoryPassStore {
    readonly inserted: PassRow[] = [];
    override async insert(row: PassRow): Promise<void> {
        this.inserted.push({ ...row });
        return super.insert(row);
    }
}

const oldJwt = (() => {
    const { privateKey } = generateKeyPairSync('ed25519');
    return (did: string, pid: string, now: number) =>
        new SignJWT({ grid: 'genesis', pid }).setProtectedHeader({ alg: 'EdDSA', typ: 'noesis-pass' })
            .setSubject(did).setExpirationTime(Math.floor(now / 1000) + 3600).sign(privateKey);
})();

type Cmd =
    | { k: 'issue'; d: number; basis: PassBasis; other: boolean }
    | { k: 'legacy'; d: number }
    | { k: 'read'; i: number }
    | { k: 'tamper'; i: number; at: number }
    | { k: 'splice'; i: number; j: number }
    | { k: 'forge'; i: number; body: string }
    | { k: 'junk'; s: string }
    | { k: 'jwt'; i: number }
    | { k: 'revoke'; i: number }
    | { k: 'revokeVisitors'; d: number }
    | { k: 'redid'; i: number; d: number }
    | { k: 'tick'; ms: number };

const cmdArb: fc.Arbitrary<Cmd> = fc.oneof(
    fc.record({ k: fc.constant('issue' as const), d: fc.nat(2), basis: fc.constantFrom<PassBasis>('visitor', 'citizen'), other: fc.boolean() }),
    fc.record({ k: fc.constant('issue' as const), d: fc.nat(2), basis: fc.constant<PassBasis>('visitor'), other: fc.constant(false) }),
    fc.record({ k: fc.constant('legacy' as const), d: fc.nat(2) }),
    fc.record({ k: fc.constant('read' as const), i: fc.nat() }),
    fc.record({ k: fc.constant('read' as const), i: fc.nat() }),
    fc.record({ k: fc.constant('tamper' as const), i: fc.nat(), at: fc.nat() }),
    fc.record({ k: fc.constant('splice' as const), i: fc.nat(), j: fc.nat() }),
    fc.record({ k: fc.constant('forge' as const), i: fc.nat(), body: fc.stringMatching(/^[A-Za-z0-9_-]{43}$/) }),
    fc.record({ k: fc.constant('junk' as const), s: fc.string() }),
    fc.record({ k: fc.constant('jwt' as const), i: fc.nat() }),
    fc.record({ k: fc.constant('revoke' as const), i: fc.nat() }),
    fc.record({ k: fc.constant('revokeVisitors' as const), d: fc.nat(2) }),
    fc.record({ k: fc.constant('redid' as const), i: fc.nat(), d: fc.nat(2) }),
    fc.record({ k: fc.constant('tick' as const), ms: fc.integer({ min: 0, max: 3000 }) }),
);

interface M { token: string; pid: string; did: string; grid: string; basis: PassBasis; exp: number; out: boolean; legacy: boolean }

describe('P-PASS-01 / P-PASS-02 / P-PASS-03 — passes agree with the model at every step', () => {
    it('stateful: issue, read, tamper, splice, forge, revoke, another Grid, a changed row, time passes', async () => {
        await fc.assert(fc.asyncProperty(fc.array(cmdArb, { minLength: 1, maxLength: 30 }), async (cmds) => {
            let now = 1_800_000_000_000;
            const store = new InMemoryPassStore();
            const here = createPassService({ gridName: 'Genesis', store, now: () => now, ttlMs: TTL });
            const there = createPassService({ gridName: 'testgrid', store, now: () => now, ttlMs: TTL });
            const model: M[] = [];
            const pick = (i: number) => (model.length ? model[i % model.length]! : null);
            const live = (m: M) => !m.out && now < m.exp;
            const expected = (token: string) => {
                const m = model.find((x) => x.token === token);
                return m && !m.legacy && m.grid === 'genesis' && live(m) ? { did: m.did, pid: m.pid, basis: m.basis } : null;
            };
            const check = async (token: string) => expect(await here.verifyPass(token)).toEqual(expected(token));
            for (const c of cmds) {
                switch (c.k) {
                    case 'issue': {
                        const svc = c.other ? there : here;
                        const did = DIDS[c.d]!;
                        const r = await svc.issuePass(did, c.other ? 'testgrid' : 'genesis', c.basis);
                        expect(r.token).toMatch(/^pp1_[0-9a-f-]{36}_[A-Za-z0-9_-]{43}$/);
                        expect(model.some((m) => m.token === r.token || m.pid === r.pid)).toBe(false);
                        model.push({ token: r.token, pid: r.pid, did, grid: c.other ? 'testgrid' : 'genesis', basis: c.basis, exp: r.expiresAt, out: false, legacy: false });
                        break;
                    }
                    case 'legacy': {
                        // A pass issued before D-PQC-05: no token hash. Its holder's token cannot open it.
                        const pid = randomUUID();
                        const did = DIDS[c.d]!;
                        await store.insert({ passId: pid, existenceDid: did, gridName: 'genesis', issuedAt: now, expiresAt: now + TTL, revokedAt: null, basis: 'visitor', tokenHash: null });
                        model.push({ token: `pp1_${pid}_${randomBytes(32).toString('base64url')}`, pid, did, grid: 'genesis', basis: 'visitor', exp: now + TTL, out: false, legacy: true });
                        break;
                    }
                    case 'read': { const m = pick(c.i); if (m) await check(m.token); break; }
                    case 'tamper': {
                        const m = pick(c.i);
                        if (!m) break;
                        const at = 4 + (c.at % (m.token.length - 4));
                        if (m.token[at] === '_' || m.token[at] === '-') break;
                        const ch = m.token[at] === 'a' ? 'b' : 'a';
                        await check(m.token.slice(0, at) + ch + m.token.slice(at + 1));
                        break;
                    }
                    case 'splice': {
                        const a = pick(c.i), b = pick(c.j);
                        if (a && b) await check(`pp1_${b.pid}_${a.token.slice(-43)}`);
                        break;
                    }
                    case 'forge': { const m = pick(c.i); if (m) await check(`pp1_${m.pid}_${c.body}`); break; }
                    case 'junk': await check(c.s); break;
                    case 'jwt': {
                        const m = pick(c.i);
                        if (m) expect(await here.verifyPass(await oldJwt(m.did, m.pid, now))).toBeNull();
                        break;
                    }
                    case 'revoke': {
                        const m = pick(c.i);
                        if (!m) break;
                        await (m.grid === 'genesis' ? here : there).revokePass(m.pid);
                        m.out = true;
                        await check(m.token);
                        break;
                    }
                    case 'revokeVisitors': {
                        const did = DIDS[c.d]!;
                        const hit = model.filter((m) => m.did === did && m.grid === 'genesis' && m.basis === 'visitor' && live(m));
                        expect(await here.revokeVisitorPasses(did)).toBe(hit.length);
                        for (const m of hit) m.out = true;
                        break;
                    }
                    case 'redid': {
                        // The row is the authority (P-PASS-02): change its DID and the pass follows it.
                        const m = pick(c.i);
                        if (!m) break;
                        const row = store.rows.get(m.pid)!;
                        m.did = DIDS[c.d]!;
                        store.rows.set(m.pid, { ...row, existenceDid: m.did });
                        await check(m.token);
                        break;
                    }
                    case 'tick': now += c.ms; break;
                }
            }
            // At the end every pass reads exactly as the model says, and R-B1 agrees.
            for (const m of model) await check(m.token);
            for (const did of DIDS) {
                expect(await here.hasLivePass(did)).toBe(model.some((m) => m.did === did && m.grid === 'genesis' && m.basis === 'visitor' && live(m)));
            }
        }), opts);
    });
});

describe('P-PASS-01 — the store holds only the SHA-256 of a token, never the token or its secret', () => {
    it('every row inserted carries the hash of the token handed out, and no part of its secret', async () => {
        await fc.assert(fc.asyncProperty(
            fc.array(fc.record({ d: fc.nat(2), basis: fc.constantFrom<PassBasis>('visitor', 'citizen') }), { minLength: 1, maxLength: 5 }),
            async (issues) => {
                const store = new RecordingStore();
                const svc = createPassService({ gridName: 'genesis', store, now: () => 1_800_000_000_000 });
                const tokens: string[] = [];
                for (const x of issues) tokens.push((await svc.issuePass(DIDS[x.d]!, 'genesis', x.basis)).token);
                expect(store.inserted).toHaveLength(tokens.length);
                store.inserted.forEach((row, n) => {
                    const t = tokens[n]!;
                    expect(row.tokenHash).toBe(createHash('sha256').update(t, 'utf8').digest('hex'));
                    expect(row.tokenHash).toBe(passTokenHash(t));
                    const stored = JSON.stringify(row);
                    for (const tok of tokens) {
                        expect(stored).not.toContain(tok);
                        expect(stored).not.toContain(tok.slice(-43));
                    }
                });
            }), opts);
    });
});
