/**
 * D-PQC-11 — re-issuing credentials made before D-PQC-03 with the hybrid proof set, on the real code
 * (civic-registry/reissue.ts: decideReissue, reissuedProof, reissueCredentials; vc-builder's
 * proofOver; crypto/suite.ts verifyProofSet) with real ES256, Ed25519 and ML-DSA-65 keys, against
 * an oracle written from the generated case, not from the code:
 *
 *   P-REISSUE-01  re-issue changes only the proof: the new proof set signs exactly the bytes the old
 *                 proof signed, verifies with every suite of the configured set, and the body (DID,
 *                 subject, claims, id, validFrom) is the stored one; a credential whose stored body is
 *                 not what its proof signed, or whose proof is unreadable, is refused.
 *   P-REISSUE-02  only a credential in force with one classical proof is re-issued, and only when the
 *                 Grid signs with a post-quantum suite; revoked, frozen and dissolved ones are never
 *                 written, also when the change lands while a run is under way.
 *   P-REISSUE-03  through any sequence of issuance, revocation, freezes, runs, crashes, races and two
 *                 runs at once, no row is added or removed, each is re-issued at most once, a clean
 *                 run leaves every eligible credential re-issued, and a second run writes nothing.
 *
 * Models: verification/tla/CredentialReissue.tla, verification/lean/Verification/CredentialReissue.lean.
 * The same stateful sequence runs on MySQL 8.0 in grid/scripts/check-credential-reissue-real-mysql.ts.
 * FC_SEED repeats a run (printed either way); FC_RUNS sets the cases per property (default 1000).
 */
import { describe, expect, it, beforeAll } from 'vitest';
import * as fc from 'fast-check';
import { isDeepStrictEqual } from 'node:util';
import { verifyProofSet, suiteSetOf, SUITES } from '../../src/crypto/suite.js';
import { decideReissue, reissuedProof, type ReissueVerdict } from '../../src/civic-registry/reissue.js';
import {
    makeKeys, credentialOf, claimsArb, commandsArb, runSequence, memDb, isReissuedOver, GARBAGE,
    type Keys, type Kind, type Reg,
} from '../helpers/reissue.js';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 1000);
console.log(`[credential re-issue properties] seed=${SEED} runs=${RUNS}`);

let keys: Keys;
beforeAll(async () => { keys = await makeKeys(); }, 60_000);

const regArb = fc.constantFrom<Reg>('civic', 'business');
const kindArb = fc.constantFrom<Kind>('p1', 'preP1', 'ed', 'set', 'pq', 'tampered', 'garbage', 'none');
const didArb = (reg: Reg) => fc.uuid().map((u) => (reg === 'civic' ? `did:civic:noesis:${u}` : `did:biz:noesis:${u}`));

/** The oracle: what must happen to a credential of `kind`, from the case alone. */
function expected(kind: Kind, inForce: boolean, pq: boolean): string {
    if (!pq) return 'skip:no_pq_suite';
    if (!inForce) return 'skip:not_in_force';
    switch (kind) {
        case 'p1': case 'preP1': case 'ed': return 'reissue';
        case 'set': return 'skip:proof_set';
        case 'pq': return 'skip:post_quantum';
        case 'tampered': return 'refuse:body_mismatch';
        case 'garbage': return 'refuse:bad_proof';
        case 'none': return 'refuse:no_proof';
    }
}
const label = (v: ReissueVerdict): string => (v.kind === 'reissue' ? 'reissue' : `${v.kind}:${v.why}`);

describe('P-REISSUE-01/02 — decideReissue and the re-issued proof, against the oracle', () => {
    it('re-issues exactly the eligible credentials, over the bytes their old proof signed, and nothing else changes', async () => {
        await fc.assert(fc.asyncProperty(
            regArb.chain((reg) => fc.tuple(fc.constant(reg), claimsArb(reg, didArb(reg)))),
            kindArb, fc.boolean(), fc.boolean(), fc.nat({ max: GARBAGE.length - 1 }), fc.boolean(),
            async ([reg, claims], kind, inForce, pq, g, roundTrip) => {
                const made = await credentialOf(keys, reg, claims, kind, g);
                // A database round trip reorders keys (MySQL JSON); the decision must not care.
                const stored = roundTrip ? reorder(made.credential) : made.credential;
                const v = decideReissue({ inForce, credential: stored }, pq);
                expect(label(v)).toBe(expected(kind, inForce, pq));
                if (v.kind !== 'reissue') return;
                // The exact bytes of the old proof, never a re-serialisation of the row.
                expect(Buffer.from(v.payload).equals(Buffer.from(made.payload!))).toBe(true);
                const proof = await reissuedProof(keys.ring, v.payload);
                expect(await isReissuedOver(keys.ring, proof, made.payload!)).toBe(true);
                // The configured set, ES256 then ML-DSA-65, like a credential issued now.
                const algs = (proof as { jws: string }[]).map((p) => JSON.parse(Buffer.from(p.jws.split('.')[0]!, 'base64url').toString()).alg);
                expect(algs).toEqual(suiteSetOf(keys.ring).map((s) => SUITES[s].alg));
                const { proof: _old, ...body } = stored;
                const signed = await verifyProofSet(keys.ring, (proof as { jws: string }[]).map((p) => p.jws), ['es256', 'ml-dsa-65']);
                expect(isDeepStrictEqual(JSON.parse(Buffer.from(signed).toString('utf8')), body)).toBe(true);
                // A holder's old copy (one proof) is refused by a verifier that requires the set.
                await expect(verifyProofSet(keys.ring, [(stored['proof'] as { jws: string }).jws], suiteSetOf(keys.ring))).rejects.toThrow();
            }), { seed: SEED, numRuns: RUNS });
    }, 600_000);

    it('a re-issued credential is never chosen again (idempotence of the decision)', async () => {
        await fc.assert(fc.asyncProperty(
            regArb.chain((reg) => fc.tuple(fc.constant(reg), claimsArb(reg, didArb(reg)))),
            fc.constantFrom<Kind>('p1', 'preP1', 'ed'),
            async ([reg, claims], kind) => {
                const made = await credentialOf(keys, reg, claims, kind);
                const v = decideReissue({ inForce: true, credential: made.credential }, true);
                if (v.kind !== 'reissue') throw new Error('eligible credential not chosen');
                const after = { ...made.credential, proof: await reissuedProof(keys.ring, v.payload) };
                expect(label(decideReissue({ inForce: true, credential: after }, true))).toBe('skip:proof_set');
            }), { seed: SEED, numRuns: Math.max(100, Math.floor(RUNS / 10)) });
    }, 600_000);
});

describe('P-REISSUE-02/03 — the stateful sequence on the real reissueCredentials', () => {
    it('issuance, revocation, freezes, runs, crashes, races and concurrent runs keep every invariant', async () => {
        await fc.assert(fc.asyncProperty(commandsArb(24), async (cmds) => {
            await runSequence(keys, cmds, async () => ({ db: memDb(), grid: 'genesis' }));
        }), { seed: SEED, numRuns: RUNS });
    }, 1_800_000);
});

/** The credential with every object's keys in reverse order (as a JSON column may return them). */
function reorder<T>(v: T): T {
    if (Array.isArray(v)) return v.map(reorder) as T;
    if (typeof v !== 'object' || v === null) return v;
    return Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, reorder(x)])) as T;
}
