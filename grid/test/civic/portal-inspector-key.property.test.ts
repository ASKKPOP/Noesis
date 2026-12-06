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
import { loadOrCreatePortalInspector, PortalInspectorKeyError, pqKeyPath } from '../../src/civic/portal-inspector-key.js';

const SEED = Number(process.env.FC_SEED ?? Date.now() % 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 200);

describe('P-DEBTWORK-11 the Portal inspector key', () => {
    it('made once, 0600, the same key on every load, never replaced', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'pik-'));
        const path = join(dir, 'sub', 'portal-inspector-key.pem');
        const a = await loadOrCreatePortalInspector(path);
        expect((await stat(path)).mode & 0o777).toBe(0o600);
        expect((await stat(pqKeyPath(path))).mode & 0o777).toBe(0o600);
        const before = await readFile(path, 'utf8');
        const beforePq = await readFile(pqKeyPath(path), 'utf8');
        const b = await loadOrCreatePortalInspector(path);
        expect(b.publicKeyB64).toBe(a.publicKeyB64);
        expect(b.publicKeyPqB64).toBe(a.publicKeyPqB64);
        expect(await readFile(path, 'utf8')).toBe(before);
        expect(await readFile(pqKeyPath(path), 'utf8')).toBe(beforePq);
    });

    it(`any text it signs verifies with both public keys, and only that text (seed ${SEED})`, async () => {
        const k = await loadOrCreatePortalInspector(join(await mkdtemp(join(tmpdir(), 'pik-')), 'k.pem'));
        console.log(`[P-DEBTWORK-11] seed=${SEED} runs=${RUNS}`);
        fc.assert(fc.property(fc.string(), fc.string(), (t, u) => {
            const { signature, signaturePq } = k.sign(t);
            const sig = Buffer.from(signature, 'base64');
            const sigPq = Buffer.from(signaturePq, 'base64');
            expect(verify(null, Buffer.from(t), k.keys.classical, sig)).toBe(true);
            expect(verify(null, Buffer.from(t), k.keys.pq, sigPq)).toBe(true);
            if (u !== t) {
                expect(verify(null, Buffer.from(u), k.keys.classical, sig)).toBe(false);
                expect(verify(null, Buffer.from(u), k.keys.pq, sigPq)).toBe(false);
            }
        }), { seed: SEED, numRuns: RUNS });
    });

    it('a broken post-quantum key file is refused too, and a key of the wrong kind in either file', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'pik-'));
        const path = join(dir, 'k.pem');
        await loadOrCreatePortalInspector(path);
        await writeFile(pqKeyPath(path), 'SECRET-LOOKING-NOT-A-KEY', { mode: 0o600, flag: 'w' });
        const err = await loadOrCreatePortalInspector(path).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(PortalInspectorKeyError);
        expect(String((err as Error).message)).not.toContain('SECRET');
        // the two files swapped: each holds a key of the other suite
        const dir2 = await mkdtemp(join(tmpdir(), 'pik-'));
        const p2 = join(dir2, 'k.pem');
        await loadOrCreatePortalInspector(p2);
        const [c, q] = [await readFile(p2, 'utf8'), await readFile(pqKeyPath(p2), 'utf8')];
        await writeFile(p2, q, { flag: 'w' });
        await writeFile(pqKeyPath(p2), c, { flag: 'w' });
        expect(await loadOrCreatePortalInspector(p2).catch((e: unknown) => e)).toBeInstanceOf(PortalInspectorKeyError);
    });

    it('a broken key file is refused, and the error never quotes it', async () => {
        const path = join(await mkdtemp(join(tmpdir(), 'pik-')), 'k.pem');
        await writeFile(path, 'SECRET-LOOKING-NOT-A-KEY', { mode: 0o600 });
        const err = await loadOrCreatePortalInspector(path).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(PortalInspectorKeyError);
        expect(String((err as Error).message)).not.toContain('SECRET');
    });
});
