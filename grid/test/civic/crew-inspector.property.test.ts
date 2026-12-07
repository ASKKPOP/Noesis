/**
 * P-DEBTWORK-06 — only the crew's key passes a job: a verdict signed by the crew's private key
 * over exactly these fields is accepted within ±300 s; changing any field, signing with another
 * key, or a timestamp outside the window is refused.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { checkInspection, crewInspectorKeys, inspectionMessage, INSPECTION_MAX_SKEW_S, type InspectionClaim } from '../../src/civic/crew-inspector.js';

const SEED = Number(process.env.FC_SEED ?? Date.now() % 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 10_000);
const crew = generateKeyPairSync('ed25519');
const other = generateKeyPairSync('ed25519');
const KEY = crewInspectorKeys(crew.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'), undefined)!;
/** A v1 verdict (no post-quantum key configured): the classical signature only. */
const crewInspectorKey = (raw: string | undefined) => crewInspectorKeys(raw, undefined);
const S = (signature: string) => ({ signature });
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
        fc.assert(fc.property(claim, (c) => { expect(checkInspection(KEY, c, S(sig(c)), NOW)).toEqual({ ok: true, version: 1 }); }), { seed: SEED, numRuns: RUNS });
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
            expect(checkInspection(KEY, changed[which]!, S(s), NOW).ok).toBe(false);
            expect(checkInspection(KEY, c, S(sig(c, other.privateKey)), NOW)).toEqual({ ok: false, reason: 'bad_signature' });
            expect(checkInspection(KEY, c, S(s), c.timestamp + off)).toEqual({ ok: false, reason: 'stale_timestamp' });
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

describe('cross-repo vector (noesis-grid-builder packages/crewd/test/inspect.test.ts has the same one)', () => {
    it('the crew tool and the Grid sign and check the identical text', () => {
        const pub = 'MCowBQYDK2VwAyEA6kpsY+KcUgq+9VB7Ey7F+ZVHdq6+vnuSQh7qaRRG0iw=';
        const sig = 'Y/S5or19qe241Bs0CnU75BE/wLPby4wmjFE4r3m335dk2SGiIbodDbBpYUO20FxVtRhfT0GUbtQfvl41DVzJAA==';
        const c: InspectionClaim = { gridName: 'genesis', contractId: '11111111-1111-4111-8111-111111111111', verdict: 'pass', timestamp: 1_800_000_000, note: 'door and hall as tasked' };
        expect(checkInspection(crewInspectorKey(pub)!, c, S(sig), 1_800_000_000)).toEqual({ ok: true, version: 1 });
    });

    // D-PQC-03 v2: the same JSON file is noesis-grid-builder packages/crewd/test/fixtures/crew-inspection-v2-vector.json.
    it('v2: the crew tool and the Grid sign and check the identical hybrid text', () => {
        const v = JSON.parse(readFileSync(new URL('./fixtures/crew-inspection-v2-vector.json', import.meta.url), 'utf8')) as {
            claim: { grid: string; contractId: string; verdict: 'pass' | 'fail'; timestamp: number; note: string };
            message: string; ed25519_public: string; ed25519_signature: string; ml_dsa_65_public: string; ml_dsa_65_signature: string;
        };
        const c: InspectionClaim = { gridName: v.claim.grid, contractId: v.claim.contractId, verdict: v.claim.verdict, timestamp: v.claim.timestamp, note: v.claim.note };
        expect(inspectionMessage(c, 'crew', 2)).toBe(v.message);
        const keys = crewInspectorKeys(v.ed25519_public, v.ml_dsa_65_public)!;
        expect(keys.pq).not.toBeNull();
        const sigs = { signature: v.ed25519_signature, signaturePq: v.ml_dsa_65_signature };
        expect(checkInspection(keys, c, sigs, c.timestamp)).toEqual({ ok: true, version: 2 });
        // the same pair under a v1-only Grid is a conflict (the crew then resends v1), never a pass
        expect(checkInspection(crewInspectorKeys(v.ed25519_public, undefined)!, c, sigs, c.timestamp)).toEqual({ ok: false, reason: 'pq_key_not_configured' });
        // and a v2 Grid refuses the classical half alone
        expect(checkInspection(keys, c, { signature: v.ed25519_signature }, c.timestamp)).toEqual({ ok: false, reason: 'pq_signature_required' });
    });
});

describe('P-DEBTWORK-10: a crew signature never stands for the Portal administrator\'s, nor the reverse', () => {
    it('the same key signing the crew text does not verify as the Portal text, and vice versa', () => {
        fc.assert(fc.property(claim, (c) => {
            const crewSig = sign(null, Buffer.from(inspectionMessage(c, 'crew')), crew.privateKey).toString('base64');
            expect(checkInspection(KEY, c, S(crewSig), NOW, 'portal').ok).toBe(false);
            const portalSig = sign(null, Buffer.from(inspectionMessage(c, 'portal')), crew.privateKey).toString('base64');
            expect(checkInspection(KEY, c, S(portalSig), NOW, 'crew').ok).toBe(false);
            expect(checkInspection(KEY, c, S(portalSig), NOW, 'portal')).toEqual({ ok: true, version: 1 });
        }), { seed: SEED, numRuns: RUNS });
    });
});

