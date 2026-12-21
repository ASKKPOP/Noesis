/**
 * Phase 47 Police v3 (Plan 1 — POL-01/02). Complaint-driven enforcement: a Civic-DID
 * holder files a complaint; Police open an investigation. Raw DIDs are stored in the
 * tables; the audit chain carries only hashed DIDs (the sole-producer append functions).
 *
 * Constitutional: Police cannot sanction here — a complaint and an investigation carry
 * NO punitive power. Sanctions require Government conviction (Plan 2), never a Police-
 * direct or operator-direct path (D-V3-18).
 */
import { randomUUID, createHash } from 'node:crypto';
import type { Pool, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { AuditChain } from '../audit/chain.js';
import { appendPoliceComplaintFiled } from '../audit/append-police-complaint-filed.js';
import { appendPoliceInvestigationOpened } from '../audit/append-police-investigation-opened.js';
import { appendPoliceChargesFiled } from '../audit/append-police-charges-filed.js';
import { appendPoliceSanctionExecuted } from '../audit/append-police-sanction-executed.js';
import { appendPoliceOfficerChanged } from '../audit/append-police-officer-changed.js';
import type { SanctionType } from './types.js';
import { recordSanctionOnRegister } from '../portal-identity/register.js';

const sha256Hex = (s: string): string => createHash('sha256').update(s).digest('hex');

export interface ComplaintRow {
    complaint_id: string; accused_civic_did: string; cited_law_id: string; status: string; filed_at_tick: number;
}
export interface ChargeRow {
    charge_id: string; investigation_id: string; accused_civic_did: string; alleged_law_id: string;
    recommended_sanction: SanctionType; status: string; gov_session_id: string | null;
}
export interface SanctionRow {
    sanction_id: string; charge_id: string; accused_civic_did: string; sanction_type: SanctionType;
}
export interface InvestigationRow {
    investigation_id: string; source_type: string; source_ref: string; status: string;
}
export interface DisputeRow {
    dispute_status: string; complainant_civic_did_hash: string; buyer_civic_did: string; seller_civic_did: string;
}
/** P-POLICE-03 — the party a dispute accuses: the escrow party who did NOT raise it. */
export function disputeAccused(d: DisputeRow): string | null {
    const raisedBy = d.complainant_civic_did_hash.toLowerCase();
    const buyerRaised = sha256Hex(d.buyer_civic_did) === raisedBy;
    const sellerRaised = sha256Hex(d.seller_civic_did) === raisedBy;
    if (buyerRaised === sellerRaised) return null;   // neither, or (buyer = seller) both: no one to accuse
    return buyerRaised ? d.seller_civic_did : d.buyer_civic_did;
}
export interface OfficerRow {
    officer_civic_did: string; law_id: string; appointed_at_tick: number;
}

/** D-POL-01: a sanction was asked to run on a charge that is not (or no longer) 'convicted'. */
export class ChargeNotConvictedError extends Error {
    constructor() { super('charge_not_convicted'); this.name = 'ChargeNotConvictedError'; }
}

/** P-POLICE-07: a charge was asked to be filed on an investigation that is not (or no longer) 'open'. */
export class InvestigationNotOpenError extends Error {
    readonly code = 'investigation_not_open' as const;
    constructor() { super('investigation_not_open'); this.name = 'InvestigationNotOpenError'; }
}

/** P-POLICE-08: an investigation was asked to be opened on a complaint that is not (or no longer) 'filed'. */
export class DisputeNotPendingError extends Error {
    constructor() { super('dispute_not_pending'); this.name = 'DisputeNotPendingError'; }
}

export class ComplaintNotOpenError extends Error {
    readonly code = 'complaint_not_open' as const;
    constructor() { super('complaint_not_open'); this.name = 'ComplaintNotOpenError'; }
}

/** P-APPEAL-01: a second appeal was filed on a sanction that already has an appeal (UNIQUE). */
export class DuplicateAppealError extends Error {
    readonly code = 'duplicate_appeal' as const;
    constructor() { super('duplicate_appeal'); this.name = 'DuplicateAppealError'; }
}

export interface AppealRow {
    appeal_id: string; sanction_id: string; appellant_civic_did: string; status: string;
}

export class PoliceStore {
    constructor(private readonly pool: Pool, private readonly audit: AuditChain) {}

    /** POL-01 — file a complaint. Inserts the row, emits police.complaint_filed (hashed
     *  DIDs), returns the complaint_id. */
    async fileComplaint(p: {
        gridName: string; complainantDid: string; accusedDid: string; citedLawId: string;
        evidenceChainHash: string; tick: number;
    }): Promise<string> {
        const complaintId = randomUUID();
        await this.pool.query(
            `INSERT INTO police_complaints
               (complaint_id, grid_name, complainant_civic_did, accused_civic_did, cited_law_id, evidence_chain_hash, status, filed_at_tick)
             VALUES (?, ?, ?, ?, ?, ?, 'filed', ?)`,
            [complaintId, p.gridName, p.complainantDid, p.accusedDid, p.citedLawId, p.evidenceChainHash, p.tick],
        );
        appendPoliceComplaintFiled(this.audit, {
            accused_did_hash: sha256Hex(p.accusedDid),
            cited_law_id: p.citedLawId,
            complainant_did_hash: sha256Hex(p.complainantDid),
            complaint_id: complaintId,
            evidence_chain_hash: p.evidenceChainHash,
            tick: p.tick,
        });
        return complaintId;
    }

    /** POL-02 — open an investigation from a complaint OR a marketplace dispute (exactly
     *  one). For a complaint, one transaction atomically claims the complaint ('filed' →
     *  'investigating', P-POLICE-08) before inserting police_investigations so concurrent
     *  requests cannot open duplicate investigations; if the claim fails, ComplaintNotOpenError
     *  is thrown and nothing is written or emitted. Emits police.investigation_opened ONLY
     *  after commit. Returns the investigation_id. */
    async openInvestigation(p: {
        gridName: string; complaintId?: string | null; disputeId?: string | null; tick: number;
    }): Promise<string> {
        const complaintId = p.complaintId ?? null;
        const disputeId = p.disputeId ?? null;
        if ((complaintId === null) === (disputeId === null)) {
            throw new Error('exactly one of complaintId / disputeId required');
        }
        let investigationId = randomUUID();
        const sourceType = complaintId !== null ? 'complaint' : 'marketplace_dispute';
        const sourceRef = (complaintId ?? disputeId) as string;
        if (complaintId !== null) {
            const conn = await this.pool.getConnection();
            try {
                await conn.beginTransaction();
                const [claim] = await conn.query<ResultSetHeader>(
                    `UPDATE police_complaints SET status = 'investigating'
                       WHERE grid_name = ? AND complaint_id = ? AND status = 'filed'`,
                    [p.gridName, complaintId],
                );
                if (claim.affectedRows !== 1) throw new ComplaintNotOpenError();
                await conn.query(
                    `INSERT INTO police_investigations
                       (investigation_id, grid_name, source_type, source_ref, status, opened_at_tick)
                     VALUES (?, ?, ?, ?, 'open', ?)`,
                    [investigationId, p.gridName, sourceType, sourceRef, p.tick],
                );
                await conn.commit();
            } catch (err) {
                try { await conn.rollback(); } catch { /* the original error is what matters */ }
                throw err;
            } finally {
                conn.release();
            }
        } else {
            const conn = await this.pool.getConnection();
            try {
                await conn.beginTransaction();
                const [disputes] = await conn.query<RowDataPacket[]>(
                    'SELECT dispute_status FROM marketplace_disputes WHERE grid_name=? AND dispute_id=? FOR UPDATE', [p.gridName, disputeId]);
                if (disputes[0]?.dispute_status !== 'pending_police') throw new DisputeNotPendingError();
                const [pending] = await conn.query<RowDataPacket[]>(
                    "SELECT investigation_id,status FROM police_investigations WHERE grid_name=? AND source_type='marketplace_dispute' AND source_ref=? FOR UPDATE", [p.gridName,disputeId]);
                if (pending.length === 0) {
                    // Older dispute creation could fail between freezing escrow and creating the pending row.
                    await conn.query(`INSERT INTO police_investigations
                       (investigation_id, grid_name, source_type, source_ref, status, opened_at_tick)
                       VALUES (?, ?, ?, ?, 'open', ?)`,[investigationId,p.gridName,sourceType,sourceRef,p.tick]);
                } else if (pending.length === 1 && pending[0]?.status === 'pending') {
                    investigationId = pending[0].investigation_id;
                    await conn.query("UPDATE police_investigations SET status='open',opened_at_tick=? WHERE investigation_id=? AND grid_name=?",[p.tick,investigationId,p.gridName]);
                } else throw new DisputeNotPendingError();
                await conn.commit();
            } catch (err) {
                await conn.rollback();
                throw err;
            } finally { conn.release(); }
        }
        appendPoliceInvestigationOpened(this.audit, {
            complaint_id: complaintId, dispute_id: disputeId, investigation_id: investigationId, tick: p.tick,
        });
        return investigationId;
    }

    /** Look up a complaint (for ownership / existence checks). */
    async getComplaint(gridName: string, complaintId: string): Promise<ComplaintRow | null> {
        const [rows] = await this.pool.query<(ComplaintRow & RowDataPacket)[]>(
            `SELECT complaint_id, accused_civic_did, cited_law_id, status, filed_at_tick
               FROM police_complaints WHERE grid_name = ? AND complaint_id = ? LIMIT 1`,
            [gridName, complaintId],
        );
        return rows[0] ?? null;
    }

    /** POL-03 — file formal charges with the Government court (after an investigation).
     *  One transaction: the investigation is CLAIMED first ('open' → 'closed', P-POLICE-07),
     *  then police_charges is inserted (and if linked to a complaint, the complaint is marked
     *  'charged'); all commit together or not at all. If the claim finds the investigation no
     *  longer 'open', nothing is written and InvestigationNotOpenError is thrown. Emits
     *  police.charges_filed ONLY after commit. Returns charge_id. */
    async fileCharges(p: {
        gridName: string; investigationId: string; accusedDid: string; allegedLawId: string;
        evidenceSummaryHash: string; recommendedSanction: SanctionType; tick: number;
    }): Promise<string> {
        const chargeId = randomUUID();
        const conn = await this.pool.getConnection();
        try {
            await conn.beginTransaction();
            const [claim] = await conn.query<ResultSetHeader>(
                `UPDATE police_investigations SET status = 'closed', closed_at_tick = ?
                   WHERE grid_name = ? AND investigation_id = ? AND status = 'open'`,
                [p.tick, p.gridName, p.investigationId],
            );
            if (claim.affectedRows !== 1) throw new InvestigationNotOpenError();
            await conn.query(
                `INSERT INTO police_charges
                   (charge_id, grid_name, investigation_id, accused_civic_did, alleged_law_id, evidence_summary_hash, recommended_sanction, status, filed_at_tick)
                 VALUES (?, ?, ?, ?, ?, ?, ?, 'filed', ?)`,
                [chargeId, p.gridName, p.investigationId, p.accusedDid, p.allegedLawId, p.evidenceSummaryHash, p.recommendedSanction, p.tick],
            );
            const [invRows] = await conn.query<({ source_type: string; source_ref: string } & RowDataPacket)[]>(
                `SELECT source_type, source_ref
                   FROM police_investigations WHERE grid_name = ? AND investigation_id = ? LIMIT 1`,
                [p.gridName, p.investigationId],
            );
            if (invRows[0]?.source_type === 'complaint') {
                await conn.query(
                    `UPDATE police_complaints SET status = 'charged'
                       WHERE grid_name = ? AND complaint_id = ?`,
                    [p.gridName, invRows[0].source_ref],
                );
            }
            await conn.commit();
        } catch (err) {
            try { await conn.rollback(); } catch { /* the original error is what matters */ }
            throw err;
        } finally {
            conn.release();
        }
        appendPoliceChargesFiled(this.audit, {
            accused_did_hash: sha256Hex(p.accusedDid),
            alleged_law_id: p.allegedLawId,
            charge_id: chargeId,
            evidence_summary_hash: p.evidenceSummaryHash,
            investigation_id: p.investigationId,
            recommended_sanction: p.recommendedSanction,
            tick: p.tick,
        });
        return chargeId;
    }

    async getCharge(gridName: string, chargeId: string): Promise<ChargeRow | null> {
        const [rows] = await this.pool.query<(ChargeRow & RowDataPacket)[]>(
            `SELECT charge_id, investigation_id, accused_civic_did, alleged_law_id, recommended_sanction, status, gov_session_id
               FROM police_charges WHERE grid_name = ? AND charge_id = ? LIMIT 1`,
            [gridName, chargeId],
        );
        return rows[0] ?? null;
    }

    /** POL-04 — record an executed sanction (the material effect — freeze — is applied atomically
     *  with the charge claim). One transaction: the charge is CLAIMED
     *  first ('convicted' → 'executed', P-POLICE-04), then the sanction row and its Portal-register
     *  row (an exile, D-V3-48) are written; all commit together or not at all. If the claim finds
     *  the charge no longer 'convicted' (another execution won, or it never was), nothing is
     *  written and ChargeNotConvictedError is thrown, so a charge is executed at most once however
     *  many executions race. The audit event is appended only after the commit. */
    async recordSanction(p: {
        gridName: string; chargeId: string; accusedDid: string; sanctionType: SanctionType;
        durationTicks?: number | null; communityId?: string | null; amountWei?: bigint | null; tick: number; applyFreeze?: boolean;
    }): Promise<string> {
        const sanctionId = randomUUID();
        const conn = await this.pool.getConnection();
        try {
            await conn.beginTransaction();
            const [claim] = await conn.query<ResultSetHeader>(
                `UPDATE police_charges SET status = 'executed', resolved_at_tick = ?
                   WHERE grid_name = ? AND charge_id = ? AND status = 'convicted'
                   AND NOT EXISTS (SELECT 1 FROM configured_charge_evidence x WHERE x.grid_name=police_charges.grid_name AND x.charge_id=police_charges.charge_id)`,
                [p.tick, p.gridName, p.chargeId],
            );
            if (claim.affectedRows !== 1) throw new ChargeNotConvictedError();
            if (p.sanctionType === 'freeze' && p.applyFreeze) {
                await conn.query("UPDATE civic_did_registry SET frozen=1,presence_status='presumed_departed',last_seen_tick=? WHERE grid_name=? AND civic_did=?",[p.tick,p.gridName,p.accusedDid]);
            }
            await conn.query(
                `INSERT INTO police_sanctions
                   (sanction_id, grid_name, charge_id, accused_civic_did, sanction_type, duration_ticks, community_id, amount_wei, executed_at_tick)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [sanctionId, p.gridName, p.chargeId, p.accusedDid, p.sanctionType,
                 p.durationTicks ?? null, p.communityId ?? null, p.amountWei != null ? p.amountWei.toString() : null, p.tick],
            );
            await recordSanctionOnRegister(conn, {
                gridName: p.gridName, accusedDid: p.accusedDid, sanctionType: p.sanctionType, tick: p.tick,
            });
            await conn.commit();
        } catch (err) {
            try { await conn.rollback(); } catch { /* the original error is what matters */ }
            throw err;
        } finally {
            conn.release();
        }
        appendPoliceSanctionExecuted(this.audit, {
            accused_did_hash: sha256Hex(p.accusedDid),
            charge_id: p.chargeId,
            sanction_id: sanctionId,
            sanction_type: p.sanctionType,
            tick: p.tick,
        });
        return sanctionId;
    }

    /** D-POL-01 — an investigation of this Grid (for the charge checks, P-POLICE-03). */
    async getInvestigation(gridName: string, investigationId: string): Promise<InvestigationRow | null> {
        const [rows] = await this.pool.query<(InvestigationRow & RowDataPacket)[]>(
            `SELECT investigation_id, source_type, source_ref, status
               FROM police_investigations WHERE grid_name = ? AND investigation_id = ? LIMIT 1`,
            [gridName, investigationId],
        );
        return rows[0] ?? null;
    }

    /** D-POL-01 — a marketplace dispute of this Grid with its two parties (from the escrow it
     *  froze) and the hash of the party who raised it. */
    async getDispute(gridName: string, disputeId: string): Promise<DisputeRow | null> {
        const [rows] = await this.pool.query<(DisputeRow & RowDataPacket)[]>(
            `SELECT d.dispute_status, d.complainant_civic_did_hash, e.buyer_civic_did, e.seller_civic_did
               FROM marketplace_disputes d JOIN marketplace_escrow e ON e.listing_id = d.listing_id AND e.grid_name = d.grid_name
              WHERE d.grid_name = ? AND d.dispute_id = ? LIMIT 1`,
            [gridName, disputeId],
        );
        return rows[0] ?? null;
    }

    /** D-POL-01 / P-POLICE-01 — is this Civic-DID an active Police officer of this Grid? */
    async isActiveOfficer(gridName: string, civicDid: string): Promise<boolean> {
        const [rows] = await this.pool.query<RowDataPacket[]>(
            `SELECT officer_civic_did FROM police_officers
              WHERE grid_name = ? AND officer_civic_did = ? AND status = 'active' LIMIT 1`,
            [gridName, civicDid],
        );
        return rows.length > 0;
    }

    /** D-POL-02 — an enacted Polis vote appoints an officer (police-law.ts); lawId = the proposal id. Re-activates a removed officer, or adds
     *  a new one; an officer already active is left as is ('already_officer', no event). */
    async appointOfficer(p: { gridName: string; officerDid: string; lawId: string; tick: number }): Promise<'appointed' | 'already_officer'> {
        const [re] = await this.pool.query<ResultSetHeader>(
            `UPDATE police_officers SET status = 'active', law_id = ?, appointed_at_tick = ?, removed_at_tick = NULL, removed_by_law_id = NULL
              WHERE grid_name = ? AND officer_civic_did = ? AND status = 'removed'`,
            [p.lawId, p.tick, p.gridName, p.officerDid],
        );
        let changed = re.affectedRows === 1;
        if (!changed) {
            const [ins] = await this.pool.query<ResultSetHeader>(
                `INSERT IGNORE INTO police_officers (grid_name, officer_civic_did, status, law_id, appointed_at_tick)
                 VALUES (?, ?, 'active', ?, ?)`,
                [p.gridName, p.officerDid, p.lawId, p.tick],
            );
            changed = ins.affectedRows === 1;
        }
        if (!changed) return 'already_officer';
        appendPoliceOfficerChanged(this.audit, 'police.officer_appointed', {
            law_id: p.lawId, officer_did_hash: sha256Hex(p.officerDid), tick: p.tick,
        });
        return 'appointed';
    }

    /** D-POL-02 — an enacted Polis vote removes an officer. Returns false when no active officer had that DID. */
    async removeOfficer(p: { gridName: string; officerDid: string; lawId: string; tick: number }): Promise<boolean> {
        const [res] = await this.pool.query<ResultSetHeader>(
            `UPDATE police_officers SET status = 'removed', removed_at_tick = ?, removed_by_law_id = ?
              WHERE grid_name = ? AND officer_civic_did = ? AND status = 'active'`,
            [p.tick, p.lawId, p.gridName, p.officerDid],
        );
        if (res.affectedRows !== 1) return false;
        appendPoliceOfficerChanged(this.audit, 'police.officer_removed', {
            law_id: p.lawId, officer_did_hash: sha256Hex(p.officerDid), tick: p.tick,
        });
        return true;
    }

    /** D-POL-01 — the active officers of this Grid (public record of who holds police power). */
    async listOfficers(gridName: string): Promise<OfficerRow[]> {
        const [rows] = await this.pool.query<(OfficerRow & RowDataPacket)[]>(
            `SELECT officer_civic_did, law_id, appointed_at_tick FROM police_officers
              WHERE grid_name = ? AND status = 'active' ORDER BY appointed_at_tick, officer_civic_did`,
            [gridName],
        );
        return rows;
    }

    async getSanction(gridName: string, sanctionId: string): Promise<SanctionRow | null> {
        const [rows] = await this.pool.query<(SanctionRow & RowDataPacket)[]>(
            `SELECT sanction_id, charge_id, accused_civic_did, sanction_type
               FROM police_sanctions WHERE grid_name = ? AND sanction_id = ? LIMIT 1`,
            [gridName, sanctionId],
        );
        return rows[0] ?? null;
    }

    /** POL-04 appeals — a sanctioned party appeals an executed sanction. One per sanction
     *  (UNIQUE); pending until the Government resolves it. No broadcast event (+0). */
    async fileAppeal(p: { gridName: string; sanctionId: string; appellantDid: string; grounds: string; tick: number }): Promise<string> {
        const appealId = randomUUID();
        try {
            await this.pool.query(
                `INSERT INTO police_appeals (appeal_id, grid_name, sanction_id, appellant_civic_did, grounds, status, filed_at_tick)
                 VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
                [appealId, p.gridName, p.sanctionId, p.appellantDid, p.grounds.slice(0, 4000), p.tick],
            );
        } catch (err) {
            const dbErr = err as { code?: string; errno?: number; message?: string };
            if (
                dbErr.code === 'ER_DUP_ENTRY'
                || dbErr.errno === 1062
                || (typeof dbErr.message === 'string' && /duplicate appeal/i.test(dbErr.message))
            ) {
                throw new DuplicateAppealError();
            }
            throw err;
        }
        return appealId;
    }

    async getAppeal(gridName: string, appealId: string): Promise<AppealRow | null> {
        const [rows] = await this.pool.query<(AppealRow & RowDataPacket)[]>(
            `SELECT appeal_id, sanction_id, appellant_civic_did, status
               FROM police_appeals WHERE grid_name = ? AND appeal_id = ? LIMIT 1`,
            [gridName, appealId],
        );
        return rows[0] ?? null;
    }

    /** List complaints, newest first — optionally filtered by accused DID or status. */
    async listComplaints(gridName: string, opts: { accusedDid?: string; status?: string } = {}): Promise<ComplaintRow[]> {
        const where = ['grid_name = ?']; const params: unknown[] = [gridName];
        if (opts.accusedDid) { where.push('accused_civic_did = ?'); params.push(opts.accusedDid); }
        if (opts.status) { where.push('status = ?'); params.push(opts.status); }
        const [rows] = await this.pool.query<(ComplaintRow & RowDataPacket)[]>(
            `SELECT complaint_id, accused_civic_did, cited_law_id, status, filed_at_tick
               FROM police_complaints WHERE ${where.join(' AND ')} ORDER BY filed_at_tick DESC LIMIT 100`,
            params,
        );
        return rows;
    }
}
