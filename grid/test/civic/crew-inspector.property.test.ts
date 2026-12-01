/**
 * P-DEBTWORK-06 — only the crew's key passes a job: a verdict signed by the crew's private key
 * over exactly these fields is accepted within ±300 s; changing any field, signing with another
 * key, or a timestamp outside the window is refused.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { generateKeyPairSync, sign } from 'node:crypto';
import { checkInspection, crewInspectorKey, inspectionMessage, INSPECTION_MAX_SKEW_S, type InspectionClaim } from '../../src/civic/crew-inspector.js';

const SEED = Number(process.env.FC_SEED ?? Date.now() % 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 10_000);
const crew = generateKeyPairSync('ed25519');
const other = generateKeyPairSync('ed25519');
const KEY = crewInspectorKey(crew.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'))!;
const NOW = 1_800_000_000;

const claim: fc.Arbitrary<InspectionClaim> = fc.record({
    gridName: fc.constantFrom('genesis', 'commerce'),
    contractId: fc.uuid(),
    verdict: fc.constantFrom('pass' as const, 'fail' as const),
    timestamp: fc.integer({ min: NOW - INSPECTION_MAX_SKEW_S, max: NOW + INSPECTION_MAX_SKEW_S }),
    note: fc.string({ maxLength: 60 }),
});
const sig = (c: InspectionClaim, k = crew.privateKey) => sign(null, Buffer.from(inspectionMessage(c)), k).toString('base64');

describe('P-DEBTWORK-06 crew-signed verdicts', () => {
    it(`a crew signature over the exact claim is accepted (seed ${SEED})`, () => {
        console.log(`[P-DEBTWORK-06] seed=${SEED} runs=${RUNS}`);
        fc.assert(fc.property(claim, (c) => { expect(checkInspection(KEY, c, sig(c), NOW)).toEqual({ ok: true }); }), { seed: SEED, numRuns: RUNS });
    });
    it('any changed field, another key, or a stale time is refused', () => {
        fc.assert(fc.property(claim, fc.nat(4), fc.integer({ min: INSPECTION_MAX_SKEW_S + 1, max: 100_000 }), (c, which, off) => {
            const s = sig(c);
            const changed: InspectionClaim[] = [
                { ...c, gridName: c.gridName + 'x' },
                { ...c, contractId: c.contractId.replace(/^./, (ch) => (ch === 'a' ? 'b' : 'a')) },
                { ...c, verdict: c.verdict === 'pass' ? 'fail' : 'pass' },
                { ...c, timestamp: c.timestamp + 1 },
                { ...c, note: c.note + '.' },
            ];
            expect(checkInspection(KEY, changed[which]!, s, NOW).ok).toBe(false);
            expect(checkInspection(KEY, c, sig(c, other.privateKey), NOW)).toEqual({ ok: false, reason: 'bad_signature' });
            expect(checkInspection(KEY, c, s, c.timestamp + off)).toEqual({ ok: false, reason: 'stale_timestamp' });
        }), { seed: SEED, numRuns: RUNS });
    });
    it('no key, or a key that is not Ed25519, means no inspector', () => {
        expect(crewInspectorKey(undefined)).toBeNull();
        expect(crewInspectorKey('')).toBeNull();
        expect(crewInspectorKey('not base64 der')).toBeNull();
        const rsa = generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
        expect(crewInspectorKey(rsa)).toBeNull();
    });
});
