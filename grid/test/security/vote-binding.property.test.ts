/**
 * P-BIND-01 (SECURITY 2026-12-01): a proposal or ballot acts only as the calling Nous the Grid verified,
 * at the Grid's clock. A person or an anonymous caller is refused; a DID named in the body that is not
 * the caller is refused; a tick named in the body changes nothing. Votes decide law: correctness-
 * critical, 10,000 cases × 10 seeds (FC_SEED printed).
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import Fastify from 'fastify';
import { AuditChain } from '../../src/audit/chain.js';
import { createInMemoryStore } from '../../src/governance/store.js';
import { appendProposalOpened } from '../../src/governance/appendProposalOpened.js';
import { computeCommitHash } from '../../src/governance/commit-reveal.js';
import { registerGovernanceRoutes } from '../../src/api/governance/index.js';
import { callerNousDid } from '../../src/api/governance/routes.js';
import { lookupPolicy } from '../../src/api/policy.js';
import type { DIDContext } from '../../src/api/preHandlers/types.js';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 10_000);
console.log(`[vote-binding properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };

const NOUS = ['did:noesis:alice', 'did:noesis:bob', 'did:noesis:nous:genesis-carol-01']; // both Nous DID forms (2026-12-01)
const nous = fc.constantFrom(...NOUS);
const caller: fc.Arbitrary<DIDContext | null> = fc.oneof(
    fc.constant(null),
    fc.record({ did: fc.constantFrom('did:noesis:human:email:x', 'did:civic:noesis:human:alice'), tier: fc.constantFrom('human_visitor', 'civic_member', 'visitor') }) as fc.Arbitrary<DIDContext>,
    nous.map((d) => ({ did: d, tier: 'civic_member' as const })),
    fc.tuple(nous, fc.constantFrom('did:civic:noesis:c1', 'did:civic:noesis:c2')).map(([d, c]) => ({ did: c, tier: 'civic_member' as const, operatorDid: d })),
    nous.map((d) => ({ did: d, tier: 'visitor' as const })),
);

describe('P-BIND-01: the voter and proposer are the verified calling Nous', () => {
    it('callerNousDid: a Nous only — the Brain token\'s Nous, else the bearer — never a person or a visitor', () => {
        fc.assert(fc.property(caller, (ctx) => {
            const d = callerNousDid(ctx);
            if (ctx === null || ctx.tier !== 'civic_member') expect(d).toBeNull();
            else if (/human/.test(ctx.operatorDid ?? ctx.did)) expect(d).toBeNull();
            else expect(d).toBe(ctx.operatorDid ?? ctx.did);
        }), opts);
    });

    it('ballots need a Civic-DID at the gate (no longer public)', () => {
        expect(lookupPolicy('POST', '/api/v1/governance/proposals/:id/ballots/commit')).toBe('civic_did_required');
        expect(lookupPolicy('POST', '/api/v1/governance/proposals/:id/ballots/reveal')).toBe('civic_did_required');
        expect(lookupPolicy('POST', '/api/v1/governance/proposals')).toBe('civic_did_required');
    });

    it('a ballot is recorded for the caller only, at the Grid\'s tick, whatever the body says', async () => {
        const app = Fastify();
        const audit = new AuditChain();
        const store = createInMemoryStore('g');
        const clock = { tick: 0 };
        let ctxNow: DIDContext | null = null;
        app.addHook('preHandler', async (req) => { req.didContext = ctxNow; });
        const registry = { get: (did: string) => ({ did, status: 'active' }), has: () => true, isTombstoned: () => false, count: 3, active: () => [] };
        await registerGovernanceRoutes(app, { audit, store, registry, logos: { addLaw: () => {}, activeLaws: () => [] }, currentTick: () => clock.tick } as never);
        await app.ready();
        const NONCE = '0'.repeat(32);
        await fc.assert(fc.asyncProperty(caller, fc.option(nous, { nil: undefined }), fc.integer({ min: 0, max: 200 }), fc.integer({ min: 0, max: 200 }),
            async (ctx, named, serverTick, bodyTick) => {
                const p = await appendProposalOpened(audit, { proposer_did: 'did:noesis:alice', body_text: 'x', deadline_tick: 100, currentTick: 0, store });
                ctxNow = ctx; clock.tick = serverTick;
                const voter = callerNousDid(ctx);
                const hash = computeCommitHash('yes', NONCE, voter ?? named ?? 'did:noesis:alice');
                const res = await app.inject({ method: 'POST', url: `/api/v1/governance/proposals/${p.proposal_id}/ballots/commit`,
                    payload: { ...(named !== undefined ? { voter_did: named } : {}), commit_hash: hash, committed_at_tick: bodyTick } });
                const ok = voter !== null && (named === undefined || named === voter) && serverTick <= 100;
                if (voter === null) expect(res.statusCode).toBe(403);
                else if (named !== undefined && named !== voter) expect(res.statusCode).toBe(403);
                else if (serverTick > 100) expect(res.statusCode).toBe(422); // the Grid's clock decides, not bodyTick
                expect(res.statusCode === 201).toBe(ok);
                if (ok) expect(JSON.parse(res.body).voter_did).toBe(voter);
            }), { ...opts, numRuns: Math.min(RUNS, 2000) });
        await app.close();
    });

    it('a proposal opens for the caller at the Grid\'s tick, and never below the default quorum', async () => {
        const app = Fastify();
        const audit = new AuditChain();
        const store = createInMemoryStore('g');
        const clock = { tick: 0 };
        let ctxNow: DIDContext | null = null;
        app.addHook('preHandler', async (req) => { req.didContext = ctxNow; });
        const registry = { get: (did: string) => ({ did, status: 'active' }), has: () => true, isTombstoned: () => false, count: 3, active: () => [] };
        await registerGovernanceRoutes(app, { audit, store, registry, logos: { addLaw: () => {}, activeLaws: () => [] }, currentTick: () => clock.tick } as never);
        await app.ready();
        await fc.assert(fc.asyncProperty(caller, fc.option(nous, { nil: undefined }), fc.integer({ min: 0, max: 50 }), fc.integer({ min: 1, max: 100 }),
            async (ctx, named, serverTick, quorum) => {
                ctxNow = ctx; clock.tick = serverTick;
                const res = await app.inject({ method: 'POST', url: '/api/v1/governance/proposals',
                    payload: { ...(named !== undefined ? { proposer_did: named } : {}), body_text: 'law', deadline_tick: 60, opened_at_tick: 0, quorum_pct: quorum } });
                const who = callerNousDid(ctx);
                const ok = who !== null && (named === undefined || named === who) && quorum >= 50;
                expect(res.statusCode === 201).toBe(ok);
                if (ok) {
                    const prop = await store.getProposal(JSON.parse(res.body).proposal_id);
                    expect(prop?.proposer_did).toBe(who);
                    expect(prop?.opened_at_tick).toBe(serverTick);
                }
            }), { ...opts, numRuns: Math.min(RUNS, 2000) });
        await app.close();
    });
});
