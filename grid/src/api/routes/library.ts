/**
 * Phase 48 Library v3 — Plan 1 (CIVLIB-01/02): public reading room + contribute/cite.
 *
 *   GET  /api/v1/library/entries          — visitor reading room (search/category/page)
 *   GET  /api/v1/library/entries/:entryId — full content of one entry (visitor-readable)
 *   POST /api/v1/library/contribute       — Civic-DID contributes (K=3/epoch quota)
 *   POST /api/v1/library/cite             — Civic-DID registers a citation
 *
 * Reads/writes the readable `library_entries` and mirrors into the v2.4 lore commons,
 * emitting the existing lore.contributed / lore.cited (no new allowlist entries).
 */
import type { FastifyInstance } from 'fastify';
import type { GridServices } from '../server.js';
import { LibraryStore } from '../../library/library-store.js';
import { referenceEntry, referencePage } from '../../library/genesis-reference.js';
import { LoreQuotaTracker } from '../../lore/LoreQuotaTracker.js';
import { VALID_LORE_CATEGORIES } from '../../lore/types.js';
import { CURATE_ACTIONS, type CurateAction } from '../../library/types.js';
import { IrsStore, isPayeeInForce } from '../../irs/irs-store.js';
import { appendIrsDisbursementAuthorized } from '../../audit/append-irs-disbursement-authorized.js';
import { appendIrsDisbursementExecuted } from '../../audit/append-irs-disbursement-executed.js';
import { GOV_SESSION_ISSUER_DID, verifyDisbursementAuth } from '../../civic-registry/government-session.js';
import { applyCuration, curationEntry, curationGrant, curationReceipt, curationTerm, entryHash } from '../../library/configured-curation.js';
import { createHash } from 'node:crypto';
import { CIVIC_DID_RE, HEX64_RE } from '../../util/id-patterns.js';

const sha256Hex = (s: string): string => createHash('sha256').update(s).digest('hex');
const TREASURY_CIVIC_DID = 'did:civic:noesis:treasury';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function registerLibraryRoutes(app: FastifyInstance, services: GridServices): void {
    const grid = services.gridName ?? 'genesis';
    const tick = (): number => (services.currentTick ? services.currentTick() : 0);
    // K=3 contributions per Nous per 30-tick epoch (D-20-03), shared across this server.
    const quota = new LoreQuotaTracker();

    // CIVLIB-01 — visitor reading room (public).
    app.get<{ Querystring: { search?: string; category?: string; page?: string; limit?: string } }>(
        '/api/v1/library/entries',
        async (req, reply) => {
            const pool = services.pool;
            if (!pool) return reply.send({ entries: [], count: 0 });
            const limit = Math.min(Math.max(parseInt(req.query.limit ?? '50', 10) || 50, 1), 100);
            const page = Math.max(parseInt(req.query.page ?? '0', 10) || 0, 0);
            const category = typeof req.query.category === 'string' && req.query.category.trim() ? req.query.category.trim() : undefined;
            const search = typeof req.query.search === 'string' && req.query.search.trim() ? req.query.search.trim().slice(0, 100) : undefined;
            const plan = referencePage(grid, search, category, limit, page * limit);
            const civicEntries = plan.limit ? await new LibraryStore(pool, services.audit!).listEntries({
                gridName: grid, search, category, limit: plan.limit, offset: plan.offset,
            }) : [];
            const entries = plan.entry ? [plan.entry, ...civicEntries] : civicEntries;
            return reply.send({ entries, count: entries.length, page, limit });
        },
    );

    // CIVLIB-01 — per-entry full content (public).
    app.get<{ Params: { entryId: string }; Querystring:{curation_cas?:unknown} }>(
        '/api/v1/library/entries/:entryId',
        async (req, reply) => {
            if(req.query.curation_cas!==undefined){
                if(req.query.curation_cas!=='1')return reply.code(400).send({error:'invalid_curation_version'});
                const me=req.didContext?.did; const pool=services.pool; const clock=services.lifetimeTick;
                if(req.didContext?.tier!=='civic_member'||!me||!CIVIC_DID_RE.test(me))return reply.code(403).send({error:'not_a_curator'});
                if(!pool||!clock)return reply.code(503).send({error:'library_unavailable'});
                const now=clock();const term=await curationTerm(pool,grid,me,now);
                if(!term)return reply.code(403).send({error:'not_a_curator'});
                const entry=await curationEntry(pool,grid,req.params.entryId);
                if(!entry)return reply.code(404).send({error:'unknown_entry'});
                reply.header('cache-control','private, no-store');
                return reply.send({curation_cas_version:1,civic_did:me,lifetime_tick:now,term,categories:[...VALID_LORE_CATEGORIES].sort(),entry,entry_sha256:entryHash(entry)});
            }
            const reference = referenceEntry(grid, req.params.entryId);
            if (reference) return reply.send({ entry: reference });
            const pool = services.pool;
            if (!pool) return reply.code(503).send({ error: 'library_unavailable' });
            const entry = await new LibraryStore(pool, services.audit!).getEntry(grid, req.params.entryId);
            if (!entry || entry.status !== 'published') return reply.code(404).send({ error: 'unknown_entry' });
            return reply.send({ entry });
        },
    );

    // CIVLIB-02 — contribute (civic_did_required + K=3 quota).
    app.post<{ Body: { title?: unknown; body?: unknown; category?: unknown } }>(
        '/api/v1/library/contribute',
        async (req, reply) => {
            const contributor = req.didContext?.did;
            if (!contributor || req.didContext?.tier !== 'civic_member' || !CIVIC_DID_RE.test(contributor)) {
                return reply.code(401).send({ error: 'civic_did_required' });
            }
            const pool = services.pool; const audit = services.audit;
            if (!pool || !audit) return reply.code(503).send({ error: 'library_unavailable' });
            const rawTitle = typeof req.body?.title === 'string' ? req.body.title : '';
            const rawBody = typeof req.body?.body === 'string' ? req.body.body : '';
            const category = typeof req.body?.category === 'string' ? req.body.category.trim() : '';
            if (rawTitle.trim().length === 0) return reply.code(400).send({ error: 'empty_title' });
            if (rawTitle.length > 255) return reply.code(400).send({ error: 'title_too_long' });
            if (rawBody.trim().length === 0) return reply.code(400).send({ error: 'empty_body' });
            if (rawBody.length > 65_536) return reply.code(400).send({ error: 'body_too_long' });
            if (!VALID_LORE_CATEGORIES.has(category)) return reply.code(400).send({ error: 'invalid_category' });
            const title = rawTitle.trim();
            const body = rawBody.trim();

            if (!quota.tryConsume(contributor, tick())) {
                return reply.code(429).send({ error: 'quota_exhausted', detail: 'K=3 contributions per epoch' });
            }
            const { entryId, contentHash } = await new LibraryStore(pool, audit).contribute({
                gridName: grid, contributorDid: contributor, title, body, category, tick: tick(),
            });
            return reply.code(201).send({ entry_id: entryId, content_hash: contentHash, status: 'published' });
        },
    );

    // CIVLIB-02 — cite an entry (civic_did_required).
    app.post<{ Body: { content_hash?: unknown } }>(
        '/api/v1/library/cite',
        async (req, reply) => {
            const citer = req.didContext?.did;
            if (!citer || req.didContext?.tier !== 'civic_member' || !CIVIC_DID_RE.test(citer)) {
                return reply.code(401).send({ error: 'civic_did_required' });
            }
            const pool = services.pool; const audit = services.audit;
            if (!pool || !audit) return reply.code(503).send({ error: 'library_unavailable' });
            const contentHash = typeof req.body?.content_hash === 'string' ? req.body.content_hash.trim() : '';
            if (!HEX64_RE.test(contentHash)) return reply.code(400).send({ error: 'invalid_content_hash' });
            try {
                await new LibraryStore(pool, audit).cite({ gridName: grid, citingDid: citer, contentHash, tick: tick() });
            } catch (err) {
                const msg = err instanceof Error ? err.message : '';
                if (msg === 'entry_not_found') return reply.code(404).send({ error: 'entry_not_found' });
                if (msg === 'self_citation_forbidden') return reply.code(409).send({ error: 'self_citation_forbidden' });
                throw err;
            }
            return reply.send({ ok: true });
        },
    );

    // CIVLIB-03 — the Government enacts a curator election (government_only).
    app.post<{ Body: { curators?: unknown; term_ticks?: unknown } }>(
        '/api/v1/library/curators/elect',
        async (req, reply) => {
            if (req.didContext?.tier !== 'government') return reply.code(403).send({ error: 'government_required' });
            const pool = services.pool; const audit = services.audit;
            if (!pool || !audit) return reply.code(503).send({ error: 'library_unavailable' });
            const curators = Array.isArray(req.body?.curators) ? (req.body.curators as unknown[]).map(String) : [];
            if (curators.length === 0 || !curators.every((c) => CIVIC_DID_RE.test(c))) {
                return reply.code(400).send({ error: 'invalid_curators' });
            }
            const termTicks = Number.isInteger(req.body?.term_ticks) && (req.body.term_ticks as number) > 0 ? (req.body.term_ticks as number) : 259200; // ~90 days at 30s/tick
            const start = tick(); const end = start + termTicks;
            const lifetimeStart=services.lifetimeTick?.();
            if(!Number.isSafeInteger(end)||(lifetimeStart!==undefined&&(!Number.isSafeInteger(lifetimeStart)||lifetimeStart<0||!Number.isSafeInteger(lifetimeStart+termTicks))))return reply.code(400).send({error:'invalid_term'});

            const store = new LibraryStore(pool, audit);
            for (const curatorDid of curators) {
                await store.electCurator({ gridName: grid, curatorDid, termStartTick: start, termEndTick: end, tick: start, ...(lifetimeStart===undefined?{}:{lifetimeStart,lifetimeEnd:lifetimeStart+termTicks}) });
            }
            return reply.code(201).send({ elected: curators.length, term_start_tick: start, term_end_tick: end });
        },
    );

    // CIVLIB-03 — the active council (public).
    app.get<{Querystring:{curation_cas?:unknown;receipt_operation_key?:unknown}}>('/api/v1/library/curators', async (req, reply) => {
        if(req.query.curation_cas!==undefined||req.query.receipt_operation_key!==undefined){
            if(req.query.curation_cas!=='1')return reply.code(400).send({error:'invalid_curation_version'});
            const me=req.didContext?.did;const pool=services.pool;const clock=services.lifetimeTick;
            if(req.didContext?.tier!=='civic_member'||!me||!CIVIC_DID_RE.test(me))return reply.code(403).send({error:'not_a_curator'});
            if(!pool||!clock)return reply.code(503).send({error:'library_unavailable'});
            reply.header('cache-control','private, no-store');
            if(req.query.receipt_operation_key!==undefined){
                const key=req.query.receipt_operation_key; if(typeof key!=='string'||!UUID_RE.test(key))return reply.code(400).send({error:'invalid_curation_version'});
                const r=await curationReceipt(pool,grid,me,key);return r?reply.send(r):reply.code(404).send({error:'curation_receipt_not_found'});
            }
            const now=clock();const term=await curationTerm(pool,grid,me,now);if(!term)return reply.code(403).send({error:'not_a_curator'});
            return reply.send({curation_cas_version:1,civic_did:me,lifetime_tick:now,term,categories:[...VALID_LORE_CATEGORIES].sort()});
        }
        const pool = services.pool;
        if (!pool) return reply.send({ curators: [], count: 0 });
        const curators = await new LibraryStore(pool, services.audit!).listCurators(grid, tick());
        return reply.send({ curators, count: curators.length });
    });

    // CIVLIB-03 — a curator pins / flags / re-categorises / links an entry.
    app.post<{ Params: { entryId: string }; Body: { action?: unknown; category?: unknown; related_entry_id?: unknown; curation_cas_version?:unknown; operation_key?:unknown; term_key?:unknown; expected_entry_sha256?:unknown; expected_related_sha256?:unknown } }>(
        '/api/v1/library/curate/:entryId',
        async (req, reply) => {
            const caller = req.didContext?.did;
            if (!caller || req.didContext?.tier !== 'civic_member' || !CIVIC_DID_RE.test(caller)) {
                return reply.code(401).send({ error: 'civic_did_required' });
            }
            const pool = services.pool; const audit = services.audit;
            if (!pool || !audit) return reply.code(503).send({ error: 'library_unavailable' });
            const entryId = req.params.entryId;
            if (!UUID_RE.test(entryId)) return reply.code(400).send({ error: 'invalid_entry_id' });
            const action = typeof req.body?.action === 'string' ? req.body.action : '';
            if (!CURATE_ACTIONS.includes(action as CurateAction)) return reply.code(400).send({ error: 'invalid_action' });

            if(req.body && ['curation_cas_version','operation_key','term_key','expected_entry_sha256','expected_related_sha256'].some(k=>Object.hasOwn(req.body,k))){
                const g=curationGrant(req.body); if(!g)return reply.code(400).send({error:'invalid_curation_version'});
                if(!services.lifetimeTick)return reply.code(503).send({error:'library_unavailable'});
                try{return reply.code(201).send(await applyCuration(pool,audit,grid,caller,entryId,g,services.lifetimeTick));}
                catch(error){if(['curation_term_changed','curation_projection_changed'].includes((error as Error).message))return reply.code(409).send({error:(error as Error).message});throw error;}
            }
            const store = new LibraryStore(pool, audit);
            if (!(await store.isActiveCurator(grid, caller, tick()))) return reply.code(403).send({ error: 'not_a_curator' });

            const category = typeof req.body?.category === 'string' && VALID_LORE_CATEGORIES.has(req.body.category) ? req.body.category : undefined;
            const relatedEntryId = typeof req.body?.related_entry_id === 'string' && UUID_RE.test(req.body.related_entry_id) ? req.body.related_entry_id : undefined;
            if (action === 'categorize' && !category) return reply.code(400).send({ error: 'invalid_category' });
            if (action === 'link' && !relatedEntryId) return reply.code(400).send({ error: 'invalid_related_entry_id' });
            if (action === 'link' && relatedEntryId === entryId) return reply.code(400).send({ error: 'self_link_forbidden' });

            try {
                await store.curate({ gridName: grid, curatorDid: caller, entryId, action: action as CurateAction, category, relatedEntryId, tick: tick() });
            } catch (err) {
                const msg = err instanceof Error ? err.message : '';
                if (msg === 'self_link_forbidden') return reply.code(400).send({ error: 'self_link_forbidden' });
                if (msg === 'entry_not_found' || msg === 'related_entry_not_found') {
                    return reply.code(404).send({ error: msg });
                }
                throw err;
            }
            return reply.send({ ok: true, action });
        },
    );

    // CIVLIB-04 — curator compensation from the civic treasury, via the Phase 45 IRS
    // disburse flow (government_only). Auditable through GET /api/v1/irs/audit/:period
    // (reuses irs.disbursement_authorized/executed — no new allowlist entries).
    // Every curator must be a Civic-DID in force in this Grid (the /irs/disburse test), checked
    // before any audit event or write: one that is not refuses the whole pay (P-DISBURSE-07).
    // Then one transaction pays every curator into their own account, in order, or nobody
    // (P-DISBURSE-05, -06): a 402 or 500 means nothing was paid, so a retry pays each once.
    app.post<{ Body: { rate_bios?: unknown } }>(
        '/api/v1/library/curators/pay',
        async (req, reply) => {
            if (req.didContext?.tier !== 'government') return reply.code(403).send({ error: 'government_required' });
            const pool = services.pool; const audit = services.audit; const civicDids = services.civicDidStore;
            if (!pool || !audit || !civicDids) return reply.code(503).send({ error: 'library_unavailable' });
            // P-LIB-PAY-01: require legislative Polis authorization (rejecting court-conviction-only JWTs with 403).
            const authResult = await verifyDisbursementAuth(req.headers.authorization);
            if (!authResult.ok) return reply.code(403).send({ error: authResult.reason });
            const { legislationRef } = authResult;

            let rate: bigint;
            try { rate = BigInt(String(req.body?.rate_bios ?? '0')); } catch { return reply.code(400).send({ error: 'invalid_rate_bios' }); }
            if (rate <= 0n) return reply.code(400).send({ error: 'invalid_rate_bios' });

            const t = tick();
            const store = new LibraryStore(pool, audit);
            const curators = await store.listCurators(grid, t);
            if (curators.length === 0) return reply.code(400).send({ error: 'no_curators' });

            for (const c of curators) {
                if (!(await isPayeeInForce(civicDids, grid, c.curator_civic_did))) {
                    return reply.code(404).send({ error: 'recipient_not_found' });
                }
            }

            try {
                await new IrsStore(pool).disburseBatch({
                    gridName: grid,
                    payments: curators.map((c) => ({ recipientCivicDid: c.curator_civic_did, amountWei: rate })),
                    currentTick: t,
                });
            } catch (err) {
                const msg = err instanceof Error ? err.message : 'unknown';
                if (msg === 'insufficient_treasury_balance') {
                    return reply.code(402).send({ error: 'insufficient_treasury_balance', paid: 0 });
                }
                return reply.code(500).send({ error: 'internal', paid: 0 });
            }
            const legislationRefHash = sha256Hex(legislationRef);
            const authorizedByHash = sha256Hex(GOV_SESSION_ISSUER_DID);
            for (let i = 0; i < curators.length; i++) {
                appendIrsDisbursementAuthorized(audit, {
                    amount_wei: rate,
                    authorized_by_civic_did_hash: authorizedByHash,
                    grid_name: grid,
                    legislation_ref_hash: legislationRefHash,
                    tick: t,
                });
            }
            for (let i = 0; i < curators.length; i++) {
                appendIrsDisbursementExecuted(audit, {
                    amount_wei: rate, cause: 'government_disbursement', civic_did: TREASURY_CIVIC_DID, grid_name: grid, tick: t,
                });
            }
            const paid = curators.length;
            return reply.send({ paid, rate_bios: rate.toString(), total_bios: (rate * BigInt(paid)).toString() });
        },
    );
}
