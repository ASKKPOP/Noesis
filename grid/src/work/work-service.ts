/**
 * WorkService — what stands between a request and the stored Work Card.
 *
 * It checks the three things work-logic.ts cannot: that the writer is a current member
 * of this Grid (stage 1, Enter), that the write names the version it was based on, and
 * that the store still holds that version when the new card goes in. It then records the
 * move on the audit chain: one `work.stage_changed` per stage change, carrying the hash
 * of the stored card and never its wording.
 *
 * Order: database first, then the chain. If the process stops between the two, the card
 * has moved and the record is missing.
 *
 * Verified under the Triple Verification Rule as P-WORK-01..09
 * (verification/PROPERTIES.md).
 */
import { createHash } from 'node:crypto';
import type { AuditChain } from '../audit/chain.js';
import { appendWorkStageChanged } from '../audit/append-work-stage-changed.js';
import { GOVERNANCE_DID_RE, HUMAN_DID_RE } from '../util/id-patterns.js';
import { clockInvitationEpoch, validClockBinding, clockProjectionAllowed, workOp, type WorkActionReceipt, type WorkCas, type WorkClockBinding, type WorkClockState } from './work-cas.js';
import {
    applyWorkOp, builderOf, createWork,
    type MemberKind, type WorkCard, type WorkError, type WorkStage,
} from './work-logic.js';

/** P-GRIDWORKCAS-01: registry membership is an exact active, unfrozen typed identity. */
export function workMemberKind(record: { existenceDid: unknown; status: unknown; frozen?: unknown } | null | undefined): MemberKind | null {
    if (!record || record.status !== 'active' ||
        ![false, 0, '0'].some(value => value === record.frozen) ||
        typeof record.existenceDid !== 'string') return null;
    if (HUMAN_DID_RE.test(record.existenceDid)) return 'person';
    return GOVERNANCE_DID_RE.test(record.existenceDid) ? 'nous' : null;
}

const sha256Hex = (s: string): string => createHash('sha256').update(s).digest('hex');

/** A card as stored: the card, the exact JSON text kept for it, and that text's sha256. */
export interface WorkRow {
    readonly card: WorkCard;
    readonly json: string;
    readonly hash: string;
    readonly clockBinding?: WorkClockBinding;
}

export function workRow(card: WorkCard): WorkRow {
    const json = JSON.stringify(card);
    return { card, json, hash: sha256Hex(json) };
}

/** Which Works to list. `notBuilder` leaves out the Works a DID builds. */
export interface WorkListOptions {
    stage?: WorkStage;
    owner?: string;
    builder?: string;
    notBuilder?: string;
    limit: number;
}

export interface WorkStore {
    insert(row: WorkRow): Promise<void>;
    get(gridName: string, workId: string): Promise<WorkRow | null>;
    /** Stores `row` only if the stored card still has `expectedVersion`. True if it did. */
    replace(expectedVersion: number, row: WorkRow): Promise<boolean>;
    /** Versioned action and immutable receipt must commit together. Optional for legacy-only stores. */
    insertWithReceipt?(row: WorkRow, receipt: WorkActionReceipt, guard?: () => boolean): Promise<boolean>;
    replaceWithReceipt?(expectedVersion: number, expectedHash: string, row: WorkRow, receipt: WorkActionReceipt, guard?: () => boolean): Promise<boolean>;
    readReceipt?(gridName: string, civicDid: string, key: string): Promise<WorkActionReceipt | null>;
    /** Latest change first. */
    list(gridName: string, opts: WorkListOptions): Promise<WorkRow[]>;
}

export interface WorkServiceDeps {
    readonly gridName: string;
    readonly store: WorkStore;
    readonly audit: AuditChain;
    /** What this Grid knows of a Civic-DID: a person, a Nous, or null when it holds no active one. */
    memberKind(civicDid: string): Promise<MemberKind | null>;
    newId(): string;
    currentClock?(): WorkClockState | null;
}

export type WorkServiceError = WorkError | 'not_member' | 'unknown_work' | 'stale_version' | 'work_receipt_conflict' | 'work_receipts_unavailable' | 'work_clock_changed';
export type WorkServiceResult =
    | { ok: true; card: WorkCard; receipt?: WorkActionReceipt }
    | { ok: false; error: WorkServiceError; version?: number };

export class WorkService {
    constructor(private readonly deps: WorkServiceDeps) {}

    /** Stage 2 — a member states a goal. */
    async create(actorDid: string, input: unknown, tick: number, cas?: WorkCas): Promise<WorkServiceResult> {
        if (cas) {
            if (cas.action !== 'work_create' || cas.baseHash !== null) return { ok:false,error:'invalid_operation' };
            input = cas.request;
        }
        const kind = await this.deps.memberKind(actorDid);
        if (kind === null || (cas && kind !== 'nous')) return { ok: false, error: 'not_member' };
        const builder = builderOf(input, actorDid);
        const builderKind = builder === actorDid ? kind
            : typeof builder === 'string' ? await this.deps.memberKind(builder) : null;
        const sampled = cas ? (this.deps.currentClock?.() ?? null) : null;
        const actionTick = sampled?.tick ?? tick;
        const made = createWork(this.deps.newId(), this.deps.gridName, { did: actorDid, kind }, input, builderKind, actionTick);
        if (!made.ok) return made;
        let row = workRow(made.card);
        let guard: (() => boolean) | undefined;
        const epoch = cas ? clockInvitationEpoch(row.card) : null;
        if (epoch !== null) {
            const clock = sampled;
            if (!clock || clock.started_at <= 0 || clock.epoch !== epoch || clock.tick !== actionTick) return { ok: false, error: 'work_clock_changed' };
            const { started_at, lifetime_origin } = clock;
            const clockBinding = { epoch, started_at, lifetime_origin };
            row = { ...row, clockBinding };
            guard = () => {
                const current = this.deps.currentClock?.() ?? null;
                return validClockBinding(clockBinding, current) && current!.tick >= actionTick;
            };
        }
        const receipt = cas ? this.receipt(actorDid, cas, null, row) : undefined;
        if (receipt) {
            if (!this.deps.store.insertWithReceipt) return { ok: false, error: 'work_receipts_unavailable' };
            if (!await this.deps.store.insertWithReceipt(row, receipt, guard)) return { ok: false, error: 'work_receipt_conflict' };
        } else await this.deps.store.insert(row);
        appendWorkStageChanged(this.deps.audit, {
            actor_did_hash: sha256Hex(actorDid), card_hash: row.hash, from_stage: 'enter',
            tick: actionTick, to_stage: made.card.stage, work_id: made.card.work_id,
        });
        return { ...made, ...(receipt ? { receipt } : {}) };
    }

    private receipt(actorDid: string, cas: WorkCas, base: WorkRow | null, result: WorkRow): WorkActionReceipt {
        return { operation_key: cas.operationKey, action: cas.action, work_id: result.card.work_id,
            civic_did: actorDid, base_version: base?.card.version ?? null, base_work_sha256: base?.hash ?? null,
            request: cas.request, result_version: result.card.version, result_work_sha256: result.hash, work: result.card };
    }

    /** Stages 2 to 9 — one write on a Work, based on `baseVersion`. */
    async write(actorDid: string, workId: string, baseVersion: unknown, op: unknown, tick: number, cas?: WorkCas): Promise<WorkServiceResult> {
        const kind = await this.deps.memberKind(actorDid);
        if (kind === null || (cas && kind !== 'nous')) return { ok: false, error: 'not_member' };
        const stored = await this.deps.store.get(this.deps.gridName, workId);
        if (stored === null) return { ok: false, error: 'unknown_work' };
        if (baseVersion !== stored.card.version || (cas && (cas.baseHash !== stored.hash || workRow(stored.card).hash !== stored.hash || stored.card.work_id !== workId || stored.card.grid !== this.deps.gridName))) return { ok: false, error: 'stale_version', version: stored.card.version };
        let guard: (() => boolean) | undefined;
        let actionTick = tick;
        if (cas && ['work_build','work_test','work_verify','work_deploy'].includes(cas.action) &&
            (stored.card.goal === 'Check the Grid clock' || stored.card.goal.startsWith('Check the Grid clock (epoch '))) {
            const binding = stored.clockBinding;
            const clock = this.deps.currentClock?.() ?? null;
            if (!validClockBinding(binding, clock) || !clock || clockInvitationEpoch(stored.card) !== binding?.epoch || clock.tick < stored.card.updated_tick) return { ok: false, error: 'work_clock_changed' };
            actionTick = clock.tick;
            const card = stored.card;
            if (!clockProjectionAllowed(cas.action, card, cas.request, actionTick)) return { ok: false, error: 'work_clock_changed' };
            let deadline: number | undefined;
            if (cas.action === 'work_build') {
                const step = card.plan.find(item => !item.done);
                if (!step || actionTick > step.by_tick) return { ok: false, error: 'work_clock_changed' };
                deadline = step.by_tick;
            } else {
                if (card.plan.some(item => item.done_tick === null || actionTick < item.done_tick || item.done_tick > item.by_tick) ||
                    (['work_verify','work_deploy'].includes(cas.action) && card.results.some(item => item === null || actionTick < item.tick))) return { ok: false, error: 'work_clock_changed' };
            }
            guard = () => {
                const current = this.deps.currentClock?.() ?? null;
                return validClockBinding(binding, current) && current!.tick >= actionTick && (deadline === undefined || current!.tick <= deadline);
            };
        }
        const applied = applyWorkOp(stored.card, { did: actorDid, kind }, cas ? workOp(cas) : op, actionTick);
        if (!applied.ok) return applied;
        const row = { ...workRow(applied.card), ...(stored.clockBinding ? {clockBinding:stored.clockBinding} : {}) };
        // Someone else may have written since the read above: the store decides.
        const receipt = cas ? this.receipt(actorDid, cas, stored, row) : undefined;
        if (receipt) {
            if (!this.deps.store.replaceWithReceipt) return { ok: false, error: 'work_receipts_unavailable' };
            if (!await this.deps.store.replaceWithReceipt(stored.card.version, stored.hash, row, receipt, guard)) return { ok: false, error: 'work_receipt_conflict' };
        } else if (!(await this.deps.store.replace(stored.card.version, row))) return { ok: false, error: 'stale_version' };
        if (applied.card.stage !== stored.card.stage) {
            appendWorkStageChanged(this.deps.audit, {
                actor_did_hash: sha256Hex(actorDid), card_hash: row.hash, from_stage: stored.card.stage,
                tick: actionTick, to_stage: applied.card.stage, work_id: workId,
            });
        }
        return { ...applied, ...(receipt ? { receipt } : {}) };
    }

    async exactRow(workId: string): Promise<WorkRow | null> {
        return this.deps.store.get(this.deps.gridName, workId);
    }

    async exactReceipt(actorDid: string, key: string): Promise<WorkActionReceipt | null | undefined> {
        return this.deps.store.readReceipt?.(this.deps.gridName, actorDid, key);
    }

    async get(workId: string): Promise<WorkCard | null> {
        return (await this.deps.store.get(this.deps.gridName, workId))?.card ?? null;
    }

    async list(opts: WorkListOptions): Promise<WorkCard[]> {
        return (await this.deps.store.list(this.deps.gridName, opts)).map((r) => r.card);
    }
}
