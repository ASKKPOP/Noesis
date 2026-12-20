/**
 * Phase 46 (CIVGOV-01..05) — Government v3 persistence layer.
 *
 * Owns gov_bills / gov_bill_cosponsors / gov_sessions / gov_session_arguments / gov_laws
 * (migration v36). Voting itself is NOT here — it reuses the existing VOTE-05
 * governance_proposals/ballots tables (Phase 12). A bill links to its vote via
 * gov_bills.proposal_id once a session advances to a vote.
 *
 * Two implementations behind one interface (no brittle SQL-string mocking in tests):
 *   - InMemoryGovBillStore — Map-backed, for route/unit tests.
 *   - MySqlGovBillStore     — mysql2 Pool-backed, for production.
 *
 * No Date.now / Math.random — every tick comes from the caller (request boundary).
 */
import { beginConfiguredStandingTransaction, hasCurrentGridExile } from '../portal-identity/configured-standing.js';
import type { Pool, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { SessionOutcome } from './types.js';
import { GOVERNANCE_DID_RE } from '../util/id-patterns.js';
import { checkCosponsor, cosponsorReceipt, type CosponsorInput, type CosponsorReceipt } from './polis-cosponsor.js';

const MAX_BILLS_LIST = 500;

const govPoolLocks = new WeakMap<object, Promise<void>>();

async function withGovPoolLock<T>(pool: Pool, fn: () => Promise<T>): Promise<T> {
    const prev = govPoolLocks.get(pool) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const tail = prev.then(() => gate);
    govPoolLocks.set(pool, tail);
    await prev;
    try {
        return await fn();
    } finally {
        release();
        if (govPoolLocks.get(pool) === tail) {
            govPoolLocks.delete(pool);
        }
    }
}

import { activeDeckBill, draftReceipt, equivalentDeck, type DraftReceipt, type ExactDraftInput } from './polis-deck-draft.js';

export type BillStatus = 'drafted' | 'cosponsored' | 'in_session' | 'enacted' | 'rejected' | 'withdrawn';
export type SessionStatus = 'open' | 'closed';
export type LawStatus = 'active' | 'repealed';

export interface BillRow {
    bill_id: string;
    grid_name: string;
    author_civic_did: string;
    title: string;
    title_hash: string;
    body_text: string;
    body_hash: string;
    category: string;
    status: BillStatus;
    cosponsor_count: number;
    proposal_id: string | null;
    created_at_tick: number;
}

export interface SessionRow {
    session_id: string;
    bill_id: string;
    grid_name: string;
    speaker_civic_did: string;
    debate_deadline_tick: number;
    status: SessionStatus;
    opened_at_tick: number;
    closed_at_tick: number | null;
    outcome: SessionOutcome | null;
}

export interface LawRow {
    law_id: string;
    grid_name: string;
    bill_id: string;
    enacted_at_tick: number;
    status: LawStatus;
    supersedes_law_id: string | null;
    repealed_at_tick: number | null;
    repealing_bill_id: string | null;
}

export interface InsertBillInput {
    bill_id: string;
    author_civic_did: string;
    title: string;
    title_hash: string;
    body_text: string;
    body_hash: string;
    category: string;
    created_at_tick: number;
}

export interface GovBillStore {
    insertBill(input: InsertBillInput): Promise<void>;
    activeDeckBill?(deck:number):Promise<boolean>;
    exactDraft?(input:ExactDraftInput, current:()=>Promise<boolean>, stillMissing:()=>boolean):Promise<DraftReceipt>;
    ownDraftReceipt?(civicDid:string,operationKey:string):Promise<DraftReceipt|null>;
    getBill(bill_id: string): Promise<BillRow | null>;
    /** All bills for the store's grid, most recent first — backs the visitor-facing bill list. */
    listBills(): Promise<BillRow[]>;
    /** Adds a distinct co-sponsor; throws Error('duplicate_cosponsor') on repeat. Returns the new count. */
    addCosponsor(input: { bill_id: string; cosponsor_civic_did: string; cosponsored_at_tick: number }): Promise<number>;
    /** Opted-in versioned path; unsupported legacy adapters fail closed. */
    hasCosponsor?(billId: string, civicDid: string): Promise<boolean>;
    exactCosponsor?(input: CosponsorInput): Promise<CosponsorReceipt>;
    ownCosponsorReceipt?(civicDid: string, operationKey: string): Promise<CosponsorReceipt|null>;
    setBillStatus(bill_id: string, status: BillStatus): Promise<void>;
    setBillProposalId(bill_id: string, proposal_id: string): Promise<void>;
    openSession(input: { session_id: string; bill_id: string; speaker_civic_did: string; debate_deadline_tick: number; opened_at_tick: number }): Promise<void>;
    getSession(session_id: string): Promise<SessionRow | null>;
    addArgument(input: { session_id: string; author_civic_did: string; argument_text: string; posted_at_tick: number }): Promise<void>;
    closeSession(input: { session_id: string; outcome: SessionOutcome; closed_at_tick: number }): Promise<void>;
    enactLaw(input: { law_id: string; bill_id: string; enacted_at_tick: number; supersedes_law_id: string | null }): Promise<void>;
    getActiveLaws(): Promise<LawRow[]>;
    getLaw(law_id: string): Promise<LawRow | null>;
    repealLaw(input: { law_id: string; repealing_bill_id: string; repealed_at_tick: number }): Promise<void>;
}

// ── In-memory implementation ───────────────────────────────────────────────────

export class InMemoryGovBillStore implements GovBillStore {
    private readonly bills = new Map<string, BillRow>();
    private readonly exactReceipts = new Map<string, CosponsorReceipt>();
    private readonly draftReceipts = new Map<string,DraftReceipt>();
    private draftQueue:Promise<unknown>=Promise.resolve();
    private readonly cosponsors = new Set<string>();           // `${bill_id}::${civic_did}`
    private readonly sessions = new Map<string, SessionRow>();
    private readonly args: { session_id: string; author_civic_did: string; argument_text: string; posted_at_tick: number }[] = [];
    private readonly laws = new Map<string, LawRow>();

    constructor(private readonly gridName = 'genesis') {}

    async insertBill(input: InsertBillInput): Promise<void> {
        this.bills.set(input.bill_id, {
            bill_id: input.bill_id,
            grid_name: this.gridName,
            author_civic_did: input.author_civic_did,
            title: input.title,
            title_hash: input.title_hash,
            body_text: input.body_text,
            body_hash: input.body_hash,
            category: input.category,
            status: 'drafted',
            cosponsor_count: 0,
            proposal_id: null,
            created_at_tick: input.created_at_tick,
        });
    }

    async activeDeckBill(deck:number):Promise<boolean>{return [...this.bills.values()].some(row=>activeDeckBill(row,deck));}

    async exactDraft(input:ExactDraftInput,current:()=>Promise<boolean>, stillMissing:()=>boolean):Promise<DraftReceipt>{
        const run=this.draftQueue.then(async()=>{
            const key=`${input.author_civic_did}::${input.operation_key}`;
            if(this.draftReceipts.has(key))throw new Error('draft_operation_conflict');
            if(!await current() || !stillMissing() || await this.activeDeckBill(input.deck))throw new Error('draft_candidate_changed');
            await this.insertBill(input);
            const receipt=draftReceipt(input);
            this.draftReceipts.set(key,receipt);
            return {...receipt};
        });
        this.draftQueue=run.catch(()=>undefined);
        return run;
    }

    async ownDraftReceipt(civicDid:string,operationKey:string):Promise<DraftReceipt|null>{
        const r=this.draftReceipts.get(`${civicDid}::${operationKey}`);
        return r?{...r}:null;
    }

    async getBill(bill_id: string): Promise<BillRow | null> {
        const row = this.bills.get(bill_id);
        return row ? { ...row } : null;
    }

    async listBills(): Promise<BillRow[]> {
        return [...this.bills.values()]
            .sort((a, b) => b.created_at_tick - a.created_at_tick)
            .slice(0, MAX_BILLS_LIST)
            .map(b => ({ ...b }));
    }

    async addCosponsor(input: { bill_id: string; cosponsor_civic_did: string; cosponsored_at_tick: number }): Promise<number> {
        const key = `${input.bill_id}::${input.cosponsor_civic_did}`;
        if (this.cosponsors.has(key)) {
            throw new Error('duplicate_cosponsor');
        }
        this.cosponsors.add(key);
        const bill = this.bills.get(input.bill_id);
        if (!bill) throw new Error('bill_not_found');
        bill.cosponsor_count += 1;
        return bill.cosponsor_count;
    }

    async hasCosponsor(billId: string, civicDid: string): Promise<boolean> {
        return this.cosponsors.has(`${billId}::${civicDid}`);
    }
    async exactCosponsor(input: CosponsorInput): Promise<CosponsorReceipt> {
        const key = `${input.civic_did}::${input.operation_key}`;
        if (this.exactReceipts.has(key)) throw new Error('polis_operation_conflict');
        const bill = checkCosponsor(this.bills.get(input.bill_id) ?? null, input);
        const sponsor = `${input.bill_id}::${input.civic_did}`;
        if (this.cosponsors.has(sponsor)) throw new Error('duplicate_cosponsor');
        this.cosponsors.add(sponsor);
        bill.cosponsor_count += 1;
        const receipt = cosponsorReceipt(input, bill.cosponsor_count);
        if (receipt.eligible && bill.status === 'drafted') bill.status = 'cosponsored';
        this.exactReceipts.set(key, receipt);
        return { ...receipt };
    }
    async ownCosponsorReceipt(civicDid: string, operationKey: string): Promise<CosponsorReceipt|null> {
        const row = this.exactReceipts.get(`${civicDid}::${operationKey}`);
        return row ? { ...row } : null;
    }

    async setBillStatus(bill_id: string, status: BillStatus): Promise<void> {
        const bill = this.bills.get(bill_id);
        if (bill) bill.status = status;
    }

    async setBillProposalId(bill_id: string, proposal_id: string): Promise<void> {
        const bill = this.bills.get(bill_id);
        if (bill) bill.proposal_id = proposal_id;
    }

    async openSession(input: { session_id: string; bill_id: string; speaker_civic_did: string; debate_deadline_tick: number; opened_at_tick: number }): Promise<void> {
        this.sessions.set(input.session_id, {
            session_id: input.session_id,
            bill_id: input.bill_id,
            grid_name: this.gridName,
            speaker_civic_did: input.speaker_civic_did,
            debate_deadline_tick: input.debate_deadline_tick,
            status: 'open',
            opened_at_tick: input.opened_at_tick,
            closed_at_tick: null,
            outcome: null,
        });
    }

    async getSession(session_id: string): Promise<SessionRow | null> {
        const row = this.sessions.get(session_id);
        return row ? { ...row } : null;
    }

    async addArgument(input: { session_id: string; author_civic_did: string; argument_text: string; posted_at_tick: number }): Promise<void> {
        this.args.push({ ...input });
    }

    async closeSession(input: { session_id: string; outcome: SessionOutcome; closed_at_tick: number }): Promise<void> {
        const s = this.sessions.get(input.session_id);
        if (s) {
            s.status = 'closed';
            s.outcome = input.outcome;
            s.closed_at_tick = input.closed_at_tick;
        }
    }

    async enactLaw(input: { law_id: string; bill_id: string; enacted_at_tick: number; supersedes_law_id: string | null }): Promise<void> {
        const bill = this.bills.get(input.bill_id);
        if (!bill) throw new Error('bill_not_found');
        if (bill.status === 'enacted') throw new Error('already_enacted');
        if (bill.status !== 'in_session') throw new Error('bill_not_eligible_for_enactment');

        let supLaw: LawRow | undefined;
        if (input.supersedes_law_id !== null) {
            if (input.supersedes_law_id === input.law_id) throw new Error('superseded_law_not_active');
            supLaw = this.laws.get(input.supersedes_law_id);
            if (!supLaw || supLaw.status !== 'active') throw new Error('superseded_law_not_active');
        }

        bill.status = 'enacted';
        if (supLaw) {
            supLaw.status = 'repealed';
            supLaw.repealing_bill_id = input.bill_id;
            supLaw.repealed_at_tick = input.enacted_at_tick;
        }
        this.laws.set(input.law_id, {
            law_id: input.law_id,
            grid_name: this.gridName,
            bill_id: input.bill_id,
            enacted_at_tick: input.enacted_at_tick,
            status: 'active',
            supersedes_law_id: input.supersedes_law_id,
            repealed_at_tick: null,
            repealing_bill_id: null,
        });
    }

    async getActiveLaws(): Promise<LawRow[]> {
        return [...this.laws.values()].filter(l => l.status === 'active').map(l => ({ ...l }));
    }

    async getLaw(law_id: string): Promise<LawRow | null> {
        const row = this.laws.get(law_id);
        return row ? { ...row } : null;
    }

    async repealLaw(input: { law_id: string; repealing_bill_id: string; repealed_at_tick: number }): Promise<void> {
        const l = this.laws.get(input.law_id);
        if (!l) throw new Error('law_not_found');
        if (l.status !== 'active') throw new Error('law_not_active');
        l.status = 'repealed';
        l.repealing_bill_id = input.repealing_bill_id;
        l.repealed_at_tick = input.repealed_at_tick;
    }
}

// ── MySQL implementation ───────────────────────────────────────────────────────

export class MySqlGovBillStore implements GovBillStore {
    constructor(private readonly pool: Pool, private readonly gridName: string) {}

    async insertBill(input: InsertBillInput): Promise<void> {
        await this.pool.query(
            `INSERT INTO gov_bills
               (bill_id, grid_name, author_civic_did, title, title_hash, body_text, body_hash, category, status, cosponsor_count, created_at_tick)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'drafted', 0, ?)`,
            [input.bill_id, this.gridName, input.author_civic_did, input.title, input.title_hash, input.body_text, input.body_hash, input.category, input.created_at_tick],
        );
    }

    async activeDeckBill(deck:number):Promise<boolean>{
        const [rows]=await this.pool.query<RowDataPacket[]>(`SELECT body_text,status FROM gov_bills WHERE grid_name=? AND status NOT IN ('rejected','withdrawn')`,[this.gridName]);
        return rows.some(row=>activeDeckBill(row as BillRow,deck));
    }

    async exactDraft(input:ExactDraftInput,current:()=>Promise<boolean>, stillMissing:()=>boolean):Promise<DraftReceipt>{
        return withGovPoolLock(this.pool,async()=>{
            if(!await current())throw new Error('draft_candidate_changed');
            const conn=await this.pool.getConnection();
            try{
                await beginConfiguredStandingTransaction(conn);
                const [members]=await conn.query<RowDataPacket[]>(
                    `SELECT existence_did,status,frozen FROM civic_did_registry WHERE grid_name=BINARY ? AND civic_did=BINARY ? FOR UPDATE`,
                    [this.gridName,input.author_civic_did]);
                const member=members[0];
                if(!member||member.status!=='active'||Number(member.frozen)!==0||!GOVERNANCE_DID_RE.test(String(member.existence_did))||await hasCurrentGridExile(conn,this.gridName,String(member.existence_did),true))throw new Error('draft_role_changed');
                const [open]=await conn.query<RowDataPacket[]>(`SELECT body_text FROM governance_proposals WHERE grid_name=? AND status='open' FOR UPDATE`,[this.gridName]);
                if(open.some(row=>equivalentDeck(String(row.body_text),input.deck)))throw new Error('draft_candidate_changed');
                const [rows]=await conn.query<RowDataPacket[]>(`SELECT body_text,status FROM gov_bills WHERE grid_name=? AND status NOT IN ('rejected','withdrawn') FOR UPDATE`,[this.gridName]);
                if(!stillMissing()||rows.some(row=>activeDeckBill(row as BillRow,input.deck)))throw new Error('draft_candidate_changed');
                await conn.query(`INSERT INTO gov_bills (bill_id,grid_name,author_civic_did,title,title_hash,body_text,body_hash,category,status,cosponsor_count,created_at_tick) VALUES (?,?,?,?,?,?,?,?,'drafted',0,?)`,
                    [input.bill_id,this.gridName,input.author_civic_did,input.title,input.title_hash,input.body_text,input.body_hash,input.category,input.created_at_tick]);
                const receipt=draftReceipt(input);
                try{
                    await conn.query(`INSERT INTO polis_draft_receipts (grid_name,civic_did,operation_key,receipt_json) VALUES (?,?,?,?)`,[this.gridName,input.author_civic_did,input.operation_key,JSON.stringify(receipt)]);
                }catch(error){
                    if((error as {code?:string}).code==='ER_DUP_ENTRY')throw new Error('draft_operation_conflict');
                    throw error;
                }
                await conn.commit();
                return receipt;
            }catch(error){await conn.rollback();throw error;}finally{conn.release();}
        });
    }

    async ownDraftReceipt(civicDid:string,operationKey:string):Promise<DraftReceipt|null>{
        const [rows]=await this.pool.query<RowDataPacket[]>(`SELECT receipt_json FROM polis_draft_receipts WHERE grid_name=BINARY ? AND civic_did=BINARY ? AND operation_key=BINARY ?`,[this.gridName,civicDid,operationKey]);
        if(!rows[0])return null;
        const r=JSON.parse(String(rows[0].receipt_json)) as DraftReceipt;
        return r.civic_did===civicDid&&r.operation_key===operationKey?r:null;
    }

    async getBill(bill_id: string): Promise<BillRow | null> {
        const [rows] = await this.pool.query<RowDataPacket[]>(
            `SELECT bill_id, grid_name, author_civic_did, title, title_hash, body_text, body_hash, category,
                    status, cosponsor_count, proposal_id, created_at_tick
             FROM gov_bills WHERE grid_name = ? AND bill_id = ?`,
            [this.gridName, bill_id],
        );
        return (rows[0] as BillRow | undefined) ?? null;
    }

    async listBills(): Promise<BillRow[]> {
        const [rows] = await this.pool.query<(BillRow & RowDataPacket)[]>(
            `SELECT bill_id, grid_name, author_civic_did, title, title_hash, body_text, body_hash, category,
                    status, cosponsor_count, proposal_id, created_at_tick
             FROM gov_bills WHERE grid_name = ? ORDER BY created_at_tick DESC LIMIT ${MAX_BILLS_LIST}`,
            [this.gridName],
        );
        return rows;
    }

    async addCosponsor(input: { bill_id: string; cosponsor_civic_did: string; cosponsored_at_tick: number }): Promise<number> {
        const conn = await this.pool.getConnection();
        try {
            await conn.beginTransaction();
            try {
                await conn.query(
                    `INSERT INTO gov_bill_cosponsors (bill_id, cosponsor_civic_did, cosponsored_at_tick) VALUES (?, ?, ?)`,
                    [input.bill_id, input.cosponsor_civic_did, input.cosponsored_at_tick],
                );
            } catch (err) {
                await conn.rollback();
                if ((err as { code?: string }).code === 'ER_DUP_ENTRY') {
                    throw new Error('duplicate_cosponsor');
                }
                throw err;
            }
            await conn.query(
                `UPDATE gov_bills SET cosponsor_count = cosponsor_count + 1 WHERE grid_name = ? AND bill_id = ?`,
                [this.gridName, input.bill_id],
            );
            const [rows] = await conn.query<RowDataPacket[]>(
                `SELECT cosponsor_count FROM gov_bills WHERE grid_name = ? AND bill_id = ?`,
                [this.gridName, input.bill_id],
            );
            await conn.commit();
            return Number(rows[0]?.cosponsor_count ?? 0);
        } catch (err) {
            try { await conn.rollback(); } catch { /* ignore rollback error */ }
            throw err;
        } finally {
            conn.release();
        }
    }

    async hasCosponsor(billId: string, civicDid: string): Promise<boolean> {
        const [rows] = await this.pool.query<RowDataPacket[]>(
            `SELECT c.bill_id FROM gov_bill_cosponsors c JOIN gov_bills b ON b.bill_id=c.bill_id
             WHERE b.grid_name=? AND c.bill_id=? AND c.cosponsor_civic_did=BINARY ? LIMIT 1`, [this.gridName,billId,civicDid]);
        return rows.length > 0;
    }
    async exactCosponsor(input: CosponsorInput): Promise<CosponsorReceipt> {
        return withGovPoolLock(this.pool, async () => {
            const conn = await this.pool.getConnection();
            try {
                await beginConfiguredStandingTransaction(conn);
                const [members]=await conn.query<RowDataPacket[]>(
                    `SELECT existence_did,status,frozen FROM civic_did_registry WHERE grid_name=BINARY ? AND civic_did=BINARY ? FOR UPDATE`,
                    [this.gridName,input.civic_did]);
                const member=members[0];
                if(!member||member.status!=='active'||Number(member.frozen)!==0||!GOVERNANCE_DID_RE.test(String(member.existence_did)) ||
                    await hasCurrentGridExile(conn,this.gridName,member.existence_did,true)){
                    throw new Error('polis_role_changed');
                }
                const [rows] = await conn.query<(BillRow & RowDataPacket)[]>(
                    `SELECT bill_id, grid_name, author_civic_did, title,title_hash,body_text,body_hash,category,status,cosponsor_count,proposal_id,created_at_tick
                     FROM gov_bills WHERE grid_name=? AND bill_id=? FOR UPDATE`, [this.gridName,input.bill_id]);
                const bill = checkCosponsor(rows[0] ?? null,input);
                try {
                    await conn.query(`INSERT INTO gov_bill_cosponsors (bill_id,cosponsor_civic_did,cosponsored_at_tick) VALUES (?,?,?)`, [input.bill_id,input.civic_did,input.tick]);
                } catch (error) {
                    if ((error as {code?:string}).code==='ER_DUP_ENTRY') throw new Error('duplicate_cosponsor');
                    throw error;
                }
                const result = cosponsorReceipt(input,bill.cosponsor_count+1);
                await conn.query(`UPDATE gov_bills SET cosponsor_count=?,status=? WHERE grid_name=? AND bill_id=?`,[result.cosponsor_count,result.eligible?'cosponsored':bill.status,this.gridName,input.bill_id]);
                try {
                    await conn.query(`INSERT INTO polis_cosponsor_receipts (grid_name,civic_did,operation_key,receipt_json) VALUES (?,?,?,?)`,[this.gridName,input.civic_did,input.operation_key,JSON.stringify(result)]);
                } catch(error) {
                    if ((error as {code?:string}).code==='ER_DUP_ENTRY') throw new Error('polis_operation_conflict');
                    throw error;
                }
                await conn.commit();
                return result;
            } catch(error) { await conn.rollback(); throw error; }
            finally { conn.release(); }
        });
    }
    async ownCosponsorReceipt(civicDid: string,operationKey:string):Promise<CosponsorReceipt|null> {
        const [rows] = await this.pool.query<RowDataPacket[]>(`SELECT receipt_json FROM polis_cosponsor_receipts WHERE grid_name=BINARY ? AND civic_did=BINARY ? AND operation_key=BINARY ?`,[this.gridName,civicDid,operationKey]);
        if (!rows[0]) return null;
        const result=JSON.parse(String(rows[0].receipt_json)) as CosponsorReceipt;
        return result.civic_did===civicDid&&result.operation_key===operationKey?result:null;
    }

    async setBillStatus(bill_id: string, status: BillStatus): Promise<void> {
        await this.pool.query(
            `UPDATE gov_bills SET status = ? WHERE grid_name = ? AND bill_id = ?`,
            [status, this.gridName, bill_id],
        );
    }

    async setBillProposalId(bill_id: string, proposal_id: string): Promise<void> {
        await this.pool.query(
            `UPDATE gov_bills SET proposal_id = ? WHERE grid_name = ? AND bill_id = ?`,
            [proposal_id, this.gridName, bill_id],
        );
    }

    async openSession(input: { session_id: string; bill_id: string; speaker_civic_did: string; debate_deadline_tick: number; opened_at_tick: number }): Promise<void> {
        await this.pool.query(
            `INSERT INTO gov_sessions
               (session_id, bill_id, grid_name, speaker_civic_did, debate_deadline_tick, status, opened_at_tick)
             VALUES (?, ?, ?, ?, ?, 'open', ?)`,
            [input.session_id, input.bill_id, this.gridName, input.speaker_civic_did, input.debate_deadline_tick, input.opened_at_tick],
        );
    }

    async getSession(session_id: string): Promise<SessionRow | null> {
        const [rows] = await this.pool.query<RowDataPacket[]>(
            `SELECT session_id, bill_id, grid_name, speaker_civic_did, debate_deadline_tick,
                    status, opened_at_tick, closed_at_tick, outcome
             FROM gov_sessions WHERE grid_name = ? AND session_id = ?`,
            [this.gridName, session_id],
        );
        return (rows[0] as SessionRow | undefined) ?? null;
    }

    async addArgument(input: { session_id: string; author_civic_did: string; argument_text: string; posted_at_tick: number }): Promise<void> {
        await this.pool.query(
            `INSERT INTO gov_session_arguments (session_id, author_civic_did, argument_text, posted_at_tick) VALUES (?, ?, ?, ?)`,
            [input.session_id, input.author_civic_did, input.argument_text, input.posted_at_tick],
        );
    }

    async closeSession(input: { session_id: string; outcome: SessionOutcome; closed_at_tick: number }): Promise<void> {
        await this.pool.query(
            `UPDATE gov_sessions SET status = 'closed', outcome = ?, closed_at_tick = ?
             WHERE grid_name = ? AND session_id = ?`,
            [input.outcome, input.closed_at_tick, this.gridName, input.session_id],
        );
    }

    async enactLaw(input: { law_id: string; bill_id: string; enacted_at_tick: number; supersedes_law_id: string | null }): Promise<void> {
        return withGovPoolLock(this.pool, async () => {
            const conn = await this.pool.getConnection();
            try {
                await conn.beginTransaction();
                const [billClaim] = await conn.query<ResultSetHeader>(
                    `UPDATE gov_bills SET status = 'enacted'
                     WHERE grid_name = ? AND bill_id = ? AND status = 'in_session'`,
                    [this.gridName, input.bill_id],
                );
                if (billClaim.affectedRows !== 1) {
                    const [bRows] = await conn.query<RowDataPacket[]>(
                        `SELECT status FROM gov_bills WHERE grid_name = ? AND bill_id = ? LIMIT 1`,
                        [this.gridName, input.bill_id],
                    );
                    if (!bRows[0]) throw new Error('bill_not_found');
                    if (bRows[0].status === 'enacted') throw new Error('already_enacted');
                    throw new Error('bill_not_eligible_for_enactment');
                }
                if (input.supersedes_law_id !== null) {
                    if (input.supersedes_law_id === input.law_id) throw new Error('superseded_law_not_active');
                    const [supClaim] = await conn.query<ResultSetHeader>(
                        `UPDATE gov_laws SET status = 'repealed', repealing_bill_id = ?, repealed_at_tick = ?
                         WHERE grid_name = ? AND law_id = ? AND status = 'active'`,
                        [input.bill_id, input.enacted_at_tick, this.gridName, input.supersedes_law_id],
                    );
                    if (supClaim.affectedRows !== 1) throw new Error('superseded_law_not_active');
                }
                await conn.query(
                    `INSERT INTO gov_laws (law_id, grid_name, bill_id, enacted_at_tick, status, supersedes_law_id)
                     VALUES (?, ?, ?, ?, 'active', ?)`,
                    [input.law_id, this.gridName, input.bill_id, input.enacted_at_tick, input.supersedes_law_id],
                );
                await conn.commit();
            } catch (err) {
                try { await conn.rollback(); } catch { /* ignore rollback error */ }
                throw err;
            } finally {
                conn.release();
            }
        });
    }

    async getActiveLaws(): Promise<LawRow[]> {
        const [rows] = await this.pool.query<(LawRow & RowDataPacket)[]>(
            `SELECT law_id, grid_name, bill_id, enacted_at_tick, status, supersedes_law_id, repealed_at_tick, repealing_bill_id
             FROM gov_laws WHERE grid_name = ? AND status = 'active' ORDER BY enacted_at_tick ASC LIMIT 500`,
            [this.gridName],
        );
        return rows;
    }

    async getLaw(law_id: string): Promise<LawRow | null> {
        const [rows] = await this.pool.query<RowDataPacket[]>(
            `SELECT law_id, grid_name, bill_id, enacted_at_tick, status, supersedes_law_id, repealed_at_tick, repealing_bill_id
             FROM gov_laws WHERE grid_name = ? AND law_id = ?`,
            [this.gridName, law_id],
        );
        return (rows[0] as LawRow | undefined) ?? null;
    }

    async repealLaw(input: { law_id: string; repealing_bill_id: string; repealed_at_tick: number }): Promise<void> {
        return withGovPoolLock(this.pool, async () => {
            const [res] = await this.pool.query<ResultSetHeader>(
                `UPDATE gov_laws SET status = 'repealed', repealing_bill_id = ?, repealed_at_tick = ?
                 WHERE grid_name = ? AND law_id = ? AND status = 'active'`,
                [input.repealing_bill_id, input.repealed_at_tick, this.gridName, input.law_id],
            );
            if (res.affectedRows !== 1) {
                const existing = await this.getLaw(input.law_id);
                if (!existing) throw new Error('law_not_found');
                throw new Error('law_not_active');
            }
        });
    }
}
