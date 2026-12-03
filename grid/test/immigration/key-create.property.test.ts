/**
 * P-IMMKEY-01: Grid processes that load or create the immigration key at the same time all end with ONE key,
 * and every reader sees either no file or a complete key — never an empty or half-written one (the race that
 * made `pass-not-session` flaky: `writeFile(…, 'wx')` creates the file before writing its bytes).
 * P-IMMKEY-02: a writer that crashed mid-write leaves no key file behind (only its own temp file), so the next
 * boot creates a key instead of failing on a truncated one; an existing key is never replaced.
 *
 * Generated inputs (fast-check): how many loaders race (2–8), whether a key already exists, and stray temp files
 * from crashed writers. 1,000 cases by default; IMMKEY_SEED repeats a run, IMMKEY_RUNS sets the count.
 * Model: verification/tla/ImmigrationKey.tla.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportJWK } from 'jose';
import { generateImmigrationKey, loadOrCreateImmigrationKey } from '../../src/immigration/pass.js';

const SEED = Number(process.env.IMMKEY_SEED ?? Date.now() % 2 ** 31);
const RUNS = Number(process.env.IMMKEY_RUNS ?? 1000);
console.log(`[P-IMMKEY] seed=${SEED} runs=${RUNS}`);

const x = async (k: { publicKey: Parameters<typeof exportJWK>[0] }): Promise<string | undefined> => (await exportJWK(k.publicKey)).x;

describe('P-IMMKEY-01 one key, never a partial read', () => {
    it('any number of racing loaders all get the same key, and the file holds exactly it (0600)', async () => {
        await fc.assert(
            fc.asyncProperty(fc.integer({ min: 2, max: 8 }), fc.boolean(), fc.integer({ min: 0, max: 3 }), async (n, existing, strays) => {
                const dir = mkdtempSync(join(tmpdir(), 'imm-key-'));
                const path = join(dir, 'k.json');
                let before: string | undefined;
                if (existing) {
                    const k = await generateImmigrationKey();
                    writeFileSync(path, JSON.stringify(await exportJWK(k.privateKey)), { mode: 0o600 });
                    before = await x(k);
                }
                // P-IMMKEY-02: what crashed writers leave behind (a temp file, never the key file)
                for (let i = 0; i < strays; i++) writeFileSync(join(dir, `.k.json.crashed${i}.tmp`), '{"kty":"OKP","crv":"Ed2');
                const keys = await Promise.all(Array.from({ length: n }, () => loadOrCreateImmigrationKey(path)));
                const xs = await Promise.all(keys.map(x));
                expect(new Set(xs).size).toBe(1);
                if (before !== undefined) expect(xs[0]).toBe(before); // an existing key is never replaced
                const jwk = JSON.parse(readFileSync(path, 'utf8')) as { x?: string; d?: string };
                expect(jwk.x).toBe(xs[0]);
                expect(typeof jwk.d).toBe('string');
                expect(statSync(path).mode & 0o777).toBe(0o600);
                // the winners' temp files are gone; only the crashed writers' remain
                expect(readdirSync(dir).filter((f) => f.endsWith('.tmp')).length).toBe(strays);
            }),
            { seed: SEED, numRuns: RUNS },
        );
    }, 120_000);
});
