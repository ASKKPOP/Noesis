/**
 * D-PQC-03 — hybrid signatures (post-quantum plan P2). P-HYBRID-01..03 on the real code of
 * grid/src/crypto/suite.ts and grid/src/civic/crew-inspector.ts: generated keys, payloads, proof
 * sets, detached signature lists and verdicts, each checked against an oracle written apart from
 * the code. Models: verification/tla/HybridSig.tla, verification/lean/Verification/HybridSig.lean.
 *
 * FC_SEED repeats a run (printed either way); FC_RUNS sets the cases per property (default 1000).
 */
import { describe, expect, it, beforeAll } from 'vitest';
import * as fc from 'fast-check';
import { CompactSign } from 'jose';
import type { KeyObject } from 'node:crypto';
import {
    keyringFromJwk, generatePrivateJwk, signProofSet, verifyProofSet, suiteSetOf,
    generateNodeKeyPair, signNodeSignature, verifyHybridNode,
    type Keyring, type SuiteId, type SuiteSet,
} from '../../src/crypto/suite.js';
import {
    checkInspection, inspectionMessage, INSPECTION_MAX_SKEW_S,
    type InspectionClaim, type InspectorKeys, type Inspector,
} from '../../src/civic/crew-inspector.js';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 1000);
console.log(`[hybrid signature properties] seed=${SEED} runs=${RUNS}`);

// ── P-HYBRID-01/02 on proof sets (credentials) ─────────────────────────────────────────────────

/** The credential keyring under test: ES256 + ML-DSA-65, plus an older ES256 key that still
 *  verifies (a rotation), and a stranger ring of the same role and suites. */
let ring: Keyring;
let older: Keyring;
let stranger: Keyring;
beforeAll(async () => {
    const es = await generatePrivateJwk('credential', 'es256');
    const ml = await generatePrivateJwk('credential', 'ml-dsa-65');
    const oldEs = await generatePrivateJwk('credential', 'es256');
    ring = await keyringFromJwk('credential', es, ml);
    older = await keyringFromJwk('credential', oldEs);
    ring = { ...ring, byKid: new Map([...ring.byKid, ...older.byKid]) };
    stranger = await keyringFromJwk('credential', await generatePrivateJwk('credential', 'es256'), await generatePrivateJwk('credential', 'ml-dsa-65'));
}, 60_000);

/** One proof the attacker may put in the set, with what an honest reader knows about it. */
type Item =
    | { k: 'good'; suite: SuiteId }            // signed by the ring's key of that suite over P
    | { k: 'old'; suite: 'es256' }             // signed by the ring's older ES256 key over P
    | { k: 'otherPayload'; suite: SuiteId }    // the ring's key, over different bytes
    | { k: 'stranger'; suite: SuiteId }        // a key the ring does not hold
    | { k: 'garbage' };                        // not a JWS at all
const item: fc.Arbitrary<Item> = fc.oneof(
    fc.constantFrom<SuiteId>('es256', 'ml-dsa-65').map((suite) => ({ k: 'good', suite }) as Item),
    fc.constant({ k: 'old', suite: 'es256' } as Item),
    fc.constantFrom<SuiteId>('es256', 'ml-dsa-65').map((suite) => ({ k: 'otherPayload', suite }) as Item),
    fc.constantFrom<SuiteId>('es256', 'ml-dsa-65').map((suite) => ({ k: 'stranger', suite }) as Item),
    fc.constant({ k: 'garbage' } as Item),
);
/** What the checker requires (its configuration): every well-formed credential set. */
const required = fc.constantFrom<SuiteSet>(['es256', 'ml-dsa-65'], ['ml-dsa-65', 'es256'], ['es256'], ['ml-dsa-65']);

async function make(it: Item, payload: Uint8Array): Promise<string> {
    if (it.k === 'garbage') return 'not.a.jws';
    const from = it.k === 'stranger' ? stranger : it.k === 'old' ? older : ring;
    const key = it.k === 'old' ? older.signer : from.signers.find((s) => s.suite === it.suite)!;
    const bytes = it.k === 'otherPayload' ? new Uint8Array([...payload, 1]) : payload;
    return new CompactSign(bytes).setProtectedHeader({ alg: key.alg, kid: key.kid }).sign(key.privateKey);
}

/** The oracle: exactly one proof per required suite, each one a valid signature by a key the
 *  checker holds (current or older) over the same bytes, and nothing else. */
function setOracle(items: Item[], req: SuiteSet): boolean {
    if (items.length !== req.length) return false;
    const valid = items.every((i) => i.k === 'good' || i.k === 'old');
    const suites = items.map((i) => (i.k === 'garbage' ? null : i.suite));
    return valid && req.every((s) => suites.filter((x) => x === s).length === 1);
}

describe('P-HYBRID-01, P-HYBRID-02: a proof set is accepted only with one valid proof per required suite', () => {
    it('verifyProofSet agrees with the oracle on generated proof sets', async () => {
        await fc.assert(fc.asyncProperty(
            fc.array(item, { maxLength: 4 }), required, fc.uint8Array({ minLength: 1, maxLength: 48 }),
            async (items, req, payload) => {
                const jwss = await Promise.all(items.map((i) => make(i, payload)));
                const got = await verifyProofSet(ring, jwss, req).then((p) => Buffer.from(p).equals(Buffer.from(payload)), () => false);
                expect(got).toBe(setOracle(items, req));
            }), { seed: SEED, numRuns: RUNS });
    }, 600_000);

    it('what signProofSet makes is accepted under its own set and under no smaller or other set', async () => {
        await fc.assert(fc.asyncProperty(fc.uint8Array({ maxLength: 48 }), required, async (payload, req) => {
            const jwss = await signProofSet(ring, payload);
            const own = suiteSetOf(ring);
            expect(Buffer.from(await verifyProofSet(ring, jwss, own)).equals(Buffer.from(payload))).toBe(true);
            const same = req.length === own.length && req.every((s) => own.includes(s));
            expect(await verifyProofSet(ring, jwss, req).then(() => true, () => false)).toBe(same);
            // stripping either half: refused under the checker's set
            for (let i = 0; i < jwss.length; i++) {
                expect(await verifyProofSet(ring, jwss.filter((_, j) => j !== i), own).then(() => true, () => false)).toBe(false);
            }
        }), { seed: SEED, numRuns: RUNS });
    }, 600_000);

    it('two halves from two different payloads never form a set (no splicing)', async () => {
        await fc.assert(fc.asyncProperty(fc.uint8Array({ minLength: 1, maxLength: 32 }), fc.uint8Array({ minLength: 1, maxLength: 32 }), async (a, b) => {
            fc.pre(!Buffer.from(a).equals(Buffer.from(b)));
            const [ea] = await signProofSet(ring, a);
            const [, mb] = await signProofSet(ring, b);
            expect(await verifyProofSet(ring, [ea!, mb!], suiteSetOf(ring)).then(() => true, () => false)).toBe(false);
        }), { seed: SEED, numRuns: RUNS });
    }, 600_000);
});

// ── P-HYBRID-01/02 on detached signatures (inspector verdicts) ─────────────────────────────────

const ed = generateNodeKeyPair('inspector', 'ed25519');
const ml = generateNodeKeyPair('inspector', 'ml-dsa-65');
const edOther = generateNodeKeyPair('inspector', 'ed25519');
const mlOther = generateNodeKeyPair('inspector', 'ml-dsa-65');

type Sig = 'good' | 'otherMessage' | 'otherKey' | 'truncated' | 'missing' | 'swapped';
const sigKind = fc.constantFrom<Sig>('good', 'otherMessage', 'otherKey', 'truncated', 'missing', 'swapped');

function sigFor(kind: Sig, pos: 0 | 1, msg: Buffer): Buffer | null {
    const priv = pos === 0 ? ed.privateKey : ml.privateKey;
    switch (kind) {
        case 'good': return signNodeSignature('inspector', priv, msg);
        case 'otherMessage': return signNodeSignature('inspector', priv, Buffer.concat([msg, Buffer.from('!')]));
        case 'otherKey': return signNodeSignature('inspector', pos === 0 ? edOther.privateKey : mlOther.privateKey, msg);
        case 'truncated': return signNodeSignature('inspector', priv, msg).subarray(1);
        case 'missing': return null;
        case 'swapped': return signNodeSignature('inspector', pos === 0 ? ml.privateKey : ed.privateKey, msg);
    }
}

describe('P-HYBRID-01: a hybrid detached signature needs both halves, each valid', () => {
    it('verifyHybridNode accepts exactly when both positions are good', () => {
        fc.assert(fc.property(fc.uint8Array({ maxLength: 64 }), sigKind, sigKind, fc.nat(2), (m, a, b, extra) => {
            const msg = Buffer.from(m);
            const sigs: (Buffer | null)[] = [sigFor(a, 0, msg), sigFor(b, 1, msg)];
            // a third signature is never "extra credit": the count is the checker's
            if (extra === 2) sigs.push(signNodeSignature('inspector', ed.privateKey, msg));
            const got = verifyHybridNode('inspector', [ed.publicKey, ml.publicKey], msg, sigs);
            expect(got).toBe(a === 'good' && b === 'good' && extra !== 2);
        }), { seed: SEED, numRuns: RUNS });
    });

    it('keys that are not a suite set of the role (two classical, two post-quantum) accept nothing', () => {
        fc.assert(fc.property(fc.uint8Array({ maxLength: 32 }), (m) => {
            const msg = Buffer.from(m);
            const twoEd = [signNodeSignature('inspector', ed.privateKey, msg), signNodeSignature('inspector', edOther.privateKey, msg)];
            expect(verifyHybridNode('inspector', [ed.publicKey, edOther.publicKey], msg, twoEd)).toBe(false);
            const twoMl = [signNodeSignature('inspector', ml.privateKey, msg), signNodeSignature('inspector', mlOther.privateKey, msg)];
            expect(verifyHybridNode('inspector', [ml.publicKey, mlOther.publicKey], msg, twoMl)).toBe(false);
            expect(verifyHybridNode('inspector', [], msg, [])).toBe(false);
        }), { seed: SEED, numRuns: Math.min(RUNS, 200) });
    });
});

// ── P-HYBRID-02/03 on verdicts: the checker's keys pick the rule; the text binds version and inspector ──

const NOW = 1_800_000_000;
const claimArb: fc.Arbitrary<InspectionClaim> = fc.record({
    gridName: fc.constantFrom('genesis', 'commerce'),
    contractId: fc.uuid(),
    verdict: fc.constantFrom('pass' as const, 'fail' as const),
    timestamp: fc.integer({ min: NOW - INSPECTION_MAX_SKEW_S, max: NOW + INSPECTION_MAX_SKEW_S }),
    note: fc.string({ maxLength: 40 }),
});
const HYBRID: InspectorKeys = { classical: ed.publicKey, pq: ml.publicKey };
const CLASSICAL_ONLY: InspectorKeys = { classical: ed.publicKey, pq: null };

/** How the sender signed: which text version and inspector, and which halves it sends. */
const sent = fc.record({
    version: fc.constantFrom<1 | 2>(1, 2),
    as: fc.constantFrom<Inspector>('crew', 'portal'),
    classical: fc.boolean(),
    pq: fc.constantFrom<'none' | 'good' | 'otherKey'>('none', 'good', 'otherKey'),
});
const b64 = (b: Buffer) => b.toString('base64');

describe('P-HYBRID-02, P-HYBRID-03: verdicts', () => {
    it('with an ML-DSA key: only the v2 text of the right inspector with both halves; without: only v1 classical', () => {
        fc.assert(fc.property(claimArb, sent, fc.constantFrom<Inspector>('crew', 'portal'), fc.boolean(), (c, s, checker, hybrid) => {
            const text = Buffer.from(inspectionMessage(c, s.as, s.version), 'utf8');
            const sigs = {
                signature: s.classical ? b64(signNodeSignature('inspector', ed.privateKey, text)) : 'AAAA',
                ...(s.pq === 'none' ? {} : { signaturePq: b64(signNodeSignature('inspector', (s.pq === 'good' ? ml : mlOther).privateKey as KeyObject, text)) }),
            };
            const got = checkInspection(hybrid ? HYBRID : CLASSICAL_ONLY, c, sigs, NOW, checker);
            const want = hybrid
                ? s.version === 2 && s.as === checker && s.classical && s.pq === 'good'
                : s.version === 1 && s.as === checker && s.classical && s.pq === 'none';
            expect(got.ok).toBe(want);
            if (got.ok) expect(got.version).toBe(hybrid ? 2 : 1);
        }), { seed: SEED, numRuns: RUNS });
    });
});
