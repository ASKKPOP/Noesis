/**
 * Phase 37b Type B Registry — Plan 1 (TYPE-B-01/02): Polis-α charter + Polis-β sponsor.
 *
 *   POST /api/v1/registry/type-b/charter                 — Foundation files a charter (government_only)
 *   POST /api/v1/registry/type-b/charter/:id/approve     — Foundation approves after ≥7-day review
 *   POST /api/v1/registry/type-b/sponsor                 — sponsor posts bond → 7-day comment window
 *   POST /api/v1/registry/type-b/sponsor/:id/finalize    — issue after no-objection window
 *
 * Deliberate latency throughout: no instant Type B birth.
 */
import { randomUUID } from 'node:crypto';
import { TypeBFinalizationStore,finalizationCommand,ceremonyId } from '../../typeb/configured-finalization.js';
import type { FastifyInstance } from 'fastify';
import type { GridServices } from '../server.js';
import { bondSponsorNous, TypeBRegistryStore, type CivicMinimumsVerifier, type RefundCas } from '../../typeb/type-b-registry-store.js';
import { authoritativeCivicMinimums } from '../../typeb/bond-eligibility.js';
import { requiredBond } from '../../typeb/registry-types.js';
import { NousAccountStore } from '../../economy/nous-account-store.js';
import { NOESIS_OR_CIVIC_DID_RE as DID_RE, CIVIC_DID_RE, CIVIC_HUMAN_DID_PREFIX_RE } from '../../util/id-patterns.js';

export function registerRegistryTypeBRoutes(app: FastifyInstance, services: GridServices, verifyMinimums?: CivicMinimumsVerifier): void {
    const grid = services.gridName ?? 'genesis';
    const tick = (): number => (services.currentTick ? services.currentTick() : 0);

    // Polis-α: file a charter (Foundation reviewer panel).
    app.post<{ Body: { purpose?: unknown; sponsor_did?: unknown } }>(
        '/api/v1/registry/type-b/charter',
        async (req, reply) => {
            if (req.didContext?.tier !== 'government') return reply.code(403).send({ error: 'government_required' });
            const pool = services.pool; const audit = services.audit;
            if (!pool || !audit) return reply.code(503).send({ error: 'registry_unavailable' });
            const purpose = typeof req.body?.purpose === 'string' ? req.body.purpose.trim() : '';
            const sponsor = typeof req.body?.sponsor_did === 'string' ? req.body.sponsor_did.trim() : '';
            if (!purpose) return reply.code(400).send({ error: 'empty_purpose' });
            if (!DID_RE.test(sponsor)) return reply.code(400).send({ error: 'invalid_sponsor_did' });
            const r = await new TypeBRegistryStore(pool, audit).fileCharter({ gridName: grid, sponsorDid: sponsor, purpose, tick: tick() });
            if (!r) return reply.code(429).send({ error: 'quarter_charter_limit' });
            return reply.code(201).send({ status: 'pending_review', request_id: r.requestId, type_b_did: r.typeBDid, eligible_tick: r.eligibleTick });
        },
    );

    // Polis-α: approve after the review window.
    app.post<{ Params: { requestId: string } }>(
        '/api/v1/registry/type-b/charter/:requestId/approve',
        async (req, reply) => {
            if (req.didContext?.tier !== 'government') return reply.code(403).send({ error: 'government_required' });
            const pool = services.pool; const audit = services.audit;
            if (!pool || !audit) return reply.code(503).send({ error: 'registry_unavailable' });
            const r = await new TypeBRegistryStore(pool, audit).approveCharter({ gridName: grid, requestId: req.params.requestId, tick: tick() });
            if (!r.ok) return reply.code(r.reason === 'too_early' ? 425 : r.reason === 'not_found' ? 404 : 409).send({ error: r.reason });
            return reply.code(201).send({ status: 'chartered', type_b_did: r.typeBDid });
        },
    );

    // Polis-β: post bond → comment window.
    app.post<{ Body: { purpose?: unknown; bond_amount?: unknown } }>(
        '/api/v1/registry/type-b/sponsor',
        async (req, reply) => {
            const sponsor = req.didContext?.did;
            if (req.didContext?.tier !== 'civic_member' || !sponsor) return reply.code(401).send({ error: 'civic_did_required' });
            const pool = services.pool; const audit = services.audit;
            if (!pool || !audit) return reply.code(503).send({ error: 'registry_unavailable' });
            const purpose = typeof req.body?.purpose === 'string' ? req.body.purpose.trim() : '';
            const bond = typeof req.body?.bond_amount === 'number' ? Math.floor(req.body.bond_amount) : NaN;
            if (!purpose) return reply.code(400).send({ error: 'empty_purpose' });
            if (!Number.isSafeInteger(bond) || bond <= 0) return reply.code(400).send({ error: 'invalid_bond' });

            const store = new TypeBRegistryStore(pool, audit);
            const activeCount = await store.activeTypeBCount(grid);
            const required = requiredBond(activeCount);
            if (bond < required) return reply.code(400).send({ error: 'insufficient_bond', required });

            // Prospective lifetime-marked ceremony and its bond are funded in one transaction.
            // Legacy fixtures without a lifetime clock retain the older direct funding path.
            const lifetime=services.lifetimeTick?.();
            let r:Awaited<ReturnType<TypeBRegistryStore['postSponsorBond']>>;
            try {
                if(lifetime===undefined)await new NousAccountStore(pool).chargeToTreasury({gridName:grid,civicDid:sponsor,amountWei:BigInt(bond),currentTick:tick()});
                r=await store.postSponsorBond({gridName:grid,sponsorDid:sponsor,purpose,bondAmount:bond,activeTypeBCount:activeCount,tick:tick(),lifetimeTick:lifetime});
            } catch(err) {
                const msg=err instanceof Error?err.message:'charge_failed';
                if(msg==='insufficient_balance')return reply.code(402).send({error:'insufficient_wei',required});
                if((err as {code?:string}).code==='ER_DUP_ENTRY')return reply.code(409).send({error:'sponsorship_exists'});
                return reply.code(400).send({error:'charge_failed'});
            }
            if (!r) return reply.code(400).send({ error: 'insufficient_bond', required });
            return reply.code(201).send({ status: 'comment_window', request_id: r.requestId, type_b_did: r.typeBDid, eligible_tick: r.eligibleTick });
        },
    );

    // Sponsor-only exact finalization following a recorded Portal→Polis approval.
    app.get<{Querystring:{finalization_cas?:unknown;request_id?:unknown;receipt_operation_key?:unknown}}>('/api/v1/registry/type-b/sponsor/finalization',async(req,reply)=>{
        const did=req.didContext?.did,pool=services.pool,audit=services.audit,lifetime=services.lifetimeTick;
        if(!did||req.didContext?.tier!=='civic_member')return reply.code(403).send({error:'sponsor_required'});
        if(!pool||!audit||!lifetime)return reply.code(503).send({error:'registry_unavailable'});
        const {finalization_cas,request_id,receipt_operation_key}=req.query;
        if(finalization_cas!=='1'||(request_id!==undefined&&!ceremonyId(request_id))||(receipt_operation_key!==undefined&&(typeof receipt_operation_key!=='string'||request_id!==undefined)))return reply.code(400).send({error:'invalid_finalization_version'});
        const store=new TypeBFinalizationStore(pool,audit);reply.header('cache-control','private, no-store');
        if(receipt_operation_key!==undefined){const receipt=await store.receipt(grid,did,receipt_operation_key);return receipt?reply.send({receipt}):reply.code(404).send({error:'finalization_receipt_not_found'});}
        const now=lifetime(),decisions=await store.scope(grid,did,now,request_id);
        return decisions?reply.send({finalization_cas_version:1,sponsor_civic_did:did,lifetime_tick:now,decisions,count:decisions.length}):reply.code(403).send({error:'sponsor_required'});
    });
    app.post<{Params:{requestId:string}}>('/api/v1/registry/type-b/sponsor/:requestId/finalize',async(req,reply)=>{
        const did=req.didContext?.did,pool=services.pool,audit=services.audit,lifetime=services.lifetimeTick;
        if(!did||req.didContext?.tier!=='civic_member')return reply.code(403).send({error:'sponsor_required'});
        if(!pool||!audit||!lifetime)return reply.code(503).send({error:'registry_unavailable'});
        const store=new TypeBFinalizationStore(pool,audit),id=req.params.requestId;
        const configured=req.body!==undefined&&req.body!==null&&(!(typeof req.body==='object'&&!Array.isArray(req.body))||Object.keys(req.body as object).length>0);
        let cmd=finalizationCommand(req.body);
        if(!configured){const scope=await store.scope(grid,did,lifetime(),id,false);if(scope?.length===1)cmd={finalization_cas_version:1,operation_key:randomUUID(),expected_approval_sha256:scope[0].approval_sha256};}
        if(!cmd)return reply.code(configured?400:409).send({error:'finalization_approval_required'});
        const receipt=await store.finalize(grid,did,id,cmd,lifetime,configured);
        if(!receipt)return reply.code(409).send({error:'finalization_approval_required'});
        return reply.header('cache-control','private, no-store').code(201).send(configured?{receipt}:{status:'sponsored',type_b_did:receipt.type_b_did});
    });

    // The authenticated sponsor's own mature prospective bonds and immutable direct-refund receipt.
    app.get<{Querystring:{bond_cas?:unknown;receipt_request_id?:unknown}}>('/api/v1/registry/type-b/sponsor/mine', async (req,reply) => {
        const did=req.didContext?.did;
        if (req.didContext?.tier!=='civic_member' || !did || !CIVIC_DID_RE.test(did) || CIVIC_HUMAN_DID_PREFIX_RE.test(did)) return reply.code(403).send({error:'nous_only'});
        if (req.query.bond_cas!=='1') return reply.code(400).send({error:'invalid_bond_version'});
        const pool=services.pool; const audit=services.audit;
        if(!pool||!audit||!services.lifetimeTick) return reply.code(503).send({error:'registry_unavailable'});
        if(!await bondSponsorNous(pool,grid,did)) return reply.code(403).send({error:'nous_only'});
        reply.header('cache-control','private, no-store');
        const store=new TypeBRegistryStore(pool,audit);
        const id=req.query.receipt_request_id;
        if(id!==undefined){
            if(typeof id!=='string'||!/^[0-9a-f]{32}$/.test(id)) return reply.code(400).send({error:'invalid_bond_request'});
            const receipt=await store.ownRefundReceipt(grid,did,id);
            return receipt ? reply.send(receipt) : reply.code(404).send({error:'bond_receipt_not_found'});
        }
        const now=services.lifetimeTick();
        if(!Number.isSafeInteger(now)||now<0) return reply.code(503).send({error:'registry_unavailable'});
        const bonds=await store.ownRefundCandidates(grid,did,now);
        return reply.send({bond_receipt_version:1,sponsor_civic_did:did,lifetime_tick:now,bonds,count:bonds.length});
    });

    // Bond refund — sponsor (or government) reclaims the bond after 12mo of civic minimums
    // (treasury → sponsor, settled atomically inside the bond_amount=0 transaction).
    app.post<{ Params: { requestId: string }; Body: { bond_cas_version?: unknown; expected_amount_wei?: unknown; expected_type_b_did?: unknown } }>(
        '/api/v1/registry/type-b/:requestId/bond-refund',
        async (req, reply) => {
            const callerDid = req.didContext?.did;
            const callerTier = req.didContext?.tier;
            if (!callerDid) return reply.code(401).send({ error: 'civic_did_required' });
            if (callerTier !== 'civic_member' && callerTier !== 'government') {
                return reply.code(403).send({ error: 'civic_member_or_government_required' });
            }
            const pool = services.pool; const audit = services.audit;
            if (!pool || !audit) return reply.code(503).send({ error: 'registry_unavailable' });
            const body=req.body;
            const versioned=body && (body.bond_cas_version!==undefined || body.expected_amount_wei!==undefined || body.expected_type_b_did!==undefined);
            let cas:RefundCas|undefined;
            if(versioned){
                if(callerTier!=='civic_member'||CIVIC_HUMAN_DID_PREFIX_RE.test(callerDid)||!CIVIC_DID_RE.test(callerDid)) return reply.code(403).send({error:'nous_only'});
                if(!services.lifetimeTick) return reply.code(503).send({error:'registry_unavailable'});
                if(!await bondSponsorNous(pool,grid,callerDid)) return reply.code(403).send({error:'nous_only'});
                if(Object.keys(body).length!==3||body.bond_cas_version!==1||typeof body.expected_amount_wei!=='string'||!/^[1-9][0-9]{0,15}$/.test(body.expected_amount_wei)||!Number.isSafeInteger(Number(body.expected_amount_wei))||
                    typeof body.expected_type_b_did!=='string'||!/^did:noesis:nous:typeb:[0-9a-f]{16}$/.test(body.expected_type_b_did)||!/^[0-9a-f]{32}$/.test(req.params.requestId)) return reply.code(400).send({error:'invalid_bond_version'});
                cas={amountWei:body.expected_amount_wei,typeBDid:body.expected_type_b_did};
            }
            const verifier = verifyMinimums ?? (services.lifetimeTick ? authoritativeCivicMinimums(audit, services.lifetimeTick) : undefined);
            const r = await new TypeBRegistryStore(pool, audit, verifier).refundBond({
                gridName: grid,
                requestId: req.params.requestId,
                tick: services.lifetimeTick?.() ?? tick(),
                callerDid,
                callerTier,
                ...(cas?{cas}:{}),
            });
            if (!r.ok) {
                const code = r.reason === 'too_early'
                    ? 425
                    : r.reason === 'not_found'
                        ? 404
                        : r.reason === 'not_sponsor'
                            ? 403
                            : 409;
                return reply.code(code).send({ error: r.reason });
            }
            return reply.code(201).send(r.receipt ?? { status: 'bond_refunded', amount: r.amount });
        },
    );

    // Bond slash — forfeit a bond on a sybil/spam Police sanction (→ civic treasury).
    app.post<{ Params: { requestId: string } }>(
        '/api/v1/registry/type-b/:requestId/bond-slash',
        async (req, reply) => {
            if (req.didContext?.tier !== 'government') return reply.code(403).send({ error: 'government_required' });
            const pool = services.pool; const audit = services.audit;
            if (!pool || !audit) return reply.code(503).send({ error: 'registry_unavailable' });
            const r = await new TypeBRegistryStore(pool, audit).slashBond({ gridName: grid, requestId: req.params.requestId, tick: tick() });
            if (!r.ok) return reply.code(r.reason === 'not_found' ? 404 : 409).send({ error: r.reason });
            return reply.code(201).send({ status: 'bond_slashed', amount: r.amount });
        },
    );

    // Polis-γ parent-spawn — GATED to v3.1+ (D-V3-28: child-spawning is a sybil vector).
    app.post(
        '/api/v1/registry/type-b/spawn',
        async (req, reply) => {
            if (!req.didContext?.did) return reply.code(401).send({ error: 'civic_did_required' });
            return reply.code(403).send({ error: 'forbidden_in_v3.0', detail: 'Polis-γ parent-spawn unlocks in v3.1+' });
        },
    );
}
