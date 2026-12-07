/**
 * D-POL-03 (operator 2026-12-04) — the jury court.
 *
 *   openTrial(chargeId)  — a filed charge gets a case; the jury is drawn now if 3+ Nous are eligible.
 *   openAppeal(appealId) — an appeal of an executed sanction gets a case with a jury of 7.
 *   vote(caseId, juror, v) — a drawn juror's sealed vote, once, before the deadline.
 *   sweep()              — draws waiting juries; decides a case at its deadline or once every juror voted.
 *   view(caseId)         — stage and counts only until the verdict; then jurors, votes and the draw nonce.
 *
 * Nothing here reads a session: the jury is the court (VOTE-05: jurors are Nous only). Deadlines
 * are lifetime ticks (`nowTick`), because the Grid clock restarts from 0 on every boot.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { Pool } from 'mysql2/promise';
import type { AuditChain } from '../audit/chain.js';
import { appendCourtJuryDrawn, appendCourtVerdict } from '../audit/append-court-event.js';
import { CourtStore, type CaseRow } from './court-store.js';
import {
    drawJury, drawSeed, isVoteFor, juryTarget, nonceCommit, verdict, VOTE_WINDOW_TICKS,
    type CaseKind, type Vote, type ScreenCase, screenList, SCREEN_DECIDED_TICKS,
} from './court-logic.js';

export interface CourtDeps {
    pool: Pool;
    audit: AuditChain;
    gridName: string;
    /** Lifetime tick: ticks of every earlier boot + the current tick. */
    nowTick: () => number;
    /** Reverse a freeze when an appeal overturns a freeze sanction. */
    unfreeze?: (gridName: string, civicDid: string) => Promise<unknown>;
    /** The nonce source (a test passes a deterministic one). */
    nonce?: () => string;
}

export type VoteResult = 'accepted' | 'unknown_case' | 'not_a_juror' | 'not_voting' | 'already_voted' | 'invalid_vote';

/** What a juror needs to judge: the case and the charge, never who else sits on the jury. */
export interface Duty {
    case_id: string; kind: CaseKind; charge_id: string; subject_id: string; vote_deadline: number | null;
    choices: readonly Vote[];
    charge: { accused_civic_did: string; alleged_law_id: string; recommended_sanction: string; evidence_summary_hash: string } | null;
}

export interface CaseView {
    case_id: string; kind: CaseKind; charge_id: string; subject_id: string;
    stage: CaseRow['status']; jury_size: number; votes_cast: number; vote_deadline: number | null;
    nonce_commit: string | null;
    /** Only after the verdict. */
    outcome?: string; jurors?: { juror_civic_did: string; vote: Vote | null }[]; draw_nonce?: string; chain_head?: string; pool?: string[];
}

export class CourtService {
    readonly store: CourtStore;
    constructor(private readonly deps: CourtDeps) {
        this.store = new CourtStore(deps.pool);
    }

    private now(): number { return this.deps.nowTick(); }

    async openTrial(chargeId: string): Promise<string> {
        return this.open('trial', chargeId, chargeId);
    }

    async openAppeal(appealId: string, chargeId: string): Promise<string> {
        return this.open('appeal', appealId, chargeId);
    }

    private async open(kind: CaseKind, subjectId: string, chargeId: string): Promise<string> {
        const g = this.deps.gridName;
        await this.store.openCase({ caseId: randomUUID(), gridName: g, kind, subjectId, chargeId, juryTarget: juryTarget(kind), tick: this.now() });
        const row = await this.store.getCaseBySubject(g, kind, subjectId);
        if (!row) throw new Error('court: case not found after open');
        if (row.status === 'jury_pending') await this.tryDraw(row);
        return row.case_id;
    }

    /** Who may never sit on this case. */
    private async excluded(row: CaseRow): Promise<Set<string>> {
        const g = this.deps.gridName;
        const out = new Set<string>(await this.store.activeOfficers(g));
        const parties = await this.store.chargeParties(g, row.charge_id);
        if (parties) {
            out.add(parties.accused);
            if (parties.complainant) out.add(parties.complainant);
            for (const d of parties.disputeParties) out.add(d);
        }
        if (row.kind === 'appeal') for (const d of await this.store.trialJurors(g, row.charge_id)) out.add(d);
        return out;
    }

    /** Draw the jury if enough Nous are eligible; otherwise the case keeps waiting. */
    async tryDraw(row: CaseRow): Promise<boolean> {
        const pool = await this.store.eligiblePool(this.deps.gridName);
        const excluded = await this.excluded(row);
        const nonce = this.deps.nonce ? this.deps.nonce() : randomBytes(32).toString('hex');
        const head = this.deps.audit.head;
        const jury = drawJury(pool, excluded, drawSeed(row.case_id, head, nonce), row.jury_target);
        if (!jury) return false;
        const commit = nonceCommit(nonce);
        const tick = this.now();
        const seated = await this.store.seatJury({
            caseId: row.case_id, nonceCommit: commit, nonce, chainHead: head, pool, jurors: jury, deadline: tick + VOTE_WINDOW_TICKS,
        });
        if (!seated) return false;
        appendCourtJuryDrawn(this.deps.audit, { case_id: row.case_id, jury_size: jury.length, kind: row.kind, nonce_commit: commit, tick });
        return true;
    }

    async vote(caseId: string, juror: string, v: unknown): Promise<VoteResult> {
        const row = await this.store.getCase(this.deps.gridName, caseId);
        if (!row) return 'unknown_case';
        if (!isVoteFor(row.kind, v)) return 'invalid_vote';
        const jurors = await this.store.jurors(caseId);
        const me = jurors.find((j) => j.juror_civic_did === juror);
        if (!me) return 'not_a_juror';
        if (row.status !== 'voting' || (row.vote_deadline !== null && this.now() >= Number(row.vote_deadline))) return 'not_voting';
        if (me.vote !== null) return 'already_voted';
        return (await this.store.castVote(caseId, juror, v, this.now())) ? 'accepted' : 'already_voted';
    }

    /** Decide one case if its window closed or every juror voted. */
    async maybeDecide(row: CaseRow): Promise<boolean> {
        if (row.status !== 'voting') return false;
        const jurors = await this.store.jurors(row.case_id);
        const votes = jurors.map((j) => j.vote).filter((v): v is Vote => v !== null);
        const due = row.vote_deadline !== null && this.now() >= Number(row.vote_deadline);
        if (!due && votes.length < jurors.length) return false;
        const v = verdict(row.kind, votes);
        const tick = this.now();
        const decided = await this.store.decide({
            caseId: row.case_id, kind: row.kind, subjectId: row.subject_id, gridName: this.deps.gridName,
            outcome: v.outcome, cast: v.cast, votesFor: v.votesFor, tick,
        });
        if (!decided) return false;
        appendCourtVerdict(this.deps.audit, {
            case_id: row.case_id, cast: v.cast, draw_nonce: row.draw_nonce ?? '', jury_size: jurors.length,
            kind: row.kind, outcome: v.outcome, tick, votes_for: v.votesFor,
        });
        if (row.kind === 'appeal' && v.outcome === 'overturned' && this.deps.unfreeze) {
            const s = await this.store.appealSanction(this.deps.gridName, row.subject_id);
            if (s?.sanction_type === 'freeze') await this.deps.unfreeze(this.deps.gridName, s.accused_civic_did);
        }
        return true;
    }

    /** One pass of the court: draw waiting juries, decide closed cases. Never throws to the clock. */
    async sweep(): Promise<void> {
        try {
            for (const row of await this.store.casesInStatus(this.deps.gridName, 'jury_pending')) await this.tryDraw(row);
            for (const row of await this.store.casesInStatus(this.deps.gridName, 'voting')) await this.maybeDecide(row);
        } catch (err) {
            console.error('[court] sweep failed', err instanceof Error ? err.message : err);
        }
    }

    /** P-COURT-08: the Court hall's screen — open and recently decided cases, counts and stage only. */
    async screen(): Promise<{ now_tick: number; cases: ScreenCase[] }> {
        const now = this.now();
        const rows = await this.store.screenRows(this.deps.gridName, now - SCREEN_DECIDED_TICKS);
        return { now_tick: now, cases: screenList(rows, now) };
    }

    /** P-COURT-06: before the verdict, stage and counts only. */
    async view(caseId: string): Promise<CaseView | null> {
        const row = await this.store.getCase(this.deps.gridName, caseId);
        if (!row) return null;
        const jurors = await this.store.jurors(caseId);
        const base: CaseView = {
            case_id: row.case_id, kind: row.kind, charge_id: row.charge_id, subject_id: row.subject_id,
            stage: row.status, jury_size: jurors.length, votes_cast: jurors.filter((j) => j.vote !== null).length,
            vote_deadline: row.vote_deadline === null ? null : Number(row.vote_deadline), nonce_commit: row.nonce_commit,
        };
        if (row.status !== 'decided') return base;
        const pool = typeof row.pool_json === 'string' ? JSON.parse(row.pool_json) as string[] : (row.pool_json as string[] | null) ?? [];
        return {
            ...base, outcome: row.outcome ?? undefined, draw_nonce: row.draw_nonce ?? undefined, chain_head: row.chain_head ?? undefined, pool,
            jurors: jurors.map((j) => ({ juror_civic_did: j.juror_civic_did, vote: j.vote })),
        };
    }

    /** The cases this juror still has to vote in (what the case is about, never who else sits). */
    async duties(juror: string): Promise<Duty[]> {
        const rows = await this.store.dutiesOf(this.deps.gridName, juror);
        const out: Duty[] = [];
        for (const r of rows) {
            out.push({
                case_id: r.case_id, kind: r.kind, charge_id: r.charge_id, subject_id: r.subject_id,
                vote_deadline: r.vote_deadline === null ? null : Number(r.vote_deadline),
                choices: r.kind === 'trial' ? ['guilty', 'not_guilty'] : ['overturn', 'uphold'],
                charge: await this.store.chargeSummary(this.deps.gridName, r.charge_id),
            });
        }
        return out;
    }
}
