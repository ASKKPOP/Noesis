import { createHash } from 'node:crypto';
import { validDid, validId, validVersion, GRID_DAY_TICKS } from '../../goal-sharing/logic.js';
import type { WorkCard } from '../../work/work-logic.js';

export const PUBLICATION_POLICY = 'work-completion-v1';
export const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const hex = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v) && v.length === 64;
export const dayOf = (tick: number) => Math.floor(tick / GRID_DAY_TICKS);
export type Source = {work_id:string; work_revision:number};
export type Binding = Source & {
    sender: string; community_id: string; send_key: string; content_hash: string; charter_hash: string;
    policy: typeof PUBLICATION_POLICY; expiry_tick: number;
};
export type Consent = Binding & {owner: string; approved_tick: number; revision: number; state: 'approved' | 'revoked'};
export type Receipt = Binding & {post_id: string; approved_revision: number; posted_tick: number};

/** The only implemented factual producer. Never uses Work or goal prose, notes or hashes. */
export function publicWorkBody(work: WorkCard, grid: string, sender: string, src: Source): string | null {
    if (!validId(src.work_id) || !validVersion(src.work_revision) || src.work_revision===0 || work.grid !== grid || work.work_id !== src.work_id || work.version !== src.work_revision || work.owner !== sender
        || work.stage !== 'done' || !work.verified || !work.result || !work.notice
        || !validDid(work.verified.by) || !validDid(work.builder) || work.verified.by === work.builder
        || work.result.verified_by !== work.verified.by || work.result.built_by !== work.builder) return null;
    return `Work Card ${src.work_id} was independently verified and completed (revision ${src.work_revision}).`;
}
export function sameBinding(a: Binding, b: Binding): boolean {
    return a.sender === b.sender && a.community_id === b.community_id && a.send_key === b.send_key
        && a.work_id === b.work_id && a.work_revision === b.work_revision && a.content_hash === b.content_hash
        && a.charter_hash === b.charter_hash && a.policy === b.policy && a.expiry_tick === b.expiry_tick;
}
export function approvedNow(consent: Consent | null, binding: Binding, revision: number, body: string | null,
    charterHash: string | null, activeMember: boolean, ownerCurrent: boolean, now: number): boolean {
    return !!consent && consent.state === 'approved' && consent.revision === revision && sameBinding(consent,binding)
        && consent.policy === PUBLICATION_POLICY && activeMember && ownerCurrent && validVersion(now)
        && body !== null && hash(body) === binding.content_hash && charterHash === binding.charter_hash
        && now >= consent.approved_tick && now < binding.expiry_tick;
}
/** P-GOALPUBCLOSE-01: a sender may only withdraw its own exact prior approval. */
export function withdrawal(consent:Consent,binding:Binding,revision:number):'revoke'|'reconciled'|'reject'{
    if(!sameBinding(consent,binding))return 'reject';
    if(consent.state==='revoked'&&consent.revision===revision+1)return 'reconciled';
    return consent.state==='approved'&&consent.revision===revision?'revoke':'reject';
}
export function receiptMatches(receipt: Receipt, binding: Binding, revision: number): boolean {
    return receipt.approved_revision === revision && sameBinding(receipt,binding);
}
type Preview = Source & {action:'preview'; sender:string; community_id:string};
type Status = {action:'status'; sender:string; send_key:string};
type Revoke = {action:'revoke'; sender:string; send_key:string; revision:number};
type Approve = Binding & {action:'approve'; revision:0};
type Publish = Binding & {action:'publish'; revision:number};
type Withdraw = Binding & {action:'withdraw'; revision:number};
export type OwnerCommand = Preview | Status | Revoke | Approve;
export type BrainCommand = Publish | Withdraw | Status;
function object(v: unknown): Record<string,unknown> | null {
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string,unknown> : null;
}
function keys(v:Record<string,unknown>, expected:string[]):boolean {
    return Object.keys(v).length===expected.length && expected.every(k=>Object.hasOwn(v,k));
}
function source(b: Record<string,unknown>):Source | null {
    return validId(b.work_id) && validVersion(b.work_revision) && b.work_revision>0
        ? {work_id:b.work_id,work_revision:b.work_revision} : null;
}
function binding(b: Record<string,unknown>):Binding | null {
    const src=source(b);
    if (!src || !validDid(b.sender) || !validId(b.community_id) || !validId(b.send_key)
        || !hex(b.content_hash) || !hex(b.charter_hash) || b.policy!==PUBLICATION_POLICY
        || !validVersion(b.expiry_tick) || b.expiry_tick===0) return null;
    return {...src,sender:b.sender,community_id:b.community_id,send_key:b.send_key,content_hash:b.content_hash,
        charter_hash:b.charter_hash,policy:PUBLICATION_POLICY,expiry_tick:b.expiry_tick};
}
export function parsePublication(input: unknown, owner: boolean):OwnerCommand | BrainCommand | null {
    const b=object(input);
    if (!b || !validDid(b.sender)) return null;
    const {sender,action,revision}=b;
    if (action==='status') return keys(b,['sender','action','send_key']) && validId(b.send_key)
        ? {sender,action,send_key:b.send_key}:null;
    if (owner && action==='preview') {
        const src=source(b);
        return keys(b,['sender','action','community_id','work_id','work_revision']) && validId(b.community_id) && src
            ? {sender,action,community_id:b.community_id,...src}:null;
    }
    if (owner && action==='revoke') return keys(b,['sender','action','send_key','revision']) && validId(b.send_key)
        && validVersion(revision) && revision>0 ? {sender,action,send_key:b.send_key,revision}:null;
    if (!keys(b,['sender','action','community_id','send_key','work_id','work_revision','content_hash','charter_hash','policy','expiry_tick','revision'])) return null;
    const bound=binding(b);
    if (!bound) return null;
    if (owner && action==='approve' && revision===0) return {...bound,action,revision};
    if (!owner && (action==='publish'||action==='withdraw') && validVersion(revision) && revision>0) return {...bound,action,revision};
    return null;
}
