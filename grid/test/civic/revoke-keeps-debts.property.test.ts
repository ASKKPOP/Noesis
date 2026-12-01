/**
 * P-DEBTWORK-01 — revoking a role never changes any debt (operator 2026-12-01: "No" to erasing
 * debts on revoke; a debt is paid, by money or by paid Grid work, never wiped).
 *
 * Generated: debts in both directions between the parcel owner and the role holder, plus debts
 * with a third Nous, then a revoke with either reason. Every IOU (amount, settled state) must be
 * exactly as before, and the holder must have lost the role.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { ParcelRegistry } from '../../src/civic/parcel-registry.js';
import { _resetLedger, recordIou, allIous } from '../../src/civic/credit-ledger.js';

const PARCEL = 'genesis:residential:0001';
const OWNER = 'did:civic:noesis:owner-a';
const HOLDER = 'did:civic:noesis:holder-b';
const OTHER = 'did:civic:noesis:other-c';
const SEED = Number(process.env.FC_SEED ?? Date.now() % 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 10_000);

const debt = fc.record({
    creditor: fc.constantFrom(OWNER, HOLDER, OTHER),
    debtor: fc.constantFrom(OWNER, HOLDER, OTHER),
    amount: fc.integer({ min: 1, max: 40 }),
    tick: fc.integer({ min: 0, max: 50 }),
});

describe('P-DEBTWORK-01 revoke keeps every debt', () => {
    it(`no IOU changes on revoke (seed ${SEED})`, () => {
        console.log(`[P-DEBTWORK-01] seed=${SEED} runs=${RUNS}`);
        fc.assert(
            fc.property(fc.array(debt, { maxLength: 8 }), fc.boolean(), (debts, forCause) => {
                _resetLedger();
                const registry = new ParcelRegistry('genesis');
                registry.get(PARCEL)!.ownerDid = OWNER;
                registry.grantRole(PARCEL, HOLDER, 'staff', OWNER, 0);
                for (const d of debts) {
                    if (d.creditor === d.debtor) continue;
                    try { recordIou(d.creditor, d.debtor, d.amount, 'test', d.tick); } catch { /* over cap: skipped */ }
                }
                const before = JSON.stringify(allIous());
                registry.revokeRole(PARCEL, HOLDER, forCause ? 'for_cause' : 'owner_revoked', 60);
                expect(JSON.stringify(allIous())).toBe(before);
                expect(registry.roleOf(PARCEL, HOLDER)).toBeNull();
            }),
            { seed: SEED, numRuns: RUNS },
        );
    });
});
