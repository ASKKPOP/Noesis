/** The only bounded draft producer is a crew-built deck the Polis may lawfully open. */
import { createHash } from 'node:crypto';
import { CREW_BUILT_GRID, GENESIS_DECKS_OPEN, GENESIS_CREW_PARCELS, deckParcels } from '../civic/founding-law.js';
import type { GridServices } from '../api/server.js';
import type { GovBillStore, BillRow, InsertBillInput } from './gov-bill-store.js';

export const shaDraft = (s:string) => createHash('sha256').update(s).digest('hex');
export interface DeckCandidate {
    grid_name:string; deck:number; missing_rooms:string[]; title:string; body:string; category:'zoning';
}
export const deckHash = (candidate:DeckCandidate)=>shaDraft(JSON.stringify(candidate));
export function equivalentDeck(body:string, deck:number):boolean {
    try {
        const value:unknown=JSON.parse(body);
        return value!==null && typeof value==='object' && !Array.isArray(value) &&
            (value as {action?:unknown}).action==='open_deck' && (value as {deck?:unknown}).deck===deck;
    } catch { return false; }
}
export function activeDeckBill(bill:Pick<BillRow,'body_text'|'status'>,deck:number):boolean {
    return !['rejected','withdrawn'].includes(bill.status) && equivalentDeck(bill.body_text,deck);
}

// P-DECKDRAFT-01: no arbitrary proposal facts or model-created action; only an exact missing,
// crew-built deck from the live lawful ParcelRegistry and a current no-competing-bill projection.
export function missingDeckCandidates(services:GridServices):DeckCandidate[]|null{
    if(services.gridName!==CREW_BUILT_GRID) return [];
    if(!services.parcels) return null;
    const parcels=new Map(services.parcels.registry.list().map(p=>[p.id,p]));
    for(const [zone,rooms] of Object.entries(GENESIS_CREW_PARCELS)){
        if(zone==='government_quarter')continue;
        for(let i=1;i<=rooms.length;i++){
            if(!parcels.has(`${CREW_BUILT_GRID}:${zone}:${String(i).padStart(4,'0')}`))return null;
        }
    }
    const candidates:DeckCandidate[]=[];
    for(let deck=2;deck<=GENESIS_DECKS_OPEN;deck++){
        const missing=deckParcels(services.gridName,deck,parcels).map(p=>p.id).sort();
        if(!missing.length)continue;
        candidates.push({grid_name:services.gridName,deck,missing_rooms:missing,title:`Open crew-built deck ${deck}`,body:JSON.stringify({action:'open_deck',deck}),category:'zoning'});
    }
    return candidates;
}
export async function deckCandidates(services:GridServices,store:GovBillStore):Promise<DeckCandidate[]|null>{
    const missing=missingDeckCandidates(services);
    if(!missing || !services.governance || !store.activeDeckBill)return null;
    const open=await services.governance.store.getOpenProposals();
    const candidates:DeckCandidate[]=[];
    for(const candidate of missing){
        if(!open.some(p=>equivalentDeck(p.body_text,candidate.deck)) && !await store.activeDeckBill(candidate.deck))candidates.push(candidate);
    }
    return candidates;
}
export interface DraftReceipt {
    action:'bill_draft'; operation_key:string; civic_did:string; candidate_sha256:string;
    bill_id:string; title_hash:string; content_hash:string; created_at_tick:number;
}
export interface ExactDraftInput extends InsertBillInput {
    operation_key:string; candidate_sha256:string; deck:number;
}
export function draftReceipt(input:ExactDraftInput):DraftReceipt{
    return {action:'bill_draft',operation_key:input.operation_key,civic_did:input.author_civic_did,candidate_sha256:input.candidate_sha256,
        bill_id:input.bill_id,title_hash:input.title_hash,content_hash:input.body_hash,created_at_tick:input.created_at_tick};
}
