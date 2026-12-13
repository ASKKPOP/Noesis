/**
 * P-GOVBILL-01..05 — Constitutional Polis Legislation state machine
 * (Phase 46 / CIVGOV-01..06).
 *
 * Class A, correctness-critical civic governance:
 *   - >= 1,000 stateful sequences / cases per property per seed
 *   - Verified across 10 seeds (Rule 0.4 / V-5)
 *
 * Exercises the REAL:
 *   - InMemoryGovBillStore (grid/src/gov/gov-bill-store.ts)
 *   - registerGovRoutes Fastify HTTP routes (grid/src/api/routes/gov.ts)
 *   - AuditChain hash-chained gov.* events (grid/src/audit/chain.ts)
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fc from 'fast-check';
import Fastify, { type FastifyInstance } from 'fastify';
import { AuditChain } from '../../src/audit/chain.js';
import { InMemoryGovBillStore, type BillStatus } from '../../src/gov/gov-bill-store.js';
import { registerGovRoutes } from '../../src/api/routes/gov.js';
import type { GridServices } from '../../src/api/server.js';

const SEED = Number(process.env.FC_SEED ?? 20261213);
const SEQ_RUNS = Number(process.env.FC_SEQ_RUNS ?? 1_000);

console.log(`[P-GOVBILL-01..05] seed=${SEED} seqRuns=${SEQ_RUNS}`);

const CITIZENS = [
    'did:civic:noesis:citizen-alpha',
    'did:civic:noesis:citizen-beta',
    'did:civic:noesis:citizen-gamma',
    'did:civic:noesis:citizen-delta',
] as const;

const PROPOSAL_UUIDS = [
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222',
] as const;

const HEX64_RE = /^[0-9a-f]{64}$/;
const CIVIC_RE = /^did:civic:noesis:[a-z0-9-]+$/;

interface GovTestHarness {
    app: FastifyInstance;
    reset: () => { store: InMemoryGovBillStore; audit: AuditChain; getTick: () => number; setTick: (t: number) => void };
}

async function createHarness(): Promise<GovTestHarness> {
    let store = new InMemoryGovBillStore('genesis');
    let audit = new AuditChain();
    let tick = 100;

    const services: GridServices = {
        gridName: 'genesis',
        audit,
        govStore: store,
        currentTick: () => tick,
    };

    const app = Fastify({ logger: false });
    app.addHook('onRequest', async (req) => {
        const testDid = req.headers['x-test-civic-did'];
        const ctx = typeof testDid === 'string' && CIVIC_RE.test(testDid)
            ? { did: testDid, tier: 'civic_member' as const }
            : null;
        (req as { didContext?: { did: string; tier: string } | null }).didContext = ctx;
    });

    await registerGovRoutes(app, services);
    await app.ready();

    return {
        app,
        reset: () => {
            store = new InMemoryGovBillStore('genesis');
            audit = new AuditChain();
            tick = 100;
            services.govStore = store;
            services.audit = audit;
            return {
                store,
                audit,
                getTick: () => tick,
                setTick: (t: number) => { tick = t; },
            };
        },
    };
}

type GovAction =
    | { kind: 'cosponsor'; citizenIdx: number }
    | { kind: 'open_session' }
    | { kind: 'advance_tick'; delta: number }
    | { kind: 'post_argument'; citizenIdx: number; text: string }
    | { kind: 'close_session'; outcome: 'advanced_to_vote' | 'withdrawn'; attachProposal: boolean; proposalIdx: number }
    | { kind: 'enact_law' }
    | { kind: 'repeal_law' };

const govActionArb: fc.Arbitrary<GovAction> = fc.oneof(
    { weight: 5, arbitrary: fc.record({ kind: fc.constant('cosponsor' as const), citizenIdx: fc.integer({ min: 0, max: CITIZENS.length - 1 }) }) },
    { weight: 3, arbitrary: fc.constant({ kind: 'open_session' as const }) },
    { weight: 3, arbitrary: fc.record({ kind: fc.constant('advance_tick' as const), delta: fc.constantFrom(1, 500, 10_081) }) },
    { weight: 3, arbitrary: fc.record({ kind: fc.constant('post_argument' as const), citizenIdx: fc.integer({ min: 0, max: CITIZENS.length - 1 }), text: fc.constantFrom('Support clause 1', 'Oppose levy rate') }) },
    {
        weight: 3,
        arbitrary: fc.record({
            kind: fc.constant('close_session' as const),
            outcome: fc.constantFrom<'advanced_to_vote' | 'withdrawn'>('advanced_to_vote', 'withdrawn'),
            attachProposal: fc.boolean(),
            proposalIdx: fc.integer({ min: 0, max: PROPOSAL_UUIDS.length - 1 }),
        }),
    },
    { weight: 2, arbitrary: fc.constant({ kind: 'enact_law' as const }) },
    { weight: 2, arbitrary: fc.constant({ kind: 'repeal_law' as const }) },
);

describe('P-GOVBILL-01..05 — Polis Legislation state machine', () => {
    let harness: GovTestHarness;

    beforeAll(async () => {
        harness = await createHarness();
    });

    afterAll(async () => {
        await harness.app.close();
    });

    it('P-GOVBILL-01..05: stateful sequences preserve cosponsor, session, debate, law, and hash-only audit invariants', async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.integer({ min: 0, max: CITIZENS.length - 1 }),
                fc.array(govActionArb, { minLength: 4, maxLength: 14 }),
                async (authorIdx, actions) => {
                    const { store, audit, getTick, setTick } = harness.reset();
                    const authorDid = CITIZENS[authorIdx];
                    const secretTitle = `SecretBillTitle-${authorIdx}`;
                    const secretBody = `SecretBillBody-${authorIdx}-confidential`;

                    // 1. Draft bill
                    const draftRes = await harness.app.inject({
                        method: 'POST',
                        url: '/api/v1/gov/bill/draft',
                        headers: { 'x-test-civic-did': authorDid, 'content-type': 'application/json' },
                        payload: { title: secretTitle, body: secretBody, category: 'tax' },
                    });
                    expect(draftRes.statusCode).toBe(201);
                    const draftJson = draftRes.json() as { bill_id: string; title_hash: string; content_hash: string };
                    const billId = draftJson.bill_id;
                    expect(draftJson.title_hash).toMatch(HEX64_RE);
                    expect(draftJson.content_hash).toMatch(HEX64_RE);

                    // Model reference state
                    let expectedStatus: BillStatus = 'drafted';
                    const expectedCosponsors = new Set<string>();
                    let expectedProposalId: string | null = null;
                    let sessionId: string | null = null;
                    let sessionStatus: 'none' | 'open' | 'closed' = 'none';
                    let sessionOpenedTick = 0;
                    let sessionDeadline = 0;
                    let sessionOutcome: 'advanced_to_vote' | 'withdrawn' | null = null;
                    let lawId: string | null = null;
                    let lawStatus: 'none' | 'active' | 'repealed' = 'none';
                    let expectedAuditCount = 1; // gov.bill_drafted

                    for (const act of actions) {
                        const auditBefore = audit.all().length;

                        if (act.kind === 'advance_tick') {
                            setTick(getTick() + act.delta);
                            expect(audit.all().length).toBe(auditBefore);
                            continue;
                        }

                        if (act.kind === 'cosponsor') {
                            const did = CITIZENS[act.citizenIdx];
                            const res = await harness.app.inject({
                                method: 'POST',
                                url: `/api/v1/gov/bill/${billId}/cosponsor`,
                                headers: { 'x-test-civic-did': did, 'content-type': 'application/json' },
                                payload: {},
                            });

                            if (expectedStatus !== 'drafted' && expectedStatus !== 'cosponsored') {
                                // P-GOV-ENACT-02: cosponsor only open for drafted/cosponsored bills, no audit
                                expect(res.statusCode).toBe(422);
                                expect(audit.all().length).toBe(auditBefore);
                            } else if (did === authorDid) {
                                // P-GOVBILL-01: self-cosponsor rejected, no audit
                                expect(res.statusCode).toBe(422);
                                expect(audit.all().length).toBe(auditBefore);
                            } else if (expectedCosponsors.has(did)) {
                                // P-GOVBILL-01: duplicate cosponsor rejected, no audit
                                expect(res.statusCode).toBe(409);
                                expect(audit.all().length).toBe(auditBefore);
                            } else {
                                expect(res.statusCode).toBe(201);
                                expectedCosponsors.add(did);
                                expectedAuditCount += 1;
                                const body = res.json() as { cosponsor_count: number; eligible: boolean };
                                expect(body.cosponsor_count).toBe(expectedCosponsors.size);
                                expect(body.eligible).toBe(expectedCosponsors.size >= 2);
                                if (expectedCosponsors.size >= 2 && expectedStatus === 'drafted') {
                                    expectedStatus = 'cosponsored';
                                }
                                expect(audit.all().length).toBe(expectedAuditCount);
                            }
                        } else if (act.kind === 'open_session') {
                            const res = await harness.app.inject({
                                method: 'POST',
                                url: '/api/v1/gov/session/open',
                                headers: { 'content-type': 'application/json' },
                                payload: { bill_id: billId },
                            });

                            if (expectedStatus !== 'cosponsored') {
                                // P-GOVBILL-02: only cosponsored bills open a session
                                expect(res.statusCode).toBe(422);
                                expect(audit.all().length).toBe(auditBefore);
                            } else {
                                expect(res.statusCode).toBe(201);
                                const body = res.json() as { session_id: string; debate_deadline_tick: number };
                                sessionId = body.session_id;
                                sessionStatus = 'open';
                                sessionOpenedTick = getTick();
                                sessionDeadline = body.debate_deadline_tick;
                                expect(sessionDeadline).toBeGreaterThan(sessionOpenedTick);
                                expectedStatus = 'in_session';
                                expectedAuditCount += 1;
                                expect(audit.all().length).toBe(expectedAuditCount);
                            }
                        } else if (act.kind === 'post_argument') {
                            if (sessionId === null) continue;
                            const did = CITIZENS[act.citizenIdx];
                            const res = await harness.app.inject({
                                method: 'POST',
                                url: `/api/v1/gov/session/${sessionId}/argument`,
                                headers: { 'x-test-civic-did': did, 'content-type': 'application/json' },
                                payload: { argument: act.text },
                            });

                            // P-GOVBILL-03 & P-GOVBILL-05: arguments require open & tick <= deadline, never emit audit
                            if (sessionStatus === 'open' && getTick() <= sessionDeadline) {
                                expect(res.statusCode).toBe(201);
                            } else {
                                expect(res.statusCode).toBe(422);
                            }
                            expect(audit.all().length).toBe(auditBefore);
                        } else if (act.kind === 'close_session') {
                            if (sessionId === null) continue;
                            const payload: Record<string, string> = {
                                session_id: sessionId,
                                outcome: act.outcome,
                            };
                            const chosenProposal = PROPOSAL_UUIDS[act.proposalIdx];
                            if (act.attachProposal) {
                                payload.proposal_id = chosenProposal;
                            }
                            const res = await harness.app.inject({
                                method: 'POST',
                                url: '/api/v1/gov/session/close',
                                headers: { 'content-type': 'application/json' },
                                payload,
                            });

                            if (sessionStatus !== 'open') {
                                // P-GOVBILL-03: closed session cannot be closed again
                                expect(res.statusCode).toBe(422);
                                expect(audit.all().length).toBe(auditBefore);
                            } else {
                                expect(res.statusCode).toBe(200);
                                sessionStatus = 'closed';
                                sessionOutcome = act.outcome;
                                if (act.outcome === 'advanced_to_vote' && act.attachProposal) {
                                    expectedProposalId = chosenProposal;
                                }
                                expectedAuditCount += 1;
                                expect(audit.all().length).toBe(expectedAuditCount);
                            }
                        } else if (act.kind === 'enact_law') {
                            const res = await harness.app.inject({
                                method: 'POST',
                                url: '/api/v1/gov/law/enact',
                                headers: { 'content-type': 'application/json' },
                                payload: { bill_id: billId },
                            });
                            if (expectedStatus === 'enacted') {
                                // P-GOV-ENACT-01: already enacted bill rejected, no audit
                                expect(res.statusCode).toBe(409);
                                expect(audit.all().length).toBe(auditBefore);
                            } else if (expectedStatus !== 'in_session' || expectedProposalId === null) {
                                // P-GOV-ENACT-01: only in_session bills with linked proposal may be enacted, no audit
                                expect(res.statusCode).toBe(422);
                                expect(audit.all().length).toBe(auditBefore);
                            } else {
                                expect(res.statusCode).toBe(201);
                                const body = res.json() as { law_id: string; bill_id: string };
                                lawId = body.law_id;
                                lawStatus = 'active';
                                expectedStatus = 'enacted';
                                expectedAuditCount += 1;
                                expect(audit.all().length).toBe(expectedAuditCount);
                            }
                        } else if (act.kind === 'repeal_law') {
                            if (lawId === null) continue;
                            const res = await harness.app.inject({
                                method: 'POST',
                                url: `/api/v1/gov/law/${lawId}/repeal`,
                                headers: { 'content-type': 'application/json' },
                                payload: { repealing_bill_id: billId },
                            });

                            if (lawStatus !== 'active') {
                                // P-GOVBILL-04: repealed law cannot be repealed twice
                                expect(res.statusCode).toBe(422);
                                expect(audit.all().length).toBe(auditBefore);
                            } else {
                                expect(res.statusCode).toBe(200);
                                lawStatus = 'repealed';
                                expectedAuditCount += 1;
                                expect(audit.all().length).toBe(expectedAuditCount);
                            }
                        }

                        // Verify store invariants after every step
                        const bill = await store.getBill(billId);
                        expect(bill).not.toBeNull();
                        expect(bill?.status).toBe(expectedStatus);
                        expect(bill?.cosponsor_count).toBe(expectedCosponsors.size);
                        expect(bill?.proposal_id).toBe(expectedProposalId);
                        if (expectedStatus === 'cosponsored' || expectedStatus === 'in_session') {
                            expect(bill?.cosponsor_count).toBeGreaterThanOrEqual(2);
                        }
                        if (bill?.proposal_id !== null) {
                            expect(sessionStatus).toBe('closed');
                            expect(sessionOutcome).toBe('advanced_to_vote');
                        }

                        if (sessionId !== null) {
                            const sess = await store.getSession(sessionId);
                            expect(sess?.status).toBe(sessionStatus);
                            expect(sess?.outcome).toBe(sessionOutcome);
                        }

                        const activeLaws = await store.getActiveLaws();
                        expect(activeLaws.every((l) => l.status === 'active')).toBe(true);
                        expect(activeLaws.length).toBe(lawStatus === 'active' ? 1 : 0);
                    }

                    // P-GOVBILL-05: audit chain parity + zero raw title/body/argument/DID leaks
                    const allEvents = audit.all();
                    expect(allEvents.length).toBe(expectedAuditCount);
                    const serializedAudit = JSON.stringify(allEvents);
                    expect(serializedAudit).not.toContain(secretTitle);
                    expect(serializedAudit).not.toContain(secretBody);
                    expect(serializedAudit).not.toContain('Support clause 1');
                    expect(serializedAudit).not.toContain('Oppose levy rate');
                    for (const did of CITIZENS) {
                        expect(serializedAudit).not.toContain(did);
                    }
                },
            ),
            { seed: SEED, numRuns: SEQ_RUNS },
        );
    });
});
