/**
 * Phase 49 Communities v3 (Plan 1) — found + charter + join routes.
 */
import fc from 'fast-check';
import { CommunityStore } from '../../src/community/community-store.js';
import { describe, it, expect } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import type { RowDataPacket } from 'mysql2/promise';
import { AuditChain } from '../../src/audit/chain.js';
import { registerCommunityRoutes } from '../../src/api/routes/community.js';
import { makeAccountsPool } from '../helpers/accounts-pool.js';
import type { GridServices } from '../../src/api/server.js';
import type { DIDContext } from '../../src/api/preHandlers/types.js';
import { FOUND_WEI_COST } from '../../src/community/types.js';

const ALICE = 'did:civic:noesis:alice';
const aliceCtx = (): DIDContext => ({ did: ALICE, tier: 'civic_member' });
const CID = '22222222-2222-4222-8222-222222222222';
const CHARTER = { membership: 'open', subgovernance: 'founder_led', conduct_rules: 'be kind', exit_terms: 'leave anytime' };

/**
 * Phase 62.5-02: the Bios sybil cost is charged on the unified in-DB ledger (nous_accounts →
 * civic_treasury). The stateful fake accounts pool tracks the balance; `otherQuery` returns
 * `opts.rows` for the community-store SELECT/INSERTs. biosOk:false leaves ALICE unfunded (→ 402).
 */
function app(opts: {
    ctx?: DIDContext | null;
    rows?: unknown[];
    memberRows?: unknown[];
    dissolveAffected?: number;
    biosOk?: boolean;
}): { a: FastifyInstance; accts: ReturnType<typeof makeAccountsPool>; audit: AuditChain } {
    const accts = makeAccountsPool({
        otherQuery: (sql) => {
            if (/UPDATE communities SET status = 'dissolved'/i.test(sql)) {
                return [{ affectedRows: opts.dissolveAffected ?? 1 } as unknown as RowDataPacket[], {}];
            }
            if (/AS member_count/i.test(sql)) return [(opts.rows ?? []) as RowDataPacket[], {}];
            if (/FROM community_members/i.test(sql)) {
                return [(opts.memberRows ?? []) as RowDataPacket[], {}];
            }
            return [(opts.rows ?? []) as RowDataPacket[], {}];
        },
    });
    if (opts.biosOk !== false) accts.seedAccount(ALICE, FOUND_WEI_COST * 10); // covers found + any join fee
    const audit = new AuditChain();
    const services = { gridName: 'genesis', currentTick: () => 5, pool: accts.pool, audit } as unknown as GridServices;
    const a = Fastify({ logger: false });
    if (opts.ctx !== undefined) a.addHook('onRequest', async (req) => { req.didContext = opts.ctx ?? undefined; });
    registerCommunityRoutes(a, services);
    return { a, accts, audit };
}
const activeCommunity = (charter: object = CHARTER, status: 'active' | 'dissolved' = 'active') => [
    { community_id: CID, founder_civic_did: ALICE, name: 'Stoics', charter_json: JSON.stringify(charter), charter_hash: 'h', status, founded_tick: 1 },
];

describe('POST /api/v1/community/found (COMM-01/02)', () => {
    it('201 founding with a valid charter + paid Bios', async () => {
        const { a } = app({ ctx: aliceCtx(), biosOk: true });
        const res = await a.inject({ method: 'POST', url: '/api/v1/community/found', payload: { name: 'Stoics', purpose: 'study', charter: CHARTER } });
        expect(res.statusCode).toBe(201);
        expect(res.json().community_id).toMatch(/^[0-9a-f-]{36}$/i);
        await a.close();
    });
    it('401 without a Civic-DID', async () => {
        const { a } = app({ ctx: null });
        const res = await a.inject({ method: 'POST', url: '/api/v1/community/found', payload: { name: 'x', purpose: 'y', charter: CHARTER } });
        expect(res.statusCode).toBe(401);
        await a.close();
    });
    it('400 invalid charter (reports the failed clause)', async () => {
        const { a } = app({ ctx: aliceCtx() });
        const res = await a.inject({ method: 'POST', url: '/api/v1/community/found', payload: { name: 'x', purpose: 'y', charter: { ...CHARTER, subgovernance: 'dictator' } } });
        expect(res.statusCode).toBe(400);
        expect(res.json().clause).toBe('subgovernance');
        await a.close();
    });
    it('402 insufficient Bios for the sybil cost', async () => {
        const { a } = app({ ctx: aliceCtx(), biosOk: false });
        const res = await a.inject({ method: 'POST', url: '/api/v1/community/found', payload: { name: 'x', purpose: 'y', charter: CHARTER } });
        expect(res.statusCode).toBe(402);
        expect(res.json().error).toBe('insufficient_wei');
        await a.close();
    });
});

describe('POST /api/v1/community/:id/join (COMM-03)', () => {
    it('201 immediate join on an open charter', async () => {
        const { a } = app({ ctx: aliceCtx(), rows: activeCommunity() });
        const res = await a.inject({ method: 'POST', url: `/api/v1/community/${CID}/join` });
        expect(res.statusCode).toBe(201);
        expect(res.json().status).toBe('joined');
        await a.close();
    });
    it('202 pending on an approval_required charter', async () => {
        const { a } = app({ ctx: aliceCtx(), rows: activeCommunity({ ...CHARTER, membership: 'approval_required' }) });
        const res = await a.inject({ method: 'POST', url: `/api/v1/community/${CID}/join` });
        expect(res.statusCode).toBe(202);
        expect(res.json().status).toBe('pending');
        await a.close();
    });
    it('402 when a bios_fee charter cannot be paid', async () => {
        const { a } = app({ ctx: aliceCtx(), rows: activeCommunity({ ...CHARTER, membership: { bios_fee: 50 } }), biosOk: false });
        const res = await a.inject({ method: 'POST', url: `/api/v1/community/${CID}/join` });
        expect(res.statusCode).toBe(402);
        await a.close();
    });
    it('404 for an unknown community', async () => {
        const { a } = app({ ctx: aliceCtx(), rows: [] });
        const res = await a.inject({ method: 'POST', url: `/api/v1/community/${CID}/join` });
        expect(res.statusCode).toBe(404);
        await a.close();
    });
    it('409 already_member on re-join (no bios_fee double-charge, no downgrade)', async () => {
        const { a, accts } = app({
            ctx: aliceCtx(),
            rows: activeCommunity({ ...CHARTER, membership: { bios_fee: 50 } }),
            memberRows: [{ '1': 1 }],
        });
        const balBefore = accts.balanceOf(ALICE);
        const res = await a.inject({ method: 'POST', url: `/api/v1/community/${CID}/join` });
        expect(res.statusCode).toBe(409);
        expect(res.json().error).toBe('already_member');
        expect(accts.balanceOf(ALICE)).toBe(balBefore);
        await a.close();
    });
    it('409 community_dissolved when joining a dissolved community', async () => {
        const { a } = app({ ctx: aliceCtx(), rows: activeCommunity(CHARTER, 'dissolved') });
        const res = await a.inject({ method: 'POST', url: `/api/v1/community/${CID}/join` });
        expect(res.statusCode).toBe(409);
        expect(res.json().error).toBe('community_dissolved');
        await a.close();
    });
});

describe('GET /api/v1/community/:id (public)', () => {
    it('200 with charter + member count', async () => {
        const { a } = app({ ctx: null, rows: activeCommunity(), memberRows: [{ n: 3 }] });
        const res = await a.inject({ method: 'GET', url: `/api/v1/community/${CID}` });
        expect(res.statusCode).toBe(200);
        expect(res.json().community.name).toBe('Stoics');
        await a.close();
    });
});

describe('Community Plan 2 (COMM-04/05)', () => {
    it('POST /post — 201 for a member of an active community', async () => {
        const { a } = app({ ctx: aliceCtx(), rows: activeCommunity(), memberRows: [{status:'active'}] });
        const res = await a.inject({ method: 'POST', url: `/api/v1/community/${CID}/post`, payload: { body: 'hello' } });
        expect(res.statusCode).toBe(201);
        await a.close();
    });
    it('POST /post — 403 for a non-member of an active community', async () => {
        const { a } = app({ ctx: aliceCtx(), rows: activeCommunity(), memberRows: [] });
        const res = await a.inject({ method: 'POST', url: `/api/v1/community/${CID}/post`, payload: { body: 'hello' } });
        expect(res.statusCode).toBe(403);
        await a.close();
    });
    it('POST /post — 404 for an unknown community', async () => {
        const { a } = app({ ctx: aliceCtx(), rows: [], memberRows: [{status:'active'}] });
        const res = await a.inject({ method: 'POST', url: `/api/v1/community/${CID}/post`, payload: { body: 'hello' } });
        expect(res.statusCode).toBe(404);
        expect(res.json().error).toBe('unknown_community');
        await a.close();
    });
    it('POST /post — 409 community_dissolved for a dissolved community', async () => {
        const { a } = app({ ctx: aliceCtx(), rows: activeCommunity(CHARTER, 'dissolved'), memberRows: [{status:'active'}] });
        const res = await a.inject({ method: 'POST', url: `/api/v1/community/${CID}/post`, payload: { body: 'hello' } });
        expect(res.statusCode).toBe(409);
        expect(res.json().error).toBe('community_dissolved');
        await a.close();
    });
    it('POST /decision — 200 for an internal scope on an active community', async () => {
        const { a } = app({ ctx: aliceCtx(), rows: activeCommunity(), memberRows: [{ '1': 1 }] });
        const res = await a.inject({ method: 'POST', url: `/api/v1/community/${CID}/decision`, payload: { scope: 'membership_policy' } });
        expect(res.statusCode).toBe(200);
        await a.close();
    });
    it('🔒 POST /decision — 403 out_of_scope when trying to legislate civic law', async () => {
        const { a } = app({ ctx: aliceCtx(), rows: activeCommunity(), memberRows: [{ '1': 1 }] });
        const res = await a.inject({ method: 'POST', url: `/api/v1/community/${CID}/decision`, payload: { scope: 'civic_law' } });
        expect(res.statusCode).toBe(403);
        expect(res.json().error).toBe('out_of_scope');
        await a.close();
    });
    it('POST /decision — 404 unknown_community / 409 community_dissolved', async () => {
        const { a: a404 } = app({ ctx: aliceCtx(), rows: [], memberRows: [{ '1': 1 }] });
        const r404 = await a404.inject({ method: 'POST', url: `/api/v1/community/${CID}/decision`, payload: { scope: 'membership_policy' } });
        expect(r404.statusCode).toBe(404);
        expect(r404.json().error).toBe('unknown_community');
        await a404.close();

        const { a: a409 } = app({ ctx: aliceCtx(), rows: activeCommunity(CHARTER, 'dissolved'), memberRows: [{ '1': 1 }] });
        const r409 = await a409.inject({ method: 'POST', url: `/api/v1/community/${CID}/decision`, payload: { scope: 'membership_policy' } });
        expect(r409.statusCode).toBe(409);
        expect(r409.json().error).toBe('community_dissolved');
        await a409.close();
    });
    it('POST /dissolve — 200 for the founder (emits 1 audit event)', async () => {
        const { a, audit } = app({ ctx: aliceCtx(), rows: activeCommunity(), dissolveAffected: 1 }); // founder = ALICE
        const res = await a.inject({ method: 'POST', url: `/api/v1/community/${CID}/dissolve` });
        expect(res.statusCode).toBe(200);
        expect(audit.query({ eventType: 'community.dissolved' })).toHaveLength(1);
        await a.close();
    });
    it('POST /dissolve — 409 when concurrent dissolve wins (affectedRows === 0, emits 0 audit events)', async () => {
        const { a, audit } = app({ ctx: aliceCtx(), rows: activeCommunity(), dissolveAffected: 0 });
        const res = await a.inject({ method: 'POST', url: `/api/v1/community/${CID}/dissolve` });
        expect(res.statusCode).toBe(409);
        expect(res.json().error).toBe('community_dissolved');
        expect(audit.query({ eventType: 'community.dissolved' })).toHaveLength(0);
        await a.close();
    });
    it('POST /dissolve — 403 for a non-founder', async () => {
        const { a } = app({ ctx: aliceCtx(), rows: [{ community_id: CID, founder_civic_did: 'did:civic:noesis:bob', name: 'x', charter_json: JSON.stringify(CHARTER), charter_hash: 'h', status: 'active', founded_tick: 1 }] });
        const res = await a.inject({ method: 'POST', url: `/api/v1/community/${CID}/dissolve` });
        expect(res.statusCode).toBe(403);
        await a.close();
    });
});

describe('My Nous directory', () => {
    it('returns public fields and charter without the founder DID', async () => {
        const rows = [{ ...activeCommunity()[0], purpose: 'study', member_count: 2 }];
        const { a } = app({ rows });
        const res = await a.inject({ method: 'GET', url: '/api/v1/communities' });
        expect(res.json()).toEqual({ communities: [{ community_id: CID, name: 'Stoics', purpose: 'study', member_count: 2, charter: CHARTER }] });
        await a.close();
    });
    // P-PULSE-03 regression, seed 151203: an active charter with a 1 wei fee.
    it.each([[null, 'open', 401], [aliceCtx(), 'open', 201], [aliceCtx(), 'approval_required', 409],
        [aliceCtx(), { bios_fee: 1 }, 409]] as const)('requires civic identity and an open charter %j %j', async (ctx, membership, code) => {
        const { a } = app({ ctx, rows: activeCommunity({ ...CHARTER, membership }) });
        const res = await a.inject({ method: 'POST', url: `/api/v1/community/${CID}/join-open` });
        expect(res.statusCode).toBe(code);
        await a.close();
    });
});

// P-PULSE-03. Read an open listing, then change its charter before the locked join.
it('join-open checks the locked row and never pays or requests approval', async () => {
    const seed = Number(process.env.PBT_SEED ?? 151203);
    const numRuns = Number(process.env.PBT_RUNS ?? 10000);
    console.log('P-PULSE-03', { seed, numRuns });
    await fc.assert(fc.asyncProperty(
        fc.oneof(fc.constant('open'), fc.constant('approval_required'), fc.record({ bios_fee: fc.integer({ min: 1, max: 100 }) })),
        fc.boolean(),
        async (membership, dissolved) => {
            let rows = activeCommunity();
            let writes = 0;
            const accounts = makeAccountsPool({ otherQuery: sql => {
                if (/FROM communities/i.test(sql)) {
                    if (!/AS member_count/i.test(sql) && !/FOR UPDATE/i.test(sql)) throw new Error('missing lock');
                    return [rows as unknown as RowDataPacket[], {}];
                }
                if (/INSERT INTO community_members/i.test(sql)) writes++;
                return [[], {}];
            } });
            accounts.seedAccount(ALICE, 100);
            const store = new CommunityStore(accounts.pool, new AuditChain());
            const [listed] = await store.directory('genesis');
            rows = activeCommunity({ ...CHARTER, membership }, dissolved ? 'dissolved' : 'active');
            const result = await store.join({ gridName: 'genesis', communityId: listed!.community_id, memberDid: ALICE, tick: 1, openOnly: true });
            const accepted = !dissolved && membership === 'open';
            return result.ok === accepted && writes === Number(accepted) && accounts.balanceOf(ALICE) === 100n;
        },
    ), { seed, numRuns });
}, 30000);
