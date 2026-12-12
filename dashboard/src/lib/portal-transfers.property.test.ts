/**
 * P-TIP-01, P-TIP-02 (verification/PROPERTIES.md) — the Portal starts a wallet transfer only where
 * the person chooses the recipient (scripts/check-portal-transfers.mjs). Money is correctness-critical:
 * 10,000 cases per property, seed printed (FC_SEED to replay).
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ALLOWED, TRANSFER_WORDS, transferWords, violations } from '../../../scripts/check-portal-transfers.mjs';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = 10_000;
console.log(`[portal transfers] seed=${SEED} runs=${RUNS}`);

const isIdent = (c: string) => /[A-Za-z0-9_$]/.test(c);
/** Source text over a small alphabet that often builds identifiers and pieces of the transfer words. */
const chunk = fc.oneof(
    fc.constantFrom('write', 'Contract', 'send', 'Transaction', 'use', 'Async', 'x', '_', '$', '1'),
    fc.constantFrom(' ', '(', ')', '.', ';', '\n', '{', '}', '"', '/', '*'),
);
const source = fc.array(chunk, { maxLength: 24 }).map((xs) => xs.join(''));
const word = fc.constantFrom(...TRANSFER_WORDS);
const sep = fc.constantFrom(' ', '(', '.', ';', '\n', '{', '"', '/');

/** Reference: the whole identifiers in s, split on every non-identifier character. */
function identifiers(s: string): string[] {
    const out: string[] = [];
    let cur = '';
    for (const c of s) {
        if (isIdent(c)) cur += c;
        else { if (cur) out.push(cur); cur = ''; }
    }
    if (cur) out.push(cur);
    return out;
}

describe('P-TIP-02 transferWords', () => {
    it('flags a source exactly when a transfer word is one of its whole identifiers', () => {
        fc.assert(fc.property(source, (s) => {
            const expected = [...new Set(identifiers(s).filter((i) => TRANSFER_WORDS.includes(i)))];
            expect(transferWords(s)).toEqual(expected);
        }), { seed: SEED, numRuns: RUNS });
    });
    it('a transfer word set apart by non-identifier characters is always found', () => {
        fc.assert(fc.property(source, sep, word, sep, source, (a, l, w, r, b) => {
            expect(transferWords(a + l + w + r + b)).toContain(w);
        }), { seed: SEED, numRuns: RUNS });
    });
    it('a transfer word glued into a longer identifier is not that word', () => {
        fc.assert(fc.property(word, fc.constantFrom('x', '_', '$', '1'), (w, g) => {
            expect(transferWords(g + w)).not.toContain(w);
            expect(transferWords(w + g)).not.toContain(w);
        }), { seed: SEED, numRuns: RUNS });
    });
});

describe('P-TIP-01 violations', () => {
    const path = fc.stringMatching(/^dashboard\/src\/[a-z/]{1,20}\.tsx$/);
    it('a file outside the allowed list fails exactly when it names a transfer word', () => {
        fc.assert(fc.property(path, source, (p, s) => {
            fc.pre(!ALLOWED.has(p));
            const v = violations([[p, s]]);
            expect(v.length === 1).toBe(transferWords(s).length > 0);
        }), { seed: SEED, numRuns: RUNS });
    });
    it('an allowed file never fails, whatever it holds', () => {
        fc.assert(fc.property(fc.constantFrom(...ALLOWED.keys()), source, word, (p, s, w) => {
            expect(violations([[p, `${s} ${w}(`]])).toEqual([]);
        }), { seed: SEED, numRuns: RUNS });
    });
    it('the result does not depend on the order of the files', () => {
        fc.assert(fc.property(fc.array(fc.tuple(path, source), { maxLength: 6 }), (files) => {
            const key = (v: { path: string }[]) => v.map((x) => x.path).sort();
            expect(key(violations([...files].reverse()))).toEqual(key(violations(files)));
        }), { seed: SEED, numRuns: RUNS });
    });
});

describe('regression', () => {
    it('the removed tip panel and retired USDT spawn step both fail the gate', () => {
        const src = "const { writeContract } = useWriteContract(); writeContract({ args: [TREASURY_ADDRESS] });";
        expect(violations([['dashboard/src/app/portal/chat/TipPanelInner.tsx', src]]).length).toBe(1);
        expect(violations([['dashboard/src/app/portal/nous/spawn/StepPay.tsx', src]]).length).toBe(1);
    });
    it('an aliased hook is still caught by its hook name', () => {
        expect(transferWords('const { writeContract: w } = useWriteContract(); w({})')).toEqual(['writeContract', 'useWriteContract']);
    });
});
