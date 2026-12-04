/**
 * D-POL-02/03 — the officer law and the court routes, case by case.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import Fastify, { type FastifyInstance } from 'fastify';
import { AuditChain } from '../../src/audit/chain.js';
import { registerCourtRoutes } from '../../src/api/routes/court.js';
import { CourtService } from '../../src/court/court-service.js';
import { parsePoliceLaw, onPoliceLawEnacted } from '../../src/police/police-law.js';
import type { GridServices } from '../../src/api/server.js';
import type { DIDContext } from '../../src/api/preHandlers/types.js';
import { makePoliceDb, type PoliceDb } from '../helpers/police-db.js';

const N = 'abcdefgh'.split('').map((x) => `did:civic:noesis:${x}`);
const CHG = '55555550-5555-4555-8555-555555555555';
const LAW = '11111111-1111-4111-8111-111111111111';

function setup(citizens = N): { db: PoliceDb; court: CourtService; clock: { t: number }; app: (ctx: DIDContext | null) => FastifyInstance } {
    const db = makePoliceDb();
    for (const d of citizens) db.seedCitizen(d);
    const inv = '44444440-4444-4444-8444-444444444444', cmp = '22222220-2222-4222-8222-222222222222';
    db.complaints.set(cmp, { complaint_id: cmp, grid_name: 'genesis', complainant_civic_did: N[1], accused_civic_did: N[0], status: 'investigating' });
    db.seedInvestigation({ investigation_id: inv, source_type: 'complaint', source_ref: cmp });
    db.seedCharge({ charge_id: CHG, accused: N[0], sanction: 'freeze', status: 'filed', investigation_id: inv });
    const clock = { t: 100 };
    const court = new CourtService({ pool: db.pool, audit: new AuditChain(), gridName: 'genesis', nowTick: () => clock.t });
    const app = (ctx: DIDContext | null) => {
        const a = Fastify({ logger: false });
        a.addHook('onRequest', async (req) => { req.didContext = ctx ?? undefined; });
        registerCourtRoutes(a, { court } as unknown as GridServices);
        return a;
    };
    return { db, court, clock, app };
}
const jurorsOf = (db: PoliceDb, caseId: string) => [...db.jurors.values()].filter((j) => j.case_id === caseId).map((j) => String(j.juror_civic_did));

describe('D-POL-02 — officer acts in an enacted bill', () => {
    it('parses only the two officer acts with a Civic-DID', () => {
        expect(parsePoliceLaw(JSON.stringify({ action: 'appoint_police_officer', officer: N[2] }))).toEqual({ action: 'appoint_police_officer', officer: N[2] });
        expect(parsePoliceLaw(JSON.stringify({ action: 'remove_police_officer', officer: N[2] }))).toEqual({ action: 'remove_police_officer', officer: N[2] });
        for (const b of ['not json', '[]', 'null', JSON.stringify({ action: 'open_deck', deck: 2 }), JSON.stringify({ action: 'appoint_police_officer' }), JSON.stringify({ action: 'appoint_police_officer', officer: 'did:noesis:x' })]) {
            expect(parsePoliceLaw(b)).toBeNull();
        }
    });
    it('never throws and only acts on its own shape, for any body', () => {
        fc.assert(fc.property(fc.oneof(fc.string(), fc.json()), (body) => {
            const r = parsePoliceLaw(body);
            if (r) expect(['appoint_police_officer', 'remove_police_officer']).toContain(r.action);
        }), { numRuns: 2000 });
    });
    it('appoints only an eligible Nous, once; a person is never appointed', async () => {
        const made: string[] = [];
        const deps = {
            gridName: 'genesis',
            isCitizen: async (_g: string, d: string) => d === N[2] || d === 'did:civic:noesis:human:pat',
            appoint: async (p: { officerDid: string }) => (made.includes(p.officerDid) ? 'already_officer' as const : (made.push(p.officerDid), 'appointed' as const)),
            remove: async () => false,
        };
        expect(await onPoliceLawEnacted(JSON.stringify({ action: 'appoint_police_officer', officer: N[2] }), LAW, 1, deps)).toBe('appointed');
        expect(await onPoliceLawEnacted(JSON.stringify({ action: 'appoint_police_officer', officer: N[2] }), LAW, 2, deps)).toBe('already_officer');
        expect(await onPoliceLawEnacted(JSON.stringify({ action: 'appoint_police_officer', officer: N[3] }), LAW, 3, deps)).toBe('not_eligible');
        expect(await onPoliceLawEnacted(JSON.stringify({ action: 'appoint_police_officer', officer: 'did:civic:noesis:human:pat' }), LAW, 4, deps)).toBe('not_eligible');
        expect(made).toEqual([N[2]]);
    });
});

describe('D-POL-03 — the court routes', () => {
    it('401 without a Civic-DID; 404 for an unknown case', async () => {
        const { app } = setup();
        const a = app(null);
        expect((await a.inject({ method: 'GET', url: '/api/v1/court/duties' })).statusCode).toBe(401);
        await a.close();
        const b = app({ did: N[3], tier: 'civic_member' });
        expect((await b.inject({ method: 'GET', url: '/api/v1/court/99999999-9999-4999-8999-999999999999' })).statusCode).toBe(404);
        await b.close();
    });
    it('a juror sees the charge in its duties, votes once; a non-juror is refused; nothing names a juror before the verdict', async () => {
        const { db, court, app } = setup();
        const caseId = await court.openTrial(CHG);
        const js = jurorsOf(db, caseId);
        expect(js).toHaveLength(5);
        expect(js).not.toContain(N[0]);   // accused
        expect(js).not.toContain(N[1]);   // complainant
        const juror = app({ did: js[0], tier: 'civic_member' });
        const duties = (await juror.inject({ method: 'GET', url: '/api/v1/court/duties' })).json();
        expect(duties.count).toBe(1);
        expect(duties.duties[0].charge.accused_civic_did).toBe(N[0]);
        expect(JSON.stringify(duties)).not.toContain(js[1]);
        expect((await juror.inject({ method: 'POST', url: `/api/v1/court/${caseId}/vote`, payload: { vote: 'overturn' } })).statusCode).toBe(400);
        expect((await juror.inject({ method: 'POST', url: `/api/v1/court/${caseId}/vote`, payload: { vote: 'guilty' } })).statusCode).toBe(201);
        expect((await juror.inject({ method: 'POST', url: `/api/v1/court/${caseId}/vote`, payload: { vote: 'not_guilty' } })).statusCode).toBe(409);
        const view = (await juror.inject({ method: 'GET', url: `/api/v1/court/${caseId}` })).json();
        expect(view.stage).toBe('voting');
        expect(view.votes_cast).toBe(1);
        expect(view.jurors).toBeUndefined();
        expect(JSON.stringify(view)).not.toMatch(/did:civic/);
        await juror.close();
        const outsider = [...N].find((d) => !js.includes(d))!;
        const o = app({ did: outsider, tier: 'civic_member' });
        expect((await o.inject({ method: 'POST', url: `/api/v1/court/${caseId}/vote`, payload: { vote: 'guilty' } })).json().error).toBe('not_a_juror');
        await o.close();
    });
    it('the verdict publishes the jurors, their votes and the draw nonce; 2 of 3 guilty convicts', async () => {
        const { db, court, clock } = setup(N.slice(0, 5));   // accused + complainant + exactly 3 eligible
        const caseId = await court.openTrial(CHG);
        const js = jurorsOf(db, caseId);
        expect(js).toHaveLength(3);
        await court.vote(caseId, js[0], 'guilty');
        await court.vote(caseId, js[1], 'guilty');
        await court.vote(caseId, js[2], 'not_guilty');
        await court.sweep();
        expect(db.charges.get(CHG)?.status).toBe('convicted');
        const view = await court.view(caseId);
        expect(view?.outcome).toBe('convicted');
        expect(view?.jurors?.map((j) => j.juror_civic_did).sort()).toEqual(js.slice().sort());
        expect(view?.draw_nonce).toMatch(/^[0-9a-f]{64}$/);
        expect(clock.t).toBe(100);   // decided as soon as every juror voted
    });
    it('fewer than 3 eligible Nous: the charge waits for a jury, and is drawn once enough Nous are citizens', async () => {
        const { db, court } = setup(N.slice(0, 4));   // only 2 eligible
        const caseId = await court.openTrial(CHG);
        expect(db.cases.get(caseId)?.status).toBe('jury_pending');
        db.seedCitizen(N[5]);
        await court.sweep();
        expect(db.cases.get(caseId)?.status).toBe('voting');
        expect(jurorsOf(db, caseId)).toHaveLength(3);
    });
});
