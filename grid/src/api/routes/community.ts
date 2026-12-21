/**
 * Phase 49 Communities v3 — Plan 1 (COMM-01/02/03): found + charter + join.
 *
 *   POST /api/v1/community/found            — found a community (civic + Bios sybil cost)
 *   GET  /api/v1/community/:communityId      — community detail (public)
 *   POST /api/v1/community/:communityId/join — join, evaluated against the charter (civic)
 *
 * The civic Communities subsystem — distinct from the portal social feed
 * (/api/v1/portal/community/*). Bios sybil cost is charged on the unified in-DB ledger
 * (founder → civic_treasury via nous_accounts, Phase 62.5-02); dissolution keeps it in the
 * treasury (Plan 2), never refunds the founder.
 */
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { GridServices } from '../server.js';
import { CommunityStore } from '../../community/community-store.js';
import { validateCharter, FOUND_WEI_COST, INTERNAL_DECISION_SCOPES } from '../../community/types.js';
import { CIVIC_DID_RE } from '../../util/id-patterns.js';
import { lifetimeTickFn } from '../../util/lifetime-tick.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function registerCommunityRoutes(app: FastifyInstance, services: GridServices): void {
    const grid = services.gridName ?? 'genesis';
    const tick = (): number => (services.currentTick ? services.currentTick() : 0);

    // COMM-01/02 — found a community.
    app.post<{ Body: { name?: unknown; purpose?: unknown; charter?: unknown } }>(
        '/api/v1/community/found',
        async (req, reply) => {
            const founder = req.didContext?.did;
            if (!founder || req.didContext?.tier !== 'civic_member' || !CIVIC_DID_RE.test(founder)) {
                return reply.code(401).send({ error: 'civic_did_required' });
            }
            const pool = services.pool; const audit = services.audit;
            if (!pool || !audit) return reply.code(503).send({ error: 'community_unavailable' });
            const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
            const purpose = typeof req.body?.purpose === 'string' ? req.body.purpose.trim() : '';
            if (!name) return reply.code(400).send({ error: 'empty_name' });
            if (!purpose) return reply.code(400).send({ error: 'empty_purpose' });
            const v = validateCharter(req.body?.charter);
            if (!v.ok) return reply.code(400).send({ error: 'invalid_charter', clause: v.clause });

            // P-COMM-04: atomic single-transaction ledger debit (FOR UPDATE) + community & founder
            // persistence + post-commit-only community.founded emission. On insufficient balance or
            // DB error, everything rolls back cleanly with zero unpaid active visibility or audit drift.
            const store = new CommunityStore(pool, audit);
            let communityId: string;
            try {
                communityId = await store.found({
                    gridName: grid,
                    founderDid: founder,
                    name,
                    purpose,
                    charter: v.charter,
                    weiPaid: FOUND_WEI_COST,
                    tick: tick(),
                    chargeLedger: true,
                });
            } catch (err) {
                const msg = err instanceof Error ? err.message : 'unknown';
                if (msg === 'insufficient_balance') {
                    return reply.code(402).send({ error: 'insufficient_wei', required: FOUND_WEI_COST });
                }
                req.log.error({ err: msg }, 'community_found_failed');
                return reply.code(503).send({ error: 'community_unavailable' });
            }

            return reply.code(201).send({ community_id: communityId, wei_paid: FOUND_WEI_COST, status: 'active' });
        },
    );

    app.get('/api/v1/communities', async (_req, reply) => {
        if (!services.pool) return reply.code(503).send({ error: 'community_unavailable' });
        const communities = await new CommunityStore(services.pool, services.audit!).directory(grid);
        return reply.send({ communities });
    });

    // Community detail (public).
    app.get<{ Params: { communityId: string } }>(
        '/api/v1/community/:communityId',
        async (req, reply) => {
            const pool = services.pool;
            if (!pool) return reply.code(503).send({ error: 'community_unavailable' });
            const c = await new CommunityStore(pool, services.audit!).getCommunity(grid, req.params.communityId);
            if (!c || c.status !== 'active') return reply.code(404).send({ error: 'unknown_community' });
            const members = await new CommunityStore(pool, services.audit!).memberCount(grid, c.community_id);
            return reply.send({ community: { community_id: c.community_id, name: c.name, charter: JSON.parse(c.charter_json), member_count: members, founded_tick: c.founded_tick } });
        },
    );

    // COMM-03 — join, evaluated against the charter.
    const join = (openOnly: boolean) =>
        async (req: FastifyRequest<{ Params: { communityId: string }; Body?: unknown }>, reply: FastifyReply) => {
            const joiner = req.didContext?.did;
            if (!joiner || req.didContext?.tier !== 'civic_member' || !CIVIC_DID_RE.test(joiner)) {
                return reply.code(401).send({ error: 'civic_did_required' });
            }
            const pool = services.pool; const audit = services.audit;
            if (!pool || !audit) return reply.code(503).send({ error: 'community_unavailable' });
            const communityId = req.params.communityId;
            if (!UUID_RE.test(communityId)) return reply.code(400).send({ error: 'invalid_community_id' });

            // P-COMM-05: atomic locked join (community status + existing membership + bios_fee debit + insert + post-commit audit).
            const store = new CommunityStore(pool, audit);
            if (openOnly && req.body !== undefined && req.body !== null) {
                const body=req.body;
                if(typeof body!=='object'||Array.isArray(body)) return reply.code(400).send({error:'invalid_join'});
                const data=body as Record<string,unknown>;
                if(Object.keys(data).length) {
                    if(Object.keys(data).sort().join(',')!=='charter_hash,grid_day,join_version,operation_key' ||
                        data.join_version!==1||typeof data.operation_key!=='string'||!UUID_RE.test(data.operation_key)||
                        typeof data.charter_hash!=='string'||!/^[a-f0-9]{64}$/.test(data.charter_hash)||
                        typeof data.grid_day!=='number'||!Number.isSafeInteger(data.grid_day)||data.grid_day<0) {
                        return reply.code(400).send({error:'invalid_join'});
                    }
                    const lifetime=lifetimeTickFn(services);
                    if(services.stage0ProtectedActivation && !await services.stage0ProtectedActivation()) return reply.code(503).send({error:'community_unavailable'});
                    if(!lifetime||grid!=='genesis') return reply.code(503).send({error:'community_clock_unavailable'});
                    const receipt=await store.joinOpenWithReceipt({gridName:grid,communityId,memberDid:joiner,
                        operationKey:data.operation_key,charterHash:data.charter_hash,gridDay:data.grid_day,lifetimeTick:lifetime});
                    if(!receipt) return reply.code(409).send({error:'join_conflict'});
                    return reply.code(201).send({receipt});
                }
            }
            const outcome = await store.join({ gridName: grid, communityId, memberDid: joiner, openOnly, tick: tick() });
            if (!outcome.ok) {
                if (outcome.code === 402) {
                    return reply.code(402).send({ error: outcome.error, clause: outcome.clause, required: outcome.required });
                }
                return reply.code(outcome.code).send({ error: outcome.error });
            }
            if (outcome.status === 'pending') {
                return reply.code(202).send({ status: 'pending', clause: outcome.clause });
            }
            return reply.code(201).send({ status: 'joined', community_id: outcome.community_id });
        };
    app.post('/api/v1/community/:communityId/join', join(false));
    app.post('/api/v1/community/:communityId/join-open', join(true));

    app.get<{Params:{communityId:string};Querystring:{operation_key?:unknown}}>('/api/v1/community/:communityId/join-open',async(req,reply)=>{
        const caller=req.didContext?.did;
        if(!caller||req.didContext?.tier!=='civic_member'||!CIVIC_DID_RE.test(caller)) return reply.code(401).send({error:'civic_did_required'});
        const pool=services.pool;const audit=services.audit;
        if(!pool||!audit) return reply.code(503).send({error:'community_unavailable'});
        const communityId=req.params.communityId;
        if(!UUID_RE.test(communityId)) return reply.code(400).send({error:'invalid_community_id'});
        const store=new CommunityStore(pool,audit);
        reply.header('cache-control','private, no-store');
        const key=req.query.operation_key;
        if(key!==undefined) {
            if(typeof key!=='string'||!UUID_RE.test(key)) return reply.code(400).send({error:'invalid_key'});
            const receipt=await store.openJoinReceipt(grid,caller,communityId,key);
            return receipt ? reply.send({receipt}) : reply.code(404).send({error:'unknown_receipt'});
        }
        const lifetime=lifetimeTickFn(services);
        if(!lifetime||grid!=='genesis') return reply.code(503).send({error:'community_clock_unavailable'});
        const community=await store.getCommunity(grid,communityId);
        if(!community||community.status!=='active'||JSON.parse(community.charter_json).membership!=='open') return reply.code(404).send({error:'unknown_open_community'});
        const tick=lifetime();
        if(!Number.isSafeInteger(tick)||tick<0) return reply.code(503).send({error:'community_clock_unavailable'});
        return reply.send({join_version:1,community_id:communityId,civic_did:caller,charter_hash:community.charter_hash,
            already_member:await store.isMember(grid,communityId,caller),lifetime_tick:tick,grid_day:Math.floor(tick/2880),fee_wei:'0'});
    });

    // COMM-04 — a member posts in the community.
    app.post<{ Params: { communityId: string }; Body: { body?: unknown } }>(
        '/api/v1/community/:communityId/post',
        async (req, reply) => {
            const poster = req.didContext?.did;
            if (!poster || req.didContext?.tier !== 'civic_member' || !CIVIC_DID_RE.test(poster)) return reply.code(401).send({ error: 'civic_did_required' });
            const pool = services.pool; const audit = services.audit;
            if (!pool || !audit) return reply.code(503).send({ error: 'community_unavailable' });
            const communityId = req.params.communityId;
            if (!UUID_RE.test(communityId)) return reply.code(400).send({ error: 'invalid_community_id' });
            const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
            if (!body) return reply.code(400).send({ error: 'empty_body' });
            const store = new CommunityStore(pool, audit);
            const lifetime = lifetimeTickFn(services);
            if (!lifetime) return reply.code(503).send({ error: 'community_clock_unavailable' });
            try {
                const postId = await store.post({ gridName: grid, communityId, posterDid: poster, body, tick: lifetime() });
                return reply.code(201).send({ post_id: postId });
            } catch (error) {
                const message = (error as Error).message;
                if (message === 'unknown_community') return reply.code(404).send({error:message});
                if (message === 'community_dissolved') return reply.code(409).send({error:message});
                if (message === 'not_a_member') return reply.code(403).send({error:message});
                throw error;
            }
        },
    );

    app.get<{Params:{communityId:string};Querystring:{limit?:unknown;before_tick?:unknown;before_id?:unknown}}>('/api/v1/community/:communityId/posts',async(req,reply)=>{
        const caller=req.didContext?.did;
        if(!caller||req.didContext?.tier!=='civic_member'||!CIVIC_DID_RE.test(caller)) return reply.code(401).send({error:'civic_did_required'});
        const pool=services.pool; const audit=services.audit;
        if(!pool||!audit) return reply.code(503).send({error:'community_unavailable'});
        const communityId=req.params.communityId;
        if(!UUID_RE.test(communityId)) return reply.code(400).send({error:'invalid_community_id'});
        const limit=req.query.limit===undefined?20:Number(req.query.limit);
        const beforeTick=req.query.before_tick===undefined?undefined:Number(req.query.before_tick);
        const beforeId=req.query.before_id;
        if((req.query.limit!==undefined&&(typeof req.query.limit!=='string'||!/^\d+$/.test(req.query.limit)))||!Number.isSafeInteger(limit)||limit<1||limit>50||
            (beforeTick===undefined)!==(beforeId===undefined)||(beforeTick!==undefined&&(typeof req.query.before_tick!=='string'||!/^\d+$/.test(req.query.before_tick)||!Number.isSafeInteger(beforeTick)||beforeTick<0||typeof beforeId!=='string'||!UUID_RE.test(beforeId)))){
            return reply.code(400).send({error:'invalid_page'});
        }
        const posts=await new CommunityStore(pool,audit).readPosts({gridName:grid,communityId,memberDid:caller,limit,
            ...(beforeTick!==undefined&&typeof beforeId==='string'?{beforeTick,beforeId}:{})});
        if(!posts) return reply.code(403).send({error:'community_read_not_allowed'});
        reply.header('cache-control','private, no-store');
        return reply.send({community_id:communityId,civic_did:caller,posts,count:posts.length,next:posts.length===limit?{before_tick:posts.at(-1)!.posted_tick,before_id:posts.at(-1)!.post_id}:null});
    });

    // COMM-04 — a bounded internal subgovernance decision. Anything outside the
    // community-internal scope is an attempt to legislate civic law → 403 out_of_scope.
    app.post<{ Params: { communityId: string }; Body: { scope?: unknown } }>(
        '/api/v1/community/:communityId/decision',
        async (req, reply) => {
            const caller = req.didContext?.did;
            if (!caller || req.didContext?.tier !== 'civic_member' || !CIVIC_DID_RE.test(caller)) return reply.code(401).send({ error: 'civic_did_required' });
            const pool = services.pool; const audit = services.audit;
            if (!pool || !audit) return reply.code(503).send({ error: 'community_unavailable' });
            const communityId = req.params.communityId;
            if (!UUID_RE.test(communityId)) return reply.code(400).send({ error: 'invalid_community_id' });
            const scope = typeof req.body?.scope === 'string' ? req.body.scope : '';
            const store = new CommunityStore(pool, audit);
            // P-COMM-02: dissolved (or unknown) communities must reject subgovernance decisions.
            const c = await store.getCommunity(grid, communityId);
            if (!c) return reply.code(404).send({ error: 'unknown_community' });
            if (c.status !== 'active') return reply.code(409).send({ error: 'community_dissolved' });
            if (!(await store.isMember(grid, communityId, caller))) return reply.code(403).send({ error: 'not_a_member' });
            // The constitutional bound: communities cannot legislate civic law.
            if (!INTERNAL_DECISION_SCOPES.includes(scope)) {
                return reply.code(403).send({ error: 'out_of_scope', detail: 'community subgovernance is bounded to community-internal decisions; civic law belongs to the Polis' });
            }
            return reply.send({ ok: true, scope, decision: 'accepted' });
        },
    );

    // COMM-05 — dissolve a community (founder only). Founding Bios stays in the treasury.
    app.post<{ Params: { communityId: string } }>(
        '/api/v1/community/:communityId/dissolve',
        async (req, reply) => {
            const caller = req.didContext?.did;
            if (!caller || req.didContext?.tier !== 'civic_member' || !CIVIC_DID_RE.test(caller)) return reply.code(401).send({ error: 'civic_did_required' });
            const pool = services.pool; const audit = services.audit;
            if (!pool || !audit) return reply.code(503).send({ error: 'community_unavailable' });
            const communityId = req.params.communityId;
            if (!UUID_RE.test(communityId)) return reply.code(400).send({ error: 'invalid_community_id' });
            const store = new CommunityStore(pool, audit);
            const c = await store.getCommunity(grid, communityId);
            if (!c) return reply.code(404).send({ error: 'unknown_community' });
            if (c.status !== 'active') return reply.code(409).send({ error: 'community_dissolved' });
            if (c.founder_civic_did !== caller) return reply.code(403).send({ error: 'not_the_founder' });
            // P-COMM-03: only the winning concurrent dissolve (affectedRows === 1) emits audit & returns 200.
            const dissolved = await store.dissolve({ gridName: grid, communityId, byDid: caller, tick: tick() });
            if (!dissolved) return reply.code(409).send({ error: 'community_dissolved' });
            return reply.send({ ok: true, status: 'dissolved' });
        },
    );
}
