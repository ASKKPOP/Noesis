/**
 * D-V3-48 Task B1 — the visitor pass (Ruling R-B2): issue, verify, revoke.
 * verifyPass is null for anything that is not a live pass of THIS Grid.
 */
import { describe, it, expect } from 'vitest';
import { mkdtempSync, statSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SignJWT, decodeJwt } from 'jose';
import { createPassService, generateImmigrationKey, loadOrCreateImmigrationKey, DEFAULT_PASS_TTL_MS } from '../../src/immigration/pass.js';
import { InMemoryPassStore, type PassStore } from '../../src/immigration/pass-store.js';

const DID = 'did:noesis:human:alice';
const T0 = 1_800_000_000_000;

function make(opts: { grid?: string; store?: PassStore; key?: Awaited<ReturnType<typeof generateImmigrationKey>> } = {}) {
    let now = T0;
    const store = opts.store ?? new InMemoryPassStore();
    const keyP = opts.key ? Promise.resolve(opts.key) : generateImmigrationKey();
    const svc = createPassService({ gridName: opts.grid ?? 'Genesis', store, key: keyP, now: () => now });
    return { svc, store, keyP, tick: (ms: number) => { now += ms; } };
}

describe('visitor pass (B1)', () => {
    it('issues a 24 h EdDSA pass bound to (DID, Grid) that verifies', async () => {
        const { svc } = make();
        const { token, pid, expiresAt } = await svc.issuePass(DID, 'genesis');
        expect(expiresAt - T0).toBe(DEFAULT_PASS_TTL_MS);
        const claims = decodeJwt(token);
        expect(claims).toMatchObject({ sub: DID, grid: 'genesis', pid });
        expect(claims.exp).toBe(Math.floor(expiresAt / 1000));
        expect(await svc.verifyPass(token)).toEqual({ did: DID, pid, basis: 'visitor' });
        expect(await svc.hasLivePass(DID)).toBe(true);
    });

    it('an expired pass is null', async () => {
        const { svc, tick } = make();
        const { token } = await svc.issuePass(DID, 'genesis');
        tick(DEFAULT_PASS_TTL_MS);
        expect(await svc.verifyPass(token)).toBeNull();
        expect(await svc.hasLivePass(DID)).toBe(false);
    });

    it('a revoked pass is null', async () => {
        const { svc } = make();
        const { token, pid } = await svc.issuePass(DID, 'genesis');
        await svc.revokePass(pid);
        expect(await svc.verifyPass(token)).toBeNull();
        expect(await svc.hasLivePass(DID)).toBe(false);
    });

    it("another Grid's token is null — another key, or the same key naming another Grid", async () => {
        const other = make({ grid: 'testgrid' });
        const { token } = await other.svc.issuePass(DID, 'testgrid');
        expect(await make().svc.verifyPass(token)).toBeNull();

        const key = await generateImmigrationKey();
        const store = new InMemoryPassStore();
        const sameKeyOtherGrid = make({ grid: 'testgrid', key, store });
        const here = make({ grid: 'genesis', key, store });
        const t2 = (await sameKeyOtherGrid.svc.issuePass(DID, 'testgrid')).token;
        expect(await here.svc.verifyPass(t2)).toBeNull();
    });

    it('a tampered token is null (payload, signature, alg none, wrong typ)', async () => {
        const { svc, keyP } = make();
        const { token, pid } = await svc.issuePass(DID, 'genesis');
        const [h, p, s] = token.split('.');
        const forged = JSON.parse(Buffer.from(p, 'base64url').toString());
        forged.sub = 'did:noesis:human:mallory';
        expect(await svc.verifyPass(`${h}.${Buffer.from(JSON.stringify(forged)).toString('base64url')}.${s}`)).toBeNull();
        const flip = (c: string) => (c === 'A' ? 'B' : 'A');
        expect(await svc.verifyPass(`${h}.${p}.${s.slice(0, 10)}${flip(s[10])}${s.slice(11)}`)).toBeNull();
        const none = Buffer.from(JSON.stringify({ alg: 'none', typ: 'noesis-pass' })).toString('base64url');
        expect(await svc.verifyPass(`${none}.${p}.`)).toBeNull();
        const { privateKey } = await keyP;
        const wrongTyp = await new SignJWT({ grid: 'genesis', pid }).setProtectedHeader({ alg: 'EdDSA' })
            .setSubject(DID).setExpirationTime(Math.floor((T0 + 1000) / 1000) + 60).sign(privateKey);
        expect(await svc.verifyPass(wrongTyp)).toBeNull();
        expect(await svc.verifyPass('')).toBeNull();
        expect(await svc.verifyPass('x'.repeat(5000))).toBeNull();
    });

    it('a validly signed pass with no stored row, or a row for another DID, is null', async () => {
        const store = new InMemoryPassStore();
        const { svc } = make({ store });
        const { token, pid } = await svc.issuePass(DID, 'genesis');
        store.rows.delete(pid);
        expect(await svc.verifyPass(token)).toBeNull();
        const b = await svc.issuePass(DID, 'genesis');
        store.rows.set(b.pid, { ...store.rows.get(b.pid)!, existenceDid: 'did:noesis:human:bob' });
        expect(await svc.verifyPass(b.token)).toBeNull();
    });

    it('fails closed: a store error makes verify null and hasLivePass throw', async () => {
        const broken: PassStore = {
            insert: async () => undefined,
            get: async () => { throw new Error('db down'); },
            liveFor: async () => { throw new Error('db down'); },
            revoke: async () => false,
            countVisitorsPresent: async () => { throw new Error('db down'); },
        };
        const { svc } = make({ store: broken });
        const { token } = await svc.issuePass(DID, 'genesis');
        expect(await svc.verifyPass(token)).toBeNull();
        await expect(svc.hasLivePass(DID)).rejects.toThrow('db down');
        await expect(svc.visitorsPresent()).rejects.toThrow('db down');
    });

    it('refuses to issue for a malformed DID or another Grid', async () => {
        const { svc } = make();
        await expect(svc.issuePass('did:civic:noesis:x', 'genesis')).rejects.toThrow('invalid_did');
        await expect(svc.issuePass(DID, 'testgrid')).rejects.toThrow('wrong_grid');
    });

    it('the immigration key is generated once (0600) and reloaded; passes survive a restart', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'imm-key-'));
        const path = join(dir, 'sub', 'immigration-key.json');
        const k1 = await loadOrCreateImmigrationKey(path);
        expect(statSync(path).mode & 0o777).toBe(0o600);
        expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({ kty: 'OKP', crv: 'Ed25519' });
        const k2 = await loadOrCreateImmigrationKey(path);
        const store = new InMemoryPassStore();
        const before = make({ key: k1, store });
        const { token } = await before.svc.issuePass(DID, 'genesis');
        const after = make({ key: k2, store });
        expect(await after.svc.verifyPass(token)).not.toBeNull();
    });
});

describe('revocation is audited (immigration.pass_revoked)', () => {
    it('revoking a live pass appends one pass_revoked with the DID hashed; a second revoke appends nothing', async () => {
        const { createImmigration } = await import('../../src/immigration/service.js');
        const { AuditChain } = await import('../../src/audit/chain.js');
        const audit = new AuditChain();
        const imm = createImmigration({ gridName: 'Genesis', audit, tick: () => 4, now: () => T0, passStore: new InMemoryPassStore(), standing: { standing: async () => { throw new Error('unused'); } } });
        const { pid } = await imm.passes.issuePass(DID, 'genesis');
        await imm.passes.revokePass(pid);
        await imm.passes.revokePass(pid);
        await imm.passes.revokePass('00000000-0000-4000-8000-000000000099');
        const entries = audit.all().filter((e) => e.eventType === 'immigration.pass_revoked');
        expect(entries.length).toBe(1);
        expect(entries[0].payload).toMatchObject({ grid: 'genesis', pass_id: pid, tick: 4 });
        expect(JSON.stringify(entries[0].payload)).not.toContain(DID);
    });
});
