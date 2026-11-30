/**
 * D-V3-48 review fixes: a pass is never a Portal session or an operator identity, a pass never
 * renews itself, a Brain registration body is a proof once, the challenge store is bounded, and
 * the pass key must live in a file on a Grid with a database.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeHarness, sessionCookie, COOKIE_NAME, brainKey, nousAdmit, type Harness, type BrainKey } from './helpers.js';
import { ChallengeStore, MAX_PER_DID, MAX_OUTSTANDING, CHALLENGE_TTL_MS } from '../../src/immigration/challenge.js';
import { createImmigration } from '../../src/immigration/service.js';
import { loadOrCreateImmigrationKey } from '../../src/immigration/pass.js';
import { AuditChain } from '../../src/audit/chain.js';

const HUMAN = 'did:noesis:human:alice';
const NOUS = 'did:noesis:nous:wanderer';
let h: Harness | undefined;
afterEach(async () => { await h?.app.close(); h = undefined; });

async function personPass(hh: Harness): Promise<string> {
    hh.standing.set(HUMAN, {});
    const a = await hh.app.inject({ method: 'POST', url: '/api/v1/immigration/admit', payload: { proof: { kind: 'portal_session' } }, cookies: { [COOKIE_NAME]: await sessionCookie(HUMAN) } });
    return /noesis_pass=([^;]+)/.exec(String(a.headers['set-cookie']))![1];
}

describe('a pass is never a Portal session (review 1)', () => {
    it('a pass alone cannot reach a portal_session_required or operator route (no Brain bound as operator)', async () => {
        h = makeHarness({ mode: 'enforce' });
        const pass = await personPass(h);
        for (const [method, url] of [['POST', '/api/v1/operator/me/brains'], ['GET', '/api/v1/operator/me/nous'], ['GET', '/portal/api/v1/notifications'], ['POST', '/api/v1/portal/account/link']] as const) {
            const r = await h.app.inject({ method, url, cookies: { noesis_pass: pass }, payload: { brain_did: 'did:noesis:nous:unclaimed' } });
            expect([url, r.statusCode, r.json().error]).toEqual([url, 401, 'portal_session_required']);
        }
    });

    it('a signed-out person keeps no session: the pass still opens the inside, but not their account', async () => {
        h = makeHarness({ mode: 'enforce' });
        const pass = await personPass(h);
        // signed out = only the pass cookie left
        expect((await h.app.inject({ method: 'GET', url: '/api/v1/grid/regions', cookies: { noesis_pass: pass } })).statusCode).toBe(200);
        expect((await h.app.inject({ method: 'GET', url: '/api/v1/operator/me/quota', cookies: { noesis_pass: pass } })).statusCode).toBe(401);
    });

    it('a Nous admitted by challenge gets no token to put in a cookie', async () => {
        h = makeHarness({ mode: 'enforce' });
        const k = brainKey();
        h.brains.add(NOUS, k);
        h.standing.set(NOUS, {});
        const { res } = await nousAdmit(h, NOUS, k);
        expect(res.statusCode).toBe(200);
        expect(Object.keys(res.json()).sort()).toEqual(['expires_at', 'status']);
        expect(String(res.headers['set-cookie'] ?? '')).not.toContain('noesis_pass');
    });

    it('a session + its own pass is still the session for handlers (operatorDid kept) and a visitor at the gate', async () => {
        h = makeHarness({ mode: 'enforce' });
        const pass = await personPass(h);
        const both = { [COOKIE_NAME]: await sessionCookie(HUMAN), noesis_pass: pass };
        expect((await h.app.inject({ method: 'GET', url: '/api/v1/grid/regions', cookies: both })).statusCode).toBe(200);
        const r = await h.app.inject({ method: 'GET', url: '/api/v1/operator/me/quota', cookies: both });
        expect(r.json()?.error).not.toBe('portal_session_required');
    });
});

describe('a pass never renews itself (review 2)', () => {
    it('admit with portal_session proof and only a pass cookie → 401; a real session can renew', async () => {
        h = makeHarness({ mode: 'enforce' });
        const pass = await personPass(h);
        const self = await h.app.inject({ method: 'POST', url: '/api/v1/immigration/admit', payload: { proof: { kind: 'portal_session' } }, cookies: { noesis_pass: pass } });
        expect(self.statusCode).toBe(401);
        expect(h.passStore.rows.size).toBe(1);
        const renew = await h.app.inject({ method: 'POST', url: '/api/v1/immigration/admit', payload: { proof: { kind: 'portal_session' } }, cookies: { [COOKIE_NAME]: await sessionCookie(HUMAN), noesis_pass: pass } });
        expect(renew.statusCode).toBe(200);
    });
});

describe('Brain registration is a proof once (review 5)', () => {
    const civicStore = { get: async () => null, getByExistenceDid: async () => null };
    function body(k: BrainKey, issuedAt: number, expiresAt: number) {
        const b = { brain_did: NOUS, civic_did: 'did:civic:noesis:elsewhere-1', public_key_jwk: k.jwk, issued_at: issuedAt, expires_at: expiresAt };
        return { ...b, signature: k.sign(Buffer.from(JSON.stringify(b), 'utf8')) };
    }
    it('stale or expired bodies are refused; the same body twice makes one pass', async () => {
        h = makeHarness({ services: { civicDidStore: civicStore as never } });
        const k = brainKey();
        h.brains.add(NOUS, k);
        h.standing.set(NOUS, {});
        const nowS = Math.floor(h.immigration.now() / 1000);
        const send = (p: unknown) => h!.app.inject({ method: 'POST', url: '/api/v1/brain/token/register', payload: p as object });
        expect((await send(body(k, nowS - 301, nowS + 3600))).json().error).toBe('stale_registration');
        expect((await send(body(k, nowS + 301, nowS + 3600))).json().error).toBe('stale_registration');
        expect((await send(body(k, nowS, nowS))).json().error).toBe('stale_registration');
        const good = body(k, nowS, nowS + 3600);
        expect((await send(good)).statusCode).toBe(200);
        const again = await send(good);
        expect([again.statusCode, again.json().error]).toEqual([401, 'registration_replayed']);
        expect(h.passStore.rows.size).toBe(1);
        expect(h.audit.all().filter((e) => e.eventType === 'immigration.pass_issued').length).toBe(1);
    });
});

describe('the challenge store is bounded and never evicts a live nonce (review 6)', () => {
    it(`at most ${MAX_PER_DID} live per DID and ${MAX_OUTSTANDING} in all; expired ones are cleared first`, () => {
        let now = 0;
        const c = new ChallengeStore(() => now);
        const first = c.issue('did:noesis:nous:a')!;
        for (let i = 1; i < MAX_PER_DID; i++) expect(c.issue('did:noesis:nous:a')).not.toBeNull();
        expect(c.issue('did:noesis:nous:a')).toBeNull();
        for (let i = 0; c.size < MAX_OUTSTANDING; i++) expect(c.issue(`did:noesis:nous:f${i}`)).not.toBeNull();
        expect(c.issue('did:noesis:nous:late')).toBeNull();
        expect(c.consume('did:noesis:nous:a', first.nonce)).toBe(true); // the flood evicted nothing
        now += CHALLENGE_TTL_MS;
        expect(c.issue('did:noesis:nous:late')).not.toBeNull();
        expect(c.size).toBe(1);
    });
    it('the route answers 429 when the DID is at its cap', async () => {
        h = makeHarness();
        const ask = () => h!.app.inject({ method: 'POST', url: '/api/v1/immigration/challenge', payload: { existence_did: NOUS } });
        for (let i = 0; i < MAX_PER_DID; i++) expect((await ask()).statusCode).toBe(200);
        expect((await ask()).statusCode).toBe(429);
    });
});

describe('the pass key (review 3)', () => {
    const base = { gridName: 'Genesis', audit: new AuditChain(), tick: () => 0 };
    it('a Grid with a database refuses to start without GRID_IMMIGRATION_KEY_PATH', () => {
        const saved = process.env.GRID_IMMIGRATION_KEY_PATH;
        delete process.env.GRID_IMMIGRATION_KEY_PATH;
        try {
            expect(() => createImmigration({ ...base, pool: {} as never, requireKeyPath: true })).toThrow(/GRID_IMMIGRATION_KEY_PATH is required/);
        } finally {
            if (saved !== undefined) process.env.GRID_IMMIGRATION_KEY_PATH = saved;
        }
    });
    it('a broken key file fails ready() visibly, naming the path and never the contents', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'imm-bad-'));
        const path = join(dir, 'k.json');
        writeFileSync(path, '{"d":"SECRET-MATERIAL", not json');
        const imm = createImmigration({ ...base, keyPath: path, requireKeyPath: true, pool: {} as never });
        const err = await imm.ready().then(() => null, (e: Error) => e);
        expect(err?.message).toContain(path);
        expect(err?.message).not.toContain('SECRET');
    });
    it('two processes creating the key at once end with the same key (EEXIST re-reads)', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'imm-race-'));
        const path = join(dir, 'k.json');
        const [a, b] = await Promise.all([loadOrCreateImmigrationKey(path), loadOrCreateImmigrationKey(path)]);
        const { exportJWK } = await import('jose');
        expect((await exportJWK(a.publicKey)).x).toBe((await exportJWK(b.publicKey)).x);
    });
});
