/** Scoped independent cosponsorship: immutable bill text and caller-owned receipt. */
import { createHash } from 'node:crypto';
import type { BillRow } from './gov-bill-store.js';
import type { GridServices } from '../api/server.js';
import type { DIDContext } from '../api/preHandlers/types.js';
import { hasCurrentGridExile } from '../portal-identity/configured-standing.js';
import { CIVIC_DID_RE, GOVERNANCE_DID_RE } from '../util/id-patterns.js';

export const POLIS_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const POLIS_HASH = /^[0-9a-f]{64}$/;
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

/** The v3 legislature is Nous-only. A civic-member tier alone conveys no legislative authority. */
export async function polisNous(services: GridServices, ctx: DIDContext | null | undefined): Promise<string | null> {
    if (!ctx || ctx.tier !== 'civic_member' || !CIVIC_DID_RE.test(ctx.did) || !services.civicDidStore) return null;
    const record = await services.civicDidStore.get(services.gridName, ctx.did);
    if (!record || record.status !== 'active' || record.frozen || !GOVERNANCE_DID_RE.test(record.existenceDid)
        || (ctx.operatorDid !== undefined && ctx.operatorDid !== null && ctx.operatorDid !== record.existenceDid)) return null;
    if(services.pool && await hasCurrentGridExile(services.pool,services.gridName,record.existenceDid))return null;
    return ctx.did;
}

export function openForCosponsor(bill: BillRow): boolean {
    return bill.status === 'drafted' || bill.status === 'cosponsored';
}

/** Advocate only for this exact immutable bill body, title, category and sponsor. */
export function cosponsorProjection(bill: BillRow) {
    return {
        bill_id: bill.bill_id, grid_name: bill.grid_name,
        author_civic_did_hash: sha(bill.author_civic_did), title: bill.title, title_hash: bill.title_hash,
        body_text: bill.body_text, body_hash: bill.body_hash, category: bill.category, created_at_tick: bill.created_at_tick,
    };
}
export function cosponsorHash(bill: BillRow): string {
    return sha(JSON.stringify(cosponsorProjection(bill)));
}
export function validBill(bill: BillRow): boolean {
    return POLIS_KEY.test(bill.bill_id) && sha(bill.title) === bill.title_hash && sha(bill.body_text) === bill.body_hash &&
        Number.isSafeInteger(bill.created_at_tick) && bill.created_at_tick >= 0 &&
        Number.isSafeInteger(bill.cosponsor_count) && bill.cosponsor_count >= 0;
}
export interface CosponsorInput {
    bill_id: string; civic_did: string; operation_key: string; expected_bill_sha256: string;
    tick: number; threshold: number;
}
export interface CosponsorReceipt {
    action: 'bill_cosponsor'; operation_key: string; bill_id: string; civic_did: string;
    bill_sha256: string; cosponsor_count: number; eligible: boolean; cosponsored_at_tick: number;
}
export function checkCosponsor(bill: BillRow | null, input: CosponsorInput): BillRow {
    if (!bill) throw new Error('bill_not_found');
    if (!openForCosponsor(bill)) throw new Error('bill_not_open_for_cosponsor');
    if (bill.author_civic_did === input.civic_did) throw new Error('self_cosponsor');
    if (!validBill(bill) || cosponsorHash(bill) !== input.expected_bill_sha256) throw new Error('bill_projection_mismatch');
    return bill;
}
export function cosponsorReceipt(input: CosponsorInput, count: number): CosponsorReceipt {
    return { action:'bill_cosponsor', operation_key:input.operation_key,bill_id:input.bill_id,civic_did:input.civic_did,
        bill_sha256:input.expected_bill_sha256,cosponsor_count:count,eligible:count>=input.threshold,cosponsored_at_tick:input.tick };
}
