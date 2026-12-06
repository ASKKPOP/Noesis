/**
 * D-V3-48 Task B1 — the visitor pass (Ruling R-B2): issue, verify, revoke. P-PASS-01..03 (D-PQC-05).
 * verifyPass is null for anything that is not a live pass of THIS Grid.
 */
import { describe, it, expect } from 'vitest';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { SignJWT } from 'jose';
import { createPassService, passTokenHash, DEFAULT_PASS_TTL_MS } from '../../src/immigration/pass.js';
import { InMemoryPassStore, type PassStore } from '../../src/immigration/pass-store.js';

const DID = 'did:noesis:human:alice';
const T0 = 1_800_000_000_000;
const TOKEN_RE = /^pp1_[0-9a-f-]{36}_[A-Za-z0-9_-]{43}$/;

function make(opts: { grid?: string; store?: PassStore } = {}) {
    let now = T0;
    const store = opts.store ?? new InMemoryPassStore();
    const svc = createPassService({ gridName: opts.grid ?? 'Genesis', store, now: () => now });
    return { svc, store, tick: (ms: number) => { now += ms; } };
}

describe('visitor pass (B1; an opaque id since D-PQC-05)', () => {
    it('issues a 24 h pass bound to (DID, Grid): an opaque token whose hash alone is stored, that verifies', async () => {
        const { svc, store } = make();
        const { token, pid, expiresAt } = await svc.issuePass(DID, 'genesis');
        expect(expiresAt - T0).toBe(DEFAULT_PASS_TTL_MS);
        expect(token).toMatch(TOKEN_RE);
        expect(token.startsWith(`pp1_${pid}_`)).toBe(true);
        const row = (store as InMemoryPassStore).rows.get(pid)!;
        expect(row.tokenHash).toBe(createHash('sha256').update(token).digest('hex'));
        expect(JSON.stringify(row)).not.toContain(token.slice(41));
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

    it("another Grid's pass is null — its own store, or the same store naming another Grid", async () => {
        const other = make({ grid: 'testgrid' });
        const { token } = await other.svc.issuePass(DID, 'testgrid');
        expect(await make().svc.verifyPass(token)).toBeNull();

        const store = new InMemoryPassStore();
        const otherGrid = make({ grid: 'testgrid', store });
        const here = make({ grid: 'genesis', store });
        const t2 = (await otherGrid.svc.issuePass(DID, 'testgrid')).token;
        expect(await here.svc.verifyPass(t2)).toBeNull();
    });

    it('a tampered, spliced, guessed or JWT-shaped token is null', async () => {
        const { svc } = make();
        const a = await svc.issuePass(DID, 'genesis');
        const b = await svc.issuePass('did:noesis:human:bob', 'genesis');
        const flip = (t: string, i: number) => t.slice(0, i) + (t[i] === 'A' ? 'B' : 'A') + t.slice(i + 1);
        expect(await svc.verifyPass(flip(a.token, a.token.length - 5))).toBeNull();          // secret changed
        expect(await svc.verifyPass(`pp1_${b.pid}_${a.token.slice(-43)}`)).toBeNull();      // a's secret on b's id
        expect(await svc.verifyPass(`pp1_${a.pid}_${'A'.repeat(43)}`)).toBeNull();           // guessed secret
        expect(await svc.verifyPass(`pp1_00000000-0000-4000-8000-000000000001_${a.token.slice(-43)}`)).toBeNull(); // unknown id
        const { privateKey } = generateKeyPairSync('ed25519');
        const jwt = await new SignJWT({ grid: 'genesis', pid: a.pid }).setProtectedHeader({ alg: 'EdDSA', typ: 'noesis-pass' })
            .setSubject(DID).setExpirationTime(Math.floor(T0 / 1000) + 60).sign(privateKey);
        expect(await svc.verifyPass(jwt)).toBeNull();                                        // an old-style pass
        expect(await svc.verifyPass('')).toBeNull();
        expect(await svc.verifyPass(a.token + 'x')).toBeNull();
        expect(await svc.verifyPass('x'.repeat(5000))).toBeNull();
        expect(await svc.verifyPass(a.token)).toEqual({ did: DID, pid: a.pid, basis: 'visitor' });
    });

    it('a pass with no stored row, a row with no hash (issued before D-PQC-05) or another hash is null', async () => {
        const store = new InMemoryPassStore();
        const { svc } = make({ store });
        const { token, pid } = await svc.issuePass(DID, 'genesis');
        store.rows.delete(pid);
        expect(await svc.verifyPass(token)).toBeNull();
        const b = await svc.issuePass(DID, 'genesis');
        store.rows.set(b.pid, { ...store.rows.get(b.pid)!, tokenHash: null });
        expect(await svc.verifyPass(b.token)).toBeNull();
        const c = await svc.issuePass(DID, 'genesis');
        store.rows.set(c.pid, { ...store.rows.get(c.pid)!, tokenHash: passTokenHash(b.token) });
        expect(await svc.verifyPass(c.token)).toBeNull();
    });

    it('the pass names the DID of its row, never one the token claims', async () => {
        const store = new InMemoryPassStore();
        const { svc } = make({ store });
        const { token, pid } = await svc.issuePass(DID, 'genesis');
        store.rows.set(pid, { ...store.rows.get(pid)!, existenceDid: 'did:noesis:human:bob' });
        expect(await svc.verifyPass(token)).toEqual({ did: 'did:noesis:human:bob', pid, basis: 'visitor' });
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

    it('passes survive a restart: a new service over the same store verifies them (no key to lose)', async () => {
        const store = new InMemoryPassStore();
        const { token } = await make({ store }).svc.issuePass(DID, 'genesis');
        expect(await make({ store }).svc.verifyPass(token)).not.toBeNull();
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
