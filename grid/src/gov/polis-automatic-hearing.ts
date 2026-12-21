import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { AuditChain } from '../audit/chain.js';
import { appendGovSessionOpened } from '../audit/append-gov-session-opened.js';
import { appendGovLawEnacted } from '../audit/append-gov-law-enacted.js';
import { appendGovSessionClosed } from '../audit/append-gov-session-closed.js';
import { beginConfiguredStandingTransaction, hasCurrentGridExile } from '../portal-identity/configured-standing.js';
import { GOVERNANCE_DID_RE } from '../util/id-patterns.js';
import { cosponsorHash, cosponsorProjection, validBill, POLIS_KEY, POLIS_HASH } from './polis-cosponsor.js';
import type { BillRow } from './gov-bill-store.js';
import type { InsertProposalInput } from '../governance/store.js';
import { reconcileProposalOpened } from '../governance/appendProposalOpened.js';
import { parsePassedBill } from '../governance/appendProposalTallied.js';
import { openProposal, type BallotBoxDeps } from '../governance/ballot-box.js';
import { normalizeGridConfigNumber } from '../util/grid-config-value.js';

/** A law reference in a legacy speaker column, deliberately neither a DID nor a session issuer. */
export const AUTOMATIC_HEARING_LAW = 'law:D-POL-AUTO-01';
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const lawHash = sha(AUTOMATIC_HEARING_LAW);
const validTick = (tick: number) => Number.isSafeInteger(tick) && tick >= 0 && tick <= 4_294_967_295;
const SUPPORT = 'I support this exact bill as written.';
const OPPOSE = 'I oppose this exact bill as written.';
export const validArgument = (text: unknown): text is string => text === SUPPORT || text === OPPOSE;

interface Hearing {
    session_id: string;
    bill_id: string;
    bill_sha256: string;
    opened_tick: number;
    deadline_tick: number;
    closed_tick: number | null;
}
export interface HearingProjection {
    session_id: string;
    bill: ReturnType<typeof cosponsorProjection>;
    bill_sha256: string;
    opened_tick: number;
    deadline_tick: number;
    closed_tick: number | null;
}
export interface ProposalReceipt {
    action: 'governance_propose'; civic_did: string; operation_key: string; session_id: string;
    hearing_sha256: string; proposal_id: string; proposal_sha256: string; opened_tick: number; deadline_tick: number;
}
export interface ArgumentReceipt {
    action: 'session_argument'; civic_did: string; operation_key: string; session_id: string;
    hearing_sha256: string; argument_sha256: string; posted_tick: number;
}
export function hearingProjection(hearing: Hearing, bill: BillRow): HearingProjection | null {
    if (!POLIS_KEY.test(hearing.session_id) || hearing.bill_id !== bill.bill_id || !validBill(bill)
        || bill.status !== 'in_session' || bill.proposal_id !== null || hearing.bill_sha256 !== cosponsorHash(bill)
        || !validTick(hearing.opened_tick) || !validTick(hearing.deadline_tick) || hearing.deadline_tick <= hearing.opened_tick
        || (hearing.closed_tick !== null && (!validTick(hearing.closed_tick) || hearing.closed_tick <= hearing.deadline_tick))) return null;
    return { session_id: hearing.session_id, bill: cosponsorProjection(bill), bill_sha256: hearing.bill_sha256,
        opened_tick: hearing.opened_tick, deadline_tick: hearing.deadline_tick, closed_tick: hearing.closed_tick };
}
// P-POLISAUTO-01: multiple civic records belonging to one Nous never inflate the quorum.
export function eligibleCosponsors(author: string | null, sponsors: (string | null)[], threshold: number): boolean {
    return author !== null && Number.isSafeInteger(threshold) && threshold >= 2 &&
        new Set(sponsors.filter(did=>did!==null&&did!==author)).size >= threshold;
}
// P-POLISAUTO-02: the argument deadline is inclusive and closure uses lifetime ticks.
export function mayClose(deadline: number, tick: number): boolean { return validTick(deadline)&&validTick(tick)&&tick>deadline; }
export const hearingHash = (view: HearingProjection) => sha(JSON.stringify(view));
export function argumentOpen(view: HearingProjection, tick: number): boolean {
    return validTick(tick) && view.closed_tick === null && tick >= view.opened_tick && tick <= view.deadline_tick;
}

export class MySqlPolisHearings {
    private busy = false;
    private readonly verifiedAuditKeys = new Set<string>();
    constructor(private readonly pool: Pool, private readonly grid: string, private readonly audit: AuditChain,
        private readonly tick: () => number) {}

    private async active(conn: PoolConnection, civic: string): Promise<string | null> {
        const [rows] = await conn.query<RowDataPacket[]>(`SELECT existence_did,status,frozen FROM civic_did_registry
            WHERE grid_name=BINARY ? AND civic_did=BINARY ? FOR UPDATE`, [this.grid,civic]);
        const m = rows[0];
        return m && m.status === 'active' && Number(m.frozen) === 0 && GOVERNANCE_DID_RE.test(String(m.existence_did))
            && !await hasCurrentGridExile(conn,this.grid,String(m.existence_did),true) ? String(m.existence_did) : null;
    }

    private async config(conn: PoolConnection, key: string, fallback: number): Promise<number> {
        const [rows] = await conn.query<RowDataPacket[]>(`SELECT config_value FROM grid_config WHERE grid_name=? AND config_key=? FOR UPDATE`,[this.grid,key]);
        return normalizeGridConfigNumber(rows[0]?.config_value,fallback,{integer:true,min:1});
    }

    private async qualified(conn: PoolConnection, bill: BillRow): Promise<boolean> {
        const author = await this.active(conn,bill.author_civic_did);
        if (!author) return false;
        const threshold = Math.max(2, await this.config(conn,'gov_cosponsor_threshold',2));
        const [rows] = await conn.query<RowDataPacket[]>(`SELECT cosponsor_civic_did FROM gov_bill_cosponsors WHERE bill_id=? ORDER BY cosponsor_civic_did FOR UPDATE`,[bill.bill_id]);
        const eligible = [];
        for (const row of rows) eligible.push(await this.active(conn,String(row.cosponsor_civic_did)));
        return eligibleCosponsors(author,eligible,threshold);
    }

    private async atomic<T>(fn: (conn: PoolConnection) => Promise<T>): Promise<T> {
        const conn = await this.pool.getConnection();
        try { await beginConfiguredStandingTransaction(conn); const result = await fn(conn); await conn.commit(); return result; }
        catch (e) { await conn.rollback(); throw e; }
        finally { conn.release(); }
    }

    private async lockBill(conn: PoolConnection, billId: string): Promise<BillRow | null> {
        const [rows] = await conn.query<(RowDataPacket & BillRow)[]>(`SELECT * FROM gov_bills WHERE grid_name=BINARY ? AND bill_id=BINARY ? FOR UPDATE`,[this.grid,billId]);
        return rows[0] ?? null;
    }

    private async lockHearing(conn: PoolConnection, sessionId: string): Promise<Hearing | null> {
        const [rows] = await conn.query<(RowDataPacket & Hearing)[]>(`SELECT * FROM polis_automatic_hearings WHERE grid_name=BINARY ? AND session_id=BINARY ? FOR UPDATE`,[this.grid,sessionId]);
        return rows[0] ?? null;
    }

    private syncAudit(h: Hearing): void {
        const match = (type: string, payload: Record<string,unknown>) => {
            const key=type+":"+h.session_id;
            if(this.verifiedAuditKeys.has(key))return true;
            const rows=this.audit.query({eventType:type}).filter(e=>e.payload.gov_session_id===h.session_id);
            if(!rows.length)return false;
            if(rows.length!==1||rows[0].actorDid!==lawHash||Object.keys(payload).some(k=>rows[0].payload[k]!==payload[k]))throw new Error('hearing_audit_conflict');
            this.verifiedAuditKeys.add(key);
            return true;
        };
        const opened={bill_id:h.bill_id,gov_session_id:h.session_id,debate_deadline_tick:h.deadline_tick,tick:h.opened_tick,speaker_civic_did_hash:lawHash};
        if(!match('gov.session_opened',opened)){appendGovSessionOpened(this.audit,opened);this.verifiedAuditKeys.add('gov.session_opened:'+h.session_id);}
        if(h.closed_tick!==null){
            const closed={bill_id:h.bill_id,gov_session_id:h.session_id,outcome:'advanced_to_vote' as const,tick:h.closed_tick,speaker_civic_did_hash:lawHash};
            if(!match('gov.session_closed',closed)){appendGovSessionClosed(this.audit,closed);this.verifiedAuditKeys.add('gov.session_closed:'+h.session_id);}
        }
    }

    /** P-POLISAUTO-01 and -02. A single bill and its session change in the same transaction. No issuer exists. */
    async sweep(): Promise<void> {
        if (this.busy) return;
        this.busy = true;
        try {
            // The ordinary VOTE-05 tally is the sole law-making authority. Keep the public
            // bill and civic law-book projection of that existing vote in sync atomically.
            const [tallied]=await this.pool.query<RowDataPacket[]>(`SELECT b.bill_id FROM gov_bills b JOIN polis_automatic_hearings h ON h.grid_name=b.grid_name AND h.bill_id=b.bill_id
                JOIN governance_proposals p ON p.grid_name=b.grid_name AND p.proposal_id=b.proposal_id
                WHERE b.grid_name=? AND b.status='in_session' AND p.status='tallied'`,[this.grid]);
            for(const candidate of tallied)await this.atomic(async conn=>{
                const bill=await this.lockBill(conn,String(candidate.bill_id));
                if(!bill||bill.status!=='in_session'||!bill.proposal_id)return;
                const [rows]=await conn.query<RowDataPacket[]>(`SELECT outcome,status,tallied_at_tick,body_text FROM governance_proposals WHERE grid_name=? AND proposal_id=? FOR UPDATE`,[this.grid,bill.proposal_id]);
                const vote=rows[0];
                if(vote?.status!=='tallied'||vote.body_text!==bill.body_text||vote.tallied_at_tick===null||!validTick(Number(vote.tallied_at_tick)))return;
                if(vote.outcome==='passed'){
                    await conn.query(`INSERT INTO gov_laws (law_id,grid_name,bill_id,enacted_at_tick,status,supersedes_law_id) VALUES (?,?,?,?,'active',NULL)`,[bill.proposal_id,this.grid,bill.bill_id,vote.tallied_at_tick]);
                    await conn.query(`UPDATE gov_bills SET status='enacted' WHERE grid_name=? AND bill_id=?`,[this.grid,bill.bill_id]);
                }else if(vote.outcome==='rejected'||vote.outcome==='quorum_fail'){
                    await conn.query(`UPDATE gov_bills SET status='rejected' WHERE grid_name=? AND bill_id=?`,[this.grid,bill.bill_id]);
                }
            });
            const [ready] = await this.pool.query<RowDataPacket[]>(`SELECT bill_id FROM gov_bills WHERE grid_name=BINARY ? AND status='cosponsored' ORDER BY bill_id`,[this.grid]);
            for (const row of ready) {
                const hearing = await this.atomic(async conn => {
                    const bill = await this.lockBill(conn,String(row.bill_id));
                    if (!bill || bill.status !== 'cosponsored' || bill.proposal_id !== null || !validBill(bill) || !await this.qualified(conn,bill)) return null;
                    const [sessions] = await conn.query<RowDataPacket[]>(`SELECT session_id FROM gov_sessions WHERE bill_id=? FOR UPDATE`,[bill.bill_id]);
                    if (sessions.length) return null;
                    const window = await this.config(conn,'gov_debate_window_ticks',10080);
                    // Never race a competing already-open direct proposal for the exact immutable text.
                    const [proposals] = await conn.query<RowDataPacket[]>(`SELECT proposal_id FROM governance_proposals WHERE grid_name=? AND status='open' AND body_text=BINARY ? FOR UPDATE`,[this.grid,bill.body_text]);
                    if (proposals.length) return null;
                    const opened_tick=this.tick(),deadline_tick=opened_tick+window;
                    if(!validTick(opened_tick)||!validTick(deadline_tick)||deadline_tick<=opened_tick)return null;
                    const h: Hearing = {session_id:randomUUID(),bill_id:bill.bill_id,bill_sha256:cosponsorHash(bill),opened_tick,deadline_tick,closed_tick:null};
                    await conn.query(`INSERT INTO gov_sessions (session_id,bill_id,grid_name,speaker_civic_did,debate_deadline_tick,opened_at_tick,status) VALUES (?,?,?,?,?,?,'open')`,[h.session_id,h.bill_id,this.grid,AUTOMATIC_HEARING_LAW,h.deadline_tick,h.opened_tick]);
                    await conn.query(`INSERT INTO polis_automatic_hearings (grid_name,session_id,bill_id,bill_sha256,opened_tick,deadline_tick) VALUES (?,?,?,?,?,?)`,[this.grid,h.session_id,h.bill_id,h.bill_sha256,h.opened_tick,h.deadline_tick]);
                    await conn.query(`UPDATE gov_bills SET status='in_session' WHERE bill_id=? AND grid_name=?`,[bill.bill_id,this.grid]);
                    return h;
                });
                if (hearing) this.syncAudit(hearing);
            }
            // Reconcile after restart by exact immutable ID and event type; a lost audit append
            // from a previous boot can be rebuilt from the committed transition.
            const [rows] = await this.pool.query<(Hearing & RowDataPacket)[]>(`SELECT * FROM polis_automatic_hearings WHERE grid_name=BINARY ? ORDER BY session_id`,[this.grid]);
            for (const original of rows) {
                this.syncAudit(original);
                if (original.closed_tick !== null || this.tick() <= original.deadline_tick) continue;
                const closed = await this.atomic(async conn => {
                    const bill = await this.lockBill(conn,original.bill_id);
                    const h = await this.lockHearing(conn,original.session_id);
                    if (!h || !bill || h.closed_tick !== null || !hearingProjection(h,bill)) return null;
                    const [sessions] = await conn.query<RowDataPacket[]>(`SELECT status,speaker_civic_did FROM gov_sessions WHERE grid_name=BINARY ? AND session_id=BINARY ? FOR UPDATE`,[this.grid,h.session_id]);
                    const now=this.tick();
                    if (sessions[0]?.status !== 'open' || sessions[0]?.speaker_civic_did !== AUTOMATIC_HEARING_LAW || !mayClose(h.deadline_tick,now)) return null;
                    await conn.query(`UPDATE gov_sessions SET status='closed',outcome='advanced_to_vote',closed_at_tick=? WHERE session_id=?`,[now,h.session_id]);
                    await conn.query(`UPDATE polis_automatic_hearings SET closed_tick=? WHERE grid_name=? AND session_id=?`,[now,this.grid,h.session_id]);
                    return {...h,closed_tick:now};
                });
                if (closed) this.syncAudit(closed);
            }
            // The sole proposal producer can recover a lost post-commit audit append from its original immutable receipt.
            const [proposals]=await this.pool.query<RowDataPacket[]>(`SELECT p.proposal_id,p.proposer_did,p.title_hash,p.quorum_pct,p.supermajority_pct,r.audit_deadline_tick FROM polis_hearing_proposals r JOIN governance_proposals p ON p.grid_name=r.grid_name AND p.proposal_id=r.proposal_id WHERE r.grid_name=?`,[this.grid]);
            for(const p of proposals){
                const key='proposal-audit:'+String(p.proposal_id);
                if(this.verifiedAuditKeys.has(key))continue;
                reconcileProposalOpened(this.audit,{proposal_id:String(p.proposal_id),proposer_did:String(p.proposer_did),title_hash:String(p.title_hash),quorum_pct:Number(p.quorum_pct),supermajority_pct:Number(p.supermajority_pct),deadline_tick:Number(p.audit_deadline_tick)});
                this.verifiedAuditKeys.add(key);
            }
            const [laws]=await this.pool.query<RowDataPacket[]>(`SELECT l.law_id,l.bill_id,l.enacted_at_tick FROM gov_laws l JOIN polis_hearing_proposals r ON r.grid_name=l.grid_name AND r.proposal_id=l.law_id WHERE l.grid_name=?`,[this.grid]);
            for(const law of laws){
                const key='law-audit:'+String(law.law_id);
                if(this.verifiedAuditKeys.has(key))continue;
                const payload={bill_id:String(law.bill_id),law_id:String(law.law_id),enacted_at_tick:Number(law.enacted_at_tick),supersedes_law_id:null};
                const existing=this.audit.query({eventType:'gov.law_enacted',actorDid:payload.law_id});
                if(existing.length){if(existing.length!==1||Object.keys(payload).some(k=>existing[0].payload[k]!==payload[k as keyof typeof payload]))throw new Error('law_audit_conflict');}
                else appendGovLawEnacted(this.audit,payload);
                this.verifiedAuditKeys.add(key);
            }
        } finally { this.busy = false; }
    }

    async views(civic: string, proposer: boolean): Promise<HearingProjection[]> {
        return this.atomic(async conn => {
            if (!await this.active(conn,civic)) throw new Error('hearing_role_changed');
            const [rows] = await conn.query<(Hearing & RowDataPacket)[]>(`SELECT * FROM polis_automatic_hearings WHERE grid_name=BINARY ? AND closed_tick IS ${proposer?'NOT ':''}NULL ORDER BY session_id`,[this.grid]);
            const views = [];
            for (const h of rows) {
                const bill = await this.lockBill(conn,h.bill_id);
                if (!bill || proposer && (bill.author_civic_did !== civic || !parsePassedBill(bill.body_text) || !await this.qualified(conn,bill))) continue;
                const p = hearingProjection(h,bill);
                if (!p || !proposer && !argumentOpen(p,this.tick())) continue;
                if (!proposer) {
                    const [existing] = await conn.query<RowDataPacket[]>(`SELECT 1 FROM polis_hearing_arguments WHERE grid_name=? AND civic_did=? AND session_id=?`,[this.grid,civic,h.session_id]);
                    if (existing.length) continue;
                }
                views.push(p);
                if (views.length >= 32) break;
            }
            return views;
        });
    }

    async argument(civic: string, session: string, key: string, expected: string, argument: string): Promise<ArgumentReceipt> {
        if (!POLIS_KEY.test(session)||!POLIS_KEY.test(key)||!POLIS_HASH.test(expected)||!validArgument(argument)) throw new Error('invalid_hearing_argument');
        const [initial] = await this.pool.query<(Hearing & RowDataPacket)[]>(`SELECT * FROM polis_automatic_hearings WHERE grid_name=BINARY ? AND session_id=BINARY ?`,[this.grid,session]);
        if (!initial[0]) throw new Error('hearing_changed');
        return this.atomic(async conn => {
            const bill = await this.lockBill(conn,initial[0].bill_id), h = await this.lockHearing(conn,session);
            if (!await this.active(conn,civic)) throw new Error('hearing_role_changed');
            const p = h && bill && hearingProjection(h,bill);
            if (!p || hearingHash(p)!==expected) throw new Error('hearing_changed');
            const [s] = await conn.query<RowDataPacket[]>(`SELECT status,speaker_civic_did FROM gov_sessions WHERE session_id=? AND grid_name=? FOR UPDATE`,[session,this.grid]);
            const now=this.tick();
            if (s[0]?.status !== 'open' || s[0]?.speaker_civic_did!==AUTOMATIC_HEARING_LAW || !argumentOpen(p,now)) throw new Error('hearing_changed');
            const receipt: ArgumentReceipt = {action:'session_argument',civic_did:civic,operation_key:key,session_id:session,hearing_sha256:expected,argument_sha256:sha(argument),posted_tick:now};
            await conn.query(`INSERT INTO polis_hearing_arguments (grid_name,civic_did,operation_key,session_id,receipt_json) VALUES (?,?,?,?,?)`,[this.grid,civic,key,session,JSON.stringify(receipt)]);
            await conn.query(`INSERT INTO gov_session_arguments (session_id,author_civic_did,argument_text,posted_at_tick) VALUES (?,?,?,?)`,[session,civic,argument,now]);
            return receipt;
        });
    }
    async argumentReceipt(civic: string, key: string): Promise<ArgumentReceipt|null> {
        return this.atomic(async conn=>{
            if (!await this.active(conn,civic)) throw new Error('hearing_role_changed');
            const [rows]=await conn.query<RowDataPacket[]>(`SELECT receipt_json FROM polis_hearing_arguments WHERE grid_name=BINARY ? AND civic_did=BINARY ? AND operation_key=BINARY ?`,[this.grid,civic,key]);
            const value=rows[0] ? JSON.parse(String(rows[0].receipt_json)) as ArgumentReceipt : null;
            return value?.civic_did===civic && value.operation_key===key ? value : null;
        });
    }
    async propose(deps: BallotBoxDeps, civic: string, did: string, session: string, key: string, expected: string, body: string): Promise<ProposalReceipt> {
        if (!POLIS_KEY.test(session)||!POLIS_KEY.test(key)||!POLIS_HASH.test(expected)||typeof body!=='string'||!parsePassedBill(body)) throw new Error('invalid_hearing_proposal');
        const [rows] = await this.pool.query<(Hearing & RowDataPacket)[]>(`SELECT * FROM polis_automatic_hearings WHERE grid_name=BINARY ? AND session_id=BINARY ?`,[this.grid,session]);
        const initial = rows[0];
        if (!initial || initial.closed_tick === null) throw new Error('hearing_changed');
        const window = initial.deadline_tick-initial.opened_tick;
        let receipt: ProposalReceipt|undefined;
        await openProposal(deps,did,{body_text:body},{window,persist:async (input:InsertProposalInput)=>{
            receipt=await this.atomic(async conn=>{
                const bill=await this.lockBill(conn,initial.bill_id), h=await this.lockHearing(conn,session);
                if (!bill || !h || await this.active(conn,civic)!==did || bill.author_civic_did!==civic || !await this.qualified(conn,bill)) throw new Error('hearing_role_changed');
                const p=hearingProjection(h,bill),now=this.tick(),boot=deps.currentTick();
                if(!p || p.closed_tick===null || hearingHash(p)!==expected || body!==bill.body_text || !validTick(now) || now<p.closed_tick || window!==p.deadline_tick-p.opened_tick) throw new Error('hearing_changed');
                const opened=now-boot+input.opened_at_tick,deadline=now-boot+input.deadline_tick;
                if (!validTick(opened)||!validTick(deadline)||opened<p.closed_tick||deadline<=now||deadline-opened!==window) throw new Error('hearing_changed');
                const [s]=await conn.query<RowDataPacket[]>(`SELECT status,outcome,speaker_civic_did FROM gov_sessions WHERE session_id=? AND grid_name=? FOR UPDATE`,[session,this.grid]);
                if (s[0]?.status!=='closed'||s[0]?.outcome!=='advanced_to_vote'||s[0]?.speaker_civic_did!==AUTOMATIC_HEARING_LAW) throw new Error('hearing_changed');
                const [duplicates]=await conn.query<RowDataPacket[]>(`SELECT proposal_id FROM governance_proposals WHERE grid_name=? AND status='open' AND body_text=BINARY ? FOR UPDATE`,[this.grid,body]);
                if(duplicates.length||deps.registry.isTombstoned(did)||deadline<=this.tick()) throw new Error('hearing_changed');
                const r:ProposalReceipt={action:'governance_propose',civic_did:civic,operation_key:key,session_id:session,hearing_sha256:expected,proposal_id:input.proposal_id,proposal_sha256:sha(body),opened_tick:opened,deadline_tick:deadline};
                await conn.query(`INSERT INTO governance_proposals (grid_name,proposal_id,proposer_did,title_hash,body_text,quorum_pct,supermajority_pct,deadline_tick,status,opened_at_tick) VALUES (?,?,?,?,?,?,?,?,'open',?)`,[this.grid,input.proposal_id,did,input.title_hash,body,input.quorum_pct,input.supermajority_pct,deadline,opened]);
                await conn.query(`UPDATE gov_bills SET proposal_id=? WHERE grid_name=? AND bill_id=?`,[input.proposal_id,this.grid,bill.bill_id]);
                await conn.query(`INSERT INTO polis_hearing_proposals (grid_name,civic_did,operation_key,session_id,proposal_id,audit_deadline_tick,receipt_json) VALUES (?,?,?,?,?,?,?)`,[this.grid,civic,key,session,input.proposal_id,input.deadline_tick,JSON.stringify(r)]);
                return r;
            });
        }});
        if(!receipt) throw new Error('hearing_receipt_unavailable');
        return receipt;
    }
    async proposalReceipt(civic:string,key:string):Promise<ProposalReceipt|null>{
        return this.atomic(async conn=>{
            if (!await this.active(conn,civic)) throw new Error('hearing_role_changed');
            const [rows]=await conn.query<RowDataPacket[]>(`SELECT receipt_json FROM polis_hearing_proposals WHERE grid_name=BINARY ? AND civic_did=BINARY ? AND operation_key=BINARY ?`,[this.grid,civic,key]);
            const value=rows[0] ? JSON.parse(String(rows[0].receipt_json)) as ProposalReceipt : null;
            return value?.civic_did===civic && value.operation_key===key ? value : null;
        });
    }

}
