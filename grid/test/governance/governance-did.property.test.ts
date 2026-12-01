/**
 * P-GOVDID-01 (2026-12-01): governance accepts a Nous DID in either form — did:noesis:<name> or the
 * existence-DID did:noesis:nous:<id> — and never a person's DID nor a Civic-DID. Votes decide law:
 * 10,000 cases × 10 seeds (FC_SEED printed). The Brain's Python DID_RE is the same pattern
 * (brain/test/governance/test_did_parity.py).
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { GOVERNANCE_DID_RE, HUMAN_DID_RE, CIVIC_DID_RE, NOUS_EXISTENCE_DID_RE, NOESIS_DID_RE } from '../../src/util/id-patterns.js';
import { computeCommitHash } from '../../src/governance/commit-reveal.js';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 10_000);
console.log(`[governance-did properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };

const seg = fc.stringMatching(/^[a-z0-9_-]{1,16}$/);
const nousExistence = fc.tuple(seg, fc.array(seg, { maxLength: 2 })).map(([a, rest]) => `did:noesis:nous:${[a, ...rest].join(':')}`);
const firstForm = seg.filter((s) => s !== 'human').map((s) => `did:noesis:${s}`);
const person = fc.tuple(seg, fc.array(seg, { maxLength: 2 })).map(([a, rest]) => `did:noesis:human:${[a, ...rest].join(':')}`);
const civic = seg.map((s) => `did:civic:noesis:${s}`);

describe('P-GOVDID-01: Nous DIDs vote, people never do', () => {
    it('every Nous existence-DID and first-form DID is accepted, and can be hashed for a ballot', () => {
        fc.assert(fc.property(fc.oneof(nousExistence, firstForm), (did) => {
            expect(GOVERNANCE_DID_RE.test(did)).toBe(true);
            expect(NOUS_EXISTENCE_DID_RE.test(did) || NOESIS_DID_RE.test(did)).toBe(true);
            expect(computeCommitHash('yes', '0'.repeat(32), did)).toMatch(/^[0-9a-f]{64}$/);
        }), opts);
    });

    it('a person\'s DID, a Civic-DID, or anything else is refused', () => {
        fc.assert(fc.property(fc.oneof(person, civic, fc.string()), (did) => {
            if (HUMAN_DID_RE.test(did) || CIVIC_DID_RE.test(did)) expect(GOVERNANCE_DID_RE.test(did)).toBe(false);
            // accepted only when it is a Nous DID in one of the two forms
            if (GOVERNANCE_DID_RE.test(did)) expect(NOUS_EXISTENCE_DID_RE.test(did) || NOESIS_DID_RE.test(did)).toBe(true);
            if (GOVERNANCE_DID_RE.test(did)) expect(did.startsWith('did:noesis:human:')).toBe(false);
        }), opts);
    });
});
