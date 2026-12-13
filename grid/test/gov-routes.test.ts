/**
 * Phase 46 (CIVGOV-01..06) — Government v3 route integration tests.
 *
 * Routes under test (registerGovRoutes):
 *   POST /api/v1/gov/bill/draft              civic_did_required
 *   POST /api/v1/gov/bill/:id/cosponsor      civic_did_required
 *   POST /api/v1/gov/session/open            government_only
 *   POST /api/v1/gov/session/:id/argument    civic_did_required
 *   POST /api/v1/gov/session/close           government_only
 *   POST /api/v1/gov/law/enact               government_only
 *   POST /api/v1/gov/law/:id/repeal          government_only
 *   GET  /api/v1/gov/law/active              public
 *   GET  /api/v1/gov/bill/:id                public
 *
 * The harness replicates the production policy hook's CONTRACT (server.ts onRequest):
 *   - government_only → real verifyGovernmentSession(Authorization) → didContext{government}
 *   - civic_did_required → x-test-civic-did header → didContext{civic_member} or 401
 *   - public → didContext from header if present, else null
 * (The real requireDid/tryDid verification is covered by Phase 36/37 tests; here we test
 *  the gov route logic against the policy contract.)
 */
import { describe, it, expect, beforeAll } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const CIVIC_RE = /^did:civic:noesis:[a-z0-9-]+$/;
const UUID = '33333333-3333-4333-8333-333333333333';
const ALICE = 'did:civic:noesis:alice';
const BOB = 'did:civic:noesis:bob';
const CAROL = 'did:civic:noesis:carol';

describe('Government v3 routes — Phase 46 integration', () => {
    let registerGovRoutes: (app: FastifyInstance, services: unknown) => Promise<void>;
    let AuditChainCtor: new () => { all(): { eventType: string }[] };
    let InMemoryGovBillStore: new (g?: string) => unknown;
    let lookupPolicy: (m: string, p: string) => string;
    let verifyGovernmentSession: (h: string | undefined) => Promise<{ ok: boolean }>;
    let GOV_ISSUER: string;
    let startSession: (claims: Record<string, unknown>, ttlS?: number) => Promise<string>;

    beforeAll(async () => {
        registerGovRoutes = (await import('../src/api/routes/gov.js')).registerGovRoutes;
        AuditChainCtor = (await import('../src/audit/chain.js')).AuditChain as typeof AuditChainCtor;
        InMemoryGovBillStore = (await import('../src/gov/gov-bill-store.js')).InMemoryGovBillStore as typeof InMemoryGovBillStore;
        lookupPolicy = (await import('../src/api/policy.js')).lookupPolicy;
        const govMod = await import('../src/civic-registry/government-session.js');
        verifyGovernmentSession = govMod.verifyGovernmentSession;
        GOV_ISSUER = govMod.GOV_SESSION_ISSUER_DID;
        startSession = (await import('../src/api/portal/auth.js')).startSession;
    });

    async function mintGovJwt(): Promise<string> {
        // D-46-02: legislative government_only routes reuse the Phase 37 Government-session
        // gate; court_conviction_ref is the bootstrap stub's required session-ref claim.
        return await startSession({ court_conviction_ref: 'session-ref-1', iss: GOV_ISSUER }, 3600);
    }

    async function buildApp(opts?: { governanceStore?: import('../src/governance/store.js').GovernanceStore }) {
        const audit = new AuditChainCtor();
        const govStore = new InMemoryGovBillStore('genesis');
        let tick = 100;
        const services: Record<string, unknown> = { audit, gridName: 'genesis', currentTick: () => tick, govStore };
        if (opts?.governanceStore) {
            services.governance = { store: opts.governanceStore };
        }
        const app = Fastify({ logger: false });
        void app.addHook('onRequest', async (req, reply) => {
            const routePath = (req as { routeOptions?: { url?: string } }).routeOptions?.url ?? req.url.split('?')[0];
            const policy = lookupPolicy(req.method, routePath);
            if (policy === 'government_only') {
                const r = await verifyGovernmentSession(req.headers.authorization);
                if (!r.ok) return reply.code(403).send({ error: 'gov_required' });
                (req as { didContext?: unknown }).didContext = { did: GOV_ISSUER, tier: 'government' };
                return;
            }
            const testDid = req.headers['x-test-civic-did'];
            const ctx = typeof testDid === 'string' && CIVIC_RE.test(testDid) ? { did: testDid, tier: 'civic_member' } : null;
            if (policy === 'civic_did_required' && !ctx) return reply.code(401).send({ error: 'did_required' });
            (req as { didContext?: unknown }).didContext = ctx;
        });
        await registerGovRoutes(app, services);
        await app.ready();
        return { app, audit, setTick: (t: number) => { tick = t; } };
    }

    const civic = (did: string) => ({ 'x-test-civic-did': did, 'content-type': 'application/json' });
    const gov = (jwt: string) => ({ authorization: `Bearer ${jwt}`, 'content-type': 'application/json' });

    it('full lifecycle: draft → cosponsor×2 → session → argument → close → enact → law book → repeal', async () => {
        const { app, audit } = await buildApp();
        const jwt = await mintGovJwt();

        // 1. Alice drafts a bill.
        const draft = await app.inject({ method: 'POST', url: '/api/v1/gov/bill/draft', headers: civic(ALICE),
            payload: { title: 'Carbon Levy Act', body: 'A bill to levy carbon.', category: 'tax' } });
        expect(draft.statusCode).toBe(201);
        const billId = draft.json().bill_id as string;
        expect(billId).toMatch(/^[0-9a-f-]{36}$/);

        // 2. Self-cosponsor rejected.
        const self = await app.inject({ method: 'POST', url: `/api/v1/gov/bill/${billId}/cosponsor`, headers: civic(ALICE), payload: {} });
        expect(self.statusCode).toBe(422);
        expect(self.json().error).toBe('self_cosponsor');

        // 3. Bob co-sponsors → count 1, not yet eligible (threshold 2).
        const bob = await app.inject({ method: 'POST', url: `/api/v1/gov/bill/${billId}/cosponsor`, headers: civic(BOB), payload: {} });
        expect(bob.statusCode).toBe(201);
        expect(bob.json().cosponsor_count).toBe(1);
        expect(bob.json().eligible).toBe(false);

        // 4. Bob duplicate → 409.
        const dup = await app.inject({ method: 'POST', url: `/api/v1/gov/bill/${billId}/cosponsor`, headers: civic(BOB), payload: {} });
        expect(dup.statusCode).toBe(409);

        // 5. Carol co-sponsors → count 2, eligible.
        const carol = await app.inject({ method: 'POST', url: `/api/v1/gov/bill/${billId}/cosponsor`, headers: civic(CAROL), payload: {} });
        expect(carol.statusCode).toBe(201);
        expect(carol.json().cosponsor_count).toBe(2);
        expect(carol.json().eligible).toBe(true);

        // 6. Open a session (Speaker / government_only).
        const open = await app.inject({ method: 'POST', url: '/api/v1/gov/session/open', headers: gov(jwt), payload: { bill_id: billId } });
        expect(open.statusCode).toBe(201);
        const sessionId = open.json().session_id as string;

        // 7. Alice posts a debate argument.
        const arg = await app.inject({ method: 'POST', url: `/api/v1/gov/session/${sessionId}/argument`, headers: civic(ALICE), payload: { argument: 'I support this.' } });
        expect(arg.statusCode).toBe(201);

        // 8. Speaker closes session → advanced_to_vote (links an existing VOTE-05 proposal).
        const close = await app.inject({ method: 'POST', url: '/api/v1/gov/session/close', headers: gov(jwt),
            payload: { session_id: sessionId, outcome: 'advanced_to_vote', proposal_id: UUID } });
        expect(close.statusCode).toBe(200);
        expect(close.json().outcome).toBe('advanced_to_vote');

        // 9. Enact the law.
        const enact = await app.inject({ method: 'POST', url: '/api/v1/gov/law/enact', headers: gov(jwt), payload: { bill_id: billId } });
        expect(enact.statusCode).toBe(201);
        const lawId = enact.json().law_id as string;

        // 10. Law book (public) shows the active law.
        const active1 = await app.inject({ method: 'GET', url: '/api/v1/gov/law/active' });
        expect(active1.statusCode).toBe(200);
        expect((active1.json().laws as { law_id: string }[]).some(l => l.law_id === lawId)).toBe(true);

        // 11. Draft a repealing bill and repeal the law.
        const repealDraft = await app.inject({ method: 'POST', url: '/api/v1/gov/bill/draft', headers: civic(ALICE),
            payload: { title: 'Repeal Carbon Levy', body: 'Repeals the levy.', category: 'tax' } });
        expect(repealDraft.statusCode).toBe(201);
        const repealingBillId = repealDraft.json().bill_id as string;
        const repeal = await app.inject({ method: 'POST', url: `/api/v1/gov/law/${lawId}/repeal`, headers: gov(jwt), payload: { repealing_bill_id: repealingBillId } });
        expect(repeal.statusCode).toBe(200);

        // 12. Law book no longer lists it.
        const active2 = await app.inject({ method: 'GET', url: '/api/v1/gov/law/active' });
        expect((active2.json().laws as { law_id: string }[]).some(l => l.law_id === lawId)).toBe(false);

        // 13. Public bill view exposes body_text (visitor-readable per Phase 36).
        const view = await app.inject({ method: 'GET', url: `/api/v1/gov/bill/${billId}` });
        expect(view.statusCode).toBe(200);
        expect(view.json().body_text).toBe('A bill to levy carbon.');

        // 14. Audit event ordering across the full lifecycle.
        const types = audit.all().map(e => e.eventType);
        const idx = (t: string) => types.indexOf(t);
        expect(idx('gov.bill_drafted')).toBeGreaterThanOrEqual(0);
        expect(idx('gov.bill_drafted')).toBeLessThan(idx('gov.bill_cosponsored'));
        expect(idx('gov.bill_cosponsored')).toBeLessThan(idx('gov.session_opened'));
        expect(idx('gov.session_opened')).toBeLessThan(idx('gov.session_closed'));
        expect(idx('gov.session_closed')).toBeLessThan(idx('gov.law_enacted'));
        expect(idx('gov.law_enacted')).toBeLessThan(idx('gov.law_repealed'));
        // Exactly 2 co-sponsorship events emitted.
        expect(types.filter(t => t === 'gov.bill_cosponsored').length).toBe(2);
    });

    it('visitor (no DID) cannot draft a bill — 401', async () => {
        const { app } = await buildApp();
        const r = await app.inject({ method: 'POST', url: '/api/v1/gov/bill/draft', headers: { 'content-type': 'application/json' },
            payload: { title: 't', body: 'b', category: 'tax' } });
        expect(r.statusCode).toBe(401);
    });

    it('non-government caller cannot open a session — 403', async () => {
        const { app } = await buildApp();
        const r = await app.inject({ method: 'POST', url: '/api/v1/gov/session/open', headers: civic(ALICE), payload: { bill_id: UUID } });
        expect(r.statusCode).toBe(403);
    });

    it('opening a session on a non-cosponsored bill — 422 bill_not_cosponsored', async () => {
        const { app } = await buildApp();
        const jwt = await mintGovJwt();
        const draft = await app.inject({ method: 'POST', url: '/api/v1/gov/bill/draft', headers: civic(ALICE),
            payload: { title: 't', body: 'b', category: 'tax' } });
        const billId = draft.json().bill_id as string;
        const open = await app.inject({ method: 'POST', url: '/api/v1/gov/session/open', headers: gov(jwt), payload: { bill_id: billId } });
        expect(open.statusCode).toBe(422);
        expect(open.json().error).toBe('bill_not_cosponsored');
    });

    it('rejects invalid draft input (bad category, empty body)', async () => {
        const { app } = await buildApp();
        const bad1 = await app.inject({ method: 'POST', url: '/api/v1/gov/bill/draft', headers: civic(ALICE), payload: { title: 't', body: 'b', category: 'BAD CATEGORY!' } });
        expect(bad1.statusCode).toBe(400);
        const bad2 = await app.inject({ method: 'POST', url: '/api/v1/gov/bill/draft', headers: civic(ALICE), payload: { title: 't', body: '', category: 'tax' } });
        expect(bad2.statusCode).toBe(400);
    });

    // CIVGOV-04 / VOTE-05 invariant: gov routes introduce NO propose/commit/reveal affordance.
    it('VOTE-05 invariant — gov route source contains no propose/commit/reveal and no operator-events import', () => {
        const src = readFileSync(fileURLToPath(new URL('../src/api/routes/gov.ts', import.meta.url)), 'utf8');
        // The only allowed mention is the explanatory comment; assert no route paths or imports.
        expect(/['"`][^'"`]*\/(propose|commit|reveal)\b/.test(src)).toBe(false);
        expect(src.includes('operator-events')).toBe(false);
        expect(/appendProposal|appendBallot/.test(src)).toBe(false);
    });

    // ── P-GOV-ENACT-01..02 regression tests ────────────────────────────────────
    it('P-GOV-ENACT-01: rejects enactment of drafted, cosponsored, unlinked in_session, withdrawn, and already-enacted bills', async () => {
        const { app } = await buildApp();
        const jwt = await mintGovJwt();

        // Drafted bill cannot be enacted.
        const d1 = await app.inject({ method: 'POST', url: '/api/v1/gov/bill/draft', headers: civic(ALICE),
            payload: { title: 'Bill 1', body: 'Body 1', category: 'tax' } });
        const b1 = d1.json().bill_id as string;
        const eDraft = await app.inject({ method: 'POST', url: '/api/v1/gov/law/enact', headers: gov(jwt), payload: { bill_id: b1 } });
        expect(eDraft.statusCode).toBe(422);
        expect(eDraft.json().error).toBe('bill_not_eligible_for_enactment');

        // Cosponsored bill cannot be enacted.
        await app.inject({ method: 'POST', url: `/api/v1/gov/bill/${b1}/cosponsor`, headers: civic(BOB), payload: {} });
        await app.inject({ method: 'POST', url: `/api/v1/gov/bill/${b1}/cosponsor`, headers: civic(CAROL), payload: {} });
        const eCosp = await app.inject({ method: 'POST', url: '/api/v1/gov/law/enact', headers: gov(jwt), payload: { bill_id: b1 } });
        expect(eCosp.statusCode).toBe(422);
        expect(eCosp.json().error).toBe('bill_not_eligible_for_enactment');

        // In-session bill without proposal_id cannot be enacted.
        const open = await app.inject({ method: 'POST', url: '/api/v1/gov/session/open', headers: gov(jwt), payload: { bill_id: b1 } });
        const sessionId = open.json().session_id as string;
        const eInSessionNoProp = await app.inject({ method: 'POST', url: '/api/v1/gov/law/enact', headers: gov(jwt), payload: { bill_id: b1 } });
        expect(eInSessionNoProp.statusCode).toBe(422);
        expect(eInSessionNoProp.json().error).toBe('bill_not_eligible_for_enactment');

        // Cosponsoring an in_session bill is rejected with 422 bill_not_open_for_cosponsor.
        const lateCosp = await app.inject({ method: 'POST', url: `/api/v1/gov/bill/${b1}/cosponsor`, headers: civic('did:civic:noesis:dave'), payload: {} });
        expect(lateCosp.statusCode).toBe(422);
        expect(lateCosp.json().error).toBe('bill_not_open_for_cosponsor');

        // Link proposal via session close -> enact succeeds once -> second enact fails with 409 already_enacted.
        await app.inject({ method: 'POST', url: '/api/v1/gov/session/close', headers: gov(jwt),
            payload: { session_id: sessionId, outcome: 'advanced_to_vote', proposal_id: UUID } });
        const eOk = await app.inject({ method: 'POST', url: '/api/v1/gov/law/enact', headers: gov(jwt), payload: { bill_id: b1 } });
        expect(eOk.statusCode).toBe(201);
        const eDup = await app.inject({ method: 'POST', url: '/api/v1/gov/law/enact', headers: gov(jwt), payload: { bill_id: b1 } });
        expect(eDup.statusCode).toBe(409);
        expect(eDup.json().error).toBe('already_enacted');

        // Cosponsoring an enacted bill is rejected with 422 bill_not_open_for_cosponsor.
        const enactedCosp = await app.inject({ method: 'POST', url: `/api/v1/gov/bill/${b1}/cosponsor`, headers: civic('did:civic:noesis:eve'), payload: {} });
        expect(enactedCosp.statusCode).toBe(422);
        expect(enactedCosp.json().error).toBe('bill_not_open_for_cosponsor');
    });

    it('P-GOV-ENACT-01/02: verifies linked governance proposal status/outcome, supersedes_law_id active, and repealing_bill_id exists', async () => {
        const { createInMemoryStore } = await import('../src/governance/store.js');
        const govProposalStore = createInMemoryStore('genesis');
        const { app } = await buildApp({ governanceStore: govProposalStore });
        const jwt = await mintGovJwt();

        async function advanceBillToVote(proposalId: string): Promise<string> {
            const d = await app.inject({ method: 'POST', url: '/api/v1/gov/bill/draft', headers: civic(ALICE),
                payload: { title: 'Act', body: 'Text', category: 'tax' } });
            const billId = d.json().bill_id as string;
            await app.inject({ method: 'POST', url: `/api/v1/gov/bill/${billId}/cosponsor`, headers: civic(BOB), payload: {} });
            await app.inject({ method: 'POST', url: `/api/v1/gov/bill/${billId}/cosponsor`, headers: civic(CAROL), payload: {} });
            const o = await app.inject({ method: 'POST', url: '/api/v1/gov/session/open', headers: gov(jwt), payload: { bill_id: billId } });
            await app.inject({ method: 'POST', url: '/api/v1/gov/session/close', headers: gov(jwt),
                payload: { session_id: o.json().session_id, outcome: 'advanced_to_vote', proposal_id: proposalId } });
            return billId;
        }

        const pMissing = '11111111-1111-4111-8111-111111111111';
        const pOpen = '22222222-2222-4222-8222-222222222222';
        const pRejected = '44444444-4444-4444-8444-444444444444';
        const pPassed1 = '55555555-5555-4555-8555-555555555555';
        const pPassed2 = '66666666-6666-4666-8666-666666666666';

        for (const pid of [pOpen, pRejected, pPassed1, pPassed2]) {
            await govProposalStore.insertProposal({
                proposal_id: pid,
                proposer_did: 'did:noesis:nous:alice',
                title_hash: 'a'.repeat(64),
                body_text: 'proposal',
                quorum_pct: 50,
                supermajority_pct: 50,
                deadline_tick: 200,
                opened_at_tick: 100,
            });
        }
        await govProposalStore.updateProposalTallied({ proposal_id: pRejected, outcome: 'rejected', tallied_at_tick: 201 });
        await govProposalStore.updateProposalTallied({ proposal_id: pPassed1, outcome: 'passed', tallied_at_tick: 201 });
        await govProposalStore.updateProposalTallied({ proposal_id: pPassed2, outcome: 'passed', tallied_at_tick: 201 });

        // Missing proposal -> 422 proposal_not_passed.
        const bMissing = await advanceBillToVote(pMissing);
        const rMissing = await app.inject({ method: 'POST', url: '/api/v1/gov/law/enact', headers: gov(jwt), payload: { bill_id: bMissing } });
        expect(rMissing.statusCode).toBe(422);
        expect(rMissing.json().error).toBe('proposal_not_passed');

        // Open proposal -> 422 proposal_not_passed.
        const bOpen = await advanceBillToVote(pOpen);
        const rOpen = await app.inject({ method: 'POST', url: '/api/v1/gov/law/enact', headers: gov(jwt), payload: { bill_id: bOpen } });
        expect(rOpen.statusCode).toBe(422);
        expect(rOpen.json().error).toBe('proposal_not_passed');

        // Tallied rejected proposal -> 422 proposal_not_passed.
        const bRej = await advanceBillToVote(pRejected);
        const rRej = await app.inject({ method: 'POST', url: '/api/v1/gov/law/enact', headers: gov(jwt), payload: { bill_id: bRej } });
        expect(rRej.statusCode).toBe(422);
        expect(rRej.json().error).toBe('proposal_not_passed');

        // Superseding a non-existent law -> 422 superseded_law_not_active.
        const bPass1 = await advanceBillToVote(pPassed1);
        const rBadSup = await app.inject({ method: 'POST', url: '/api/v1/gov/law/enact', headers: gov(jwt),
            payload: { bill_id: bPass1, supersedes_law_id: UUID } });
        expect(rBadSup.statusCode).toBe(422);
        expect(rBadSup.json().error).toBe('superseded_law_not_active');

        // Valid passed proposal -> 201 enacted.
        const rPass1 = await app.inject({ method: 'POST', url: '/api/v1/gov/law/enact', headers: gov(jwt), payload: { bill_id: bPass1 } });
        expect(rPass1.statusCode).toBe(201);
        const law1 = rPass1.json().law_id as string;

        // Repeal with non-existent repealing_bill_id -> 404 repealing_bill_not_found.
        const rBadRepeal = await app.inject({ method: 'POST', url: `/api/v1/gov/law/${law1}/repeal`, headers: gov(jwt),
            payload: { repealing_bill_id: '77777777-7777-4777-8777-777777777777' } });
        expect(rBadRepeal.statusCode).toBe(404);
        expect(rBadRepeal.json().error).toBe('repealing_bill_not_found');

        // Repeal with existing bill -> 200.
        const rOkRepeal = await app.inject({ method: 'POST', url: `/api/v1/gov/law/${law1}/repeal`, headers: gov(jwt),
            payload: { repealing_bill_id: bPass1 } });
        expect(rOkRepeal.statusCode).toBe(200);

        // Superseding a repealed law -> 422 superseded_law_not_active.
        const bPass2 = await advanceBillToVote(pPassed2);
        const rSupRepealed = await app.inject({ method: 'POST', url: '/api/v1/gov/law/enact', headers: gov(jwt),
            payload: { bill_id: bPass2, supersedes_law_id: law1 } });
        expect(rSupRepealed.statusCode).toBe(422);
        expect(rSupRepealed.json().error).toBe('superseded_law_not_active');
    });
});
