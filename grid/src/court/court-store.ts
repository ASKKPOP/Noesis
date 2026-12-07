/**
 * D-POL-03 — the court's SQL. Every write that changes a case's stage is a guarded claim
 * (`WHERE status = <expected>`), so two sweeps or two requests can never both draw a jury,
 * cast the same juror's vote twice, or decide a case twice.
 */
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { CaseKind, Outcome, ScreenRow, Vote } from './court-logic.js';
import { liftExileFromRegister } from '../portal-identity/register.js';

export interface CaseRow {
    case_id: string; grid_name: string; kind: CaseKind; subject_id: string; charge_id: string;
    status: 'jury_pending' | 'voting' | 'decided'; jury_target: number;
    nonce_commit: string | null; draw_nonce: string | null; chain_head: string | null; pool_json: unknown;
    vote_deadline: number | null; outcome: Outcome | null; votes_cast: number | null; votes_for: number | null;
    opened_tick: number; decided_tick: number | null;
}
export interface JurorRow { case_id: string; juror_civic_did: string; vote: Vote | null; voted_tick: number | null }
export interface ChargeParties { accused: string; complainant: string | null; disputeParties: string[] }

const CASE_COLS = `case_id, grid_name, kind, subject_id, charge_id, status, jury_target, nonce_commit, draw_nonce,
    chain_head, pool_json, vote_deadline, outcome, votes_cast, votes_for, opened_tick, decided_tick`;

export class CourtStore {
    constructor(private readonly pool: Pool) {}

    /** Open a case for a charge (trial) or an appeal; INSERT IGNORE: a subject has one case of each kind. */
    async openCase(p: { caseId: string; gridName: string; kind: CaseKind; subjectId: string; chargeId: string; juryTarget: number; tick: number }): Promise<boolean> {
        const [res] = await this.pool.query<ResultSetHeader>(
            `INSERT IGNORE INTO court_cases (case_id, grid_name, kind, subject_id, charge_id, status, jury_target, opened_tick)
             VALUES (?, ?, ?, ?, ?, 'jury_pending', ?, ?)`,
            [p.caseId, p.gridName, p.kind, p.subjectId, p.chargeId, p.juryTarget, p.tick],
        );
        return res.affectedRows === 1;
    }

    async getCase(gridName: string, caseId: string): Promise<CaseRow | null> {
        const [rows] = await this.pool.query<(CaseRow & RowDataPacket)[]>(
            `SELECT ${CASE_COLS} FROM court_cases WHERE grid_name = ? AND case_id = ? LIMIT 1`, [gridName, caseId],
        );
        return rows[0] ?? null;
    }

    async getCaseBySubject(gridName: string, kind: CaseKind, subjectId: string): Promise<CaseRow | null> {
        const [rows] = await this.pool.query<(CaseRow & RowDataPacket)[]>(
            `SELECT ${CASE_COLS} FROM court_cases WHERE grid_name = ? AND kind = ? AND subject_id = ? LIMIT 1`, [gridName, kind, subjectId],
        );
        return rows[0] ?? null;
    }

    async casesInStatus(gridName: string, status: CaseRow['status']): Promise<CaseRow[]> {
        const [rows] = await this.pool.query<(CaseRow & RowDataPacket)[]>(
            `SELECT ${CASE_COLS} FROM court_cases WHERE grid_name = ? AND status = ? ORDER BY opened_tick, case_id LIMIT 200`, [gridName, status],
        );
        return rows;
    }

    /** The rows the Court hall's screen is made from: every open case and those decided after `since`. */
    async screenRows(gridName: string, since: number): Promise<ScreenRow[]> {
        const [rows] = await this.pool.query<(ScreenRow & RowDataPacket)[]>(
            `SELECT c.case_id, c.kind, c.status, c.outcome, c.vote_deadline, c.opened_tick, c.decided_tick,
                    (SELECT COUNT(*) FROM court_jurors j WHERE j.case_id = c.case_id) AS jury_size,
                    (SELECT COUNT(j.vote) FROM court_jurors j WHERE j.case_id = c.case_id) AS votes_cast
               FROM court_cases c
              WHERE c.grid_name = ? AND (c.status <> 'decided' OR c.decided_tick > ?)
              ORDER BY (c.status = 'decided'), c.decided_tick DESC, c.opened_tick, c.case_id LIMIT 200`, [gridName, since],
        );
        return rows.map((r) => ({
            case_id: r.case_id, kind: r.kind, status: r.status, outcome: r.outcome ?? null,
            jury_size: Number(r.jury_size), votes_cast: Number(r.votes_cast),
            vote_deadline: r.vote_deadline === null ? null : Number(r.vote_deadline),
            opened_tick: Number(r.opened_tick), decided_tick: r.decided_tick === null ? null : Number(r.decided_tick),
        }));
    }

    async jurors(caseId: string): Promise<JurorRow[]> {
        const [rows] = await this.pool.query<(JurorRow & RowDataPacket)[]>(
            `SELECT case_id, juror_civic_did, vote, voted_tick FROM court_jurors WHERE case_id = ? ORDER BY juror_civic_did`, [caseId],
        );
        return rows;
    }

    /** Nous of this Grid who may serve: an active, unfrozen Civic-DID that is not a person's. */
    async eligiblePool(gridName: string): Promise<string[]> {
        const [rows] = await this.pool.query<({ civic_did: string } & RowDataPacket)[]>(
            `SELECT civic_did FROM civic_did_registry
              WHERE grid_name = ? AND status = 'active' AND frozen = 0 AND civic_did NOT LIKE 'did:civic:noesis:human:%'
              ORDER BY civic_did`, [gridName],
        );
        return rows.map((r) => r.civic_did);
    }

    async activeOfficers(gridName: string): Promise<string[]> {
        const [rows] = await this.pool.query<({ officer_civic_did: string } & RowDataPacket)[]>(
            `SELECT officer_civic_did FROM police_officers WHERE grid_name = ? AND status = 'active'`, [gridName],
        );
        return rows.map((r) => r.officer_civic_did);
    }

    /** Who is a party to a charge: the accused, the complainant (complaint source) or both escrow parties (dispute source). */
    async chargeParties(gridName: string, chargeId: string): Promise<ChargeParties | null> {
        const [rows] = await this.pool.query<({ accused_civic_did: string; source_type: string | null; source_ref: string | null } & RowDataPacket)[]>(
            `SELECT c.accused_civic_did, i.source_type, i.source_ref
               FROM police_charges c LEFT JOIN police_investigations i ON i.investigation_id = c.investigation_id AND i.grid_name = c.grid_name
              WHERE c.grid_name = ? AND c.charge_id = ? LIMIT 1`, [gridName, chargeId],
        );
        const r = rows[0];
        if (!r) return null;
        let complainant: string | null = null;
        const disputeParties: string[] = [];
        if (r.source_type === 'complaint' && r.source_ref) {
            const [c] = await this.pool.query<({ complainant_civic_did: string } & RowDataPacket)[]>(
                `SELECT complainant_civic_did FROM police_complaints WHERE grid_name = ? AND complaint_id = ? LIMIT 1`, [gridName, r.source_ref],
            );
            complainant = c[0]?.complainant_civic_did ?? null;
        } else if (r.source_type === 'marketplace_dispute' && r.source_ref) {
            const [d] = await this.pool.query<({ buyer_civic_did: string; seller_civic_did: string } & RowDataPacket)[]>(
                `SELECT e.buyer_civic_did, e.seller_civic_did FROM marketplace_disputes d
                   JOIN marketplace_escrow e ON e.listing_id = d.listing_id AND e.grid_name = d.grid_name
                  WHERE d.grid_name = ? AND d.dispute_id = ? LIMIT 1`, [gridName, r.source_ref],
            );
            if (d[0]) disputeParties.push(d[0].buyer_civic_did, d[0].seller_civic_did);
        }
        return { accused: r.accused_civic_did, complainant, disputeParties };
    }

    /** Claim the draw (jury_pending → voting) and seat the jurors, in one transaction. */
    async seatJury(p: { caseId: string; nonceCommit: string; nonce: string; chainHead: string; pool: string[]; jurors: string[]; deadline: number }): Promise<boolean> {
        return this.tx(async (conn) => {
            const [claim] = await conn.query<ResultSetHeader>(
                `UPDATE court_cases SET status = 'voting', nonce_commit = ?, draw_nonce = ?, chain_head = ?, pool_json = ?, vote_deadline = ?
                  WHERE case_id = ? AND status = 'jury_pending'`,
                [p.nonceCommit, p.nonce, p.chainHead, JSON.stringify(p.pool), p.deadline, p.caseId],
            );
            if (claim.affectedRows !== 1) return false;
            for (const j of p.jurors) {
                await conn.query(`INSERT INTO court_jurors (case_id, juror_civic_did) VALUES (?, ?)`, [p.caseId, j]);
            }
            return true;
        });
    }

    /** A juror's sealed vote: once, only while the case is voting. */
    async castVote(caseId: string, juror: string, vote: Vote, tick: number): Promise<boolean> {
        const [res] = await this.pool.query<ResultSetHeader>(
            `UPDATE court_jurors j JOIN court_cases c ON c.case_id = j.case_id
                SET j.vote = ?, j.voted_tick = ?
              WHERE j.case_id = ? AND j.juror_civic_did = ? AND j.vote IS NULL AND c.status = 'voting'`,
            [vote, tick, caseId, juror],
        );
        return res.affectedRows === 1;
    }

    /**
     * Decide a case once (voting → decided) and apply the verdict to its subject in the same
     * transaction: a trial moves its charge filed → convicted | acquitted; an appeal moves its
     * appeal pending → overturned | upheld. Returns false if the case was already decided.
     */
    async decide(p: { caseId: string; kind: CaseKind; subjectId: string; gridName: string; outcome: Outcome; cast: number; votesFor: number; tick: number }): Promise<boolean> {
        return this.tx(async (conn) => {
            const [claim] = await conn.query<ResultSetHeader>(
                `UPDATE court_cases SET status = 'decided', outcome = ?, votes_cast = ?, votes_for = ?, decided_tick = ?
                  WHERE case_id = ? AND status = 'voting'`,
                [p.outcome, p.cast, p.votesFor, p.tick, p.caseId],
            );
            if (claim.affectedRows !== 1) return false;
            if (p.kind === 'trial') {
                await conn.query(
                    `UPDATE police_charges SET status = ?, gov_session_id = ?, resolved_at_tick = ?
                      WHERE grid_name = ? AND charge_id = ? AND status = 'filed'`,
                    [p.outcome, p.caseId, p.tick, p.gridName, p.subjectId],
                );
            } else {
                await conn.query(
                    `UPDATE police_appeals SET status = ?, resolved_at_tick = ?
                      WHERE grid_name = ? AND appeal_id = ? AND status = 'pending'`,
                    [p.outcome, p.tick, p.gridName, p.subjectId],
                );
                // P-COURT-07: an overturned exile comes off the Portal register in the same
                // transaction, unless another exile of that Nous here still stands.
                if (p.outcome === 'overturned') {
                    const [rows] = await conn.query<({ sanction_id: string; sanction_type: string; accused_civic_did: string } & RowDataPacket)[]>(
                        `SELECT s.sanction_id, s.sanction_type, s.accused_civic_did FROM police_appeals a
                           JOIN police_sanctions s ON s.sanction_id = a.sanction_id AND s.grid_name = a.grid_name
                          WHERE a.grid_name = ? AND a.appeal_id = ? LIMIT 1`, [p.gridName, p.subjectId],
                    );
                    const s = rows[0];
                    if (s && s.sanction_type === 'exile') {
                        await liftExileFromRegister(conn, { gridName: p.gridName, accusedDid: s.accused_civic_did, sanctionId: s.sanction_id });
                    }
                }
            }
            return true;
        });
    }

    /** The cases a juror still has to vote in. */
    async dutiesOf(gridName: string, juror: string): Promise<CaseRow[]> {
        const [rows] = await this.pool.query<(CaseRow & RowDataPacket)[]>(
            `SELECT ${CASE_COLS.split(',').map((c) => 'c.' + c.trim()).join(', ')}
               FROM court_cases c JOIN court_jurors j ON j.case_id = c.case_id
              WHERE c.grid_name = ? AND j.juror_civic_did = ? AND c.status = 'voting' AND j.vote IS NULL
              ORDER BY c.vote_deadline, c.case_id`, [gridName, juror],
        );
        return rows;
    }

    /** The charge a jury judges: who is accused of what, and the sanction recommended. */
    async chargeSummary(gridName: string, chargeId: string): Promise<{ accused_civic_did: string; alleged_law_id: string; recommended_sanction: string; evidence_summary_hash: string } | null> {
        const [rows] = await this.pool.query<({ accused_civic_did: string; alleged_law_id: string; recommended_sanction: string; evidence_summary_hash: string } & RowDataPacket)[]>(
            `SELECT accused_civic_did, alleged_law_id, recommended_sanction, evidence_summary_hash
               FROM police_charges WHERE grid_name = ? AND charge_id = ? LIMIT 1`, [gridName, chargeId],
        );
        return rows[0] ?? null;
    }

    /** The sanction an appeal is about (to reverse a freeze when the appeal is overturned). */
    async appealSanction(gridName: string, appealId: string): Promise<{ sanction_type: string; accused_civic_did: string } | null> {
        const [rows] = await this.pool.query<({ sanction_type: string; accused_civic_did: string } & RowDataPacket)[]>(
            `SELECT s.sanction_type, s.accused_civic_did FROM police_appeals a
               JOIN police_sanctions s ON s.sanction_id = a.sanction_id AND s.grid_name = a.grid_name
              WHERE a.grid_name = ? AND a.appeal_id = ? LIMIT 1`, [gridName, appealId],
        );
        return rows[0] ?? null;
    }

    /** The first-instance jurors of a charge (excluded from its appeal jury). */
    async trialJurors(gridName: string, chargeId: string): Promise<string[]> {
        const [rows] = await this.pool.query<({ juror_civic_did: string } & RowDataPacket)[]>(
            `SELECT j.juror_civic_did FROM court_jurors j JOIN court_cases c ON c.case_id = j.case_id
              WHERE c.grid_name = ? AND c.kind = 'trial' AND c.charge_id = ?`, [gridName, chargeId],
        );
        return rows.map((r) => r.juror_civic_did);
    }

    private async tx<T>(fn: (conn: PoolConnection) => Promise<T>): Promise<T> {
        const conn = await this.pool.getConnection();
        try {
            await conn.beginTransaction();
            const out = await fn(conn);
            await conn.commit();
            return out;
        } catch (err) {
            try { await conn.rollback(); } catch { /* the original error is what matters */ }
            throw err;
        } finally {
            conn.release();
        }
    }
}
