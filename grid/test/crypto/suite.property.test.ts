/**
 * D-PQC-02 — crypto agility (post-quantum plan P1). P-SUITE-01..04 on the real code of
 * grid/src/crypto/suite.ts: generated keyrings, headers, tokens, configs and command sequences.
 * Models: verification/tla/SuiteKeys.tla, verification/lean/Verification/SuiteKeys.lean.
 *
 * FC_SEED repeats a run (printed either way); FC_RUNS sets the cases per property (default 1000).
 */
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import * as fc from 'fast-check';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SignJWT, CompactSign, calculateJwkThumbprint, base64url, type JWK } from 'jose';
import {
    SUITES, ROLES, ROLE_SUITES, DEFAULT_SUITES, headerAccepted, parseSuiteConfig, checkSuiteSet, loadKeyring,
    keyringFromJwk, generatePrivateJwk, signJwt, verifyJwt, signCompact, verifyCompact,
    publicKeyring, verifyJwtWith, verifyCompactWith, publicJwks, signProofSet, verifyProofSet,
    type Keyring, type Role, type SuiteId, type SuiteKey, type SuiteSet,
} from '../../src/crypto/suite.js';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 1000);
console.log(`[crypto suite properties] seed=${SEED} runs=${RUNS}`);

const SUITE_IDS = Object.keys(SUITES) as SuiteId[];
const ALGS = [...SUITE_IDS.map((s) => SUITES[s].alg), 'RS256', 'none', 'HS256', 'ES384'];

/** A pool of real keys: three per (role, suite the role accepts). */
const pool = new Map<string, Keyring[]>();
beforeAll(async () => {
    for (const role of ROLES) {
        for (const suite of ROLE_SUITES[role]) {
            pool.set(`${role}/${suite}`, await Promise.all([0, 1, 2].map(async () => keyringFromJwk(role, await generatePrivateJwk(role, suite)))));
        }
    }
}, 60_000);

const anyRole = fc.constantFrom(...ROLES);
/** A keyring of `role` made of 1..3 pool keys; the first one signs. */
function arbRing(role: Role, mixed = false): fc.Arbitrary<Keyring> {
    const own = ROLE_SUITES[role].flatMap((s) => pool.get(`${role}/${s}`)!.map((k) => k.signer));
    const all = [...pool.values()].flat().map((k) => k.signer);
    return fc.tuple(
        fc.uniqueArray(fc.constantFrom(...own), { minLength: 1, maxLength: 3, selector: (k) => k.kid }),
        mixed ? fc.uniqueArray(fc.constantFrom(...all), { maxLength: 2, selector: (k) => k.kid }) : fc.constant([]),
    ).map(([ks, extra]) => {
        const keys = [...ks, ...extra.filter((e) => !ks.some((k) => k.kid === e.kid))];
        return { role, signer: ks[0]!, signers: [ks[0]!], byKid: new Map(keys.map((k) => [k.kid, k as SuiteKey])) } as Keyring;
    });
}

/** The rule, written apart from the code (P-SUITE-01): role, accepted suite, that suite's alg,
 *  the key's kid — or no kid and the role's only key. */
const ALG_OF: Record<string, string> = { es256: 'ES256', ed25519: 'EdDSA', 'ml-dsa-44': 'ML-DSA-44', 'ml-dsa-65': 'ML-DSA-65' };
const ACCEPTS: Record<string, string[]> = {
    session: ['es256', 'ed25519'], credential: ['es256', 'ed25519', 'ml-dsa-65'], pass: ['ed25519'],
    brain: ['ed25519'], 'brain-token': ['ml-dsa-44'], oath: ['ed25519', 'es256'], inspector: ['ed25519', 'ml-dsa-65'],
};
const PQ = new Set(['ml-dsa-44', 'ml-dsa-65']);
/** A well-formed suite set (D-PQC-03), written apart from checkSuiteSet: non-empty, accepted by the
 *  role, no repeats, at most one classical and one post-quantum suite. */
function setOk(role: string, set: string[]): boolean {
    return set.length > 0 && set.every((x) => (ACCEPTS[role] ?? []).includes(x)) && new Set(set).size === set.length
        && set.filter((x) => PQ.has(x)).length <= 1 && set.filter((x) => !PQ.has(x)).length <= 1;
}
/** Every well-formed suite set of `role`, in ROLE_SUITES order. */
function setsOf(role: Role): SuiteId[][] {
    const all = ROLE_SUITES[role];
    const out: SuiteId[][] = [];
    for (let m = 1; m < 1 << all.length; m++) {
        const set = all.filter((_, i) => m & (1 << i));
        if (setOk(role, set)) out.push(set);
    }
    return out;
}
function oracle(role: string, header: { alg?: unknown; kid?: unknown }, key: { role: string; suite: string; kid: string }, onlyKey: boolean): boolean {
    return key.role === role && ACCEPTS[role]!.includes(key.suite) && header.alg === ALG_OF[key.suite]
        && (header.kid === undefined ? onlyKey : header.kid === key.kid);
}

async function sign(key: SuiteKey, header: Record<string, unknown>): Promise<string> {
    return new SignJWT({ sub: 'x' }).setProtectedHeader(header as { alg: string }).sign(key.privateKey!);
}

describe('P-SUITE-01: a token is accepted only under a key of the role, its suite, its kid', () => {
    it('verifyJwt accepts exactly what headerAccepted allows, signed by that key', async () => {
        await fc.assert(fc.asyncProperty(
            anyRole.chain((role) => fc.tuple(fc.constant(role), arbRing(role, true), anyRole.chain((r) => arbRing(r)))),
            fc.nat(4), fc.constantFrom('own', 'other', 'random', 'absent'), fc.constantFrom(...ALGS),
            async ([role, ring, foreign], pickSigner, kidMode, alg) => {
                // The signer: a key of this ring, or of another (possibly other-role) ring.
                const own = [...ring.byKid.values()];
                const signer = pickSigner < 4 ? own[pickSigner % own.length]! : [...foreign.byKid.values()][0]!;
                const kid = kidMode === 'own' ? signer.kid : kidMode === 'other' ? own[0]!.kid
                    : kidMode === 'random' ? 'k-' + signer.kid.slice(2) : undefined;
                let token: string;
                try { token = await sign(signer, { alg, ...(kid !== undefined ? { kid } : {}) }); } catch {
                    return; // jose cannot sign with this alg for this key: nothing to present
                }
                const named = kid !== undefined ? ring.byKid.get(kid) : (ring.byKid.size === 1 ? own[0] : undefined);
                const expected = named !== undefined && named.kid === signer.kid
                    && oracle(role, { alg, kid }, named, ring.byKid.size === 1);
                const got = await verifyJwt(ring, token).then(() => true, () => false);
                expect(got).toBe(expected);
            }), { seed: SEED, numRuns: RUNS });
    }, 600_000);

    it('headerAccepted is the rule, on every role, header and key', () => {
        // Inputs are drawn near the boundary: the key's role is often the role, the header's alg
        // often the key's suite's, so each condition is the deciding one in many cases.
        const input = anyRole.chain((role) => fc.record({
            role: fc.constant(role),
            key: fc.record({ role: fc.oneof(fc.constant(role), anyRole), suite: fc.constantFrom(...SUITE_IDS), kid: fc.constantFrom('k1', 'k2') }),
            kidPick: fc.constantFrom('same', 'other', 'none'),
            algPick: fc.oneof(fc.constant('match'), fc.constantFrom(...ALGS)),
            onlyKey: fc.boolean(),
        })).map(({ role, key, kidPick, algPick, onlyKey }) => ({
            role, key: key as { role: Role; suite: SuiteId; kid: string }, onlyKey,
            header: { alg: algPick === 'match' ? ALG_OF[key.suite] : algPick, kid: kidPick === 'same' ? key.kid : kidPick === 'other' ? 'k3' : undefined },
        }));
        fc.assert(fc.property(input, ({ role, header, key, onlyKey }) => {
            expect(headerAccepted(role, header, key, onlyKey)).toBe(oracle(role, header, key, onlyKey));
        }), { seed: SEED, numRuns: RUNS });
    });

    it('a compact JWS (a VC proof) follows the same rule', async () => {
        await fc.assert(fc.asyncProperty(
            anyRole.chain((role) => fc.tuple(arbRing(role), anyRole.chain(arbRing))), fc.boolean(), fc.uint8Array({ maxLength: 64 }),
            async ([ring, foreign], ownSigner, payload) => {
                const jws = await signCompact(ownSigner ? ring : { ...foreign, signer: [...foreign.byKid.values()][0]! as Keyring['signer'] }, payload);
                const got = await verifyCompact(ring, jws).then((p) => Buffer.from(p).equals(Buffer.from(payload)), () => false);
                const foreignKid = [...foreign.byKid.values()][0]!.kid;
                expect(got).toBe(ownSigner || (ring.role === foreign.role && ring.byKid.has(foreignKid)));
            }), { seed: SEED, numRuns: RUNS });
    }, 600_000);

    it('kid is the RFC 7638 thumbprint and the published JWKS holds public halves only', async () => {
        await fc.assert(fc.asyncProperty(anyRole.chain(arbRing), async (ring) => {
            for (const k of ring.byKid.values()) {
                expect(k.kid).toBe(await calculateJwkThumbprint(k.publicJwk, 'sha256'));
            }
            for (const jwk of publicJwks(ring).keys) expect(jwk).not.toHaveProperty('d');
        }), { seed: SEED, numRuns: RUNS });
    }, 600_000);
});

describe('P-SUITE-02: one role never accepts what another role signed', () => {
    it('different roles never share a key, and their tokens never cross', async () => {
        await fc.assert(fc.asyncProperty(
            fc.tuple(anyRole, anyRole).filter(([a, b]) => a !== b).chain(([a, b]) => fc.tuple(arbRing(a), arbRing(b))),
            async ([ra, rb]) => {
                for (const k of ra.byKid.keys()) expect(rb.byKid.has(k)).toBe(false);
                const t = await signJwt(ra, { sub: 'x' });
                expect(await verifyJwt(rb, t).then(() => true, () => false)).toBe(false);
                expect(await verifyJwt(ra, t).then(() => true, () => false)).toBe(true);
            }), { seed: SEED, numRuns: RUNS });
    }, 600_000);
});

describe('P-SUITE-03: rotations and restarts keep everything issued verifiable', () => {
    const dirs: string[] = [];
    afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

    type Cmd = { t: 'rotate'; role: Role; set: SuiteSet } | { t: 'sign'; role: Role } | { t: 'restart' };
    const cmd: fc.Arbitrary<Cmd> = fc.oneof(
        anyRole.chain((role) => fc.constantFrom(...setsOf(role)).map((set) => ({ t: 'rotate', role, set }) as Cmd)),
        anyRole.map((role) => ({ t: 'sign', role }) as Cmd),
        fc.constant({ t: 'restart' } as Cmd),
    );

    it('a stateful sequence over key files in a directory', async () => {
        await fc.assert(fc.asyncProperty(fc.array(cmd, { minLength: 1, maxLength: 8 }), async (cmds) => {
            const dir = mkdtempSync(join(tmpdir(), 'suite-'));
            dirs.push(dir);
            const config: Record<Role, SuiteSet> = { ...DEFAULT_SUITES };
            const rings = new Map<Role, Keyring>();
            const ringOf = async (r: Role) => {
                let k = rings.get(r);
                if (!k) { k = await loadKeyring(r, dir, config[r]); rings.set(r, k); }
                return k;
            };
            const issued: { role: Role; token: string; proofs: string[]; set: SuiteSet }[] = [];
            const payload = new Uint8Array([7, 7]);
            for (const c of cmds) {
                if (c.t === 'rotate') { config[c.role] = c.set; rings.delete(c.role); }
                else if (c.t === 'restart') rings.clear();
                else {
                    const k = await ringOf(c.role);
                    // new signatures use the configured set: the first suite for one, all for a proof set
                    expect(k.signer.suite).toBe(config[c.role][0]);
                    expect(k.signers.map((x) => x.suite)).toEqual([...config[c.role]]);
                    issued.push({ role: c.role, token: await signJwt(k, { sub: 'x' }), proofs: await signProofSet(k, payload), set: config[c.role] });
                }
                for (const it of issued) {
                    const k = await ringOf(it.role);
                    expect(await verifyJwt(k, it.token).then(() => true, () => false)).toBe(true);
                    // a proof set stays checkable under the set it was issued with (P-HYBRID-01)
                    expect(await verifyProofSet(k, it.proofs, it.set).then(() => true, () => false)).toBe(true);
                    for (const other of ROLES) {
                        if (other === it.role) continue;
                        expect(await verifyJwt(await ringOf(other), it.token).then(() => true, () => false)).toBe(false);
                    }
                }
            }
            // Key files only accumulate: one per (role, suite) ever signed with.
            for (const r of ROLES) {
                const names = (() => { try { return readdirSync(join(dir, r)).filter((n) => n.endsWith('.json')); } catch { return []; } })();
                const suites = names.map((n) => JSON.parse(readFileSync(join(dir, r, n), 'utf8')).suite as string);
                expect(new Set(suites).size).toBe(suites.length);
            }
            rmSync(dir, { recursive: true, force: true });
        }), { seed: SEED, numRuns: RUNS });
    }, 600_000);
});

describe('P-SUITE-04: GRID_SIG_SUITE takes only suite sets a role accepts', () => {
    const entry = fc.tuple(
        fc.constantFrom(...ROLES, 'nobody', ''),
        fc.array(fc.constantFrom(...SUITE_IDS, 'rsa', ''), { minLength: 0, maxLength: 3 }),
    );
    it('parseSuiteConfig accepts exactly the well-formed configs, refuses the rest', async () => {
        fc.assert(fc.property(fc.array(entry, { maxLength: 6 }), fc.constantFrom(',', ' , '), fc.constantFrom('+', ' + '), (entries, sep, plus) => {
            const text = entries.map(([r, set]) => `${r}=${set.join(plus)}`).join(sep);
            const ok = entries.every(([r, set]) => (ROLES as readonly string[]).includes(r) && setOk(r, set.filter((x) => x !== '')));
            let got: Record<Role, SuiteSet> | null = null;
            try { got = parseSuiteConfig(text); } catch { got = null; }
            if (!ok) { expect(got).toBeNull(); return; }
            const want: Record<string, string[]> = Object.fromEntries(ROLES.map((r) => [r, [...DEFAULT_SUITES[r]]]));
            for (const [r, set] of entries) want[r] = set.filter((x) => x !== '');
            expect(got).toEqual(want);
            for (const r of ROLES) expect(setOk(r, [...got![r]])).toBe(true);
        }), { seed: SEED, numRuns: RUNS });
    });

    it('checkSuiteSet agrees with the rule on every role and every list of suites', () => {
        fc.assert(fc.property(anyRole, fc.array(fc.constantFrom(...SUITE_IDS), { maxLength: 4 }), (role, set) => {
            let ok = true;
            try { checkSuiteSet(role, set); } catch { ok = false; }
            expect(ok).toBe(setOk(role, set));
        }), { seed: SEED, numRuns: RUNS });
    });

    it('the defaults: credentials and inspector verdicts hybrid, Brain tokens ML-DSA-44 (D-PQC-06), the rest one classical suite', () => {
        expect(parseSuiteConfig(undefined)).toEqual({
            session: ['es256'], credential: ['es256', 'ml-dsa-65'], pass: ['ed25519'], brain: ['ed25519'], 'brain-token': ['ml-dsa-44'],
            oath: ['ed25519'], inspector: ['ed25519', 'ml-dsa-65'],
        });
    });
});

describe('P-SUITE-01 across languages: the Brain (Python, Rust) tokens and oath', () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const fx = JSON.parse(readFileSync(join(here, '../../../brain/parity/fixtures/enrollment.json'), 'utf8')) as Record<string, unknown>;

    it('every recorded bearer token and oath carries the kid the Grid computes and verifies', async () => {
        const cases = fx['keys'] as Array<Record<string, any>>;
        expect(cases.length).toBeGreaterThan(0);
        for (const c of cases) {
            const req = JSON.parse(c['civic_request']['body']) as Record<string, any>;
            const jwk = req['existence_public_key_jwk'] as Record<string, unknown>;
            const kid = await calculateJwkThumbprint(jwk as JWK, 'sha256');
            const headerOf = (t: string) => JSON.parse(Buffer.from(t.split('.')[0]!, 'base64url').toString('utf8')) as Record<string, unknown>;
            // The civic oath (role oath): its payload is the oath text.
            const oath = req['existence_key_signature'] as string;
            expect(headerOf(oath)['kid']).toBe(kid);
            const signed = await verifyCompactWith((await publicKeyring('oath', jwk))!, oath);
            expect(Buffer.from(signed).toString('utf8')).toBe(req['civic_oath']);
            // The bearer token (role brain), at the recorded clock.
            const token = c['bearer']['token'] as string;
            expect(headerOf(token)['kid']).toBe(kid);
            const { payload } = await verifyJwtWith((await publicKeyring('brain', jwk))!, token, { currentDate: new Date(c['now'] * 1000) });
            expect(payload.iss).toBe(c['nous_did']);
            expect(base64url.decode(jwk['x'] as string).length).toBe(32);
        }
    });
});

describe('a JWS without kid (made before key ids)', () => {
    it('is accepted from a one-key ring and refused once the ring holds two keys', async () => {
        const a = await keyringFromJwk('credential', await generatePrivateJwk('credential', 'es256'));
        const b = await keyringFromJwk('credential', await generatePrivateJwk('credential', 'ed25519'));
        const old = await new CompactSign(new Uint8Array([1])).setProtectedHeader({ alg: a.signer.alg }).sign(a.signer.privateKey);
        await expect(verifyCompact(a, old)).resolves.toBeDefined();
        const two: Keyring = { role: 'credential', signer: a.signer, signers: [a.signer], byKid: new Map([[a.signer.kid, a.signer], [b.signer.kid, b.signer]]) };
        await expect(verifyCompact(two, old)).rejects.toThrow();
        await expect(verifyCompact(two, await signCompact(a, new Uint8Array([1])))).resolves.toBeDefined();
    });
});
