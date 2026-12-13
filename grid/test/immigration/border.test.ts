/**
 * D-V3-48 Task B2 — the border: admit's decision order, its routes, and Review Focus 2, 3, 4.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { admit, admitVerified, decideAdmission } from '../../src/immigration/border.js';
import type { BorderDeps, ForeignConfirmer } from '../../src/immigration/border-deps.js';
import { AuditChain } from '../../src/audit/chain.js';
import type { PassportStanding } from '../../src/portal-identity/types.js';
import { makeHarness, nousAdmit, brainKey, sessionCookie, COOKIE_NAME, type Harness } from './helpers.js';

const NOUS = 'did:noesis:nous:visitor-1';
const HUMAN = 'did:noesis:human:alice';

function deps(over: Partial<BorderDeps> & { st?: Partial<PassportStanding> | 'throw' } = {}): BorderDeps & { issued: string[]; audit: AuditChain } {
    const issued: string[] = [];
    const audit = new AuditChain();
    const st = over.st;
    return {
        gridName: 'Genesis',
        isPrivate: () => false,
        async standing() {
            if (st === 'throw') throw new Error('down');
            return { exists: true, kind: 'human', citizenOf: [], frozenIn: [], exiledFrom: [], ...(st ?? {}) };
        },
        foreign: { async confirm(_d, g, k) { return { ok: true, grid: g, kind: k }; } },
        consumeNonce: () => true,
        verifyBrainSig: async () => true,
        async issuePass(d) { issued.push(d); return { token: 't', pid: '00000000-0000-4000-8000-000000000001', expiresAt: 1 }; },
        audit,
        tick: () => 1,
        ...over,
        issued,
    } as BorderDeps & { issued: string[]; audit: AuditChain };
}
const session = { existenceDid: HUMAN, proof: { kind: 'portal_session' as const, did: HUMAN } };
const types = (a: AuditChain) => a.all().map((e) => e.eventType);

describe('admit — decision order (unit)', () => {
    it('a first-time visitor (no citizenship anywhere) gets a pass; pass_issued is audited', async () => {
        const d = deps();
        expect(await admit(session, d)).toEqual({ status: 'visitor', token: 't', expiresAt: 1 });
        expect(d.issued).toEqual([HUMAN]);
        expect(types(d.audit)).toEqual(['immigration.pass_issued']);
        expect(d.audit.all()[0].payload).toMatchObject({ grid: 'genesis', kind: 'human', foreign_exile_grid: '' });
        expect(JSON.stringify(d.audit.all()[0].payload)).not.toContain(HUMAN);
    });

    it('a citizen of this Grid passes on its Civic-DID alone: no pass, no audit', async () => {
        const d = deps({ st: { citizenOf: ['Genesis'] } });
        expect(await admit(session, d)).toEqual({ status: 'citizen' });
        expect(d.issued).toEqual([]);
        expect(types(d.audit)).toEqual([]);
    });

    it('order: frozen before exiled before citizen; refusal audited as "sanctioned", never which', async () => {
        const d1 = deps({ st: { citizenOf: ['genesis'], frozenIn: ['genesis'], exiledFrom: [{ grid: 'genesis', kind: 'exile' }] } });
        expect(await admit(session, d1)).toEqual({ status: 'refused', reason: 'frozen' });
        expect(d1.audit.all()[0].payload).toMatchObject({ reason: 'sanctioned' });
        const d2 = deps({ st: { citizenOf: ['genesis'], exiledFrom: [{ grid: 'genesis', kind: 'exile' }] } });
        expect(await admit(session, d2)).toEqual({ status: 'refused', reason: 'exiled' });
        expect(d2.audit.all()[0].payload).toMatchObject({ reason: 'sanctioned' });
        expect(d1.issued.concat(d2.issued)).toEqual([]);
    });

    it("another Grid's exile admits, recorded in pass_issued.foreign_exile_grid", async () => {
        const d = deps({ st: { exiledFrom: [{ grid: 'testgrid', kind: 'exile' }, { grid: 'commerce', kind: 'exile' }] } });
        expect((await admit(session, d)).status).toBe('visitor');
        expect(d.audit.all()[0].payload).toMatchObject({ foreign_exile_grid: 'commerce,testgrid' });
    });

    it('unknown DID, bad proof, private Grid', async () => {
        expect(await admit(session, deps({ st: { exists: false, kind: null } }))).toEqual({ status: 'refused', reason: 'unknown_did' });
        expect(await admit({ existenceDid: HUMAN, proof: { kind: 'portal_session', did: 'did:noesis:human:bob' } }, deps()))
            .toEqual({ status: 'refused', reason: 'bad_proof' });
        expect(await admit(session, deps({ isPrivate: () => true }))).toEqual({ status: 'refused', reason: 'not_permitted' });
        // A private Grid still lets its own citizens in.
        expect(await admit(session, deps({ isPrivate: () => true, st: { citizenOf: ['genesis'] } }))).toEqual({ status: 'citizen' });
    });

    it('a foreign citizen: each citizenship confirmed (same Grid and kind) or not in force at home; unreachable / mismatch refuse', async () => {
        const asked: string[] = [];
        const ok: ForeignConfirmer = { async confirm(_d, g, k) { asked.push(g); return { ok: true, grid: g, kind: k }; } };
        const d = deps({ st: { citizenOf: ['testgrid', 'commerce'] }, foreign: ok });
        expect((await admit(session, d)).status).toBe('visitor');
        expect(asked).toEqual(['commerce', 'testgrid']);
        expect(types(d.audit)).toEqual(['immigration.foreign_confirmed', 'immigration.foreign_confirmed', 'immigration.pass_issued']);

        // Lead ruling: a citizenship not in force at its home Grid is ignored, and recorded.
        const nic = deps({ st: { citizenOf: ['testgrid'] }, foreign: { confirm: async () => ({ ok: false, reason: 'not_citizen' }) } });
        expect((await admit(session, nic)).status).toBe('visitor');
        expect(types(nic.audit)).toEqual(['immigration.pass_issued']);
        expect(nic.audit.all()[0].payload).toMatchObject({ home_citizenship_not_in_force: 'testgrid' });
        for (const r of [
            { ok: false as const, reason: 'issuer_unreachable' as const },
            { ok: false as const, reason: 'mismatch' as const },
            { ok: true as const, grid: 'other', kind: 'human' as const },
            { ok: true as const, grid: 'testgrid', kind: 'nous' as const },
        ]) {
            const dd = deps({ st: { citizenOf: ['testgrid'] }, foreign: { confirm: async () => r } });
            expect(await admit(session, dd)).toEqual({ status: 'refused', reason: 'foreign_unconfirmed' });
            expect(types(dd.audit)).toEqual(['immigration.foreign_refused', 'immigration.pass_refused']);
            expect(dd.issued).toEqual([]);
        }
        const thrower = deps({ st: { citizenOf: ['testgrid'] }, foreign: { confirm: async () => { throw new Error('x'); } } });
        expect(await admit(session, thrower)).toEqual({ status: 'refused', reason: 'foreign_unconfirmed' });
    });

    it('fail-closed: standing throws, isPrivate throws, issuePass throws → refused', async () => {
        expect(await admit(session, deps({ st: 'throw' }))).toEqual({ status: 'refused', reason: 'lookup_failed' });
        expect(await admit(session, deps({ isPrivate: () => { throw new Error('x'); } }))).toEqual({ status: 'refused', reason: 'lookup_failed' });
        expect(await admit(session, deps({ issuePass: async () => { throw new Error('x'); } }))).toEqual({ status: 'refused', reason: 'lookup_failed' });
        const odd = deps({ st: { citizenOf: ['Bad Grid!'] } });
        expect(await admit(session, odd)).toEqual({ status: 'refused', reason: 'lookup_failed' });
    });

    it('brain_sig: the nonce is consumed before the signature is checked', async () => {
        const order: string[] = [];
        const d = deps({
            consumeNonce: () => { order.push('nonce'); return false; },
            verifyBrainSig: async () => { order.push('sig'); return true; },
        });
        expect(await admit({ existenceDid: NOUS, proof: { kind: 'brain_sig', nonce: 'n', sig: 's' } }, d))
            .toEqual({ status: 'refused', reason: 'bad_proof' });
        expect(order).toEqual(['nonce']);
    });

    it('admitVerified skips only the proof step', async () => {
        expect((await admitVerified(NOUS, deps())).status).toBe('visitor');
        expect(decideAdmission({ gridName: 'genesis', proofOk: false, standing: null, isPrivate: false, foreign: 'none' }))
            .toEqual({ status: 'refused', reason: 'bad_proof' });
    });
});

describe('border routes', () => {
    let h: Harness | undefined;
    afterEach(async () => { await h?.app.close(); h = undefined; });

    it('a Nous passes by signed challenge and gets no token; a person gets an httpOnly cookie', async () => {
        h = makeHarness();
        const k = brainKey();
        h.brains.add(NOUS, k);
        h.standing.set(NOUS, {});
        const { res } = await nousAdmit(h, NOUS, k);
        expect(res.statusCode).toBe(200);
        // R-B2: a Nous gets no token; its pass is found by its DID
        expect(res.json()).toEqual({ status: 'visitor', expires_at: expect.any(Number) });
        expect(await h.immigration.passes.hasLivePass(NOUS)).toBe(true);

        h.standing.set(HUMAN, {});
        const p = await h.app.inject({ method: 'POST', url: '/api/v1/immigration/admit', payload: { proof: { kind: 'portal_session' } }, cookies: { [COOKIE_NAME]: await sessionCookie(HUMAN) } });
        expect(p.statusCode).toBe(200);
        expect(p.json()).toEqual({ status: 'visitor', expires_at: expect.any(Number) });
        const set = String(p.headers['set-cookie']);
        expect(set).toContain('noesis_pass=');
        expect(set).toContain('HttpOnly');
    });

    it('a person without a session cannot use the portal_session proof; a body DID is ignored', async () => {
        h = makeHarness();
        const r = await h.app.inject({ method: 'POST', url: '/api/v1/immigration/admit', payload: { existence_did: HUMAN, proof: { kind: 'portal_session', did: HUMAN } } });
        expect(r.statusCode).toBe(401);
    });

    // Review Focus 4
    it('RF4: a replayed signed challenge is refused (nonce used)', async () => {
        h = makeHarness();
        const k = brainKey();
        h.brains.add(NOUS, k);
        h.standing.set(NOUS, {});
        const first = await nousAdmit(h, NOUS, k);
        expect(first.res.statusCode).toBe(200);
        const replay = await nousAdmit(h, NOUS, k, { replay: { nonce: first.nonce, sig: first.sig } });
        expect(replay.res.statusCode).toBe(401);
        expect(replay.res.json()).toEqual({ status: 'refused', reason: 'bad_proof' });
    });

    it('RF4 (more): a wrong key, a nonce for another DID, and an expired nonce are refused', async () => {
        h = makeHarness();
        const k = brainKey();
        h.brains.add(NOUS, k);
        h.standing.set(NOUS, {});
        expect((await nousAdmit(h, NOUS, brainKey())).res.statusCode).toBe(401);
        const other = 'did:noesis:nous:other';
        h.brains.add(other, brainKey());
        const ch = await h.app.inject({ method: 'POST', url: '/api/v1/immigration/challenge', payload: { existence_did: other } });
        const nonce = ch.json().nonce as string;
        const { challengeMessage } = await import('../../src/immigration/challenge.js');
        const stolen = await nousAdmit(h, NOUS, k, { replay: { nonce, sig: k.sign(challengeMessage('genesis', NOUS, nonce)) } });
        expect(stolen.res.statusCode).toBe(401);
        const ch2 = await h.app.inject({ method: 'POST', url: '/api/v1/immigration/challenge', payload: { existence_did: NOUS } });
        h.advance(120_001);
        const n2 = ch2.json().nonce as string;
        expect((await nousAdmit(h, NOUS, k, { replay: { nonce: n2, sig: k.sign(challengeMessage('genesis', NOUS, n2)) } })).res.statusCode).toBe(401);
    });

    // Review Focus 2
    it('RF2: Portal standing throws or times out → refused, while every outside route still answers 200', async () => {
        for (const fail of ['throw', 'hang'] as const) {
            h = makeHarness();
            h.standing.fail = fail;
            const cookie = { [COOKIE_NAME]: await sessionCookie(HUMAN) };
            const r = await h.app.inject({ method: 'POST', url: '/api/v1/immigration/admit', payload: { proof: { kind: 'portal_session' } }, cookies: cookie });
            expect(r.statusCode).toBe(503);
            expect(r.json()).toEqual({ status: 'refused', reason: 'lookup_failed' });
            expect(h.passStore.rows.size).toBe(0);
            for (const url of ['/health', '/api/v1/grid/status', '/api/v1/grid/clock', '/api/v1/grid/profile', '/api/v1/scene/events', '/api/v1/immigration/info', '/api/v1/immigration/search?q=gen']) {
                const r = await h.app.inject({ method: 'GET', url, cookies: cookie });
                expect([url, r.statusCode]).toEqual([url, 200]);
            }
            // …and an inside route is refused: the signed-in person cannot be shown a citizen.
            const inside = await h.app.inject({ method: 'GET', url: '/api/v1/grid/regions', cookies: cookie });
            expect(inside.statusCode).toBe(503);
            expect(inside.json()).toMatchObject({ error: 'immigration_unavailable', border: '/api/v1/immigration/admit' });
            await h.app.close();
            h = undefined;
        }
    }, 20_000);

    // Review Focus 3
    it('RF3: a citizen whose Civic-DID is frozen is refused at the border with 409, not let in as a citizen', async () => {
        h = makeHarness();
        h.standing.set(HUMAN, { citizenOf: [], frozenIn: ['Genesis'] });
        const cookie = { [COOKIE_NAME]: await sessionCookie(HUMAN) };
        const r = await h.app.inject({ method: 'POST', url: '/api/v1/immigration/admit', payload: { proof: { kind: 'portal_session' } }, cookies: cookie });
        expect(r.statusCode).toBe(409);
        expect(r.json()).toEqual({ status: 'refused', reason: 'frozen' });
        expect(h.passStore.rows.size).toBe(0);
        // and the inside gate answers the same person 409, not as a citizen
        const inside = await h.app.inject({ method: 'GET', url: '/api/v1/grid/regions', cookies: cookie });
        expect(inside.statusCode).toBe(409);
        // pass/check (nginx) says no
        expect((await h.app.inject({ method: 'GET', url: '/api/v1/immigration/pass/check', cookies: cookie })).statusCode).toBe(401);
    });

    it('pass/check: 401 without, 204 with a pass, 204 for a citizen person', async () => {
        h = makeHarness();
        expect((await h.app.inject({ method: 'GET', url: '/api/v1/immigration/pass/check' })).statusCode).toBe(401);
        h.standing.set(HUMAN, {});
        const cookie = { [COOKIE_NAME]: await sessionCookie(HUMAN) };
        const a = await h.app.inject({ method: 'POST', url: '/api/v1/immigration/admit', payload: { proof: { kind: 'portal_session' } }, cookies: cookie });
        const pass = /noesis_pass=([^;]+)/.exec(String(a.headers['set-cookie']))![1];
        expect((await h.app.inject({ method: 'GET', url: '/api/v1/immigration/pass/check', cookies: { noesis_pass: pass } })).statusCode).toBe(204);
        const citizen = 'did:noesis:human:carol';
        h.standing.set(citizen, { citizenOf: ['Genesis'] });
        expect((await h.app.inject({ method: 'GET', url: '/api/v1/immigration/pass/check', cookies: { [COOKIE_NAME]: await sessionCookie(citizen) } })).statusCode).toBe(204);
    });

    it('challenge rejects a malformed or non-Nous DID', async () => {
        h = makeHarness();
        for (const d of ['', 'did:civic:noesis:x', 'did:noesis:sophia', HUMAN, 'x'.repeat(300)]) {
            expect((await h.app.inject({ method: 'POST', url: '/api/v1/immigration/challenge', payload: { existence_did: d } })).statusCode).toBe(400);
        }
    });
});
