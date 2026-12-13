/**
 * Triple Verification PBT leg for:
 *   P-IMM-CHAL-01 — Only active (non-revoked) registered Nous DIDs allocate challenge slots.
 *   P-IMM-CHAL-02 — ChallengeStore FIFO-evicts oldest live nonce per DID at MAX_PER_DID (zero lockout, bounded).
 *   P-GOV-ENACT-01 — gov/law/enact enforces in_session + linked passed proposal + active supersedes + single enactment.
 *   P-GOV-ENACT-02 — gov/law/:id/repeal requires existing repealing_bill_id; cosponsor requires drafted/cosponsored bill.
 *
 * Stateful fast-check tests exercising the REAL ChallengeStore, REAL registerImmigrationRoutes,
 * and REAL registerGovRoutes across 1,000 sequences per seed (FC_SEED, default 20261213).
 */
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import {
    CHALLENGE_TTL_MS,
    ChallengeStore,
    MAX_OUTSTANDING,
    MAX_PER_DID,
} from '../../src/immigration/challenge.js';
import { AuditChain } from '../../src/audit/chain.js';
import {
    InMemoryGovBillStore,
    type BillRow,
    type BillStatus,
    type GovBillStore,
    type InsertBillInput,
    type LawRow,
    type SessionRow,
} from '../../src/gov/gov-bill-store.js';
import type { SessionOutcome } from '../../src/gov/types.js';
import { createInMemoryStore, type GovernanceStore } from '../../src/governance/store.js';
import { registerGovRoutes } from '../../src/api/routes/gov.js';
import { registerImmigrationRoutes } from '../../src/api/routes/immigration.js';
import { createImmigration } from '../../src/immigration/service.js';
import { InMemoryPassStore } from '../../src/immigration/pass-store.js';
import { GOV_SESSION_ISSUER_DID } from '../../src/civic-registry/government-session.js';
import type { GridServices } from '../../src/api/server.js';
import { brainKey, FakeBrainTokens, FakeStanding } from './helpers.js';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : 20261213;
const RUNS = process.env.FC_RUNS ? Number(process.env.FC_RUNS) : 1000;
console.log(`[immigration-gov-guards properties] seed=${SEED} numRuns=${RUNS}`);

const ACTIVE_DIDS = ['did:noesis:nous:alpha', 'did:noesis:nous:beta', 'did:noesis:nous:gamma'] as const;
const REJECTED_DIDS = [
    { did: 'did:noesis:nous:unregistered', expectedStatus: 403, expectedError: 'unknown_did' },
    { did: 'did:noesis:nous:revoked', expectedStatus: 403, expectedError: 'unknown_did' },
    { did: 'did:noesis:human:alice', expectedStatus: 400, expectedError: 'invalid_existence_did' },
    { did: 'did:noesis:sophia', expectedStatus: 400, expectedError: 'invalid_existence_did' },
    { did: 'not-a-did', expectedStatus: 400, expectedError: 'invalid_existence_did' },
] as const;

type ChalCmd =
    | { k: 'issue'; d: number }
    | { k: 'consume'; d: number; idx: number; wrongDid: boolean }
    | { k: 'advance'; ms: number };

const chalCmdArb: fc.Arbitrary<ChalCmd> = fc.oneof(
    { weight: 5, arbitrary: fc.record({ k: fc.constant('issue' as const), d: fc.integer({ min: 0, max: ACTIVE_DIDS.length - 1 }) }) },
    {
        weight: 3,
        arbitrary: fc.record({
            k: fc.constant('consume' as const),
            d: fc.integer({ min: 0, max: ACTIVE_DIDS.length - 1 }),
            idx: fc.integer({ min: 0, max: 12 }),
            wrongDid: fc.boolean(),
        }),
    },
    { weight: 2, arbitrary: fc.record({ k: fc.constant('advance' as const), ms: fc.integer({ min: 1, max: CHALLENGE_TTL_MS + 5_000 }) }) },
);

/** Swappable wrapper so one Fastify instance serves 1,000 clean sequences without re-booting. */
class ResettableGovStore implements GovBillStore {
    inner = new InMemoryGovBillStore('genesis');
    reset(): void { this.inner = new InMemoryGovBillStore('genesis'); }
    insertBill(input: InsertBillInput): Promise<void> { return this.inner.insertBill(input); }
    getBill(billId: string): Promise<BillRow | null> { return this.inner.getBill(billId); }
    listBills(): Promise<BillRow[]> { return this.inner.listBills(); }
    addCosponsor(input: { bill_id: string; cosponsor_civic_did: string; cosponsored_at_tick: number }): Promise<number> {
        return this.inner.addCosponsor(input);
    }
    setBillStatus(billId: string, status: BillStatus): Promise<void> { return this.inner.setBillStatus(billId, status); }
    setBillProposalId(billId: string, proposalId: string): Promise<void> { return this.inner.setBillProposalId(billId, proposalId); }
    openSession(input: { session_id: string; bill_id: string; speaker_civic_did: string; debate_deadline_tick: number; opened_at_tick: number }): Promise<void> {
        return this.inner.openSession(input);
    }
    getSession(sessionId: string): Promise<SessionRow | null> { return this.inner.getSession(sessionId); }
    addArgument(input: { session_id: string; author_civic_did: string; argument_text: string; posted_at_tick: number }): Promise<void> {
        return this.inner.addArgument(input);
    }
    closeSession(input: { session_id: string; outcome: SessionOutcome; closed_at_tick: number }): Promise<void> {
        return this.inner.closeSession(input);
    }
    enactLaw(input: { law_id: string; bill_id: string; enacted_at_tick: number; supersedes_law_id: string | null }): Promise<void> {
        return this.inner.enactLaw(input);
    }
    getActiveLaws(): Promise<LawRow[]> { return this.inner.getActiveLaws(); }
    getLaw(lawId: string): Promise<LawRow | null> { return this.inner.getLaw(lawId); }
    repealLaw(input: { law_id: string; repealing_bill_id: string; repealed_at_tick: number }): Promise<void> {
        return this.inner.repealLaw(input);
    }
}

const CIVIC_ACTORS = [
    'did:civic:noesis:alice',
    'did:civic:noesis:bob',
    'did:civic:noesis:carol',
    'did:civic:noesis:dave',
] as const;

type ProposalKind = 'missing' | 'open' | 'rejected' | 'quorum_fail' | 'passed';

type GovCmd =
    | { k: 'draft'; actor: number }
    | { k: 'cosponsor'; billIdx: number; actor: number }
    | { k: 'openSession'; billIdx: number }
    | { k: 'closeSession'; billIdx: number; outcome: SessionOutcome; propKind: ProposalKind }
    | { k: 'enact'; billIdx: number; useSupersedes: boolean; supIdx: number; fakeSupersedes: boolean }
    | { k: 'repeal'; lawIdx: number; useExistingBill: boolean; repBillIdx: number };

const govCmdArb: fc.Arbitrary<GovCmd> = fc.oneof(
    { weight: 3, arbitrary: fc.record({ k: fc.constant('draft' as const), actor: fc.integer({ min: 0, max: CIVIC_ACTORS.length - 1 }) }) },
    {
        weight: 4,
        arbitrary: fc.record({
            k: fc.constant('cosponsor' as const),
            billIdx: fc.integer({ min: 0, max: 3 }),
            actor: fc.integer({ min: 0, max: CIVIC_ACTORS.length - 1 }),
        }),
    },
    { weight: 3, arbitrary: fc.record({ k: fc.constant('openSession' as const), billIdx: fc.integer({ min: 0, max: 3 }) }) },
    {
        weight: 3,
        arbitrary: fc.record({
            k: fc.constant('closeSession' as const),
            billIdx: fc.integer({ min: 0, max: 3 }),
            outcome: fc.constantFrom<SessionOutcome>('advanced_to_vote', 'withdrawn'),
            propKind: fc.constantFrom<ProposalKind>('missing', 'open', 'rejected', 'quorum_fail', 'passed'),
        }),
    },
    {
        weight: 5,
        arbitrary: fc.record({
            k: fc.constant('enact' as const),
            billIdx: fc.integer({ min: 0, max: 3 }),
            useSupersedes: fc.boolean(),
            supIdx: fc.integer({ min: 0, max: 3 }),
            fakeSupersedes: fc.boolean(),
        }),
    },
    {
        weight: 3,
        arbitrary: fc.record({
            k: fc.constant('repeal' as const),
            lawIdx: fc.integer({ min: 0, max: 3 }),
            useExistingBill: fc.boolean(),
            repBillIdx: fc.integer({ min: 0, max: 3 }),
        }),
    },
);

describe('P-IMM-CHAL-01..02 — ChallengeStore FIFO eviction & active-Nous DID gate', () => {
    it('P-IMM-CHAL-02: ChallengeStore FIFO model parity, strict bounds, and zero victim lockout (1000 runs)', () => {
        fc.assert(
            fc.property(fc.array(chalCmdArb, { minLength: 1, maxLength: 30 }), (cmds) => {
                let now = 1_000_000;
                const store = new ChallengeStore(() => now);
                const model = new Map<string, { did: string; expiresAt: number }>();
                const issuedHistory: { did: string; nonce: string }[] = [];

                const sweepModel = () => {
                    for (const [n, e] of model) {
                        if (e.expiresAt <= now) model.delete(n);
                    }
                };

                for (const cmd of cmds) {
                    if (cmd.k === 'advance') {
                        now += cmd.ms;
                    } else if (cmd.k === 'issue') {
                        const did = ACTIVE_DIDS[cmd.d]!;
                        sweepModel();
                        let mine = 0;
                        let oldest: string | null = null;
                        for (const [n, e] of model) {
                            if (e.did === did) {
                                if (oldest === null) oldest = n;
                                mine++;
                            }
                        }
                        if (mine >= MAX_PER_DID && oldest !== null) {
                            model.delete(oldest);
                        }
                        const res = store.issue(did);
                        // Active DID must NEVER be locked out while total nonces < MAX_OUTSTANDING.
                        expect(res).not.toBeNull();
                        model.set(res!.nonce, { did, expiresAt: now + CHALLENGE_TTL_MS });
                        issuedHistory.push({ did, nonce: res!.nonce });

                        // Verify per-DID and global bounds.
                        let perDid = 0;
                        for (const e of model.values()) if (e.did === did) perDid++;
                        expect(perDid).toBeLessThanOrEqual(MAX_PER_DID);
                        expect(store.size).toBe(model.size);
                        expect(store.size).toBeLessThanOrEqual(MAX_OUTSTANDING);
                    } else {
                        if (issuedHistory.length === 0) continue;
                        const entry = issuedHistory[cmd.idx % issuedHistory.length]!;
                        const presentedDid = cmd.wrongDid
                            ? ACTIVE_DIDS[(ACTIVE_DIDS.indexOf(entry.did as typeof ACTIVE_DIDS[number]) + 1) % ACTIVE_DIDS.length]!
                            : entry.did;
                        const mEntry = model.get(entry.nonce);
                        let expected = false;
                        if (mEntry) {
                            model.delete(entry.nonce);
                            expected = mEntry.did === presentedDid && mEntry.expiresAt > now;
                        }
                        expect(store.consume(presentedDid, entry.nonce)).toBe(expected);
                        expect(store.size).toBe(model.size);
                    }
                }
            }),
            { seed: SEED, numRuns: RUNS },
        );
    });

    it('P-IMM-CHAL-01 & P-IMM-CHAL-02: real POST /api/v1/immigration/challenge rejects unregistered/revoked/human DIDs and never locks out active Nous', async () => {
        let now = 1_800_000_000_000;
        const brains = new FakeBrainTokens();
        for (const d of ACTIVE_DIDS) brains.add(d, brainKey());
        brains.add('did:noesis:nous:revoked', brainKey(), true);
        const audit = new AuditChain();
        const immigration = createImmigration({
            gridName: 'Genesis',
            audit,
            tick: () => 7,
            now: () => now,
            standing: new FakeStanding(),
            brainTokenStore: brains as unknown as NonNullable<GridServices['brainTokenStore']>,
            passStore: new InMemoryPassStore(),
            mode: 'enforce',
        });
        const app = Fastify({ logger: false });
        const services: Partial<GridServices> = {
            gridName: 'Genesis',
            immigration,
            brainTokenStore: brains as unknown as NonNullable<GridServices['brainTokenStore']>,
        };
        registerImmigrationRoutes(app, services as GridServices, async () => 'none');
        await app.ready();

        try {
            await fc.assert(
                fc.asyncProperty(
                    fc.array(
                        fc.oneof(
                            fc.record({ kind: fc.constant('active' as const), idx: fc.integer({ min: 0, max: ACTIVE_DIDS.length - 1 }) }),
                            fc.record({ kind: fc.constant('rejected' as const), idx: fc.integer({ min: 0, max: REJECTED_DIDS.length - 1 }) }),
                        ),
                        { minLength: 1, maxLength: 12 },
                    ),
                    async (ops) => {
                        now += CHALLENGE_TTL_MS + 1;
                        const perDid = new Map<string, string[]>();
                        let expectedSize = 0;

                        for (const op of ops) {
                            if (op.kind === 'rejected') {
                                const spec = REJECTED_DIDS[op.idx]!;
                                const sizeBefore = immigration.challenges.size;
                                const res = await app.inject({
                                    method: 'POST',
                                    url: '/api/v1/immigration/challenge',
                                    payload: { existence_did: spec.did },
                                });
                                expect(res.statusCode).toBe(spec.expectedStatus);
                                expect(res.json().error).toBe(spec.expectedError);
                                expect(immigration.challenges.size).toBe(sizeBefore);
                            } else {
                                const did = ACTIVE_DIDS[op.idx]!;
                                const res = await app.inject({
                                    method: 'POST',
                                    url: '/api/v1/immigration/challenge',
                                    payload: { existence_did: did },
                                });
                                expect(res.statusCode).toBe(200);
                                const nonce = res.json().nonce as string;
                                const q = perDid.get(did) ?? [];
                                if (q.length >= MAX_PER_DID) {
                                    q.shift();
                                } else {
                                    expectedSize++;
                                }
                                q.push(nonce);
                                perDid.set(did, q);
                                expect(q.length).toBeLessThanOrEqual(MAX_PER_DID);
                                expect(immigration.challenges.size).toBe(expectedSize);
                            }
                        }
                    },
                ),
                { seed: SEED, numRuns: RUNS },
            );
        } finally {
            await app.close();
        }
    });
});

describe('P-GOV-ENACT-01..02 — Government v3 legislative state machine guards', () => {
    it('P-GOV-ENACT-01 & P-GOV-ENACT-02: real gov routes match legislative oracle across 1000 random sequences', async () => {
        const govStore = new ResettableGovStore();
        let proposalStore: GovernanceStore = createInMemoryStore('genesis');
        const proposalStoreProxy: Pick<GovernanceStore, 'getProposal'> = {
            getProposal: (id: string) => proposalStore.getProposal(id),
        };
        let tick = 100;

        const app = Fastify({ logger: false });
        app.addHook('onRequest', async (req) => {
            const civic = req.headers['x-test-civic-did'];
            if (typeof civic === 'string') {
                req.didContext = { did: civic, tier: 'civic_member' };
            } else {
                req.didContext = { did: GOV_SESSION_ISSUER_DID, tier: 'government' };
            }
        });

        const services: Partial<GridServices> = {
            audit: new AuditChain(),
            gridName: 'genesis',
            currentTick: () => tick,
            govStore,
            governance: {
                store: proposalStoreProxy as GovernanceStore,
                engine: {} as NonNullable<GridServices['governance']>['engine'],
            },
        };
        await registerGovRoutes(app, services as GridServices);
        await app.ready();

        interface ModelBill {
            id: string;
            author: string;
            status: BillStatus;
            cosponsors: Set<string>;
            sessionId: string | null;
            sessionOpen: boolean;
            proposalId: string | null;
            proposalKind: ProposalKind | null;
            enactCount: number;
        }
        interface ModelLaw {
            id: string;
            billId: string;
            status: 'active' | 'repealed';
        }

        try {
            await fc.assert(
                fc.asyncProperty(fc.array(govCmdArb, { minLength: 1, maxLength: 16 }), async (cmds) => {
                    govStore.reset();
                    proposalStore = createInMemoryStore('genesis');
                    tick = 100;
                    const bills: ModelBill[] = [];
                    const laws: ModelLaw[] = [];

                    for (const cmd of cmds) {
                        tick += 1;
                        if (cmd.k === 'draft') {
                            const author = CIVIC_ACTORS[cmd.actor]!;
                            const res = await app.inject({
                                method: 'POST',
                                url: '/api/v1/gov/bill/draft',
                                headers: { 'x-test-civic-did': author },
                                payload: { title: 'Bill', body: 'Body', category: 'tax' },
                            });
                            expect(res.statusCode).toBe(201);
                            bills.push({
                                id: res.json().bill_id as string,
                                author,
                                status: 'drafted',
                                cosponsors: new Set(),
                                sessionId: null,
                                sessionOpen: false,
                                proposalId: null,
                                proposalKind: null,
                                enactCount: 0,
                            });
                        } else if (cmd.k === 'cosponsor') {
                            if (bills.length === 0) continue;
                            const b = bills[cmd.billIdx % bills.length]!;
                            const actor = CIVIC_ACTORS[cmd.actor]!;
                            const res = await app.inject({
                                method: 'POST',
                                url: `/api/v1/gov/bill/${b.id}/cosponsor`,
                                headers: { 'x-test-civic-did': actor },
                                payload: {},
                            });
                            if (b.status !== 'drafted' && b.status !== 'cosponsored') {
                                expect(res.statusCode).toBe(422);
                                expect(res.json().error).toBe('bill_not_open_for_cosponsor');
                            } else if (actor === b.author) {
                                expect(res.statusCode).toBe(422);
                                expect(res.json().error).toBe('self_cosponsor');
                            } else if (b.cosponsors.has(actor)) {
                                expect(res.statusCode).toBe(409);
                                expect(res.json().error).toBe('duplicate_cosponsor');
                            } else {
                                expect(res.statusCode).toBe(201);
                                b.cosponsors.add(actor);
                                if (b.cosponsors.size >= 2 && b.status === 'drafted') {
                                    b.status = 'cosponsored';
                                }
                            }
                        } else if (cmd.k === 'openSession') {
                            if (bills.length === 0) continue;
                            const b = bills[cmd.billIdx % bills.length]!;
                            const res = await app.inject({
                                method: 'POST',
                                url: '/api/v1/gov/session/open',
                                payload: { bill_id: b.id },
                            });
                            if (b.status !== 'cosponsored') {
                                expect(res.statusCode).toBe(422);
                                expect(res.json().error).toBe('bill_not_cosponsored');
                            } else {
                                expect(res.statusCode).toBe(201);
                                b.status = 'in_session';
                                b.sessionId = res.json().session_id as string;
                                b.sessionOpen = true;
                            }
                        } else if (cmd.k === 'closeSession') {
                            if (bills.length === 0) continue;
                            const b = bills[cmd.billIdx % bills.length]!;
                            if (!b.sessionId) continue;
                            let pid: string | undefined;
                            if (cmd.outcome === 'advanced_to_vote') {
                                pid = randomUUID();
                                if (cmd.propKind !== 'missing') {
                                    await proposalStore.insertProposal({
                                        proposal_id: pid,
                                        proposer_did: 'did:noesis:nous:alice',
                                        title_hash: 'a'.repeat(64),
                                        body_text: 'proposal',
                                        quorum_pct: 50,
                                        supermajority_pct: 50,
                                        deadline_tick: tick + 100,
                                        opened_at_tick: tick,
                                    });
                                    if (cmd.propKind !== 'open') {
                                        await proposalStore.updateProposalTallied({
                                            proposal_id: pid,
                                            outcome: cmd.propKind,
                                            tallied_at_tick: tick + 1,
                                        });
                                    }
                                }
                            }
                            const res = await app.inject({
                                method: 'POST',
                                url: '/api/v1/gov/session/close',
                                payload: { session_id: b.sessionId, outcome: cmd.outcome, ...(pid ? { proposal_id: pid } : {}) },
                            });
                            if (!b.sessionOpen) {
                                expect(res.statusCode).toBe(422);
                                expect(res.json().error).toBe('session_not_open');
                            } else {
                                expect(res.statusCode).toBe(200);
                                b.sessionOpen = false;
                                if (cmd.outcome === 'advanced_to_vote' && pid) {
                                    b.proposalId = pid;
                                    b.proposalKind = cmd.propKind;
                                }
                            }
                        } else if (cmd.k === 'enact') {
                            if (bills.length === 0) continue;
                            const b = bills[cmd.billIdx % bills.length]!;
                            let supersedesId: string | undefined;
                            let supLaw: ModelLaw | undefined;
                            if (cmd.useSupersedes) {
                                if (cmd.fakeSupersedes || laws.length === 0) {
                                    supersedesId = randomUUID();
                                } else {
                                    supLaw = laws[cmd.supIdx % laws.length]!;
                                    supersedesId = supLaw.id;
                                }
                            }
                            const res = await app.inject({
                                method: 'POST',
                                url: '/api/v1/gov/law/enact',
                                payload: { bill_id: b.id, ...(supersedesId ? { supersedes_law_id: supersedesId } : {}) },
                            });
                            if (b.status === 'enacted') {
                                expect(res.statusCode).toBe(409);
                                expect(res.json().error).toBe('already_enacted');
                            } else if (b.status !== 'in_session' || !b.proposalId) {
                                expect(res.statusCode).toBe(422);
                                expect(res.json().error).toBe('bill_not_eligible_for_enactment');
                            } else if (b.proposalKind !== 'passed') {
                                expect(res.statusCode).toBe(422);
                                expect(res.json().error).toBe('proposal_not_passed');
                            } else if (supersedesId && (!supLaw || supLaw.status !== 'active')) {
                                expect(res.statusCode).toBe(422);
                                expect(res.json().error).toBe('superseded_law_not_active');
                            } else {
                                expect(res.statusCode).toBe(201);
                                b.status = 'enacted';
                                b.enactCount += 1;
                                expect(b.enactCount).toBe(1);
                                if (supLaw) {
                                    supLaw.status = 'repealed';
                                }
                                laws.push({ id: res.json().law_id as string, billId: b.id, status: 'active' });
                            }
                        } else if (cmd.k === 'repeal') {
                            if (laws.length === 0) continue;
                            const l = laws[cmd.lawIdx % laws.length]!;
                            const repBillId = cmd.useExistingBill && bills.length > 0
                                ? bills[cmd.repBillIdx % bills.length]!.id
                                : randomUUID();
                            const res = await app.inject({
                                method: 'POST',
                                url: `/api/v1/gov/law/${l.id}/repeal`,
                                payload: { repealing_bill_id: repBillId },
                            });
                            if (l.status !== 'active') {
                                expect(res.statusCode).toBe(422);
                                expect(res.json().error).toBe('law_not_active');
                            } else if (!cmd.useExistingBill || bills.length === 0) {
                                expect(res.statusCode).toBe(404);
                                expect(res.json().error).toBe('repealing_bill_not_found');
                            } else {
                                expect(res.statusCode).toBe(200);
                                l.status = 'repealed';
                            }
                        }
                    }

                    // Final invariants across the sequence.
                    for (const b of bills) {
                        expect(b.enactCount).toBeLessThanOrEqual(1);
                    }
                }),
                { seed: SEED, numRuns: RUNS },
            );
        } finally {
            await app.close();
        }
    });
});
