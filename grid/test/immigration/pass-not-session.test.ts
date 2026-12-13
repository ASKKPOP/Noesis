/**
 * D-V3-48 review fixes: a pass is never a Portal session or an operator identity, a pass never
 * renews itself, a Brain registration body is a proof once, the challenge store is bounded, and
 * (since D-PQC-05) a pass needs no key at all.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { makeHarness, sessionCookie, COOKIE_NAME, brainKey, nousAdmit, type Harness, type BrainKey } from './helpers.js';
import { ChallengeStore, MAX_PER_DID, MAX_OUTSTANDING, CHALLENGE_TTL_MS } from '../../src/immigration/challenge.js';
import { createImmigration } from '../../src/immigration/service.js';
import { InMemoryPassStore } from '../../src/immigration/pass-store.js';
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

describe('the challenge store is bounded and FIFO-evicts per DID to prevent lockout (P-IMM-CHAL-01..02)', () => {
    it(`at most ${MAX_PER_DID} live per DID (FIFO eviction) and ${MAX_OUTSTANDING} in all; expired ones are cleared first`, () => {
        let now = 0;
        const c = new ChallengeStore(() => now);
        const issued: string[] = [];
        for (let i = 0; i < MAX_PER_DID; i++) {
            const r = c.issue('did:noesis:nous:a');
            expect(r).not.toBeNull();
            issued.push(r!.nonce);
        }
        // Issuing a (MAX_PER_DID + 1)-th nonce for the same DID FIFO-evicts the oldest and succeeds (no lockout).
        const fresh = c.issue('did:noesis:nous:a');
        expect(fresh).not.toBeNull();
        expect(c.size).toBe(MAX_PER_DID);
        expect(c.consume('did:noesis:nous:a', issued[0]!)).toBe(false); // oldest evicted
        expect(c.consume('did:noesis:nous:a', fresh!.nonce)).toBe(true); // newest consumable

        // Fill remaining capacity up to MAX_OUTSTANDING with other DIDs.
        for (let i = 0; c.size < MAX_OUTSTANDING; i++) expect(c.issue(`did:noesis:nous:f${i}`)).not.toBeNull();
        // A brand-new DID is refused when the global cap is full.
        expect(c.issue('did:noesis:nous:late')).toBeNull();
        // Existing live nonces for 'a' (issued[1..4]) are still intact; flood evicted nothing from 'a'.
        expect(c.consume('did:noesis:nous:a', issued[1]!)).toBe(true);
        now += CHALLENGE_TTL_MS;
        expect(c.issue('did:noesis:nous:late')).not.toBeNull();
        expect(c.size).toBe(1);
    });
    it('the route rejects unregistered/revoked/human DIDs and FIFO-evicts at per-DID cap instead of locking out', async () => {
        h = makeHarness();
        // Human DID rejected with 400.
        const humanRes = await h.app.inject({ method: 'POST', url: '/api/v1/immigration/challenge', payload: { existence_did: HUMAN } });
        expect(humanRes.statusCode).toBe(400);
        // Unregistered Nous DID rejected with 403 unknown_did and allocates zero slots.
        const unregRes = await h.app.inject({ method: 'POST', url: '/api/v1/immigration/challenge', payload: { existence_did: NOUS } });
        expect(unregRes.statusCode).toBe(403);
        expect(unregRes.json().error).toBe('unknown_did');
        expect(h.immigration.challenges.size).toBe(0);

        // Revoked Nous DID rejected with 403 unknown_did and allocates zero slots.
        const revDid = 'did:noesis:nous:revoked-one';
        h.brains.add(revDid, brainKey(), true);
        const revRes = await h.app.inject({ method: 'POST', url: '/api/v1/immigration/challenge', payload: { existence_did: revDid } });
        expect(revRes.statusCode).toBe(403);
        expect(revRes.json().error).toBe('unknown_did');
        expect(h.immigration.challenges.size).toBe(0);

        // Active registered Nous DID can issue > MAX_PER_DID challenges via FIFO eviction (zero lockout).
        h.brains.add(NOUS, brainKey());
        const ask = () => h!.app.inject({ method: 'POST', url: '/api/v1/immigration/challenge', payload: { existence_did: NOUS } });
        const nonces: string[] = [];
        for (let i = 0; i < MAX_PER_DID + 2; i++) {
            const r = await ask();
            expect(r.statusCode).toBe(200);
            nonces.push(r.json().nonce as string);
        }
        expect(h.immigration.challenges.size).toBe(MAX_PER_DID);
        expect(h.immigration.challenges.consume(NOUS, nonces[0]!)).toBe(false);
        expect(h.immigration.challenges.consume(NOUS, nonces[1]!)).toBe(false);
        expect(h.immigration.challenges.consume(NOUS, nonces[nonces.length - 1]!)).toBe(true);
    });
});

describe('passes need no key (review 3; D-PQC-05)', () => {
    const base = { gridName: 'Genesis', audit: new AuditChain(), tick: () => 0 };
    it('a Grid with a database builds its border without GRID_IMMIGRATION_KEY_PATH', () => {
        const saved = process.env.GRID_IMMIGRATION_KEY_PATH;
        delete process.env.GRID_IMMIGRATION_KEY_PATH;
        try {
            expect(() => createImmigration({ ...base, pool: {} as never })).not.toThrow();
        } finally {
            if (saved !== undefined) process.env.GRID_IMMIGRATION_KEY_PATH = saved;
        }
    });
    it('a pass issued by one border verifies at another over the same store (a restart ends no pass)', async () => {
        const passStore = new InMemoryPassStore();
        const standing = { standing: async () => { throw new Error('unused'); } };
        const one = createImmigration({ ...base, passStore, standing });
        const { token } = await one.passes.issuePass(HUMAN, 'genesis');
        const two = createImmigration({ ...base, passStore, standing });
        expect(await two.passes.verifyPass(token)).toMatchObject({ did: HUMAN });
    });
});
