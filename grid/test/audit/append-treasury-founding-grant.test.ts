import { describe, it, expect } from 'vitest';
import { AuditChain } from '../../src/audit/chain.js';
import { appendTreasuryFoundingGrant, TREASURY_ACTOR_DID } from '../../src/audit/append-treasury-founding-grant.js';
import { ALLOWLIST } from '../../src/audit/broadcast-allowlist.js';

const H = 'a'.repeat(64);
const ok = { amount_wei: '1600', grid_name: 'genesis', law_ref_hash: H, tick: 0 };

describe('treasury.founding_grant (168)', () => {
    it('is allowlisted and appends a closed 4-key payload as the treasury', () => {
        expect(ALLOWLIST.has('treasury.founding_grant')).toBe(true);
        const audit = new AuditChain();
        const e = appendTreasuryFoundingGrant(audit, ok);
        expect(e.eventType).toBe('treasury.founding_grant');
        expect(e.actorDid).toBe(TREASURY_ACTOR_DID);
        expect(e.payload).toEqual(ok);
    });
    it('refuses a bad amount, grid, hash, tick or an extra key', () => {
        const audit = new AuditChain();
        for (const bad of [
            { ...ok, amount_wei: '0' }, { ...ok, amount_wei: '-5' }, { ...ok, amount_wei: 1600 as unknown as string },
            { ...ok, grid_name: 'Bad Grid' }, { ...ok, law_ref_hash: 'xyz' }, { ...ok, tick: -1 },
            { ...ok, did: 'did:civic:noesis:x' } as never,
        ]) {
            expect(() => appendTreasuryFoundingGrant(audit, bad)).toThrow(TypeError);
        }
        expect(audit.all()).toHaveLength(0);
    });
});
