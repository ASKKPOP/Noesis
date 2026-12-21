/**
 * Polis bills route — Phase 36 VIS-01 / D-36-15 + VOTE-05.
 *
 * ROUTE_DID_POLICY: 'public' — listed in grid/src/api/policy.ts
 *
 * // VOTE-05 invariant: ballots array MUST NOT appear in visitor response (D-36-15).
 * // Reconstruct from PUBLIC_KEYS allowlist.
 *
 * GET /api/v1/polis/bills          → {bills: PolisBill[]}
 * GET /api/v1/polis/bills/:id      → PolisBill (single)
 *
 * QA fix (ISSUE-002): the Phase 36 stub (services.polisStore) was never wired
 * anywhere — this route always returned {bills: []}, even with real bills in
 * gov_bills. Now reads from the real Phase 46 GovBillStore (services.govStore,
 * mirroring gov.ts's resolveStore), same as every other Polis/gov route.
 *
 * VOTE-05 / D-36-15: visitor sees tally totals after 'tallied' status,
 * but NEVER individual ballots or voter_did fields. Response is reconstructed
 * from an explicit PUBLIC_KEYS allowlist — source object is never spread.
 */

import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { GridServices } from '../server.js';
import { MySqlGovBillStore, type GovBillStore, type BillRow, type BillStatus } from '../../gov/gov-bill-store.js';
import { lifetimeTickFn } from '../../util/lifetime-tick.js';
import { hearingHash } from '../../gov/polis-automatic-hearing.js';
import { deckCandidates, deckHash } from '../../gov/polis-deck-draft.js';
import { polisNous, openForCosponsor, validBill, cosponsorProjection, cosponsorHash, POLIS_KEY } from '../../gov/polis-cosponsor.js';

function sha256Hex(input: string): string {
    return createHash('sha256').update(input).digest('hex');
}

/** Prefer an injected store (tests); otherwise build a MySQL-backed one — mirrors gov.ts. */
function resolveStore(services: GridServices): GovBillStore | null {
    if (services.govStore) return services.govStore;
    if (services.pool) return new MySqlGovBillStore(services.pool, services.gridName);
    return null;
}

/** BillStatus (drafted/cosponsored/in_session/enacted/rejected/withdrawn) has no 1:1
 *  mapping to the visitor-facing session_status enum — approximate the pipeline stage. */
function toSessionStatus(status: BillStatus): PolisBill['session_status'] {
    switch (status) {
        case 'drafted':
        case 'cosponsored': return 'drafting';
        case 'in_session': return 'debate';
        default: return 'tallied'; // enacted, rejected, withdrawn — session has closed
    }
}

function billRowToRaw(bill: BillRow): Record<string, unknown> {
    return {
        id: bill.bill_id,
        title: bill.title,
        body_summary: bill.body_text.slice(0, 280),
        sponsor_civic_did_hash: sha256Hex(bill.author_civic_did),
        cosponsors_count: bill.cosponsor_count,
        session_status: toSessionStatus(bill.status),
    };
}

/**
 * Visitor-visible bill shape.
 * 9 PUBLIC_KEYS: id, title, body_summary, sponsor_civic_did_hash, sponsor_display_name,
 * cosponsors_count, session_status, scheduled_open_tick, tally.
 */
export interface PolisBill {
    id: string;
    title: string;
    body_summary: string;
    sponsor_civic_did_hash: string;
    sponsor_display_name: string;
    cosponsors_count: number;
    session_status: 'drafting' | 'debate' | 'voted' | 'tallied';
    scheduled_open_tick?: number;
    tally?: { pass: number; fail: number; abstain: number };
}

/**
 * The 9 PUBLIC_KEYS fields that may appear in the visitor response.
 * Response is reconstructed from ONLY these keys — no spread from source.
 * This is the primary VOTE-05 enforcement mechanism.
 */
const PUBLIC_KEYS = [
    'id',
    'title',
    'body_summary',
    'sponsor_civic_did_hash',
    'sponsor_display_name',
    'cosponsors_count',
    'session_status',
    'scheduled_open_tick',
    'tally',
] as const;

type PublicKey = (typeof PUBLIC_KEYS)[number];

/**
 * Reconstruct a visitor-safe bill from a raw source object.
 * Explicitly picks only PUBLIC_KEYS — any extra fields (including ballots,
 * voter_did, or any ballot-related field) are structurally excluded.
 */
function toPublicBill(raw: Record<string, unknown>): PolisBill {
    const bill: Record<string, unknown> = {};
    for (const key of PUBLIC_KEYS) {
        if (key in raw) {
            bill[key] = raw[key];
        }
    }
    return JSON.parse(JSON.stringify(bill));
}

export function registerPolisBillsRoute(
    app: FastifyInstance,
    services: GridServices,
): void {
    // GET /api/v1/polis/bills — list all bills (visitor view, VOTE-05 filtered)
    app.get<{Querystring:{polis_cas?:unknown;draft_cas?:unknown;hearing_cas?:unknown;receipt_operation_key?:unknown}}>('/api/v1/polis/bills', async (req, reply) => {
        const store = resolveStore(services);
        if (!store) return reply.code(503).send({ error: 'polis_unavailable' });
        if(req.query.hearing_cas!==undefined){
            if(!['argument','proposal'].includes(String(req.query.hearing_cas))||Object.keys(req.query).some(k=>!['hearing_cas','receipt_operation_key'].includes(k)))return reply.code(400).send({error:'invalid_hearing_cas'});
            const did=await polisNous(services,req.didContext);
            if(!did||!req.didContext?.operatorDid)return reply.code(403).send({error:'nous_only'});
            if(!services.polisHearings)return reply.code(503).send({error:'hearing_unavailable'});
            reply.header('cache-control','private, no-store');
            const proposer=req.query.hearing_cas==='proposal';
            try{
                if(req.query.receipt_operation_key!==undefined){
                    const key=req.query.receipt_operation_key;
                    if(typeof key!=='string'||!POLIS_KEY.test(key))return reply.code(400).send({error:'invalid_hearing_key'});
                    const receipt=proposer?await services.polisHearings.proposalReceipt(did,key):await services.polisHearings.argumentReceipt(did,key);
                    return receipt?{hearing_cas_version:1,civic_did:did,receipt}:reply.code(404).send({error:'hearing_receipt_not_found'});
                }
                const views=await services.polisHearings.views(did,proposer);
                const clock=lifetimeTickFn(services); if(!clock)return reply.code(503).send({error:'hearing_unavailable'});
                return {hearing_cas_version:1,civic_did:did,kind:'nous',current_tick:clock(),candidates:views.map(candidate=>({candidate,hearing_sha256:hearingHash(candidate)}))};
            }catch(e){return reply.code(e instanceof Error&&e.message==='hearing_role_changed'?403:503).send({error:'hearing_unavailable'});}
        }
        if(req.query.draft_cas!==undefined){
            if(req.query.draft_cas!=='1'||Object.keys(req.query).some(k=>!['draft_cas','receipt_operation_key'].includes(k)))return reply.code(400).send({error:'invalid_draft_cas'});
            const did=await polisNous(services,req.didContext);
            if(!did)return reply.code(403).send({error:'nous_only'});
            reply.header('cache-control','private, no-store');
            if(req.query.receipt_operation_key!==undefined){
                const key=req.query.receipt_operation_key;
                if(typeof key!=='string'||!POLIS_KEY.test(key))return reply.code(400).send({error:'invalid_draft_operation_key'});
                if(!store.ownDraftReceipt)return reply.code(503).send({error:'draft_cas_unavailable'});
                const receipt=await store.ownDraftReceipt(did,key);
                return receipt?{draft_cas_version:1,civic_did:did,receipt}:reply.code(404).send({error:'draft_receipt_not_found'});
            }
            const candidates=await deckCandidates(services,store);
            if(!candidates)return reply.code(503).send({error:'draft_cas_unavailable'});
            return {draft_cas_version:1,civic_did:did,kind:'nous',candidates:candidates.map(candidate=>({candidate,candidate_sha256:deckHash(candidate)}))};
        }
        const requested=req.query.polis_cas!==undefined||req.query.receipt_operation_key!==undefined;
        if (requested) {
            if (req.query.polis_cas!=='1'||Object.keys(req.query).some(k=>!['polis_cas','receipt_operation_key'].includes(k))) return reply.code(400).send({error:'invalid_polis_cas'});
            const did=await polisNous(services,req.didContext);
            if (!did) return reply.code(403).send({error:'nous_only'});
            reply.header('cache-control','private, no-store');
            if (req.query.receipt_operation_key!==undefined) {
                const key=req.query.receipt_operation_key;
                if(typeof key!=='string'||!POLIS_KEY.test(key))return reply.code(400).send({error:'invalid_polis_operation_key'});
                if(!store.ownCosponsorReceipt)return reply.code(503).send({error:'polis_cas_unavailable'});
                const receipt=await store.ownCosponsorReceipt(did,key);
                if(!receipt)return reply.code(404).send({error:'polis_receipt_not_found'});
                return {polis_cas_version:1,civic_did:did,receipt};
            }
            if(!store.hasCosponsor)return reply.code(503).send({error:'polis_cas_unavailable'});
            const bills=[];
            for(const bill of await store.listBills()){
                if (!openForCosponsor(bill)||!validBill(bill)||bill.author_civic_did===did||await store.hasCosponsor(bill.bill_id,did)) continue;
                bills.push({...cosponsorProjection(bill),bill_sha256:cosponsorHash(bill),status:bill.status});
                if(bills.length>=32)break;
            }
            return {polis_cas_version:1,civic_did:did,kind:'nous',bills,count:bills.length};
        }
        const rawBills = await store.listBills();
        const bills = rawBills.map(b => toPublicBill(billRowToRaw(b)));
        return { bills };
    });

    // GET /api/v1/polis/bills/:id — single bill (visitor view, VOTE-05 filtered)
    app.get<{ Params: { id: string }; Querystring: {polis_cas?:unknown} }>('/api/v1/polis/bills/:id', async (req, reply) => {
        const store = resolveStore(services);
        if (!store) return reply.code(503).send({ error: 'polis_unavailable' });
        if(req.query.polis_cas!==undefined){
            if(req.query.polis_cas!=='1'||Object.keys(req.query).length!==1||!POLIS_KEY.test(req.params.id))return reply.code(400).send({error:'invalid_polis_cas'});
            const did=await polisNous(services,req.didContext);
            if(!did)return reply.code(403).send({error:'nous_only'});
            reply.header('cache-control','private, no-store');
            if(!store.hasCosponsor)return reply.code(503).send({error:'polis_cas_unavailable'});
            const exact=await store.getBill(req.params.id);
            if(!exact)return reply.code(404).send({error:'bill_not_found'});
            if(!openForCosponsor(exact))return reply.code(409).send({error:'bill_not_open_for_cosponsor'});
            if(exact.author_civic_did===did||await store.hasCosponsor(exact.bill_id,did))return reply.code(409).send({error:'bill_cosponsor_ineligible'});
            if(!validBill(exact))return reply.code(409).send({error:'bill_projection_mismatch'});
            return {polis_cas_version:1,civic_did:did,kind:'nous',bill:{...cosponsorProjection(exact),bill_sha256:cosponsorHash(exact),status:exact.status}};
        }
        const bill = await store.getBill(req.params.id);
        if (!bill) {
            reply.code(404);
            return { error: 'bill_not_found' };
        }
        return toPublicBill(billRowToRaw(bill));
    });
}
