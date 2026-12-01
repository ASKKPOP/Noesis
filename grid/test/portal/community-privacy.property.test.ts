/**
 * P-PRIV-01 (SECURITY 2026-12-01, D-SEC-12): the community directory and leaderboard never show anyone's
 * wallet address, whatever the database returns. Generated rows; FC_SEED printed.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { withoutWallet } from '../../src/api/portal/community.js';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 10_000);
console.log(`[community privacy] seed=${SEED} runs=${RUNS}`);

const addr = fc.stringMatching(/^0x[0-9a-f]{40}$/);
const row = fc.record({
    did: fc.string(), eth_address: fc.option(addr, { nil: null }), balance_wei: fc.bigInt({ min: 0n, max: 10n ** 24n }).map(String),
    created_at: fc.integer({ min: 0, max: 4_000_000_000_000 }).map((ms) => new Date(ms).toISOString()), nous_name: fc.option(fc.string(), { nil: null }),
}, { requiredKeys: ['did', 'balance_wei'] });

describe('P-PRIV-01: no wallet address leaves in a community row', () => {
    it('the address is gone (null), every other field is kept as it was', () => {
        fc.assert(fc.property(row, (r) => {
            const out = withoutWallet(r as Record<string, unknown>);
            expect(out['eth_address']).toBeNull();
            const a = (r as { eth_address?: string | null }).eth_address;
            if (a) expect(JSON.stringify(out)).not.toContain(a);
            for (const [k, v] of Object.entries(r)) if (k !== 'eth_address') expect(out[k]).toEqual(v);
        }), { seed: SEED, numRuns: RUNS });
    });
});
