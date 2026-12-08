/**
 * P-EMBED-01 (verification/PROPERTIES.md): a Portal page is embedded exactly when the user agent
 * names the Nous app (NousMac) or the query string says embed=1. Generated inputs, seed printed (FC_SEED).
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { EMBED_TOKEN, isEmbeddedPortal } from './portal-embedded';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = 2000;
console.log(`[portal embedded] seed=${SEED} runs=${RUNS}`);

const plainUA = fc.string().filter((s) => !s.includes(EMBED_TOKEN));
const appUA = fc.tuple(fc.string(), fc.string()).map(([a, b]) => `${a}${EMBED_TOKEN}${b}`);
const key = fc.string().filter((k) => k !== 'embed');
const value = fc.string().filter((v) => v !== '1');
const otherQuery = fc.array(fc.tuple(key, value)).map((pairs) => {
    const q = new URLSearchParams();
    for (const [k, v] of pairs) q.set(k, v);
    const s = q.toString();
    return s ? `?${s}` : '';
});
const embedQuery = fc.tuple(otherQuery, fc.boolean()).map(([q, first]) => {
    const p = new URLSearchParams(q);
    if (first) { const rest = new URLSearchParams(p); p.forEach((_, k) => p.delete(k)); p.set('embed', '1'); rest.forEach((v, k) => p.set(k, v)); }
    else p.set('embed', '1');
    return `?${p.toString()}`;
});
const notEmbedQuery = fc.oneof(otherQuery, fc.tuple(otherQuery, value).map(([q, v]) => { const p = new URLSearchParams(q); p.set('embed', v); return `?${p.toString()}`; }));

describe('P-EMBED-01 isEmbeddedPortal', () => {
    it('true for the app user agent, whatever the query', () => {
        fc.assert(fc.property(appUA, fc.oneof(otherQuery, embedQuery, notEmbedQuery), (ua, q) => {
            expect(isEmbeddedPortal(ua, q)).toBe(true);
        }), { seed: SEED, numRuns: RUNS });
    });
    it('true for embed=1 in any browser', () => {
        fc.assert(fc.property(plainUA, embedQuery, (ua, q) => {
            expect(isEmbeddedPortal(ua, q)).toBe(true);
        }), { seed: SEED, numRuns: RUNS });
    });
    it('false otherwise: a plain browser without embed=1', () => {
        fc.assert(fc.property(plainUA, notEmbedQuery, (ua, q) => {
            expect(isEmbeddedPortal(ua, q)).toBe(false);
        }), { seed: SEED, numRuns: RUNS });
    });
});
