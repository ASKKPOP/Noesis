/**
 * P-LANDING-01 (verification/PROPERTIES.md): the front page's tier follows the Grid's /me answer.
 * Generated inputs, seed printed (FC_SEED).
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { tierFromMe } from './portal-session-tier';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = 2000;
console.log(`[portal tier] seed=${SEED} runs=${RUNS}`);

const status = fc.oneof(fc.constant(200), fc.constantFrom(401, 403, 500, 503), fc.integer({ min: 100, max: 599 }));
const civic = fc.oneof(fc.constant(undefined), fc.constant(null), fc.constant(''), fc.string({ minLength: 1 }), fc.anything());
const body = fc.oneof(fc.record({ did: fc.string(), email: fc.oneof(fc.emailAddress(), fc.string(), fc.anything()), civic_did: civic }), fc.anything());

describe('P-LANDING-01 tierFromMe', () => {
    it('anonymous unless 200; civic_member iff 200 with a non-empty civic_did; else human_visitor', () => {
        fc.assert(fc.property(fc.option(fc.record({ status, body }), { nil: null }), (me) => {
            const r = tierFromMe(me);
            if (me === null || me.status !== 200) { expect(r.tier).toBe('anonymous'); return; }
            const c = typeof me.body === 'object' && me.body !== null ? (me.body as Record<string, unknown>)['civic_did'] : undefined;
            expect(r.tier).toBe(typeof c === 'string' && c.length > 0 ? 'civic_member' : 'human_visitor');
            if (r.displayName !== undefined) expect(r.displayName).not.toContain('@');
        }), { seed: SEED, numRuns: RUNS });
    });
    it('explicit cases', () => {
        expect(tierFromMe(null)).toEqual({ tier: 'anonymous' });
        expect(tierFromMe({ status: 401, body: null })).toEqual({ tier: 'anonymous' });
        expect(tierFromMe({ status: 200, body: { email: 'info@askkpop.com', civic_did: null } })).toEqual({ tier: 'human_visitor', displayName: 'info' });
        expect(tierFromMe({ status: 200, body: { civic_did: 'did:civic:x' } })).toEqual({ tier: 'civic_member' });
    });
});
