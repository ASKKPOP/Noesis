/**
 * P-COMM-01..03 & P-LIB-CURATOR-01..02 — Stateful & Route Property-Based Tests.
 *
 * Class A (correctness-critical):
 *   - 1,000 stateful sequences per property per seed
 *   - Verified across 10 seeds (20261213..20261222)
 *
 * Exercises the REAL:
 *   - CommunityStore (grid/src/community/community-store.ts)
 *   - registerCommunityRoutes (grid/src/api/routes/community.ts)
 *   - LibraryStore (grid/src/library/library-store.ts)
 *   - registerLibraryRoutes (grid/src/api/routes/library.ts)
 *   - NousAccountStore / IrsStore via makeAccountsPool
 *   - AuditChain (grid/src/audit/chain.ts)
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import Fastify from 'fastify';
import type { RowDataPacket } from 'mysql2/promise';
import { AuditChain } from '../../src/audit/chain.js';
import { CommunityStore, type CommunityRow } from '../../src/community/community-store.js';
import { registerCommunityRoutes } from '../../src/api/routes/community.js';
import { FOUND_WEI_COST, type Charter, type MembershipCriteria } from '../../src/community/types.js';
import { LibraryStore, type CuratorRow } from '../../src/library/library-store.js';
import { startSession } from '../../src/api/portal/auth.js';
import { GOV_SESSION_ISSUER_DID } from '../../src/civic-registry/government-session.js';

let libPayJwtPromise: Promise<string> | null = null;
const getLibPayJwt = (): Promise<string> => {
    libPayJwtPromise ??= startSession({ iss: GOV_SESSION_ISSUER_DID, legislation_ref: 'bill-lib-curator' }, 3600);
    return libPayJwtPromise;
};
import { registerLibraryRoutes } from '../../src/api/routes/library.js';
import { makeAccountsPool } from '../helpers/accounts-pool.js';
import type { GridServices } from '../../src/api/server.js';
import type { DIDContext } from '../../src/api/preHandlers/types.js';

const SEED = Number(process.env.FC_SEED ?? 20261213);
const RUNS = Number(process.env.FC_RUNS ?? 1_000);

console.log(`[P-COMM-01..03 / P-LIB-CURATOR-01..02] seed=${SEED} runs=${RUNS}`);

const USERS = [
    'did:civic:noesis:alice',
    'did:civic:noesis:bob',
    'did:civic:noesis:carol',
] as const;

const CURATORS = [
    'did:civic:noesis:cur1',
    'did:civic:noesis:cur2',
    'did:civic:noesis:cur3',
] as const;

interface MemberRec {
    grid_name: string;
    community_id: string;
    member_civic_did: string;
    role: string;
    status: 'active' | 'pending';
    joined_tick: number;
}

interface StoredCurator extends CuratorRow {
    grid_name: string;
    elected_at_tick: number;
}

function makeStatefulCommunityRig(initialBalances: Record<string, bigint>) {
    const communities = new Map<string, CommunityRow & { grid_name: string }>();
    const members = new Map<string, MemberRec>();
    const posts: { post_id: string; community_id: string; poster_civic_did: string }[] = [];
    let nowTick = 1;

    const accts = makeAccountsPool({
        otherQuery: (sql, params) => {
            const p = params ?? [];
            if (/INSERT INTO communities\b/i.test(sql)) {
                const [cid, gridName, founderDid, name, _purpose, charterJson, charterHash, _weiPaid, foundedTick] = p;
                communities.set(String(cid), {
                    grid_name: String(gridName),
                    community_id: String(cid),
                    founder_civic_did: String(founderDid),
                    name: String(name),
                    charter_json: String(charterJson),
                    charter_hash: String(charterHash),
                    status: 'active',
                    founded_tick: Number(foundedTick),
                });
                return [{ affectedRows: 1 } as unknown as RowDataPacket[], {}];
            }
            if (/SELECT community_id, founder_civic_did/i.test(sql)) {
                const [gridName, cid] = p;
                const row = communities.get(String(cid));
                return [row && row.grid_name === String(gridName) ? [row as unknown as RowDataPacket] : [], {}];
            }
            if (/INSERT INTO community_members\b/i.test(sql)) {
                // Founder insert has 4 params (grid, cid, did, tick); addMember has 5 params (grid, cid, did, status, tick).
                const isFounder = /'founder'/i.test(sql);
                const gridName = String(p[0]);
                const cid = String(p[1]);
                const did = String(p[2]);
                const incomingStatus: 'active' | 'pending' = isFounder ? 'active' : (String(p[3]) as 'active' | 'pending');
                const joinedTick = Number(isFounder ? p[3] : p[4]);
                const key = `${gridName}:${cid}:${did}`;
                const existing = members.get(key);
                if (!existing) {
                    members.set(key, {
                        grid_name: gridName,
                        community_id: cid,
                        member_civic_did: did,
                        role: isFounder ? 'founder' : 'member',
                        status: incomingStatus,
                        joined_tick: joinedTick,
                    });
                } else if (/ON DUPLICATE KEY UPDATE/i.test(sql)) {
                    // Faithfully evaluate the SQL guard so V-6 mutations reverting the guard are caught.
                    const hasActiveGuard = /CASE\s+WHEN\s+status\s*=\s*'active'\s+THEN\s+'active'/i.test(sql)
                        || /IF\(\s*status\s*=\s*'active'\s*,\s*'active'/i.test(sql);
                    existing.status = hasActiveGuard && existing.status === 'active' ? 'active' : incomingStatus;
                }
                return [{ affectedRows: 1 } as unknown as RowDataPacket[], {}];
            }
            if (/SELECT 1 FROM community_members/i.test(sql)) {
                const [gridName, cid, did] = p;
                const rec = members.get(`${String(gridName)}:${String(cid)}:${String(did)}`);
                return [rec && rec.status === 'active' ? [{ '1': 1 } as unknown as RowDataPacket] : [], {}];
            }
            if (/SELECT status FROM communities/i.test(sql)) {
                const [gridName,cid]=p; const row=communities.get(String(cid));
                return [row&&row.grid_name===String(gridName)?[{status:row.status}] as RowDataPacket[]:[],{}];
            }
            if (/SELECT status FROM community_members/i.test(sql)) {
                const [gridName,cid,did]=p;const row=members.get(`${String(gridName)}:${String(cid)}:${String(did)}`);
                return [row?[{status:row.status}] as RowDataPacket[]:[],{}];
            }
            if (/SELECT COUNT\(\*\) AS n FROM community_members/i.test(sql)) {
                const [gridName, cid] = p;
                let n = 0;
                for (const m of members.values()) {
                    if (m.grid_name === String(gridName) && m.community_id === String(cid) && m.status === 'active') n++;
                }
                return [[{ n } as unknown as RowDataPacket], {}];
            }
            if (/INSERT INTO civic_community_posts\b/i.test(sql)) {
                const [postId, _gridName, cid, posterDid] = p;
                posts.push({ post_id: String(postId), community_id: String(cid), poster_civic_did: String(posterDid) });
                return [{ affectedRows: 1 } as unknown as RowDataPacket[], {}];
            }
            if (/UPDATE communities SET status = 'dissolved'/i.test(sql)) {
                const [gridName, cid] = p;
                const row = communities.get(String(cid));
                if (row && row.grid_name === String(gridName) && row.status === 'active') {
                    row.status = 'dissolved';
                    return [{ affectedRows: 1 } as unknown as RowDataPacket[], {}];
                }
                return [{ affectedRows: 0 } as unknown as RowDataPacket[], {}];
            }
            return [[], {}];
        },
    });

    for (const [did, bal] of Object.entries(initialBalances)) {
        accts.seedAccount(did, bal);
    }

    const audit = new AuditChain();
    const services = {
        gridName: 'genesis',
        currentTick: () => nowTick,
        pool: accts.pool,
        audit,
    } as unknown as GridServices;

    const app = Fastify({ logger: false });
    app.addHook('onRequest', async (req) => {
        const hdr = req.headers['x-test-did'];
        if (typeof hdr === 'string') {
            req.didContext = { did: hdr, tier: 'civic_member' } satisfies DIDContext;
        }
    });
    registerCommunityRoutes(app, services);

    return {
        app,
        accts,
        audit,
        store: new CommunityStore(accts.pool, audit),
        communities,
        members,
        posts,
        advanceTick: () => { nowTick += 1; },
    };
}

function makeStatefulLibraryRig(initialTreasury: bigint) {
    const curators = new Map<string, StoredCurator>();
    const frozen = new Set<string>();
    let nowTick = 1;

    const accts = makeAccountsPool({
        otherQuery: (sql, params) => {
            const p = params ?? [];
            if (/INSERT INTO library_curators\b/i.test(sql)) {
                const [gridName, did, startTick, endTick, electedTick] = p;
                curators.set(`${String(gridName)}:${String(did)}`, {
                    grid_name: String(gridName),
                    curator_civic_did: String(did),
                    term_start_tick: Number(startTick),
                    term_end_tick: Number(endTick),
                    status: 'active',
                    elected_at_tick: Number(electedTick),
                });
                return [{ affectedRows: 1 } as unknown as RowDataPacket[], {}];
            }
            if (/SELECT curator_civic_did, term_start_tick, term_end_tick, status FROM library_curators/i.test(sql)) {
                const gridName = String(p[0]);
                // Faithfully evaluate SQL term_end_tick > ? so V-6 mutations omitting it are caught.
                const hasTermFilter = /term_end_tick\s*>\s*\?/i.test(sql);
                const tickParam = hasTermFilter ? Number(p[1]) : -Infinity;
                const rows: StoredCurator[] = [];
                for (const c of curators.values()) {
                    if (c.grid_name === gridName && c.status === 'active' && (!hasTermFilter || c.term_end_tick > tickParam)) {
                        rows.push(c);
                    }
                }
                rows.sort((a, b) => b.elected_at_tick - a.elected_at_tick);
                return [rows as unknown as RowDataPacket[], {}];
            }
            if (/SELECT 1 FROM library_curators/i.test(sql)) {
                const [gridName, did, tickParam] = p;
                const c = curators.get(`${String(gridName)}:${String(did)}`);
                const ok = Boolean(c && c.status === 'active' && c.term_end_tick > Number(tickParam));
                return [ok ? [{ '1': 1 } as unknown as RowDataPacket] : [], {}];
            }
            return [[], {}];
        },
    });
    accts.seedTreasury(initialTreasury);

    const audit = new AuditChain();
    const civicDidStore = {
        get: async (_g: string, did: string) => ({ status: 'active', frozen: frozen.has(did) }),
    };
    const services = {
        gridName: 'genesis',
        currentTick: () => nowTick,
        pool: accts.pool,
        audit,
        civicDidStore,
    } as unknown as GridServices;

    const app = Fastify({ logger: false });
    app.addHook('onRequest', async (req) => {
        req.didContext = { did: 'did:gov:noesis:session', tier: 'government' } satisfies DIDContext;
        if (req.headers.authorization === undefined) {
            req.headers.authorization = `Bearer ${await getLibPayJwt()}`;
        }
    });
    registerLibraryRoutes(app, services);

    return {
        app,
        accts,
        audit,
        store: new LibraryStore(accts.pool, audit),
        curators,
        frozen,
        getTick: () => nowTick,
        advanceTick: (delta: number) => { nowTick += delta; },
    };
}

describe('P-COMM-01..03 — Community membership, dissolved-write, and single-dissolve guards', () => {
    const charterArb: fc.Arbitrary<MembershipCriteria> = fc.oneof(
        fc.constant('open' as const),
        fc.constant('approval_required' as const),
        fc.integer({ min: 10, max: 200 }).map((bios_fee) => ({ bios_fee })),
    );

    type CommOp =
        | { kind: 'join'; userIdx: number }
        | { kind: 'directAdd'; userIdx: number; status: 'active' | 'pending' }
        | { kind: 'post'; userIdx: number }
        | { kind: 'decision'; userIdx: number; internal: boolean }
        | { kind: 'dissolve'; userIdx: number };

    const opArb: fc.Arbitrary<CommOp> = fc.oneof(
        fc.record({ kind: fc.constant('join' as const), userIdx: fc.integer({ min: 0, max: 2 }) }),
        fc.record({
            kind: fc.constant('directAdd' as const),
            userIdx: fc.integer({ min: 0, max: 2 }),
            status: fc.constantFrom('active' as const, 'pending' as const),
        }),
        fc.record({ kind: fc.constant('post' as const), userIdx: fc.integer({ min: 0, max: 2 }) }),
        fc.record({
            kind: fc.constant('decision' as const),
            userIdx: fc.integer({ min: 0, max: 2 }),
            internal: fc.boolean(),
        }),
        fc.record({ kind: fc.constant('dissolve' as const), userIdx: fc.integer({ min: 0, max: 2 }) }),
    );

    it('preserves P-COMM-01, P-COMM-02, and P-COMM-03 across every generated sequence', async () => {
        await fc.assert(
            fc.asyncProperty(
                charterArb,
                fc.array(opArb, { minLength: 1, maxLength: 12 }),
                async (membership, ops) => {
                    const rig = makeStatefulCommunityRig({
                        [USERS[0]]: BigInt(FOUND_WEI_COST * 5),
                        [USERS[1]]: BigInt(500),
                        [USERS[2]]: BigInt(500),
                    });
                    const charter: Charter = {
                        membership,
                        subgovernance: 'founder_led',
                        conduct_rules: 'be kind',
                        exit_terms: 'leave anytime',
                    };
                    const foundRes = await rig.app.inject({
                        method: 'POST',
                        url: '/api/v1/community/found',
                        headers: { 'x-test-did': USERS[0] },
                        payload: { name: 'Stoics', purpose: 'study', charter },
                    });
                    expect(foundRes.statusCode).toBe(201);
                    const cid = String(foundRes.json().community_id);

                    const everActive = new Set<string>([USERS[0]]);
                    let dissolved = false;

                    for (const op of ops) {
                        const actor = USERS[op.userIdx];
                        rig.advanceTick();

                        if (op.kind === 'join') {
                            const balBefore = rig.accts.balanceOf(actor);
                            const wasActive = everActive.has(actor);
                            const res = await rig.app.inject({
                                method: 'POST',
                                url: `/api/v1/community/${cid}/join`,
                                headers: { 'x-test-did': actor },
                            });
                            if (dissolved) {
                                expect(res.statusCode).toBe(409);
                                expect(res.json().error).toBe('community_dissolved');
                                expect(rig.accts.balanceOf(actor)).toBe(balBefore);
                            } else if (wasActive) {
                                // P-COMM-01: no double charge, no downgrade.
                                expect(res.statusCode).toBe(409);
                                expect(res.json().error).toBe('already_member');
                                expect(rig.accts.balanceOf(actor)).toBe(balBefore);
                            } else if (membership === 'approval_required') {
                                expect(res.statusCode).toBe(202);
                                expect(rig.accts.balanceOf(actor)).toBe(balBefore);
                            } else {
                                expect(res.statusCode).toBe(201);
                                everActive.add(actor);
                                if (typeof membership === 'object') {
                                    expect(rig.accts.balanceOf(actor)).toBe(balBefore - BigInt(membership.bios_fee));
                                }
                            }
                        } else if (op.kind === 'directAdd') {
                            await rig.store.addMember({
                                gridName: 'genesis',
                                communityId: cid,
                                memberDid: actor,
                                status: op.status,
                                tick: 10,
                            });
                            if (op.status === 'active') everActive.add(actor);
                        } else if (op.kind === 'post') {
                            const postsBefore = rig.posts.length;
                            const res = await rig.app.inject({
                                method: 'POST',
                                url: `/api/v1/community/${cid}/post`,
                                headers: { 'x-test-did': actor },
                                payload: { body: 'note' },
                            });
                            if (dissolved) {
                                // P-COMM-02: dissolved community rejects posts.
                                expect(res.statusCode).toBe(409);
                                expect(res.json().error).toBe('community_dissolved');
                                expect(rig.posts.length).toBe(postsBefore);
                            } else if (everActive.has(actor)) {
                                expect(res.statusCode).toBe(201);
                                expect(rig.posts.length).toBe(postsBefore + 1);
                            } else {
                                expect(res.statusCode).toBe(403);
                                expect(rig.posts.length).toBe(postsBefore);
                            }
                        } else if (op.kind === 'decision') {
                            const res = await rig.app.inject({
                                method: 'POST',
                                url: `/api/v1/community/${cid}/decision`,
                                headers: { 'x-test-did': actor },
                                payload: { scope: op.internal ? 'membership_policy' : 'civic_law' },
                            });
                            if (dissolved) {
                                // P-COMM-02: dissolved community rejects decisions.
                                expect(res.statusCode).toBe(409);
                                expect(res.json().error).toBe('community_dissolved');
                            } else if (!everActive.has(actor)) {
                                expect(res.statusCode).toBe(403);
                            } else {
                                expect(res.statusCode).toBe(op.internal ? 200 : 403);
                            }
                        } else {
                            // dissolve (including direct store concurrent dissolve check)
                            const res = await rig.app.inject({
                                method: 'POST',
                                url: `/api/v1/community/${cid}/dissolve`,
                                headers: { 'x-test-did': actor },
                            });
                            if (dissolved) {
                                expect(res.statusCode).toBe(409);
                                // Also verify direct store dissolve returns false & emits nothing.
                                const second = await rig.store.dissolve({
                                    gridName: 'genesis',
                                    communityId: cid,
                                    byDid: USERS[0],
                                    tick: 99,
                                });
                                expect(second).toBe(false);
                            } else if (actor !== USERS[0]) {
                                expect(res.statusCode).toBe(403);
                            } else {
                                expect(res.statusCode).toBe(200);
                                dissolved = true;
                            }
                        }

                        // P-COMM-01 invariant: every ever-active member remains active.
                        for (const u of everActive) {
                            expect(await rig.store.isMember('genesis', cid, u)).toBe(true);
                        }
                        // P-COMM-03 invariant: at-most-once community.dissolved audit event.
                        const dissolveEvents = rig.audit.query({ eventType: 'community.dissolved' });
                        expect(dissolveEvents.length).toBe(dissolved ? 1 : 0);
                    }

                    await rig.app.close();
                },
            ),
            { seed: SEED, numRuns: RUNS },
        );
    }, 60_000);
});

describe('P-LIB-CURATOR-01..02 — Library curator term-expiry and payroll DoS resistance', () => {
    type LibOp =
        | { kind: 'elect'; curatorIdx: number; termTicks: number }
        | { kind: 'toggleFreeze'; curatorIdx: number }
        | { kind: 'tick'; delta: number }
        | { kind: 'pay'; rate: number };

    const libOpArb: fc.Arbitrary<LibOp> = fc.oneof(
        fc.record({
            kind: fc.constant('elect' as const),
            curatorIdx: fc.integer({ min: 0, max: 2 }),
            termTicks: fc.integer({ min: 1, max: 10 }),
        }),
        fc.record({
            kind: fc.constant('toggleFreeze' as const),
            curatorIdx: fc.integer({ min: 0, max: 2 }),
        }),
        fc.record({
            kind: fc.constant('tick' as const),
            delta: fc.integer({ min: 1, max: 6 }),
        }),
        fc.record({
            kind: fc.constant('pay' as const),
            rate: fc.integer({ min: 10, max: 200 }),
        }),
    );

    it('preserves P-LIB-CURATOR-01 and P-LIB-CURATOR-02 across every generated sequence', async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.array(libOpArb, { minLength: 1, maxLength: 12 }),
                async (ops) => {
                    const rig = makeStatefulLibraryRig(10_000n);

                    for (const op of ops) {
                        if (op.kind === 'elect') {
                            const did = CURATORS[op.curatorIdx];
                            const res = await rig.app.inject({
                                method: 'POST',
                                url: '/api/v1/library/curators/elect',
                                payload: { curators: [did], term_ticks: op.termTicks },
                            });
                            expect(res.statusCode).toBe(201);
                        } else if (op.kind === 'toggleFreeze') {
                            const did = CURATORS[op.curatorIdx];
                            if (rig.frozen.has(did)) rig.frozen.delete(did);
                            else rig.frozen.add(did);
                        } else if (op.kind === 'tick') {
                            rig.advanceTick(op.delta);
                        } else {
                            const t = rig.getTick();
                            const balancesBefore = new Map(CURATORS.map((d) => [d, rig.accts.balanceOf(d)]));
                            const treasuryBefore = rig.accts.treasuryOf();

                            // Expected active curators strictly matching isActiveCurator(grid, d, t).
                            const expectedActive: string[] = [];
                            for (const d of CURATORS) {
                                if (await rig.store.isActiveCurator('genesis', d, t)) {
                                    expectedActive.push(d);
                                }
                            }
                            const anyActiveFrozen = expectedActive.some((d) => rig.frozen.has(d));

                            const res = await rig.app.inject({
                                method: 'POST',
                                url: '/api/v1/library/curators/pay',
                                payload: { rate_bios: String(op.rate) },
                            });

                            if (expectedActive.length === 0) {
                                expect(res.statusCode).toBe(400);
                                expect(rig.accts.treasuryOf()).toBe(treasuryBefore);
                            } else if (anyActiveFrozen) {
                                expect(res.statusCode).toBe(404);
                                expect(rig.accts.treasuryOf()).toBe(treasuryBefore);
                            } else {
                                // P-LIB-CURATOR-02: even if expired curators are frozen, active curators get paid!
                                const totalPay = BigInt(op.rate) * BigInt(expectedActive.length);
                                if (treasuryBefore < totalPay) {
                                    expect(res.statusCode).toBe(402);
                                    expect(rig.accts.treasuryOf()).toBe(treasuryBefore);
                                } else {
                                    expect(res.statusCode).toBe(200);
                                    expect(res.json().paid).toBe(expectedActive.length);
                                    expect(rig.accts.treasuryOf()).toBe(treasuryBefore - totalPay);
                                    for (const d of CURATORS) {
                                        const before = balancesBefore.get(d) ?? 0n;
                                        if (expectedActive.includes(d)) {
                                            expect(rig.accts.balanceOf(d)).toBe(before + BigInt(op.rate));
                                        } else {
                                            // P-LIB-CURATOR-01: expired/non-active curators NEVER receive wei.
                                            expect(rig.accts.balanceOf(d)).toBe(before);
                                        }
                                    }
                                }
                            }
                        }

                        // P-LIB-CURATOR-01: listCurators(grid, t) === { d | isActiveCurator(grid, d, t) }.
                        const t = rig.getTick();
                        const listed = await rig.store.listCurators('genesis', t);
                        const listedDids = new Set(listed.map((r) => r.curator_civic_did));
                        for (const d of CURATORS) {
                            const active = await rig.store.isActiveCurator('genesis', d, t);
                            expect(listedDids.has(d)).toBe(active);
                        }
                        const httpList = await rig.app.inject({ method: 'GET', url: '/api/v1/library/curators' });
                        expect(httpList.statusCode).toBe(200);
                        expect(httpList.json().count).toBe(listed.length);
                    }

                    await rig.app.close();
                },
            ),
            { seed: SEED, numRuns: RUNS },
        );
    }, 60_000);
});
