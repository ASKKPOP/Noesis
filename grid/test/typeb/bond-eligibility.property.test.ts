import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { assessBondEvidence, countReciprocalInteractions, policeLifetime, dutyRoundPeriod, type PeerReceipt } from '../../src/typeb/bond-eligibility.js';
import { AuditChain } from '../../src/audit/chain.js';
import { TypeBRegistryStore } from '../../src/typeb/type-b-registry-store.js';
import { makeTypeBRegistryPool } from '../helpers/type-b-registry-pool.js';
import { DUE_PERIOD_TICKS, DUE_ROUND_TICKS } from '../../src/economy/civic-due-driver.js';
import { REFUND_ELIGIBLE_TICKS } from '../../src/typeb/registry-types.js';

const SEED = Number(process.env.FC_SEED ?? 20261213);
const RUNS = Number(process.env.FC_RUNS ?? 10_000);
console.log(`[P-GOALBONDEVID-01/02 P-GOALBONDCLK-01/02/03] seed=${SEED} runs=${RUNS}`);
const issued = 100;
const mature = issued + REFUND_ELIGIBLE_TICKS;

function receipts(peers: number, interactions: number): PeerReceipt[] {
    return Array.from({ length: interactions }, (_, i) => [
        { id: `out-${i}`, peer: `p${i % peers}`, direction: 'sent' as const, sent: issued, acknowledged: issued + 1 },
        { id: `in-${i}`, peer: `p${i % peers}`, direction: 'received' as const, sent: issued + 2, acknowledged: issued + 3 },
    ]).flat();
}

describe('Type B independently evidenced refund policy', () => {
    it('P-GOALBONDEVID-01: all approved thresholds and complete current standing are required', () => {
        fc.assert(fc.property(
            fc.integer({ min: -2, max: 2 }), fc.integer({ min: 0, max: 15 }),
            fc.integer({ min: 1, max: 5 }), fc.integer({ min: 0, max: 15 }), fc.boolean(), fc.boolean(),
            (ageDelta, outcomes, peerCount, interactions, complete, clearStanding) => {
                const evidence = { issued, now: mature + ageDelta, complete, clearStanding,
                    outcomes: Array.from({ length: outcomes }, (_, i) => `work-${i}`), peers: receipts(peerCount, interactions) };
                const expected = !complete ? 'unverified' : ageDelta < 0 ? 'too_early' :
                    clearStanding && outcomes >= 12 && interactions >= 12 && Math.min(peerCount, interactions) >= 3 ? 'met' : 'unmet';
                expect(assessBondEvidence(evidence)).toBe(expected);
            }), { seed: SEED, numRuns: RUNS });
    });
    it('P-GOALBONDEVID-02: reciprocal messages are paired within one peer and repeated IDs never inflate them', () => {
        fc.assert(fc.property(
            fc.array(fc.tuple(fc.integer({ min: 0, max: 10 }), fc.integer({ min: 0, max: 10 })), { minLength: 1, maxLength: 8 }),
            fc.integer({ min: 1, max: 4 }),
            (counts, repeats) => {
                const original = counts.flatMap(([sent, received], i): PeerReceipt[] => [
                    ...Array.from({ length: sent }, (_, n) => ({ id: `${i}-s-${n}`, peer: `p${i}`, direction: 'sent' as const, sent: issued, acknowledged: issued + 1 })),
                    ...Array.from({ length: received }, (_, n) => ({ id: `${i}-r-${n}`, peer: `p${i}`, direction: 'received' as const, sent: issued + 2, acknowledged: issued + 3 })),
                ]);
                const repeated = Array.from({ length: repeats }, () => original).flat();
                const interactions = counts.reduce((n, [a,b]) => n + Math.min(a,b), 0);
                const peers = counts.filter(([a,b]) => a > 0 && b > 0).length;
                expect(countReciprocalInteractions(repeated, issued, mature)).toEqual({ interactions, peers });
                if (original.length) {
                    expect(countReciprocalInteractions([...repeated, { ...original[0]!, peer: 'different' }], issued, mature)).toBeNull();
                }
            }), { seed: SEED + 1, numRuns: RUNS });
    });
    it('keeps all exact boundary and ambiguity regressions', () => {
        const e = { issued, now: mature, complete: true, clearStanding: true,
            outcomes: Array.from({ length: 12 }, (_, i) => `work-${i}`), peers: receipts(3, 12) };
        expect(assessBondEvidence(e)).toBe('met');
        expect(assessBondEvidence({ ...e, now: mature - 1 })).toBe('too_early');
        expect(assessBondEvidence({ ...e, outcomes: e.outcomes.slice(1) })).toBe('unmet');
        expect(assessBondEvidence({ ...e, outcomes: [...e.outcomes.slice(1), e.outcomes[1]!] })).toBe('unmet');
        expect(assessBondEvidence({ ...e, peers: receipts(3, 11) })).toBe('unmet');
        expect(assessBondEvidence({ ...e, peers: receipts(2, 12) })).toBe('unmet');
        expect(assessBondEvidence({ ...e, clearStanding: false })).toBe('unmet');
        expect(assessBondEvidence({ ...e, complete: false })).toBe('unverified');
        expect(assessBondEvidence({ ...e, peers: [{ ...e.peers[0]!, sent: issued - 1 }] })).toBe('unverified');
        expect(assessBondEvidence({ ...e, peers: [{ ...e.peers[0]!, acknowledged: mature + 1 }] })).toBe('unverified');
        // Minimized clock/assessment mutation counterexamples.
        expect(policeLifetime(1, 1, 2)).toBe(2);
        expect(dutyRoundPeriod(0, 0)).toBeNull();
    });
    it('P-GOALBONDCLK-01: police boot ticks map to the evidenced boot lifetime, never raw global age', () => {
        fc.assert(fc.property(fc.integer({min:0,max:2_000_000}), fc.integer({min:1,max:1000}),
            fc.integer({min:0,max:1000}), (offset, executedBootTick, delay) => {
                const lastBootTick = executedBootTick + delay;
                const atAppend = offset + lastBootTick;
                expect(policeLifetime(executedBootTick,lastBootTick,atAppend)).toBe(offset + executedBootTick);
                expect(atAppend - policeLifetime(executedBootTick,lastBootTick,atAppend)!).toBe(delay);
                expect(policeLifetime(0,lastBootTick,atAppend)).toBeNull();
                expect(policeLifetime(lastBootTick+1,lastBootTick,atAppend)).toBeNull();
            }), {seed: SEED+2, numRuns: RUNS});
    });

    it('P-GOALBONDCLK-02: a period requires an assessment only at the actual boot-cadenced driver round', () => {
        fc.assert(fc.property(fc.integer({min:0,max:2_000_000}), fc.integer({min:0,max:20_000}),
            (offset, boot) => {
                const lifetime = offset + boot;
                expect(dutyRoundPeriod(boot,lifetime)).toBe(boot !== 0 && boot % DUE_ROUND_TICKS === 0
                    ? Math.floor(lifetime / DUE_PERIOD_TICKS) : null);
            }), {seed: SEED+3, numRuns: RUNS});
    });

    it('P-GOALBONDCLK-03: a lifetime advance during any refund stage never leaves a partial settlement', async () => {
        await fc.assert(fc.asyncProperty(fc.integer({min:1,max:4}), fc.integer({min:1,max:10000}),
            fc.integer({min:0,max:10000}), async (advanceAt, bond, initialBalance) => {
                const db = makeTypeBRegistryPool({yieldBetweenOps:true});
                const sponsor='did:civic:noesis:sponsor';
                db.seedRow({grid_name:'genesis',request_id:'req1',ceremony:'beta',status:'issued',type_b_did:'did:noesis:nous:typeb:goal',
                    sponsor_did:sponsor,purpose:'test',filed_tick:0,eligible_tick:10,bond_amount:bond});
                db.seedTreasury(bond); db.seedAccount(sponsor, initialBalance);
                const audit = new AuditChain();
                let reads = 0;
                const verify = Object.assign(async () => 'met' as const, { lifetimeTick: () => ++reads >= advanceAt ? mature+1 : mature });
                const result = await new TypeBRegistryStore(db.pool,audit,verify).refundBond({gridName:'genesis',requestId:'req1',
                    callerDid:sponsor,callerTier:'civic_member',tick:mature});
                const expected = advanceAt === 4;
                expect(result.ok).toBe(expected);
                expect(db.getRow('genesis','req1')?.bond_amount).toBe(expected ? 0 : bond);
                expect(db.treasuryOf()).toBe(BigInt(expected ? 0 : bond));
                expect(db.balanceOf(sponsor)).toBe(BigInt(initialBalance + (expected ? bond : 0)));
                expect(audit.query({eventType:'registry.sponsorship_bond_refunded'})).toHaveLength(expected ? 1 : 0);
            }), {seed: SEED+4, numRuns:RUNS});
    });

});
