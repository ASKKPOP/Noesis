/**
 * P-BRAINKEYUI-01 (audit 2026-12-10 C5): unified Brain-key case classification and submit guard.
 * Generated token / allowance tables and form inputs; PBT_SEED selects the seed (101, 202).
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { BrainKeyTokenItem, BrainKeysResponse, FirstKeyAllowanceItem } from './grid-oversight';
import { BRAIN_KEY_NOTE_MAX, canSubmitBrainKey, classifyBrainKey } from './brain-key-decision';

const SEED = Number(process.env.PBT_SEED ?? 101);
const RUNS = 3000;
console.log(`[brain-key-decision] seed=${SEED} runs=${RUNS}`);

const didArb = fc.stringMatching(/^did:noesis:nous:[a-z0-9]{2,12}$/);
const tokenArb = (did: string): fc.Arbitrary<BrainKeyTokenItem> =>
    fc.record({
        brain_did: fc.constant(did),
        operator_did: fc.constant('did:noesis:human:h1'),
        issued_at_ms: fc.option(fc.integer({ min: 1, max: 10_000_000 }), { nil: null }),
        expires_at_ms: fc.constant(null),
        revoked: fc.boolean(),
        revoked_at_tick: fc.option(fc.nat(5000), { nil: null }),
        has_pq_key: fc.boolean(),
        has_kem_key: fc.boolean(),
        pq_rebind_allowed: fc.boolean(),
    });
const allowanceArb = (did: string): fc.Arbitrary<FirstKeyAllowanceItem> =>
    fc.record({ brain_did: fc.constant(did), pq_pinned: fc.boolean() });

const responseFrom = (tokens: BrainKeyTokenItem[], allowances: FirstKeyAllowanceItem[]): BrainKeysResponse => ({
    tokens: { items: tokens, total: tokens.length },
    first_key_allowances: { items: allowances, total: allowances.length },
    as_of_ms: 1000,
});

describe('P-BRAINKEYUI-01: classifyBrainKey & canSubmitBrainKey', () => {
    it('picks first_key whenever the Nous has no registered Brain token', () => {
        fc.assert(fc.property(didArb, fc.boolean(), fc.boolean(), (did, hasAllowance, pqPinned) => {
            const other = `${did}x`;
            const data = responseFrom(
                [{ brain_did: other, operator_did: 'h', issued_at_ms: 1, expires_at_ms: null, revoked: false, revoked_at_tick: null, has_pq_key: true, has_kem_key: false, pq_rebind_allowed: false }],
                hasAllowance ? [{ brain_did: did, pq_pinned: pqPinned }] : [],
            );
            expect(classifyBrainKey(did, data)).toEqual({
                action: 'first_key',
                pendingFirstKey: hasAllowance,
                pqPinned: hasAllowance && pqPinned,
            });
        }), { seed: SEED, numRuns: RUNS });
    });

    it('routes registered tokens deterministically to revoked, self_binds_pq, or pq_rebind', () => {
        fc.assert(fc.property(didArb.chain((did) => fc.tuple(fc.constant(did), tokenArb(did), fc.option(allowanceArb(did), { nil: undefined }))),
            ([did, tok, alw]) => {
                const res = classifyBrainKey(did, responseFrom([tok], alw ? [alw] : []));
                if (tok.revoked) expect(res.action).toBe('revoked');
                else if (!tok.has_pq_key) expect(res.action).toBe('self_binds_pq');
                else expect(res.action).toBe('pq_rebind');
            }), { seed: SEED, numRuns: RUNS });
    });

    it('canSubmitBrainKey holds iff action is first_key or pq_rebind and did, code, and bounded note are non-blank', () => {
        const actionArb = fc.constantFrom('first_key', 'pq_rebind', 'self_binds_pq', 'revoked' as const);
        const textArb = fc.oneof(fc.string({ maxLength: 520 }), fc.constantFrom('', '   ', 'x'.repeat(500), 'x'.repeat(501)));
        fc.assert(fc.property(actionArb, textArb, textArb, textArb, (action, did, code, note) => {
            const ok = canSubmitBrainKey(action, did, code, note);
            const expected = (action === 'first_key' || action === 'pq_rebind')
                && did.trim().length > 0
                && code.trim().length > 0
                && note.trim().length > 0
                && note.length <= BRAIN_KEY_NOTE_MAX;
            expect(ok).toBe(expected);
        }), { seed: SEED, numRuns: RUNS });
    });
});
