/**
 * L2 — RFP procurement: the Polis commissions builds with the treasury.
 *
 * issueNotice:    the Polis posts an RFP (budget + spec), authorized by a VOTE-05
 *                 legislative act (polis_authorization_ref recorded; never self-authorized).
 * placeBid:       a Nous bids (price + a physics-valid artifact spec) on an open notice.
 * award:          pick one bid — debit the TREASURY the award, fund a labor_escrow row
 *                 (payer = the treasury), write a contract, mark notice/bid awarded.
 * settleContract: on Grid-oracle attestation, release the escrow to the builder, mark settled.
 * cancelNotice:   withdraw an open (un-awarded) notice.
 *
 * award + settleContract each run ONE transaction composing the F1 rails (wei-ops),
 * so the money move and the status changes are atomic. award-once / settle-once under
 * FOR UPDATE. No mint; conservation (treasury −award on award; escrow → builder on settle).
 *
 * L2b: optional AuditChain dep (default undefined → no-op) emits procurement.* events
 * via the sole-producer emitter functions (not via audit.append directly —
 * producer-boundary tests stay green).
 */
import { beginConfiguredStandingTransaction } from '../portal-identity/configured-standing.js';
import { createHash } from 'node:crypto';
import type { Pool, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { AuditChain } from '../audit/chain.js';
import { debitTreasuryWeiOnConn, creditAccountOnConn, creditTreasuryWeiOnConn } from './wei-ops.js';
import { appendTreasuryFoundingGrant } from '../audit/append-treasury-founding-grant.js';
import { earnCreditOnConn } from './credit-ops.js';
import { splitWage } from './wage-split.js';
import { buildJobPay } from './working-time.js';
import { classifyJob } from './job-importance.js';
import type { IouEntry } from '../civic/credit-ledger.js';
import { CIVIC_WORK_CREDIT } from '../civic/founding-law.js';
import { appendProcurementNoticeIssued } from '../audit/append-procurement-notice-issued.js';
import { appendProcurementBidPlaced } from '../audit/append-procurement-bid-placed.js';
import { appendProcurementAwarded } from '../audit/append-procurement-awarded.js';
import { appendProcurementAttested } from '../audit/append-procurement-attested.js';
import { appendProcurementSettled } from '../audit/append-procurement-settled.js';
import { appendProcurementCancelled } from '../audit/append-procurement-cancelled.js';
import { appendProcurementDesignSent } from '../audit/append-procurement-design-sent.js';
import { appendProcurementDesignReturned } from '../audit/append-procurement-design-returned.js';
import { designBriefFor, type BASE_HALL_BRIEF, type DesignItem } from './hall-design.js';
import { PROCUREMENT_NOTICE_COLUMNS, procurementNoticeHash, procurementNous, recordProcurementReceipt, type NoticeCas, type DesignCas, type ProcurementReceipt } from './procurement-cas.js';

const sha256Hex = (s: string): string => createHash('sha256').update(s).digest('hex');

/** The civic treasury's account sentinel (matches grid/src/api/routes/irs.ts). */
const TREASURY_CIVIC_DID = 'did:civic:noesis:treasury';

/** A Nous already holds a live build job: names it, so the Nous can finish it (P-MYJOB-03). */
export class AlreadyHasJobError extends Error {
    constructor(readonly contractId: string, readonly noticeId: string) {
        super('already_has_job');
    }
}

/** One of a Nous's own contracts, as `GET /api/v1/procurement/contracts/mine` returns it. */
export interface MyContract {
    contract_id: string;
    notice_id: string;
    title: string;
    parcel_id: string | null;
    status: string;
    award_wei: string;
    paid_wei: string | null;
    taken_at_s: number | null;
    built_at_s: number | null;
    inspection_note: string | null;
    /** D-MONEY-14: the hall design sent on this contract (sha256 of its canonical text), when, the
     *  crew's reasons from its last return, and how often it was returned. */
    design_sha256: string | null;
    design_at_s: number | null;
    design_note: string | null;
    returned_count: number;
    /** What a Nous needs to design this hall; null when the parcel is not a base hall. */
    design_brief: typeof BASE_HALL_BRIEF | null;
}

/** How many of its contracts a Nous reads at once; its live job always comes first. */
export const MY_CONTRACTS_LIMIT = 200;

/** P-PROCBID-02: the longest artifact spec a bid may carry (characters). */
export const MAX_ARTIFACT_SPEC_CHARS = 4000;

/** One bid as the public notice read returns it (P-PROCBID-02): no raw DID. */
export interface PublicBid {
    bid_id: string;
    /** sha256 (hex) of the bidder's Civic-DID. */
    bidder_did_hash: string;
    price_wei: string;
    status: string;
}

export interface InspectPayment { iouId: string; creditorDid: string; amountWei: bigint; full: boolean; after: IouEntry }
export type InspectVerdict = 'pass' | 'fail' | 'return';
export interface InspectResult {
    verdict: InspectVerdict;
    winnerDid: string;
    payments: InspectPayment[];
    toWorkerWei: bigint;
    awardWei: bigint;
    /** What the working time earned (≤ awardWei, the cap); the rest went back to the treasury. */
    paidWei: bigint;
    /** A pass on land still free got its hall; false on a fail, or when the land was taken meanwhile. */
    hallBuilt: boolean;
    parcelId: string | null;
    structureName: string | null;
    /** D-MONEY-14: on a return, how often this contract has now been returned; 0 otherwise. */
    returnedCount: number;
}

export class ProcurementStore {
    constructor(
        private readonly pool: Pool,
        private readonly audit?: AuditChain,
    ) {}

    async issueNotice(p: { gridName: string; noticeId: string; polisAuthorizationRef: string; title: string; spec: string; budgetWei: bigint; zone: string; functionType: string; deadlineTick: number; currentTick: number; parcelId?: string; structureName?: string; rateWeiPerHour?: bigint;
        /** D-MONEY-12 (3): the Polis-law budget threshold, or null when no law sets one. */
        importantThresholdWei?: bigint | null }): Promise<void> {
        if (p.budgetWei <= 0n) throw new Error('invalid_amount');
        if (p.parcelId === undefined) {
            await this.pool.query(
                `INSERT INTO procurement_notices
                   (notice_id, grid_name, polis_authorization_ref, title, spec, budget_wei, zone, function_type, status, deadline_tick, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`,
                [p.noticeId, p.gridName, p.polisAuthorizationRef, p.title, p.spec, p.budgetWei.toString(), p.zone, p.functionType, p.deadlineTick, p.currentTick, p.currentTick],
            );
        } else {
            // A build job (operator 2026-12-01): one live job per parcel, checked and written together.
            const conn = await this.pool.getConnection();
            try {
                await conn.beginTransaction();
                // An open job nobody took before its deadline can never be taken: close it, so it
                // does not hold the parcel against the new law.
                await conn.query(
                    `UPDATE procurement_notices SET status = 'cancelled', updated_at = ? WHERE grid_name = ? AND parcel_id = ? AND status = 'open' AND deadline_tick < ?`,
                    [p.currentTick, p.gridName, p.parcelId, p.currentTick],
                );
                const [live] = await conn.query<RowDataPacket[]>(
                    `SELECT notice_id FROM procurement_notices WHERE grid_name = ? AND parcel_id = ? AND status IN ('open','awarded') FOR UPDATE`,
                    [p.gridName, p.parcelId],
                );
                if (live.length > 0) throw new Error('parcel_has_job');
                const cls = classifyJob({ kind: p.functionType, budgetWei: p.budgetWei, thresholdWei: p.importantThresholdWei ?? null });
                await conn.query(
                    `INSERT INTO procurement_notices
                       (notice_id, grid_name, polis_authorization_ref, title, spec, budget_wei, rate_wei_per_hour, zone, function_type, parcel_id, structure_name, importance, important_reason, status, deadline_tick, created_at, updated_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`,
                    [p.noticeId, p.gridName, p.polisAuthorizationRef, p.title, p.spec, p.budgetWei.toString(), p.rateWeiPerHour === undefined ? null : p.rateWeiPerHour.toString(), p.zone, p.functionType, p.parcelId, p.structureName ?? p.title, cls.importance, cls.reason, p.deadlineTick, p.currentTick, p.currentTick],
                );
                await conn.commit();
            } catch (err) {
                try { await conn.rollback(); } catch { /* the first error is the one to report */ }
                throw err;
            } finally {
                conn.release();
            }
        }
        if (this.audit) {
            appendProcurementNoticeIssued(this.audit, {
                budget_wei: p.budgetWei.toString(),
                function_type: p.functionType,
                notice_id: p.noticeId,
                polis_authorization_ref_hash: sha256Hex(p.polisAuthorizationRef),
                tick: p.currentTick,
                zone: p.zone,
            });
        }
    }

    async placeBid(p: { gridName: string; bidId: string; noticeId: string; bidderDid: string; priceWei: bigint; artifactSpec: string; currentTick: number; cas?: NoticeCas }): Promise<ProcurementReceipt | void> {
        // A bid of 0 wei is an offer to do the work unpaid, as a civic duty (D-MONEY-10).
        if (p.priceWei < 0n) throw new Error('invalid_amount');
        // P-PROCBID-02: a bounded spec, so one bid cannot fill the table.
        if (p.artifactSpec.length > MAX_ARTIFACT_SPEC_CHARS) throw new Error('invalid_artifact_spec');
        const conn = await this.pool.getConnection();
        let receipt: ProcurementReceipt | undefined;
        try {
            if(p.cas) await beginConfiguredStandingTransaction(conn);
            else await conn.beginTransaction();
            if (p.cas && !await procurementNous(conn,p.gridName,p.bidderDid,true)) throw new Error('procurement_role_changed');
            const [rows] = await conn.query<RowDataPacket[]>(
                `SELECT ${p.cas ? PROCUREMENT_NOTICE_COLUMNS : 'status, deadline_tick, parcel_id'} FROM procurement_notices WHERE notice_id = ? AND grid_name = ? FOR UPDATE`,
                [p.noticeId, p.gridName],
            );
            const notice = rows[0];
            if (p.cas) p.currentTick = p.cas.currentTick();
            if (!notice || notice.status !== 'open') {
                await conn.rollback();
                throw new Error('notice_not_open');
            }
            if (p.cas && (notice.notice_id !== p.noticeId || procurementNoticeHash(notice) !== p.cas.noticeHash || p.priceWei > BigInt(notice.budget_wei))) throw new Error('procurement_notice_changed');
            // A build job is taken at its budget (takeAtBudget), never bid on.
            if (notice.parcel_id !== null && notice.parcel_id !== undefined) {
                await conn.rollback();
                throw new Error('build_job_use_take');
            }
            if (notice.deadline_tick !== null && notice.deadline_tick !== undefined && p.currentTick > Number(notice.deadline_tick)) {
                await conn.rollback();
                throw new Error('notice_expired');
            }
            // P-PROCBID-02: one live ('submitted') bid per bidder on a notice. Checked under the
            // notice's FOR UPDATE lock above, so two concurrent bids by one bidder serialise and the
            // second sees the first. Early spam by one DID cannot push other bidders out of the list.
            const [mine] = await conn.query<RowDataPacket[]>(
                `SELECT bid_id FROM procurement_bids WHERE notice_id = ? AND grid_name = ? AND bidder_did = ? AND status = 'submitted' LIMIT 1`,
                [p.noticeId, p.gridName, p.bidderDid],
            );
            if (mine.length > 0) {
                await conn.rollback();
                throw new Error('already_bid');
            }
            await conn.query(
                `INSERT INTO procurement_bids (bid_id, notice_id, grid_name, bidder_did, price_wei, artifact_spec, status, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, 'submitted', ?)`,
                [p.bidId, p.noticeId, p.gridName, p.bidderDid, p.priceWei.toString(), p.artifactSpec, p.currentTick],
            );
            if (p.cas) {
                receipt = { action: 'procurement_bid', operation_key: p.cas.operationKey, target_id: p.noticeId, civic_did: p.bidderDid,
                    notice_sha256: p.cas.noticeHash, bid_id: p.bidId, price_wei: p.priceWei.toString(), artifact_sha256: sha256Hex(p.artifactSpec) };
                await recordProcurementReceipt(conn, p.gridName, receipt);
            }
            await conn.commit();
        } catch (err) {
            try { await conn.rollback(); } catch { /* ignore rollback error */ }
            throw err;
        } finally {
            conn.release();
        }
        if (this.audit) {
            appendProcurementBidPlaced(this.audit, {
                bid_id: p.bidId,
                bidder_did_hash: sha256Hex(p.bidderDid),
                notice_id: p.noticeId,
                price_wei: p.priceWei.toString(),
                tick: p.currentTick,
            });
        }
        return receipt;
    }

    async award(p: { gridName: string; noticeId: string; bidId: string; contractId: string; escrowId: string; currentTick: number }): Promise<void> {
        const conn = await this.pool.getConnection();
        let winnerDid: string | undefined;
        let awardWei: bigint | undefined;
        try {
            await conn.beginTransaction();
            const [noticeRows] = await conn.query<RowDataPacket[]>(
                `SELECT status, budget_wei, parcel_id FROM procurement_notices WHERE notice_id = ? AND grid_name = ? FOR UPDATE`,
                [p.noticeId, p.gridName],
            );
            const notice = noticeRows[0];
            if (!notice || notice.status !== 'open') {
                await conn.rollback();
                throw new Error('notice_not_open');
            }
            if (notice.parcel_id !== null && notice.parcel_id !== undefined) {
                await conn.rollback();
                throw new Error('build_job_use_take');
            }
            const [bidRows] = await conn.query<RowDataPacket[]>(
                `SELECT status, price_wei, notice_id, bidder_did FROM procurement_bids WHERE bid_id = ? AND grid_name = ? FOR UPDATE`,
                [p.bidId, p.gridName],
            );
            const bid = bidRows[0];
            if (!bid || bid.status !== 'submitted' || String(bid.notice_id) !== p.noticeId) {
                await conn.rollback();
                throw new Error('bid_not_eligible');
            }
            const award = BigInt(bid.price_wei);
            if (award > BigInt(notice.budget_wei)) {
                await conn.rollback();
                throw new Error('bid_exceeds_budget');
            }
            winnerDid = String(bid.bidder_did);
            awardWei = award;
            // Fund the escrow FROM the treasury (the Polis is the payer). Unpaid work
            // (a bid of 0) moves no money; its escrow row holds 0 and keeps the contract's shape.
            if (award > 0n) {
                await debitTreasuryWeiOnConn(conn, { gridName: p.gridName, amountWei: award, currentTick: p.currentTick });
            }
            await conn.query(
                `INSERT INTO labor_escrow
                   (escrow_id, grid_name, payer_did, worker_did, amount_wei, fee_wei, ref, status, attestation_ref, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, 0, ?, 'funded', NULL, ?, ?)`,
                [p.escrowId, p.gridName, TREASURY_CIVIC_DID, winnerDid, award.toString(), `rfp:${p.noticeId}`, p.currentTick, p.currentTick],
            );
            await conn.query(
                `INSERT INTO procurement_contracts
                   (contract_id, notice_id, grid_name, winner_did, award_wei, escrow_id, status, attested_tick, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, 'active', NULL, ?, ?)`,
                [p.contractId, p.noticeId, p.gridName, winnerDid, award.toString(), p.escrowId, p.currentTick, p.currentTick],
            );
            await conn.query(`UPDATE procurement_notices SET status = 'awarded', updated_at = ? WHERE notice_id = ?`, [p.currentTick, p.noticeId]);
            await conn.query(`UPDATE procurement_bids SET status = 'awarded' WHERE bid_id = ?`, [p.bidId]);
            await conn.commit();
        } catch (err) {
            try { await conn.rollback(); } catch { /* ignore rollback error */ }
            throw err;
        } finally {
            conn.release();
        }
        if (this.audit && winnerDid !== undefined && awardWei !== undefined) {
            appendProcurementAwarded(this.audit, {
                award_wei: awardWei.toString(),
                contract_id: p.contractId,
                notice_id: p.noticeId,
                tick: p.currentTick,
                winner_did_hash: sha256Hex(winnerDid),
            });
        }
    }

    async settleContract(p: { gridName: string; contractId: string; attestationRef: string; currentTick: number }): Promise<void> {
        const conn = await this.pool.getConnection();
        let winnerDid: string | undefined;
        let awardWei: bigint | undefined;
        try {
            await conn.beginTransaction();
            const [rows] = await conn.query<RowDataPacket[]>(
                `SELECT status, winner_did, award_wei, escrow_id,
                        (SELECT n.parcel_id FROM procurement_notices n WHERE n.notice_id = procurement_contracts.notice_id) AS parcel_id
                   FROM procurement_contracts WHERE contract_id = ? AND grid_name = ? FOR UPDATE`,
                [p.contractId, p.gridName],
            );
            const c = rows[0];
            if (!c || c.status !== 'active') {
                await conn.rollback();
                throw new Error('contract_not_active');
            }
            // A build job is paid only by the crew's inspection, debts first (inspect).
            if (c.parcel_id !== null && c.parcel_id !== undefined) {
                await conn.rollback();
                throw new Error('build_job_crew_only');
            }
            winnerDid = String(c.winner_did);
            awardWei = BigInt(c.award_wei);
            // Grid (oracle) attests done → release the escrow to the builder. Work done
            // unpaid is a contribution to the Polis: it earns civic-labor credit instead,
            // in the same transaction as the settlement (D-MONEY-10 — the duty met by building).
            if (awardWei > 0n) {
                await creditAccountOnConn(conn, { gridName: p.gridName, civicDid: winnerDid, amountWei: awardWei, currentTick: p.currentTick });
            } else {
                await earnCreditOnConn(conn, { gridName: p.gridName, civicDid: winnerDid, amount: CIVIC_WORK_CREDIT, currentTick: p.currentTick });
            }
            await conn.query(`UPDATE labor_escrow SET status = 'released', attestation_ref = ?, updated_at = ? WHERE escrow_id = ?`, [p.attestationRef, p.currentTick, String(c.escrow_id)]);
            await conn.query(`UPDATE procurement_contracts SET status = 'settled', attested_tick = ?, updated_at = ? WHERE contract_id = ?`, [p.currentTick, p.currentTick, p.contractId]);
            await conn.commit();
        } catch (err) {
            try { await conn.rollback(); } catch { /* ignore rollback error */ }
            throw err;
        } finally {
            conn.release();
        }
        if (this.audit && winnerDid !== undefined && awardWei !== undefined) {
            appendProcurementAttested(this.audit, {
                attestation_ref_hash: sha256Hex(p.attestationRef),
                contract_id: p.contractId,
                tick: p.currentTick,
            });
            appendProcurementSettled(this.audit, {
                award_wei: awardWei.toString(),
                contract_id: p.contractId,
                tick: p.currentTick,
                winner_did_hash: sha256Hex(winnerDid),
            });
        }
    }

    /**
     * A Nous takes a build job (operator 2026-12-01): its bid and the award are one transaction, and
     * the treasury moves the job's cap into escrow now, so the pay for its working time is there
     * when the crew inspects. A Nous once fired from any build job never takes another. One live job (active or built) per Nous. Only notices that name a
     * parcel can be taken; bidding notices keep the Polis award.
     */
    async takeAtBudget(p: { gridName: string; noticeId: string; takerDid: string; bidId: string; contractId: string; escrowId: string; currentTick: number; nowS: number; isBuildable?: (parcelId: string) => boolean; cas?: NoticeCas }): Promise<{ awardWei: bigint; receipt?: ProcurementReceipt }> {
        const conn = await this.pool.getConnection();
        let award = 0n;
        let receipt: ProcurementReceipt | undefined;
        try {
            if(p.cas) await beginConfiguredStandingTransaction(conn);
            else await conn.beginTransaction();
            if (p.cas && !await procurementNous(conn,p.gridName,p.takerDid,true)) throw new Error('procurement_role_changed');
            const [noticeRows] = await conn.query<RowDataPacket[]>(
                `SELECT ${p.cas ? PROCUREMENT_NOTICE_COLUMNS : "status, budget_wei, parcel_id, deadline_tick"} FROM procurement_notices WHERE notice_id = ? AND grid_name = ? FOR UPDATE`,
                [p.noticeId, p.gridName],
            );
            const notice = noticeRows[0];
            if (p.cas) p.currentTick = p.cas.currentTick();
            if (!notice || notice.status !== 'open') throw new Error('notice_not_open');
            if (p.cas && (notice.notice_id !== p.noticeId || procurementNoticeHash(notice) !== p.cas.noticeHash)) throw new Error('procurement_notice_changed');
            if (notice.parcel_id === null || notice.parcel_id === undefined) throw new Error('not_a_build_job');
            if (p.currentTick > Number(notice.deadline_tick)) throw new Error('notice_expired');
            // Never escrow the pay for land that can no longer get its hall.
            if (p.isBuildable && !p.isBuildable(String(notice.parcel_id))) throw new Error('parcel_not_buildable');
            const [mine] = await conn.query<RowDataPacket[]>(
                `SELECT contract_id, notice_id FROM procurement_contracts WHERE grid_name = ? AND winner_did = ? AND status IN ('active','built') FOR UPDATE`,
                [p.gridName, p.takerDid],
            );
            if (mine.length > 0) throw new AlreadyHasJobError(String(mine[0]!.contract_id), String(mine[0]!.notice_id));
            // A Nous fired once (it failed an inspection) is barred from every PPS build job
            // (operator 2026-12-01: the fired are not hired again — caps an idle Nous at one job's pay).
            const [fired] = await conn.query<RowDataPacket[]>(
                `SELECT c.contract_id FROM procurement_contracts c JOIN procurement_notices n ON n.notice_id = c.notice_id
                  WHERE c.grid_name = ? AND c.winner_did = ? AND c.status = 'fired' AND n.parcel_id IS NOT NULL LIMIT 1`,
                [p.gridName, p.takerDid],
            );
            if (fired.length > 0) throw new Error('barred_after_firing');
            award = BigInt(notice.budget_wei);
            await debitTreasuryWeiOnConn(conn, { gridName: p.gridName, amountWei: award, currentTick: p.currentTick });
            await conn.query(
                `INSERT INTO procurement_bids (bid_id, notice_id, grid_name, bidder_did, price_wei, artifact_spec, status, created_at)
                 VALUES (?, ?, ?, ?, ?, 'take', 'awarded', ?)`,
                [p.bidId, p.noticeId, p.gridName, p.takerDid, award.toString(), p.currentTick],
            );
            await conn.query(
                `INSERT INTO labor_escrow
                   (escrow_id, grid_name, payer_did, worker_did, amount_wei, fee_wei, ref, status, attestation_ref, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, 0, ?, 'funded', NULL, ?, ?)`,
                [p.escrowId, p.gridName, TREASURY_CIVIC_DID, p.takerDid, award.toString(), `rfp:${p.noticeId}`, p.currentTick, p.currentTick],
            );
            await conn.query(
                `INSERT INTO procurement_contracts
                   (contract_id, notice_id, grid_name, winner_did, award_wei, escrow_id, status, attested_tick, taken_at_s, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, 'active', NULL, ?, ?, ?)`,
                [p.contractId, p.noticeId, p.gridName, p.takerDid, award.toString(), p.escrowId, p.nowS, p.currentTick, p.currentTick],
            );
            await conn.query(`UPDATE procurement_notices SET status = 'awarded', updated_at = ? WHERE notice_id = ?`, [p.currentTick, p.noticeId]);
            if (p.cas) {
                receipt = { action: 'procurement_take', operation_key: p.cas.operationKey, target_id: p.noticeId, civic_did: p.takerDid,
                    notice_sha256: p.cas.noticeHash, contract_id: p.contractId, wage_wei: award.toString() };
                await recordProcurementReceipt(conn, p.gridName, receipt);
            }
            await conn.commit();
        } catch (err) {
            try { await conn.rollback(); } catch { /* the first error is the one to report */ }
            throw err;
        } finally {
            conn.release();
        }
        // The job is taken (committed). A failing audit write must not turn that into an error.
        if (this.audit) {
            try {
                appendProcurementBidPlaced(this.audit, {
                    bid_id: p.bidId, bidder_did_hash: sha256Hex(p.takerDid), notice_id: p.noticeId,
                    price_wei: award.toString(), tick: p.currentTick,
                });
                appendProcurementAwarded(this.audit, {
                    award_wei: award.toString(), contract_id: p.contractId, notice_id: p.noticeId,
                    tick: p.currentTick, winner_did_hash: sha256Hex(p.takerDid),
                });
            } catch (err) {
                console.error('[procurement] take committed; audit append failed', err);
            }
        }
        return { awardWei: award, ...(receipt ? { receipt } : {}) };
    }

    /**
     * D-MONEY-14: the Nous holding an active build job sends its hall design (canonical text and its
     * sha256, from hall-design.ts). It may send it again at any time while the job is active; the
     * last one sent is the one the crew checks. P-DESIGN-01: nobody else, in no other status.
     */
    async setDesign(p: { gridName: string; contractId: string; holderDid: string; designText: string; designSha256: string; items: number; currentTick: number; nowS: number }): Promise<void> {
        const [rows] = await this.pool.query<RowDataPacket[]>(
            `SELECT c.status, c.winner_did, n.parcel_id FROM procurement_contracts c JOIN procurement_notices n ON n.notice_id = c.notice_id WHERE c.contract_id = ? AND c.grid_name = ?`,
            [p.contractId, p.gridName],
        );
        const c = rows[0];
        if (!c) throw new Error('contract_not_found');
        if (String(c.winner_did) !== p.holderDid) throw new Error('not_winner');
        if (c.parcel_id === null || c.parcel_id === undefined) throw new Error('not_a_build_job');
        if (c.status !== 'active') throw new Error('contract_not_active');
        const [res] = await this.pool.query<ResultSetHeader>(
            `UPDATE procurement_contracts SET design_json = ?, design_sha256 = ?, design_at_s = ?, updated_at = ? WHERE contract_id = ? AND grid_name = ? AND winner_did = ? AND status = 'active'`,
            [p.designText, p.designSha256, p.nowS, p.currentTick, p.contractId, p.gridName, p.holderDid],
        );
        if (res.affectedRows !== 1) throw new Error('contract_not_active');
        if (this.audit) {
            try {
                appendProcurementDesignSent(this.audit, {
                    actor_did_hash: sha256Hex(p.holderDid), contract_id: p.contractId,
                    design_sha256: p.designSha256, items: p.items, tick: p.currentTick,
                });
            } catch (err) {
                console.error('[procurement] design saved; audit append failed', err);
            }
        }
    }

    /** Versioned design and built transitions use a single checked row and immutable receipt. */
    async changeDesignVersion(p: { gridName: string; contractId: string; holderDid: string; cas: DesignCas;
        currentTick: number; nowS: number; design?: { text: string; hash: string; items: number } }): Promise<ProcurementReceipt> {
        const conn = await this.pool.getConnection();
        const hash = p.design?.hash ?? p.cas.designHash;
        if (!hash) throw new Error('no_design');
        const receipt: ProcurementReceipt = { action: p.design ? 'procurement_design' : 'procurement_built',
            operation_key: p.cas.operationKey, target_id: p.contractId, civic_did: p.holderDid,
            design_sha256: hash, returned_count: p.cas.returnedCount };
        try {
            await beginConfiguredStandingTransaction(conn);
            if (!await procurementNous(conn,p.gridName,p.holderDid,true)) throw new Error('procurement_role_changed');
            const [rows] = await conn.query<RowDataPacket[]>(
                `SELECT c.status, c.design_sha256, c.returned_count, n.parcel_id FROM procurement_contracts c
                 JOIN procurement_notices n ON n.notice_id = c.notice_id AND n.grid_name = BINARY c.grid_name
                 WHERE c.contract_id = BINARY ? AND c.grid_name = BINARY ? AND c.winner_did = BINARY ? FOR UPDATE`,
                [p.contractId, p.gridName, p.holderDid]);
            const contract = rows[0];
            if (!contract || contract.status !== 'active' || contract.parcel_id == null ||
                contract.design_sha256 !== p.cas.designHash || Number(contract.returned_count) !== p.cas.returnedCount) {
                throw new Error('procurement_design_changed');
            }
            if (p.design) {
                await conn.execute(`UPDATE procurement_contracts SET design_json = ?, design_sha256 = ?, design_at_s = ?, updated_at = ? WHERE contract_id = BINARY ? AND grid_name = BINARY ? AND winner_did = BINARY ?`,
                    [p.design.text, p.design.hash, p.nowS, p.currentTick, p.contractId, p.gridName, p.holderDid]);
            } else {
                await conn.execute(`UPDATE procurement_contracts SET status = 'built', built_at_s = ?, updated_at = ? WHERE contract_id = BINARY ? AND grid_name = BINARY ? AND winner_did = BINARY ?`,
                    [p.nowS, p.currentTick, p.contractId, p.gridName, p.holderDid]);
            }
            await recordProcurementReceipt(conn, p.gridName, receipt);
            await conn.commit();
        } catch (err) {
            try { await conn.rollback(); } catch { /* first error retained */ }
            throw err;
        } finally {
            conn.release();
        }
        if (p.design && this.audit) {
            try {
                appendProcurementDesignSent(this.audit, { actor_did_hash: sha256Hex(p.holderDid), contract_id: p.contractId,
                    design_sha256: hash, items: p.design.items, tick: p.currentTick });
            } catch (err) {
                console.error('[procurement] design saved; audit append failed', err);
            }
        }
        return receipt;
    }

    /**
     * The taker says the work is done: the contract waits for the crew (`built`). A build job needs
     * its design first (P-DESIGN-02); a design is never cleared, so the row check stands.
     */
    async markBuilt(p: { gridName: string; contractId: string; builderDid: string; currentTick: number; nowS: number }): Promise<void> {
        const [rows] = await this.pool.query<RowDataPacket[]>(
            `SELECT c.status, c.winner_did, c.design_sha256, n.parcel_id FROM procurement_contracts c JOIN procurement_notices n ON n.notice_id = c.notice_id WHERE c.contract_id = ? AND c.grid_name = ?`,
            [p.contractId, p.gridName],
        );
        const c = rows[0];
        if (!c) throw new Error('contract_not_found');
        if (String(c.winner_did) !== p.builderDid) throw new Error('not_winner');
        if (c.status !== 'active') throw new Error('contract_not_active');
        const buildJob = c.parcel_id !== null && c.parcel_id !== undefined;
        if (buildJob && (c.design_sha256 === null || c.design_sha256 === undefined)) throw new Error('no_design');
        const [res] = await this.pool.query<ResultSetHeader>(
            `UPDATE procurement_contracts SET status = 'built', built_at_s = ?, updated_at = ? WHERE contract_id = ? AND grid_name = ? AND winner_did = ? AND status = 'active'${buildJob ? ' AND design_sha256 IS NOT NULL' : ''}`,
            [p.nowS, p.currentTick, p.contractId, p.gridName, p.builderDid],
        );
        if (res.affectedRows !== 1) throw new Error('contract_not_active');
    }

    /** P-GOALBUILD-01/02: only the first accepted design, held by the same winner, may
     *  advance. A replacement, return or concurrent build invalidates this conditional update. */
    async markFirstDesignBuilt(p: { gridName: string; contractId: string; builderDid: string; expectedDesignSha256: string; currentTick: number; nowS: number }): Promise<boolean> {
        if (!/^[0-9a-f]{64}$/.test(p.expectedDesignSha256)) return false;
        const [res] = await this.pool.query<ResultSetHeader>(
            `UPDATE procurement_contracts c JOIN procurement_notices n ON n.notice_id = c.notice_id AND n.grid_name = BINARY c.grid_name
             SET c.status = 'built', c.built_at_s = ?, c.updated_at = ?
             WHERE c.contract_id = BINARY ? AND c.grid_name = BINARY ? AND c.winner_did = BINARY ? AND c.status = 'active'
               AND n.parcel_id IS NOT NULL AND c.design_sha256 = BINARY ? AND c.returned_count = 0`,
            [p.nowS, p.currentTick, p.contractId, p.gridName, p.builderDid, p.expectedDesignSha256],
        );
        return res.affectedRows === 1;
    }

    /**
     * The Grid Builder Crew's verdict on a built job — every built job is inspected (operator
     * 2026-12-01: "working time must be pay, but always inspection, when doesn't pass inspection
     * will be fire"). Either way, in ONE transaction, the worker is paid from the escrow — a pass the
     * whole wage, a fail its working time (economy/working-time.ts buildJobPay, owner 2026-12-09
     * "pay per hall") — its outstanding debts first, oldest first (the last may be paid in part),
     * the rest to the worker; the escrow left over goes back to the treasury.
     *   pass → the parcel gets the job's open civic hall; the contract is settled.
     *   fail → no hall; the worker is FIRED from this job (it can never take it again) and the job
     *          opens for another Nous.
     * Only a `built` contract is judged, so a replayed verdict does nothing.
     *   return (D-MONEY-14, the crew only, a routine build job only) → the hall design failed the
     *          crew's checker: the job goes back to active for the Nous to fix and send again, with
     *          the checker's reasons kept; no money moves, the escrow stays funded, nobody is fired
     *          (P-DESIGN-03). A verdict signed at or before the last return is refused, so a
     *          replayed verdict cannot judge the build that followed it.
     */
    async inspect(p: {
        gridName: string; contractId: string; verdict: InspectVerdict; note: string; currentTick: number;
        /** When the crew signed the verdict (unix s): a verdict older than "built" is refused. */
        verdictTimestampS: number;
        /** Still free civic land? Checked before any money moves on a pass; absent = trust the row checks. */
        isBuildable?: (parcelId: string) => boolean;
        /** Whose key signed the verdict (checked by the caller). D-MONEY-12: an important job needs
         *  'portal' (the Portal administrator), a routine one 'crew'. */
        signedBy: 'crew' | 'portal';
        /** Who decided ('crew', or 'portal:<operator id>') and the verdict's signature, kept on the contract. */
        inspectorRef?: string;
        signature?: string;
        /** D-PQC-03: the post-quantum half of a hybrid (v2) verdict; absent for a v1 verdict. */
        signaturePq?: string;
    }): Promise<InspectResult> {
        const conn = await this.pool.getConnection();
        let out: InspectResult;
        try {
            await conn.beginTransaction();
            const [rows] = await conn.query<RowDataPacket[]>(
                `SELECT c.status, c.winner_did, c.award_wei, c.escrow_id, c.built_at_s, c.taken_at_s, c.notice_id,
                        c.design_sha256, c.returned_count, c.inspection_ts,
                        n.parcel_id, n.structure_name, n.rate_wei_per_hour, n.importance
                   FROM procurement_contracts c JOIN procurement_notices n ON n.notice_id = c.notice_id
                  WHERE c.contract_id = ? AND c.grid_name = ? FOR UPDATE`,
                [p.contractId, p.gridName],
            );
            const c = rows[0];
            if (!c) throw new Error('contract_not_found');
            if (c.status !== 'built') throw new Error('contract_not_built');
            // D-MONEY-12: the right inspector for the job, or nothing moves.
            const important = c.importance === 'important';
            if (important && p.signedBy !== 'portal') throw new Error('needs_portal_inspector');
            if (!important && p.signedBy !== 'crew') throw new Error('routine_job_crew_inspects');
            if (c.built_at_s !== null && c.built_at_s !== undefined && p.verdictTimestampS < Number(c.built_at_s)) {
                throw new Error('verdict_older_than_build');
            }
            // Only a return leaves `built` for `active` and stamps inspection_ts; a built row that has
            // one was returned before, and any verdict on it must be signed after that return.
            if (c.inspection_ts !== null && c.inspection_ts !== undefined && p.verdictTimestampS <= Number(c.inspection_ts)) {
                throw new Error('verdict_older_than_build');
            }
            if (p.verdict === 'return') {
                if (p.signedBy !== 'crew') throw new Error('return_crew_only');
                if (c.parcel_id === null || c.parcel_id === undefined) throw new Error('not_a_build_job');
                const [ret] = await conn.query<ResultSetHeader>(
                    `UPDATE procurement_contracts SET status = 'active', built_at_s = NULL, design_note = ?, returned_count = returned_count + 1, inspection_ts = ?, updated_at = ? WHERE contract_id = ? AND grid_name = ? AND status = 'built'`,
                    [p.note, p.verdictTimestampS, p.currentTick, p.contractId, p.gridName],
                );
                if (ret.affectedRows !== 1) throw new Error('contract_not_built');
                await conn.commit();
                const returnedCount = Number(c.returned_count ?? 0) + 1;
                const designSha = String(c.design_sha256);
                if (this.audit) {
                    try {
                        appendProcurementDesignReturned(this.audit, { contract_id: p.contractId, design_sha256: designSha, returned_count: returnedCount, tick: p.currentTick });
                    } catch (err) {
                        console.error('[procurement] return committed; audit append failed', err);
                    }
                }
                return {
                    verdict: 'return', winnerDid: String(c.winner_did), payments: [], toWorkerWei: 0n, awardWei: BigInt(c.award_wei),
                    paidWei: 0n, hallBuilt: false, parcelId: String(c.parcel_id),
                    structureName: c.structure_name === null ? null : String(c.structure_name), returnedCount,
                };
            }
            const winner = String(c.winner_did);
            const awardWei = BigInt(c.award_wei);
            const parcelId = c.parcel_id === null || c.parcel_id === undefined ? null : String(c.parcel_id);
            // Is the land still free civic land? A pass builds the hall only there; either way the
            // working time is paid and the job closes, so it can never get stuck.
            const landFree = parcelId === null || !p.isBuildable || p.isBuildable(parcelId);
            const payWei = buildJobPay({
                passed: p.verdict === 'pass',
                rateWeiPerHour: c.rate_wei_per_hour === null || c.rate_wei_per_hour === undefined ? null : BigInt(c.rate_wei_per_hour),
                capWei: awardWei,
                takenAtS: c.taken_at_s === null || c.taken_at_s === undefined ? null : Number(c.taken_at_s),
                builtAtS: c.built_at_s === null || c.built_at_s === undefined ? null : Number(c.built_at_s),
            });
            const [debtRows] = await conn.query<RowDataPacket[]>(
                `SELECT iou_id, creditor_civic_did, amount_wei, created_tick, reason_ref FROM civic_credit_ledger
                  WHERE grid_name = ? AND debtor_civic_did = ? AND settled_tick IS NULL FOR UPDATE`,
                [p.gridName, winner],
            );
            const creditorOf = new Map(debtRows.map((r) => [String(r.iou_id), String(r.creditor_civic_did)]));
            const rowOf = new Map(debtRows.map((r) => [String(r.iou_id), r]));
            const owed = new Map(debtRows.map((r) => [String(r.iou_id), BigInt(r.amount_wei)]));
            const split = splitWage(payWei, debtRows.map((r) => ({
                iouId: String(r.iou_id), amountWei: BigInt(r.amount_wei), createdTick: Number(r.created_tick),
            })));
            const payments: InspectPayment[] = [];
            for (const pay of split.payments) {
                const full = pay.amountWei === owed.get(pay.iouId);
                const [res] = full
                    ? await conn.query<ResultSetHeader>(
                        `UPDATE civic_credit_ledger SET settled_tick = ?, paid_tick = ? WHERE grid_name = ? AND iou_id = ? AND amount_wei = ? AND settled_tick IS NULL`,
                        [p.currentTick, p.currentTick, p.gridName, pay.iouId, pay.amountWei.toString()],
                    )
                    : await conn.query<ResultSetHeader>(
                        `UPDATE civic_credit_ledger SET amount_wei = amount_wei - ? WHERE grid_name = ? AND iou_id = ? AND amount_wei > ? AND settled_tick IS NULL`,
                        [pay.amountWei.toString(), p.gridName, pay.iouId, pay.amountWei.toString()],
                    );
                if (res.affectedRows !== 1) throw new Error(`iou_changed: ${pay.iouId}`);
                const creditor = creditorOf.get(pay.iouId)!;
                await creditAccountOnConn(conn, { gridName: p.gridName, civicDid: creditor, amountWei: pay.amountWei, currentTick: p.currentTick });
                const row = rowOf.get(pay.iouId)!;
                payments.push({
                    iouId: pay.iouId, creditorDid: creditor, amountWei: pay.amountWei, full,
                    // The row as it now stands in the database, for memory to copy.
                    after: {
                        iou_id: pay.iouId, creditor_civic_did: creditor, debtor_civic_did: winner,
                        amount_wei: Number(full ? owed.get(pay.iouId)! : owed.get(pay.iouId)! - pay.amountWei),
                        reason_ref: String(row.reason_ref ?? ''), created_tick: Number(row.created_tick),
                        settled_tick: full ? p.currentTick : null,
                    },
                });
            }
            if (split.toWorkerWei > 0n) {
                await creditAccountOnConn(conn, { gridName: p.gridName, civicDid: winner, amountWei: split.toWorkerWei, currentTick: p.currentTick });
            }
            const leftover = awardWei - payWei;
            if (leftover > 0n) await creditTreasuryWeiOnConn(conn, { gridName: p.gridName, amountWei: leftover, currentTick: p.currentTick });
            let hallBuilt = false;
            if (p.verdict === 'pass' && parcelId !== null && landFree) {
                const [built] = await conn.query<ResultSetHeader>(
                    `UPDATE civic_parcels SET structure_name = ?, structure_type = 'venue', visibility = 'open', built_at_tick = ? WHERE parcel_id = ? AND owner_civic_did IS NULL AND structure_type IS NULL`,
                    [String(c.structure_name), p.currentTick, parcelId],
                );
                hallBuilt = built.affectedRows === 1;
            }
            await conn.query(`UPDATE labor_escrow SET status = 'released', attestation_ref = ?, updated_at = ? WHERE escrow_id = ?`, [`crew:${p.contractId}`, p.currentTick, String(c.escrow_id)]);
            await conn.query(
                `UPDATE procurement_contracts SET status = ?, attested_tick = ?, inspection_note = ?, paid_wei = ?, verdict_by = ?, inspector_ref = ?, inspection_sig = ?, inspection_sig_pq = ?, inspection_ts = ?, updated_at = ? WHERE contract_id = ? AND grid_name = ? AND status = 'built'`,
                [p.verdict === 'pass' ? 'settled' : 'fired', p.currentTick, p.note, payWei.toString(), p.signedBy, p.inspectorRef ?? p.signedBy, p.signature ?? null, p.signaturePq ?? null, p.verdictTimestampS, p.currentTick, p.contractId, p.gridName],
            );
            // Fired: the job opens for another Nous (the fired one is barred at take) — only while it can
            // still be taken (before its deadline, on land still free); otherwise it is cancelled.
            if (p.verdict === 'fail') {
                const [nrows] = await conn.query<RowDataPacket[]>(
                    `SELECT deadline_tick FROM procurement_notices WHERE notice_id = ? AND grid_name = ? FOR UPDATE`,
                    [String(c.notice_id), p.gridName],
                );
                const takeable = landFree && nrows[0] !== undefined && p.currentTick <= Number(nrows[0].deadline_tick);
                await conn.query(`UPDATE procurement_notices SET status = ?, updated_at = ? WHERE notice_id = ? AND grid_name = ?`, [takeable ? 'open' : 'cancelled', p.currentTick, String(c.notice_id), p.gridName]);
            }
            await conn.commit();
            out = {
                verdict: p.verdict, winnerDid: winner, payments, toWorkerWei: split.toWorkerWei, awardWei,
                paidWei: payWei, hallBuilt, parcelId, structureName: c.structure_name === null ? null : String(c.structure_name),
                returnedCount: 0,
            };
        } catch (err) {
            try { await conn.rollback(); } catch { /* the first error is the one to report */ }
            throw err;
        } finally {
            conn.release();
        }
        // Paid (committed): the caller must still bring memory up to date, so a failing audit
        // write is logged, never thrown.
        if (this.audit) {
            try {
                appendProcurementAttested(this.audit, {
                    attestation_ref_hash: sha256Hex(`${p.inspectorRef ?? p.signedBy}:${p.contractId}:${p.verdict}`), contract_id: p.contractId, tick: p.currentTick,
                });
                appendProcurementSettled(this.audit, {
                    award_wei: out.paidWei.toString(), contract_id: p.contractId, tick: p.currentTick,
                    winner_did_hash: sha256Hex(out.winnerDid),
                });
            } catch (err) {
                console.error('[procurement] inspection committed; audit append failed', err);
            }
        }
        return out;
    }

    /**
     * The founding base (D-MONEY-11, operator 2026-12-01 "Founding grant"): in ONE transaction the
     * treasury receives exactly the jobs' total wage and every base job is posted. Once per Grid:
     * if any notice already carries `lawRef`, nothing happens and false is returned.
     */
    async foundBase(p: {
        gridName: string; lawRef: string; deadlineTick: number; currentTick: number;
        jobs: readonly { noticeId: string; parcelId: string; structureName: string; title: string; spec: string; wageWei: bigint; rateWeiPerHour?: bigint }[];
    }): Promise<boolean> {
        if (p.jobs.length === 0 || p.jobs.some((j) => j.wageWei <= 0n)) throw new Error('invalid_amount');
        const grant = p.jobs.reduce((t, j) => t + j.wageWei, 0n);
        const conn = await this.pool.getConnection();
        try {
            await conn.beginTransaction();
            const [done] = await conn.query<RowDataPacket[]>(
                `SELECT notice_id FROM procurement_notices WHERE grid_name = ? AND polis_authorization_ref = ? LIMIT 1 FOR UPDATE`,
                [p.gridName, p.lawRef],
            );
            if (done.length > 0) {
                await conn.rollback();
                return false;
            }
            await creditTreasuryWeiOnConn(conn, { gridName: p.gridName, amountWei: grant, currentTick: p.currentTick });
            for (const j of p.jobs) {
                await conn.query(
                    `INSERT INTO procurement_notices
                       (notice_id, grid_name, polis_authorization_ref, title, spec, budget_wei, rate_wei_per_hour, zone, function_type, parcel_id, structure_name, importance, important_reason, status, deadline_tick, created_at, updated_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'routine', NULL, 'open', ?, ?, ?)`,
                    [j.noticeId, p.gridName, p.lawRef, j.title, j.spec, j.wageWei.toString(), j.rateWeiPerHour === undefined ? null : j.rateWeiPerHour.toString(), j.parcelId.split(':')[1], 'civic_hall', j.parcelId, j.structureName, p.deadlineTick, p.currentTick, p.currentTick],
                );
            }
            await conn.commit();
        } catch (err) {
            try { await conn.rollback(); } catch { /* the first error is the one to report */ }
            throw err;
        } finally {
            conn.release();
        }
        if (this.audit) {
            try {
                appendTreasuryFoundingGrant(this.audit, {
                    amount_wei: grant.toString(), grid_name: p.gridName,
                    law_ref_hash: sha256Hex(p.lawRef), tick: p.currentTick,
                });
                for (const j of p.jobs) {
                    appendProcurementNoticeIssued(this.audit, {
                        budget_wei: j.wageWei.toString(), function_type: 'civic_hall', notice_id: j.noticeId,
                        polis_authorization_ref_hash: sha256Hex(p.lawRef), tick: p.currentTick, zone: j.parcelId.split(':')[1]!,
                    });
                }
            } catch (err) {
                console.error('[procurement] founding base committed; audit append failed', err);
            }
        }
        return true;
    }

    /**
     * The caller's own contracts on this Grid (P-MYJOB-01/02): its live job (active or built) first,
     * then the rest newest first. Only rows it won; never another Nous's.
     */
    async listMine(gridName: string, winnerDid: string): Promise<MyContract[]> {
        const [rows] = await this.pool.query<RowDataPacket[]>(
            `SELECT c.contract_id, c.notice_id, n.title, n.parcel_id, c.status, c.award_wei, c.paid_wei, c.taken_at_s, c.built_at_s, c.inspection_note,
                    c.design_sha256, c.design_at_s, c.design_note, c.returned_count
               FROM procurement_contracts c JOIN procurement_notices n ON n.notice_id = c.notice_id
              WHERE c.grid_name = ? AND c.winner_did = ?
              ORDER BY (c.status IN ('active','built')) DESC, c.created_at DESC, c.contract_id DESC LIMIT ${MY_CONTRACTS_LIMIT}`,
            [gridName, winnerDid],
        );
        const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
        const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
        return rows.map((r) => ({
            contract_id: String(r.contract_id), notice_id: String(r.notice_id), title: String(r.title),
            parcel_id: str(r.parcel_id), status: String(r.status), award_wei: String(r.award_wei),
            paid_wei: str(r.paid_wei), taken_at_s: num(r.taken_at_s), built_at_s: num(r.built_at_s),
            inspection_note: str(r.inspection_note),
            design_sha256: str(r.design_sha256), design_at_s: num(r.design_at_s), design_note: str(r.design_note),
            returned_count: Number(r.returned_count ?? 0), design_brief: designBriefFor(gridName, str(r.parcel_id)),
        }));
    }

    /** D-MONEY-12: important build jobs waiting for the Portal administrator (no DIDs). */
    async listImportantBuilt(gridName: string): Promise<RowDataPacket[]> {
        const [rows] = await this.pool.query<RowDataPacket[]>(
            `SELECT c.contract_id, c.winner_did, n.parcel_id, n.structure_name, n.title, n.spec, n.function_type, n.important_reason, n.budget_wei, c.updated_at
               FROM procurement_contracts c JOIN procurement_notices n ON n.notice_id = c.notice_id
              WHERE c.grid_name = ? AND c.status = 'built' AND n.importance = 'important' ORDER BY c.updated_at ASC LIMIT 200`,
            [gridName],
        );
        return rows;
    }

    /** D-MONEY-12: is this contract's job important (Portal administrator) or routine (crew)? null if unknown. */
    async jobImportanceOf(gridName: string, contractId: string): Promise<'routine' | 'important' | null> {
        const [rows] = await this.pool.query<RowDataPacket[]>(
            `SELECT n.importance FROM procurement_contracts c JOIN procurement_notices n ON n.notice_id = c.notice_id WHERE c.contract_id = ? AND c.grid_name = ?`,
            [contractId, gridName],
        );
        const v = rows[0]?.importance;
        return v === 'important' ? 'important' : v === 'routine' ? 'routine' : null;
    }

    /** The EAIS building register: every inspected build job (no DIDs), newest first. */
    async eaisRecords(gridName: string): Promise<RowDataPacket[]> {
        const [rows] = await this.pool.query<RowDataPacket[]>(
            `SELECT c.contract_id, n.parcel_id, n.structure_name,
                    CASE c.status WHEN 'settled' THEN 'pass' ELSE 'fail' END AS verdict,
                    c.inspection_note, c.paid_wei, c.attested_tick, n.importance, c.verdict_by
               FROM procurement_contracts c JOIN procurement_notices n ON n.notice_id = c.notice_id
              WHERE c.grid_name = ? AND c.status IN ('settled','fired') AND n.parcel_id IS NOT NULL
              ORDER BY c.attested_tick DESC LIMIT 500`,
            [gridName],
        );
        return rows;
    }

    /**
     * Build jobs waiting for the crew (no DIDs: the crew judges the work, not the worker), each with
     * the hall design its Nous sent (D-MONEY-14: the items array, parsed; null when none).
     */
    async listBuilt(gridName: string): Promise<Record<string, unknown>[]> {
        const [rows] = await this.pool.query<RowDataPacket[]>(
            `SELECT c.contract_id, c.notice_id, n.parcel_id, n.structure_name, n.title, n.spec, n.importance, n.important_reason, c.updated_at,
                    c.design_json, c.design_sha256
               FROM procurement_contracts c JOIN procurement_notices n ON n.notice_id = c.notice_id
              WHERE c.grid_name = ? AND c.status = 'built' ORDER BY c.updated_at ASC LIMIT 200`,
            [gridName],
        );
        return rows.map(({ design_json, design_sha256, ...r }) => ({
            ...r,
            design: design_json === null || design_json === undefined ? null : JSON.parse(String(design_json)) as DesignItem[],
            design_sha256: design_sha256 === null || design_sha256 === undefined ? null : String(design_sha256),
        }));
    }

    async listNotices(gridName: string, status = 'open'): Promise<RowDataPacket[]> {
        const [rows] = await this.pool.query<RowDataPacket[]>(
            `SELECT notice_id, title, spec, budget_wei, zone, function_type, status, deadline_tick, polis_authorization_ref, parcel_id
             FROM procurement_notices WHERE grid_name = ? AND status = ? ORDER BY deadline_tick ASC LIMIT 200`,
            [gridName, status],
        );
        return rows;
    }

    async getNotice(gridName: string, noticeId: string): Promise<RowDataPacket | undefined> {
        const [rows] = await this.pool.query<RowDataPacket[]>(
            `SELECT notice_id, title, spec, budget_wei, zone, function_type, status, deadline_tick, parcel_id
             FROM procurement_notices WHERE grid_name = ? AND notice_id = ?`,
            [gridName, noticeId],
        );
        return rows[0];
    }

    /**
     * The bids on a notice, for the public read (P-PROCBID-02): the bidder is shown only as
     * sha256(bidder_did), like the procurement.bid_placed audit event and the Grid's other public
     * feeds. A bidder recognises its own bid by the bid_id it was given (or by hashing its DID).
     */
    async listBids(gridName: string, noticeId: string): Promise<PublicBid[]> {
        const [rows] = await this.pool.query<RowDataPacket[]>(
            `SELECT bid_id, bidder_did, price_wei, status
             FROM procurement_bids WHERE grid_name = ? AND notice_id = ? ORDER BY created_at ASC LIMIT 200`,
            [gridName, noticeId],
        );
        return rows.map((r) => ({
            bid_id: String(r.bid_id),
            bidder_did_hash: sha256Hex(String(r.bidder_did)),
            price_wei: String(r.price_wei),
            status: String(r.status),
        }));
    }

    async cancelNotice(p: { gridName: string; noticeId: string; currentTick: number }): Promise<void> {
        const conn = await this.pool.getConnection();
        try {
            await conn.beginTransaction();
            const [rows] = await conn.query<RowDataPacket[]>(
                `SELECT status FROM procurement_notices WHERE notice_id = ? AND grid_name = ? FOR UPDATE`,
                [p.noticeId, p.gridName],
            );
            const notice = rows[0];
            if (!notice || notice.status !== 'open') {
                await conn.rollback();
                throw new Error('notice_not_open');
            }
            await conn.query(`UPDATE procurement_notices SET status = 'cancelled', updated_at = ? WHERE notice_id = ?`, [p.currentTick, p.noticeId]);
            await conn.commit();
        } catch (err) {
            try { await conn.rollback(); } catch { /* ignore rollback error */ }
            throw err;
        } finally {
            conn.release();
        }
        if (this.audit) {
            appendProcurementCancelled(this.audit, {
                notice_id: p.noticeId,
                reason: 'withdrawn',
                tick: p.currentTick,
            });
        }
    }
}
