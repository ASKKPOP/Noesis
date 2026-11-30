/**
 * D-V3-48 B × C end to end: genesis's border asks testgrid (in process, C's real routes and
 * confirmer, fetch routed by inject) about a foreign person's citizenship.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { makeHarness, sessionCookie, COOKIE_NAME, type Harness } from './helpers.js';
import { MemCivicStore, makeGrid, inProcessFetch } from './two-grids.js';
import { createForeignConfirmer } from '../../src/immigration/foreign.js';

const PERSON = 'did:noesis:human:traveller';
let h: Harness | undefined;
afterEach(async () => { await h?.app.close(); h = undefined; });

function world() {
    const store = new MemCivicStore();
    const testgrid = makeGrid('testgrid', store);
    const foreign = createForeignConfirmer({
        portalGrids: async () => [{ name: 'testgrid', baseUrl: 'http://testgrid.test' }],
        fetch: inProcessFetch({ 'http://testgrid.test': testgrid }),
        timeoutMs: 3000,
    });
    h = makeHarness({ mode: 'enforce', foreign });
    // genesis's Portal standing shows the person's testgrid citizenship
    h.standing.set(PERSON, { citizenOf: ['testgrid'] });
    return { store, h };
}
const admitPerson = async (hh: Harness) => hh.app.inject({
    method: 'POST', url: '/api/v1/immigration/admit', payload: { proof: { kind: 'portal_session' } },
    cookies: { [COOKIE_NAME]: await sessionCookie(PERSON) },
});
const events = (hh: Harness) => hh.audit.all().map((e) => e.eventType);

describe('admit against two in-process Grids (genesis + testgrid)', () => {
    it('a testgrid citizen person gets a visitor pass at genesis', async () => {
        const { store, h: hh } = world();
        store.join('testgrid', PERSON);
        const r = await admitPerson(hh);
        expect(r.statusCode).toBe(200);
        expect(r.json()).toEqual({ status: 'visitor', expires_at: expect.any(Number) });
        expect(events(hh)).toEqual(['immigration.foreign_confirmed', 'immigration.pass_issued']);
    });

    it('a testgrid-frozen person (testgrid says not in force) is refused, no pass', async () => {
        const { store, h: hh } = world();
        store.join('testgrid', PERSON);
        store.setFrozen('testgrid', PERSON, 1);
        const r = await admitPerson(hh);
        expect([r.statusCode, r.json()]).toEqual([403, { status: 'refused', reason: 'foreign_unconfirmed' }]);
        expect(events(hh)).toEqual(['immigration.foreign_refused', 'immigration.pass_refused']);
        expect(hh.audit.all()[0].payload).toMatchObject({ issuer_grid: 'testgrid', reason: 'not_citizen' });
        expect(hh.passStore.rows.size).toBe(0);
    });

    it('with no other Grid reachable (prod today) a foreign passport is foreign_unconfirmed, issuer_unreachable underneath', async () => {
        h = makeHarness({ mode: 'enforce' }); // default confirmer: NO_OTHER_GRID_CONFIRMER
        h.standing.set(PERSON, { citizenOf: ['testgrid'] });
        const r = await admitPerson(h);
        expect(r.json()).toEqual({ status: 'refused', reason: 'foreign_unconfirmed' });
        expect(h.audit.all()[0].payload).toMatchObject({ reason: 'issuer_unreachable' });
    });
});
