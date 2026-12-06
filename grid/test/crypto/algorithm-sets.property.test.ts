/**
 * D-PQC-10 — verifiers accept a set of algorithms, never one (post-quantum plan P4, the ecosystem
 * watch). P-ALGSET-01..03 on the real code: grid/src/crypto/ecosystem.ts, suite.ts
 * `verifyEcosystemJwt` (through google-signin.ts `googleTokenVerifier`), ethereum.ts
 * `recoverEthereumSigner` / `verifySiwe`. Real RSA, P-256, Ed25519, ML-DSA-44/65/87 and secp256k1
 * keys; generated tokens, signatures, sets and action sequences (the TLA+ actions of
 * verification/tla/AlgorithmSets.tla). Lean: verification/lean/Verification/AlgorithmSets.lean.
 *
 * FC_SEED repeats a run (printed either way); FC_RUNS sets the cases per property (default 1000).
 */
import { describe, expect, it, beforeAll } from 'vitest';
import * as fc from 'fast-check';
import { createHmac } from 'node:crypto';
import {
    SignJWT, generateKeyPair, exportJWK, createLocalJWKSet, base64url, type JWK, type CryptoKey,
} from 'jose';
import { Wallet, Signature, verifyMessage } from 'ethers';
import { SiweMessage } from 'siwe';
import {
    ECOSYSTEM_ALGS, ECOSYSTEM_ROLES, checkEcosystemSet, checkEcosystemSets, ecosystemAccepts, ecosystemAlgs,
    ethereumSchemeOf, EcosystemSetError, type EcosystemRole,
} from '../../src/crypto/ecosystem.js';
import { recoverEthereumSigner, verifySiwe, ethereumSignatureAccepted } from '../../src/crypto/ethereum.js';
import { googleTokenVerifier } from '../../src/api/portal/google-signin.js';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 1000);
console.log(`[algorithm-sets properties] seed=${SEED} runs=${RUNS}`);

// ── The rule, written apart from the code ─────────────────────────────────────────────────────
const ORACLE_SETS: Record<EcosystemRole, string[]> = {
    'google-id-token': ['RS256', 'ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87'],
    'ethereum-message': ['eip191-secp256k1', 'eip191-secp256k1-eip2098'],
};
const ORACLE_FAMILY: Record<EcosystemRole, string[]> = {
    'google-id-token': ['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512', 'EdDSA', 'Ed25519', 'ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87'],
    'ethereum-message': ['eip191-secp256k1', 'eip191-secp256k1-eip2098'],
};
const ORACLE_FORBIDDEN = ['none', 'HS256', 'HS384', 'HS512'];
const acceptsOracle = (role: EcosystemRole, alg: unknown): boolean =>
    typeof alg === 'string' && !ORACLE_FORBIDDEN.includes(alg) && ORACLE_SETS[role].includes(alg);
const setOracle = (role: EcosystemRole, set: unknown[]): boolean =>
    set.length >= 2 && new Set(set).size === set.length
    && set.every((a) => typeof a === 'string' && !ORACLE_FORBIDDEN.includes(a) && ORACLE_FAMILY[role].includes(a));
/** ethers tries exactly `0x` + hex of 64 or 65 bytes; its getBytes reads the prefix case-insensitively. */
const formOracle = (s: unknown): boolean => typeof s === 'string' && /^0[xX]([0-9a-fA-F]{2}){64,65}$/.test(s);

const NAMES = [...new Set([...ORACLE_FAMILY['google-id-token'], ...ORACLE_FAMILY['ethereum-message'], ...ORACLE_FORBIDDEN,
    'rs256', 'None', 'NONE', 'hs256', 'ES256K', 'RSA-OAEP', 'dir', 'ML-DSA-65 ', ' RS256', 'ML-KEM-768', 'SLH-DSA-SHA2-128s', ''])];
const anyAlg: fc.Arbitrary<unknown> = fc.oneof(
    { weight: 6, arbitrary: fc.constantFrom(...NAMES) },
    { weight: 2, arbitrary: fc.string({ unit: 'binary', maxLength: 16 }) },
    { weight: 1, arbitrary: fc.oneof(fc.integer(), fc.constant(null), fc.constant(undefined), fc.boolean(), fc.array(fc.constantFrom('RS256', 'none'), { maxLength: 2 }), fc.object({ maxDepth: 1 })) },
);
const anyRole = fc.constantFrom(...ECOSYSTEM_ROLES);

// ── P-ALGSET-01, the decision ─────────────────────────────────────────────────────────────────
describe('P-ALGSET-01: the decision — only an algorithm of the role’s set, never none/HMAC/unknown', () => {
    it('ecosystemAccepts agrees with the oracle for every role and any value a token can carry', () => {
        fc.assert(fc.property(anyRole, anyAlg, (role, alg) => {
            expect(ecosystemAccepts(role, alg)).toBe(acceptsOracle(role, alg));
        }), { seed: SEED, numRuns: RUNS });
    });

    it('ethereumSchemeOf + the set accept exactly the forms ethers tries (64/65 bytes of 0x-hex)', () => {
        const hexish = fc.tuple(
            fc.constantFrom('0x', '0X', '', 'x0'),
            fc.oneof(fc.constant(64), fc.constant(65), fc.nat(140)),
            fc.constantFrom('lower', 'upper', 'odd', 'bad'),
            fc.uint8Array({ minLength: 0, maxLength: 140 }),
        ).map(([pre, len, kind, bytes]) => {
            const b = Buffer.alloc(len); Buffer.from(bytes).copy(b);
            let hex = b.toString('hex');
            if (kind === 'upper') hex = hex.toUpperCase();
            if (kind === 'odd') hex = hex + 'a';
            if (kind === 'bad' && hex.length > 0) hex = hex.slice(0, -1) + 'g';
            return pre + hex;
        });
        fc.assert(fc.property(fc.oneof(hexish, anyAlg), (s) => {
            expect(ethereumSignatureAccepted(s)).toBe(formOracle(s));
            const scheme = ethereumSchemeOf(s);
            expect(scheme === null).toBe(!formOracle(s));
        }), { seed: SEED, numRuns: RUNS });
    });
});

// ── P-ALGSET-02, the sets ─────────────────────────────────────────────────────────────────────
describe('P-ALGSET-02: every set is explicit and bounded — ≥ 2, no repeats, known, never none/HMAC', () => {
    it('the configured sets pass, and the module checked them at load', () => {
        for (const role of ECOSYSTEM_ROLES) {
            expect(setOracle(role, [...ECOSYSTEM_ALGS[role]])).toBe(true);
            expect(checkEcosystemSet(role, ECOSYSTEM_ALGS[role])).toEqual(ECOSYSTEM_ALGS[role]);
            expect(ecosystemAlgs(role)).toEqual([...ORACLE_SETS[role]]);
        }
        expect(() => checkEcosystemSets()).not.toThrow();
    });

    it('checkEcosystemSet agrees with the oracle on generated sets (empty, one, many, repeats, hostile)', () => {
        const member = fc.oneof({ weight: 8, arbitrary: fc.constantFrom(...NAMES) }, { weight: 1, arbitrary: anyAlg });
        fc.assert(fc.property(anyRole, fc.array(member, { maxLength: 7 }), (role, set) => {
            let ok = true;
            try { checkEcosystemSet(role, set); } catch (err) { expect(err).toBeInstanceOf(EcosystemSetError); ok = false; }
            expect(ok).toBe(setOracle(role, set));
        }), { seed: SEED, numRuns: RUNS });
    });

    it('checkEcosystemSets refuses a record with any malformed role (the Grid would not start)', () => {
        const member = fc.constantFrom(...NAMES);
        fc.assert(fc.property(fc.array(member, { maxLength: 5 }), fc.array(member, { maxLength: 5 }), (g, e) => {
            const good = setOracle('google-id-token', g) && setOracle('ethereum-message', e);
            const threw = (() => { try { checkEcosystemSets({ 'google-id-token': g, 'ethereum-message': e }); return false; } catch { return true; } })();
            expect(threw).toBe(!good);
        }), { seed: SEED, numRuns: RUNS });
    });

    it('a pinned set of one algorithm is refused for every role and every algorithm', () => {
        fc.assert(fc.property(anyRole, fc.constantFrom(...NAMES), (role, a) => {
            expect(() => checkEcosystemSet(role, [a])).toThrow(EcosystemSetError);
        }), { seed: SEED, numRuns: RUNS });
    });
});

// ── P-ALGSET-01/03 on Google's ID token: real keys, the real verifier ────────────────────────────
type PoolKey = { alg: string; kid: string; privateKey: CryptoKey; publicJwk: JWK };
const SIGNING_ALGS = ['RS256', 'PS256', 'ES256', 'EdDSA', 'ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87'];
const pool: PoolKey[] = [];
beforeAll(async () => {
    for (const alg of SIGNING_ALGS) {
        for (let i = 0; i < 2; i++) {
            const { privateKey, publicKey } = await generateKeyPair(alg, { extractable: true });
            const kid = `${alg}-${i}`;
            pool.push({ alg, kid, privateKey: privateKey as CryptoKey, publicJwk: { ...(await exportJWK(publicKey)), kid, alg } });
        }
    }
}, 120_000);

type Kind = 'honest' | 'none' | 'hmac' | 'relabel' | 'tampered' | 'unknownAlg' | 'notPublished';
const kinds = fc.constantFrom<Kind>('honest', 'honest', 'honest', 'none', 'hmac', 'relabel', 'tampered', 'unknownAlg', 'notPublished');
const claims = fc.record({ sub: fc.string({ maxLength: 12 }), email: fc.emailAddress(), n: fc.integer() });

async function honest(k: PoolKey, payload: Record<string, unknown>, header: Record<string, unknown> = {}): Promise<string> {
    return new SignJWT(payload).setProtectedHeader({ alg: k.alg, kid: k.kid, ...header }).sign(k.privateKey);
}
const b64 = (o: unknown): string => base64url.encode(JSON.stringify(o));

/** Builds a token; `accept` is the oracle's verdict. */
async function makeToken(kind: Kind, k: PoolKey, published: Set<string>, payload: Record<string, unknown>, alg: unknown, other: PoolKey): Promise<{ token: string; accept: boolean }> {
    switch (kind) {
        case 'honest':
            return { token: await honest(k, payload), accept: ORACLE_SETS['google-id-token'].includes(k.alg) && published.has(k.kid) };
        case 'none':
            return { token: `${b64({ alg: 'none', kid: k.kid })}.${b64(payload)}.`, accept: false };
        case 'hmac': {
            // alg confusion: the public key used as an HMAC secret, what a confused verifier would check
            const a = ['HS256', 'HS384', 'HS512'][Math.abs(JSON.stringify(payload).length) % 3]!;
            const input = `${b64({ alg: a, kid: k.kid })}.${b64(payload)}`;
            const mac = createHmac(`sha${a.slice(2)}`, JSON.stringify(k.publicJwk)).update(input).digest();
            return { token: `${input}.${base64url.encode(mac)}`, accept: false };
        }
        case 'relabel': {
            // a real signature by k under a header claiming another algorithm (always a different one;
            // test-generator fix, seed 1808358695: the first version could relabel to k's own alg)
            const t = await honest(k, payload);
            const [, p, s] = t.split('.');
            const others = SIGNING_ALGS.filter((a) => a !== k.alg);
            const claimed = others[SIGNING_ALGS.indexOf(other.alg) % others.length]!;
            return { token: `${b64({ alg: claimed, kid: k.kid })}.${p}.${s}`, accept: false };
        }
        case 'tampered': {
            const t = await honest(k, payload);
            const [h, , s] = t.split('.');
            return { token: `${h}.${b64({ ...payload, n: Number(payload['n']) + 1 })}.${s}`, accept: false };
        }
        case 'unknownAlg': {
            const t = await honest(k, payload);
            const [, p, s] = t.split('.');
            const accept = false; // the header no longer names k's algorithm, or names nothing known
            if (alg === k.alg) return { token: t, accept: ORACLE_SETS['google-id-token'].includes(k.alg) && published.has(k.kid) };
            return { token: `${b64({ alg, kid: k.kid })}.${p}.${s}`, accept };
        }
        case 'notPublished': {
            // signed by `other` (not published) under the kid of a published key
            const t = await honest(other, payload, { kid: k.kid });
            const accept = other.kid === k.kid && ORACLE_SETS['google-id-token'].includes(other.alg) && published.has(k.kid);
            return { token: t, accept };
        }
    }
}

describe('P-ALGSET-01, P-ALGSET-03: Google ID tokens through googleTokenVerifier (real keys)', () => {
    it('accepted exactly when honest, its alg is in the set, and its key is published — today’s RS256 included', async () => {
        const seen = { accepted: 0, refused: 0, rs256: 0, mldsa: 0 };
        await fc.assert(fc.asyncProperty(
            kinds, fc.nat(), fc.nat(), fc.uniqueArray(fc.nat(13), { minLength: 1, maxLength: 14 }), claims, anyAlg,
            async (kind, ki, oi, pub, payload, alg) => {
                const k = pool[ki % pool.length]!;
                const other = pool[oi % pool.length]!;
                const keys = pub.map((i) => pool[i % pool.length]!).filter((x, i, a) => a.findIndex((y) => y.kid === x.kid) === i);
                const published = new Set(keys.map((x) => x.kid));
                const { token, accept } = await makeToken(kind, k, published, payload, alg, other);
                const verify = googleTokenVerifier(createLocalJWKSet({ keys: keys.map((x) => x.publicJwk) }));
                const got = await verify(token).then((c) => c['email'] === payload.email && c['n'] === payload.n, () => false);
                expect(got).toBe(accept);
                seen[got ? 'accepted' : 'refused']++;
                if (got && k.alg === 'RS256') seen.rs256++;
                if (got && k.alg.startsWith('ML-DSA')) seen.mldsa++;
            }), { seed: SEED, numRuns: RUNS });
        // the generators reach both verdicts, today's RS256 and the post-quantum move
        expect(seen.accepted).toBeGreaterThan(RUNS / 50);
        expect(seen.refused).toBeGreaterThan(RUNS / 4);
        expect(seen.rs256).toBeGreaterThan(0);
        expect(seen.mldsa).toBeGreaterThan(0);
    }, 900_000);
});

// ── P-ALGSET-01/03 stateful: the ecosystem moves to ML-DSA (TLA+ actions) ──────────────────────
type Model = { ecoAlg: 'RS256' | 'ML-DSA-65'; published: Set<string> };
type Real = { keys: PoolKey[]; failures: string[] };
const rsa = (): PoolKey => pool.find((k) => k.kid === 'RS256-0')!;
const mldsa = (): PoolKey => pool.find((k) => k.kid === 'ML-DSA-65-0')!;
const verifyWith = (keys: PoolKey[], token: string) =>
    googleTokenVerifier(createLocalJWKSet({ keys: keys.map((k) => k.publicJwk) }))(token).then(() => true, () => false);

class PresentHonest implements fc.AsyncCommand<Model, Real> {
    check() { return true; }
    async run(m: Model, r: Real) {
        const key = m.ecoAlg === 'RS256' ? rsa() : mldsa();
        const ok = await verifyWith(r.keys, await honest(key, { sub: 'x' }));
        if (!ok) r.failures.push(`honest ${m.ecoAlg} refused (outage)`); // NoOutage
    }
    toString() { return 'PresentHonest'; }
}
class PresentForged implements fc.AsyncCommand<Model, Real> {
    constructor(readonly how: 'none' | 'hmac' | 'unpublishedEs256' | 'unknown' | 'unpublishedMlDsa') {}
    check() { return true; }
    async run(_m: Model, r: Real) {
        const payload = { sub: 'attacker' };
        let token: string;
        switch (this.how) {
            case 'none': token = `${b64({ alg: 'none', kid: 'RS256-0' })}.${b64(payload)}.`; break;
            case 'hmac': {
                const input = `${b64({ alg: 'HS256', kid: 'RS256-0' })}.${b64(payload)}`;
                token = `${input}.${base64url.encode(createHmac('sha256', JSON.stringify(rsa().publicJwk)).update(input).digest())}`;
                break;
            }
            case 'unpublishedEs256': token = await honest(pool.find((k) => k.kid === 'ES256-0')!, payload); break;
            case 'unknown': token = `${b64({ alg: 'X-NEW', kid: 'RS256-0' })}.${b64(payload)}.AAAA`; break;
            case 'unpublishedMlDsa': token = await honest(pool.find((k) => k.kid === 'ML-DSA-65-1')!, payload, { kid: 'ML-DSA-65-0' }); break;
        }
        if (await verifyWith(r.keys, token)) r.failures.push(`forged ${this.how} accepted`); // NoForgery
    }
    toString() { return `PresentForged(${this.how})`; }
}
class Adopt implements fc.AsyncCommand<Model, Real> {
    check(m: Readonly<Model>) { return m.ecoAlg === 'RS256'; }
    async run(m: Model, r: Real) { m.ecoAlg = 'ML-DSA-65'; m.published.add('ML-DSA-65-0'); r.keys.push(mldsa()); }
    toString() { return 'Adopt'; }
}
class Retire implements fc.AsyncCommand<Model, Real> {
    check(m: Readonly<Model>) { return m.ecoAlg === 'ML-DSA-65' && m.published.has('RS256-0'); }
    async run(m: Model, r: Real) { m.published.delete('RS256-0'); r.keys = r.keys.filter((k) => k.kid !== 'RS256-0'); }
    toString() { return 'Retire'; }
}

describe('P-ALGSET-01, P-ALGSET-03 (stateful): through the ecosystem’s move, honest tokens verify and forged ones never', () => {
    it('random sequences of PresentHonest / PresentForged / Adopt / Retire', async () => {
        const cmds = [
            fc.constant(new PresentHonest()),
            fc.constantFrom('none', 'hmac', 'unpublishedEs256', 'unknown', 'unpublishedMlDsa').map((h) => new PresentForged(h as never)),
            fc.constant(new Adopt()),
            fc.constant(new Retire()),
        ];
        await fc.assert(fc.asyncProperty(fc.commands(cmds, { maxCommands: 12 }), async (c) => {
            const real: Real = { keys: [rsa()], failures: [] };
            await fc.asyncModelRun(() => ({ model: { ecoAlg: 'RS256', published: new Set(['RS256-0']) }, real }), c);
            expect(real.failures).toEqual([]);
        }), { seed: SEED, numRuns: RUNS });
    }, 900_000);
});

// ── P-ALGSET-01/03 on Ethereum signatures: real wallets, the real verifiers ────────────────────
const wallets = Array.from({ length: 6 }, () => Wallet.createRandom());

type EthForm = 'full' | 'compact' | 'otherMessage' | 'truncated' | 'extended' | 'randomHex' | 'upper0X' | 'noPrefix' | 'vByte' | 'garbage';
const ethForm = fc.constantFrom<EthForm>('full', 'full', 'compact', 'compact', 'otherMessage', 'truncated', 'extended', 'randomHex', 'upper0X', 'noPrefix', 'vByte', 'garbage');
function ethSignature(form: EthForm, w: Wallet, message: string, bytes: Uint8Array, n: number): string {
    const full = w.signMessageSync(message);
    switch (form) {
        case 'full': return full;
        case 'compact': return Signature.from(full).compactSerialized;
        case 'otherMessage': return w.signMessageSync(message + '!');
        case 'truncated': return full.slice(0, full.length - 2 * (1 + (n % 3)));
        case 'extended': return full + Buffer.from(bytes.slice(0, 1 + (n % 3))).toString('hex').padEnd(2, '0');
        case 'randomHex': return '0x' + Buffer.from(bytes).toString('hex');
        case 'upper0X': return '0X' + full.slice(2);
        case 'noPrefix': return full.slice(2);
        case 'vByte': return full.slice(0, -2) + (n % 256).toString(16).padStart(2, '0');
        case 'garbage': return Buffer.from(bytes).toString('latin1');
    }
}
const outcome = <T>(f: () => T): { ok: true; v: T } | { ok: false } => { try { return { ok: true, v: f() }; } catch { return { ok: false }; } };

describe('P-ALGSET-01, P-ALGSET-03: Ethereum message signatures (account link)', () => {
    it('recoverEthereumSigner: only the set’s forms, and for every string exactly what ethers gave before', () => {
        const seen = { ok: 0, refused: 0 };
        fc.assert(fc.property(ethForm, fc.nat(5), fc.string({ unit: 'binary', maxLength: 40 }), fc.uint8Array({ minLength: 63, maxLength: 66 }), fc.nat(),
            (form, wi, message, bytes, n) => {
                const w = wallets[wi]!;
                const sig = ethSignature(form, w, message, bytes, n);
                const mine = outcome(() => recoverEthereumSigner(message, sig));
                const before = outcome(() => verifyMessage(message, sig));
                expect(mine).toEqual(before);                              // P-ALGSET-03: today's behaviour
                if (mine.ok) expect(formOracle(sig)).toBe(true);           // P-ALGSET-01: only the set's forms
                if (form === 'full' || form === 'compact') expect(mine).toEqual({ ok: true, v: w.address });
                seen[mine.ok ? 'ok' : 'refused']++;
            }), { seed: SEED, numRuns: RUNS });
        expect(seen.ok).toBeGreaterThan(RUNS / 10);
        expect(seen.refused).toBeGreaterThan(RUNS / 10);
    }, 900_000);

    // Regression (seed 1, 2026-12-06): ethers reads `0X` like `0x`; the first ethereumSchemeOf refused it,
    // which would have refused a signature that verified before. Counterexample: ["upper0X",0,"",…,0].
    it('regression: a signature with an upper-case 0X prefix verifies as before', () => {
        const w = wallets[0]!;
        const sig = '0X' + w.signMessageSync('').slice(2);
        expect(recoverEthereumSigner('', sig)).toBe(verifyMessage('', sig));
        expect(recoverEthereumSigner('', sig)).toBe(w.address);
    });

    it('a non-string signature is refused (the routes only ever pass strings)', () => {
        fc.assert(fc.property(fc.oneof(fc.integer(), fc.constant(null), fc.object({ maxDepth: 1 }), fc.array(fc.nat(255), { maxLength: 65 })), (s) => {
            expect(() => recoverEthereumSigner('m', s)).toThrow();
        }), { seed: SEED, numRuns: RUNS });
    });
});

describe('P-ALGSET-01, P-ALGSET-03: Sign-In with Ethereum (verifySiwe)', () => {
    const domain = 'noesiis.com';
    it('verifySiwe succeeds exactly when siwe’s own verify did, and only for a form of the set', async () => {
        await fc.assert(fc.asyncProperty(ethForm, fc.nat(5), fc.uint8Array({ minLength: 63, maxLength: 66 }), fc.nat(), fc.nat(5),
            async (form, wi, bytes, n, signerIx) => {
                const w = wallets[wi]!;
                const fields = {
                    domain, address: w.address, statement: 'Sign in to Noesis', uri: `https://${domain}`,
                    version: '1', chainId: 1, nonce: `n${n.toString(36)}abcdefgh`, issuedAt: '2026-12-06T00:00:00.000Z',
                };
                const msg = new SiweMessage(fields);
                const signer = wallets[signerIx]!;
                const text = msg.prepareMessage();
                const sig = ethSignature(form, signer, text, bytes, n);
                const params = { signature: sig, nonce: msg.nonce, domain };
                const mine = await verifySiwe(msg, params).then((r) => r.success, () => false);
                const before = await new SiweMessage(fields).verify(params).then((r) => r.success, () => false);
                expect(mine).toBe(before);
                if (mine) expect(formOracle(sig)).toBe(true);
                if ((form === 'full' || form === 'compact') && signerIx === wi) expect(mine).toBe(true);
            }), { seed: SEED, numRuns: RUNS });
    }, 900_000);
});
