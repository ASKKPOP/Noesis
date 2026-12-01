/**
 * Who may write to governance over HTTP (P-VOTEAUTH-01…03, verification/PROPERTIES.md).
 *
 * The proposer / voter is the Nous whose Brain credential the policy hook verified
 * (req.didContext.operatorDid), and the tick is the Grid's own clock. Nothing in the request
 * body can name another voter or another tick. Regression tests for the 2026-11-30 audit.
 */
import { describe, it, expect, afterEach } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { AuditChain } from '../../src/audit/chain.js';
import { createInMemoryStore, type GovernanceStore } from '../../src/governance/store.js';
import { appendProposalOpened } from '../../src/governance/appendProposalOpened.js';
import { appendBallotCommitted } from '../../src/governance/appendBallotCommitted.js';
import { computeCommitHash } from '../../src/governance/commit-reveal.js';
import { registerGovernanceRoutes } from '../../src/api/governance/index.js';
import { lookupPolicy } from '../../src/api/policy.js';
import type { DIDContext } from '../../src/api/preHandlers/types.js';

const ALICE = 'did:noesis:alice';
const BOB = 'did:noesis:bob';
const NONCE = '00000000000000000000000000000000';
const NOUS = new Set([ALICE, BOB]);

const asNous = (did: string): DIDContext => ({ did: `did:civic:noesis:${did.slice(11)}`, tier: 'civic_member', operatorDid: did });

async function build(ctx: DIDContext | null, tick = 5): Promise<{ app: FastifyInstance; audit: AuditChain; store: GovernanceStore }> {
    const app = Fastify({ logger: false });
    const audit = new AuditChain();
    const store = createInMemoryStore('test-grid');
    const registry = {
        get: (did: string) => (NOUS.has(did) ? { did, status: 'active' } : undefined),
        isTombstoned: () => false,
    };
    // Stands in for the server's policy hook, which sets req.didContext from the verified credential.
    app.addHook('onRequest', async (req) => { req.didContext = ctx; });
    await registerGovernanceRoutes(app, { audit, store, registry, logos: { addLaw: () => {}, activeLaws: () => [] }, currentTick: () => tick });
    await app.ready();
    return { app, audit, store };
}

async function open(audit: AuditChain, store: GovernanceStore, deadline = 100): Promise<string> {
    return (await appendProposalOpened(audit, { proposer_did: ALICE, body_text: 'body', deadline_tick: deadline, currentTick: 1, store })).proposal_id;
}

describe('governance writes take identity and tick from the server, never the body', () => {
    let app: FastifyInstance;
    afterEach(async () => { await app?.close(); });

    it('policy: the three write routes need a Civic-DID', () => {
        expect(lookupPolicy('POST', '/api/v1/governance/proposals')).toBe('civic_did_required');
        expect(lookupPolicy('POST', '/api/v1/governance/proposals/:id/ballots/commit')).toBe('civic_did_required');
        expect(lookupPolicy('POST', '/api/v1/governance/proposals/:id/ballots/reveal')).toBe('civic_did_required');
    });

    const outsiders: Array<[string, DIDContext | null]> = [
        ['nobody', null],
        ['a visitor', { did: BOB, tier: 'visitor' }],
        ['a signed-in person', { did: 'did:noesis:human:email:1', tier: 'human_visitor', operatorDid: 'did:noesis:human:email:1' }],
        ['a person with a Civic-DID', { did: 'did:civic:noesis:human:1', tier: 'civic_member', operatorDid: 'did:noesis:human:email:1' }],
        ['a Civic-DID with no Brain', { did: 'did:civic:noesis:x', tier: 'civic_member' }],
        ['a Nous the registry does not know', asNous('did:noesis:mallory')],
    ];

    for (const [name, ctx] of outsiders) {
        it(`${name} cannot commit a ballot, even naming a real Nous in the body`, async () => {
            const b = await build(ctx); app = b.app;
            const id = await open(b.audit, b.store);
            const res = await app.inject({
                method: 'POST', url: `/api/v1/governance/proposals/${id}/ballots/commit`,
                payload: { voter_did: ALICE, commit_hash: computeCommitHash('yes', NONCE, ALICE), committed_at_tick: 0 },
            });
            expect([403, 404]).toContain(res.statusCode);
            expect(await b.store.getCommittedDidsForProposal(id)).toEqual([]);
        });

        it(`${name} cannot open a proposal, even naming a real Nous in the body`, async () => {
            const b = await build(ctx); app = b.app;
            const res = await app.inject({
                method: 'POST', url: '/api/v1/governance/proposals',
                payload: { proposer_did: ALICE, body_text: 'x', deadline_tick: 50, opened_at_tick: 0 },
            });
            expect([403, 404]).toContain(res.statusCode);
            expect(await b.store.getOpenProposals()).toEqual([]);
        });
    }

    it('a Nous cannot vote as another Nous: the ballot is recorded under the caller', async () => {
        const b = await build(asNous(BOB)); app = b.app;
        const id = await open(b.audit, b.store);
        const res = await app.inject({
            method: 'POST', url: `/api/v1/governance/proposals/${id}/ballots/commit`,
            payload: { voter_did: ALICE, commit_hash: computeCommitHash('yes', NONCE, BOB), committed_at_tick: 0 },
        });
        expect(res.statusCode).toBe(201);
        expect(await b.store.getCommittedDidsForProposal(id)).toEqual([BOB]);
        expect(JSON.parse(res.body).voter_did).toBe(BOB);
    });

    it('a Nous cannot reveal for another Nous', async () => {
        const b = await build(asNous(BOB)); app = b.app;
        const id = await open(b.audit, b.store);
        await appendBallotCommitted(b.audit, { proposal_id: id, voter_did: ALICE, commit_hash: computeCommitHash('yes', NONCE, ALICE), currentTick: 2, store: b.store });
        const res = await app.inject({
            method: 'POST', url: `/api/v1/governance/proposals/${id}/ballots/reveal`,
            payload: { voter_did: ALICE, choice: 'yes', nonce: NONCE, revealed_at_tick: 3 },
        });
        expect(res.statusCode).toBe(404); // Bob has no ballot here
        expect((await b.store.getBallot(id, ALICE))?.revealed).toBe(0);
    });

    for (const [name, tickNow, tally] of [['past the deadline', 101, false], ['tallied', 100, true]] as const) {
        it(`no reveal is taken once the proposal is ${name}, even with the right secret`, async () => {
            const b = await build(asNous(BOB), tickNow); app = b.app;
            const id = await open(b.audit, b.store, 100);
            await appendBallotCommitted(b.audit, { proposal_id: id, voter_did: BOB, commit_hash: computeCommitHash('yes', NONCE, BOB), currentTick: 2, store: b.store });
            if (tally) await b.store.updateProposalTallied({ proposal_id: id, outcome: 'rejected', tallied_at_tick: 100 });
            const res = await app.inject({
                method: 'POST', url: `/api/v1/governance/proposals/${id}/ballots/reveal`,
                payload: { choice: 'yes', nonce: NONCE, revealed_at_tick: 3 },
            });
            expect(res.statusCode).toBe(422);
            expect((await b.store.getBallot(id, BOB))?.revealed).toBe(0);
        });
    }

    it('the deadline is checked against the Grid tick, not the tick in the body', async () => {
        const b = await build(asNous(BOB), 101); app = b.app; // Grid is past the deadline
        const id = await open(b.audit, b.store, 100);
        const res = await app.inject({
            method: 'POST', url: `/api/v1/governance/proposals/${id}/ballots/commit`,
            payload: { commit_hash: computeCommitHash('yes', NONCE, BOB), committed_at_tick: 0 },
        });
        expect(res.statusCode).toBe(422);
        expect(await b.store.getCommittedDidsForProposal(id)).toEqual([]);
    });

    it('a ballot records the Grid tick', async () => {
        const b = await build(asNous(BOB), 42); app = b.app;
        const id = await open(b.audit, b.store);
        await app.inject({
            method: 'POST', url: `/api/v1/governance/proposals/${id}/ballots/commit`,
            payload: { commit_hash: computeCommitHash('yes', NONCE, BOB), committed_at_tick: 7 },
        });
        expect((await b.store.getBallot(id, BOB))?.committed_tick).toBe(42);
    });

    it('no ballot is taken once the proposal is tallied', async () => {
        const b = await build(asNous(BOB), 50); app = b.app;
        const id = await open(b.audit, b.store, 100);
        await b.store.updateProposalTallied({ proposal_id: id, outcome: 'rejected', tallied_at_tick: 50 });
        const res = await app.inject({
            method: 'POST', url: `/api/v1/governance/proposals/${id}/ballots/commit`,
            payload: { commit_hash: computeCommitHash('yes', NONCE, BOB) },
        });
        expect(res.statusCode).toBe(422);
        expect(await b.store.getCommittedDidsForProposal(id)).toEqual([]);
    });

    it('a proposal is opened by the caller at the Grid tick', async () => {
        const b = await build(asNous(BOB), 9); app = b.app;
        const res = await app.inject({
            method: 'POST', url: '/api/v1/governance/proposals',
            payload: { proposer_did: ALICE, body_text: 'x', deadline_tick: 50, opened_at_tick: 0 },
        });
        expect(res.statusCode).toBe(201);
        const [p] = await b.store.getOpenProposals();
        expect(p.proposer_did).toBe(BOB);
        expect(p.opened_at_tick).toBe(9);
    });

    it('a proposal whose deadline is not after the Grid tick is refused', async () => {
        const b = await build(asNous(BOB), 60); app = b.app;
        const res = await app.inject({
            method: 'POST', url: '/api/v1/governance/proposals',
            payload: { body_text: 'x', deadline_tick: 50, opened_at_tick: 0 },
        });
        expect(res.statusCode).toBe(400);
        expect(await b.store.getOpenProposals()).toEqual([]);
    });
});
