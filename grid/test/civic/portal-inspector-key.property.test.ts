/**
 * P-DEBTWORK-11 — the Portal holds the inspector key (operator 2026-12-01, "Portal holds the key"):
 * it is made once, in a file only the server can read (0600), reused on every boot, never replaced,
 * and an unreadable file is reported without its contents. Only a tier-5 Portal administrator can
 * have the Portal sign a verdict (route tests in test/api/procurement-build-jobs.test.ts).
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { mkdtemp, stat, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verify } from 'node:crypto';
import { loadOrCreatePortalInspector, PortalInspectorKeyError } from '../../src/civic/portal-inspector-key.js';

const SEED = Number(process.env.FC_SEED ?? Date.now() % 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 200);

describe('P-DEBTWORK-11 the Portal inspector key', () => {
    it('made once, 0600, the same key on every load, never replaced', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'pik-'));
        const path = join(dir, 'sub', 'portal-inspector-key.pem');
        const a = await loadOrCreatePortalInspector(path);
        expect((await stat(path)).mode & 0o777).toBe(0o600);
        const before = await readFile(path, 'utf8');
        const b = await loadOrCreatePortalInspector(path);
        expect(b.publicKeyB64).toBe(a.publicKeyB64);
        expect(await readFile(path, 'utf8')).toBe(before);
    });

    it(`any text it signs verifies with its public key, and only that text (seed ${SEED})`, async () => {
        const k = await loadOrCreatePortalInspector(join(await mkdtemp(join(tmpdir(), 'pik-')), 'k.pem'));
        console.log(`[P-DEBTWORK-11] seed=${SEED} runs=${RUNS}`);
        fc.assert(fc.property(fc.string(), fc.string(), (t, u) => {
            const sig = Buffer.from(k.sign(t), 'base64');
            expect(verify(null, Buffer.from(t), k.publicKey, sig)).toBe(true);
            if (u !== t) expect(verify(null, Buffer.from(u), k.publicKey, sig)).toBe(false);
        }), { seed: SEED, numRuns: RUNS });
    });

    it('a broken key file is refused, and the error never quotes it', async () => {
        const path = join(await mkdtemp(join(tmpdir(), 'pik-')), 'k.pem');
        await writeFile(path, 'SECRET-LOOKING-NOT-A-KEY', { mode: 0o600 });
        const err = await loadOrCreatePortalInspector(path).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(PortalInspectorKeyError);
        expect(String((err as Error).message)).not.toContain('SECRET');
    });
});
