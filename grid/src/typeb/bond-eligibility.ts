/** P-GOALBONDEVID-01/02: authoritative refund evidence, evaluated under the registry transaction. */
import { createHash } from 'node:crypto';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { AuditChain } from '../audit/chain.js';
import { DUE_PERIOD_TICKS, DUE_ROUND_TICKS } from '../economy/civic-due-driver.js';
import { NOUS_EXISTENCE_DID_RE } from '../util/id-patterns.js';
import { REFUND_ELIGIBLE_TICKS } from './registry-types.js';
import type { CivicMinimumsVerifier } from './type-b-registry-store.js';

export const MIN_CIVIC_OUTCOMES = 12;
export const MIN_RECIPROCAL_INTERACTIONS = 12;
export const MIN_ELIGIBLE_PEERS = 3;

const hash = (value: string): string => createHash('sha256').update(value).digest('hex');
function tick(value: unknown): number | null {
    if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+$/.test(value))) return null;
    const n = Number(value);
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

export interface PeerReceipt {
    id: string;
    peer: string;
    direction: 'sent' | 'received';
    sent: number;
    acknowledged: number;
}
export interface BondEvidence {
    issued: number;
    now: number;
    complete: boolean;
    clearStanding: boolean;
    outcomes: readonly string[];
    peers: readonly PeerReceipt[];
}
export type BondEligibility = 'met' | 'unmet' | 'unverified' | 'too_early';

/** Each acknowledged message ID can be used once. A reciprocal interaction is
 * one delivered message in each direction with the same eligible peer. */
export function countReciprocalInteractions(receipts: readonly PeerReceipt[], issued: number, now: number): { interactions: number; peers: number } | null {
    const seen = new Map<string, PeerReceipt>();
    const byPeer = new Map<string, { sent: number; received: number }>();
    for (const receipt of receipts) {
        if (!receipt.id || !receipt.peer || !['sent', 'received'].includes(receipt.direction) || tick(receipt.sent) === null || tick(receipt.acknowledged) === null ||
            receipt.sent < issued || receipt.acknowledged < receipt.sent || receipt.acknowledged > now) return null;
        const prior = seen.get(receipt.id);
        if (prior) {
            if (prior.peer !== receipt.peer || prior.direction !== receipt.direction || prior.sent !== receipt.sent || prior.acknowledged !== receipt.acknowledged) return null;
            continue;
        }
        seen.set(receipt.id, receipt);
        const counts = byPeer.get(receipt.peer) ?? { sent: 0, received: 0 };
        counts[receipt.direction]++;
        byPeer.set(receipt.peer, counts);
    }
    let interactions = 0, peers = 0;
    for (const counts of byPeer.values()) {
        const reciprocal = Math.min(counts.sent, counts.received);
        if (reciprocal > 0) { interactions += reciprocal; peers++; }
    }
    return { interactions, peers };
}

export function assessBondEvidence(e: BondEvidence): BondEligibility {
    if (!e.complete || tick(e.issued) === null || tick(e.now) === null || e.issued > e.now) return 'unverified';
    if (e.now - e.issued < REFUND_ELIGIBLE_TICKS) return 'too_early';
    const reciprocity = countReciprocalInteractions(e.peers, e.issued, e.now);
    if (reciprocity === null || e.outcomes.some((id) => !id)) return 'unverified';
    return e.clearStanding && new Set(e.outcomes).size >= MIN_CIVIC_OUTCOMES &&
        reciprocity.interactions >= MIN_RECIPROCAL_INTERACTIONS && reciprocity.peers >= MIN_ELIGIBLE_PEERS ? 'met' : 'unmet';
}

interface CivicRow extends RowDataPacket {
    grid_name: string; civic_did: string; existence_did: string; status: string; frozen: number;
    issued_at_tick: number; issued_lifetime_tick: number | string | null;
}
interface RegistrationRow extends RowDataPacket { request_id: string; nous_type: string; registrant_did: string; nous_did: string; target_grid: string; }
interface DueRow extends RowDataPacket { due_id: string; period: string; status: string; due_tick: number | string; }
interface SanctionRow extends RowDataPacket {
    sanction_id: string; charge_id: string; accused_civic_did: string; sanction_type: string;
    executed_at_tick: number | string; duration_ticks: number | string | null;
}
interface ChargeRow extends RowDataPacket {
    charge_id: string; accused_civic_did: string; filed_at_tick: number | string;
    resolved_at_tick: number | string | null; status: string; gov_session_id: string | null;
}
interface CourtRow extends RowDataPacket {
    case_id: string; kind: string; subject_id: string; charge_id: string;
    status: string; outcome: string; decided_tick: number | string | null;
}
interface AppealRow extends RowDataPacket { appeal_id: string; status: string; resolved_at_tick: number | string | null; }
interface TimedPolice {
    id: string; chargeId: string; accusedHash: string; type: string; bootTick: number; lifetime: number | null;
}
interface TimedVerdict { id: string; kind: string; outcome: string; lifetime: number; }
interface StandingHistory {
    sanctions: TimedPolice[]; charges: TimedPolice[]; verdicts: TimedVerdict[];
    assessedPeriods: Set<number>;
    dueEvents: { id: string; type: string; period?: string }[];
}
interface WorkRow extends RowDataPacket { work_id: string; card_json: string; card_hash: string; }
interface MessageRow extends RowDataPacket {
    id: number | string; sender_civic_did: string; recipient_civic_did: string;
    peer_sent_lifetime_tick: number | string; peer_ack_lifetime_tick: number | string;
}

interface TimedWork {
    workId: string; from: string; to: string; actorHash: string; cardHash: string; lifetime: number;
}

/** P-GOALBONDCLK-01: a police boot tick can be resolved only in the boot evidenced
 * by the preceding contiguous tick records; tick zero has no such record. */
export function policeLifetime(bootTick: number, lastBootTick: number, lifetimeAtAppend: number): number | null {
    if (tick(bootTick) === null || tick(lastBootTick) === null || tick(lifetimeAtAppend) === null ||
        bootTick < 1 || bootTick > lastBootTick || lastBootTick > lifetimeAtAppend) return null;
    return lifetimeAtAppend - lastBootTick + bootTick;
}

/** P-GOALBONDCLK-02: the live duty driver invokes a round only at positive
 * boot ticks divisible by 60. Absence before a scheduled round is not a missing assessment. */
export function dutyRoundPeriod(bootTick: number, lifetime: number): number | null {
    return bootTick > 0 && bootTick % DUE_ROUND_TICKS === 0 ? Math.floor(lifetime / DUE_PERIOD_TICKS) : null;
}

/** Use the append-only issuance event's position in the lifetime clock, not its boot tick. */
function auditHistory(audit: AuditChain, clock: () => number, civic: CivicRow, grid: string, marker: number): { issued: number; now: number; works: TimedWork[]; standing: StandingHistory } | null {
    if (!audit.verify().valid) return null;
    let lifetime = 0, lastBootTick = 0;
    let issued: number | null = null;
    const works: TimedWork[] = [];
    const civicHash = hash(civic.civic_did);
    const standing: StandingHistory = { sanctions: [], charges: [], verdicts: [], assessedPeriods: new Set(), dueEvents: [] };
    for (const event of audit.all()) {
        const p = event.payload;
        if (event.eventType === 'tick') {
            const bootTick = tick(p.tick);
            if (bootTick === null || bootTick === 0 || (bootTick !== 1 && bootTick !== lastBootTick + 1)) return null;
            lastBootTick = bootTick;
            lifetime++;
            const period = dutyRoundPeriod(bootTick, lifetime);
            if (issued !== null && period !== null) standing.assessedPeriods.add(period);
            continue;
        }
        if (event.eventType === 'registry.civic_did_issued' && p.grid_name === grid &&
            (p.civic_did === civic.civic_did || p.existence_did === civic.existence_did)) {
            if (issued !== null || p.civic_did !== civic.civic_did || p.existence_did !== civic.existence_did ||
                p.issued_at_tick !== Number(civic.issued_at_tick) || lifetime < marker) return null;
            issued = lifetime;
        }
        if (event.eventType === 'police.sanction_executed' || event.eventType === 'police.charges_filed') {
            const sanction = event.eventType === 'police.sanction_executed';
            const id = sanction ? p.sanction_id : p.charge_id;
            const type = sanction ? p.sanction_type : p.recommended_sanction;
            const bootTick = tick(p.tick);
            if (typeof id !== 'string' || event.actorDid !== id || typeof p.charge_id !== 'string' || typeof p.accused_did_hash !== 'string' ||
                typeof type !== 'string' || bootTick === null) return null;
            (sanction ? standing.sanctions : standing.charges).push({ id, chargeId: p.charge_id, accusedHash: p.accused_did_hash,
                type, bootTick, lifetime: policeLifetime(bootTick, lastBootTick, lifetime) });
        }
        if (event.eventType === 'court.verdict') {
            const decided = tick(p.tick);
            if (typeof p.case_id !== 'string' || event.actorDid !== p.case_id || typeof p.kind !== 'string' || typeof p.outcome !== 'string' || decided === null || decided > lifetime) return null;
            standing.verdicts.push({ id: p.case_id, kind: p.kind, outcome: p.outcome, lifetime: decided });
        }
        if (p.civic_did_hash === civicHash && ['due.assessed','due.paid','due.delinquent'].includes(event.eventType)) {
            if (typeof p.due_id !== 'string' || (event.eventType === 'due.assessed' && typeof p.period !== 'string')) return null;
            standing.dueEvents.push({ id: p.due_id, type: event.eventType, ...(typeof p.period === 'string' ? { period: p.period } : {}) });
        }
        if (issued !== null && event.eventType === 'work.stage_changed') {
            if (typeof p.work_id === 'string' && typeof p.from_stage === 'string' && typeof p.to_stage === 'string' &&
                typeof p.actor_did_hash === 'string' && typeof p.card_hash === 'string') {
                works.push({ workId: p.work_id, from: p.from_stage, to: p.to_stage,
                    actorHash: p.actor_did_hash, cardHash: p.card_hash, lifetime });
            }
        }
    }
    return issued === null || lifetime !== clock() ? null : { issued, now: lifetime, works, standing };
}

/** Count exactly one completed independent verification per durable Work Card.
 * No submitted prose, self-reports, mere attempts or unrelated audit event counts. */
function verifiedOutcomes(rows: readonly WorkRow[], history: readonly TimedWork[], civic: string, grid: string): string[] | null {
    const events = new Map<string, TimedWork[]>();
    for (const e of history) {
        const list = events.get(e.workId) ?? [];
        list.push(e);
        events.set(e.workId, list);
    }
    const outcomes: string[] = [];
    for (const row of rows) {
        if (hash(row.card_json) !== row.card_hash) return null;
        let card: unknown;
        try { card = JSON.parse(row.card_json); } catch { return null; }
        if (!card || typeof card !== 'object') return null;
        const c = card as { work_id?: unknown; grid?: unknown; builder?: unknown; stage?: unknown; verified?: { by?: unknown }; plan_approved?: unknown; plan?: { done?: unknown }[]; checks?: unknown[]; results?: { passed?: unknown }[] };
        const trail = events.get(row.work_id) ?? [];
        const verifier = c.verified?.by;
        const last = trail.at(-1);
        if (c.work_id !== row.work_id || c.grid !== grid || c.builder !== civic) return null;
        if (!['deploy', 'notice', 'done'].includes(String(c.stage))) continue;
        if (typeof verifier !== 'string' || verifier === civic || c.plan_approved !== true ||
            !Array.isArray(c.plan) || !c.plan.length || !c.plan.every((s) => s?.done === true) ||
            !Array.isArray(c.checks) || !c.checks.length || !Array.isArray(c.results) || c.results.length !== c.checks.length ||
            !c.results.every((r) => r?.passed === true) || last?.cardHash !== row.card_hash || last.to !== c.stage) return null;
        const verification = trail.findIndex((e) => e.from === 'verify' && e.to === 'deploy' && e.actorHash === hash(verifier));
        if (verification < 0 || !trail.slice(0, verification).some((e) => e.from === 'test' && e.to === 'verify' && e.actorHash === hash(civic))) return null;
        outcomes.push(row.work_id);
    }
    return outcomes;
}

/** Missing complete assessment history is held; delinquent or overdue assessed rows fail. */
function dueStanding(rows: readonly DueRow[], issued: number, now: number, history: StandingHistory): boolean | null {
    const byPeriod = new Set<string>();
    const start = Math.floor(issued / DUE_PERIOD_TICKS), end = Math.floor(now / DUE_PERIOD_TICKS);
    let clear = true;
    for (const row of rows) {
        const deadline = tick(row.due_tick);
        const period = /^p(?:0|[1-9]\d*)$/.test(row.period) ? tick(row.period.slice(1)) : null;
        if (period === null || period < start || period > end || deadline === null ||
            Math.floor(deadline / DUE_PERIOD_TICKS) !== period + 1 || byPeriod.has(row.period) ||
            !['assessed', 'paid', 'delinquent'].includes(row.status)) return null;
        byPeriod.add(row.period);
        if (row.status === 'delinquent' || (row.status === 'assessed' && deadline < now)) clear = false;
    }
    // Only periods with an observed scheduled driver round after issuance require assessment.
    for (const period of history.assessedPeriods) if (!byPeriod.has(`p${period}`)) return null;
    // A recorded assessment or terminal state remains applicable even when its period was partial.
    for (const event of history.dueEvents) {
        const matching = rows.filter((row) => row.due_id === event.id);
        if (matching.length !== 1 || (event.period !== undefined && matching[0]!.period !== event.period) ||
            (event.type === 'due.paid' && matching[0]!.status !== 'paid') ||
            (event.type === 'due.delinquent' && matching[0]!.status !== 'delinquent')) return null;
    }
    return clear;
}

function policeRecord(rows: readonly TimedPolice[], accused: string, id: string, chargeId: string, rawTick: unknown, type: string): TimedPolice | null {
    const matches = rows.filter((event) => event.id === id);
    if (matches.length !== 1) return null;
    const event = matches[0]!;
    return event.accusedHash === hash(accused) && event.chargeId === chargeId && event.bootTick === tick(rawTick) &&
        event.type === type && event.lifetime !== null ? event : null;
}

function courtDecision(cases: readonly CourtRow[], history: StandingHistory, kind: string, caseId: string, subjectId: string, chargeId: string, outcome: string): number | null {
    const rows = cases.filter((row) => row.case_id === caseId);
    const events = history.verdicts.filter((event) => event.id === caseId);
    if (rows.length !== 1 || events.length !== 1) return null;
    const row = rows[0]!, event = events[0]!;
    if (row.kind !== kind || row.subject_id !== subjectId || row.charge_id !== chargeId || row.status !== 'decided' ||
        row.outcome !== outcome || event.kind !== kind || event.outcome !== outcome || tick(row.decided_tick) !== event.lifetime) return null;
    return event.lifetime;
}

/** An orphan audited decision has no attributable accused identity. It cannot safely
 * be assumed unrelated to the sponsored Nous or its peers. */
async function attributableCourtHistory(conn: PoolConnection, grid: string, history: StandingHistory): Promise<boolean> {
    if (history.verdicts.length === 0) return true;
    const [rows] = await conn.query<CourtRow[]>(
        `SELECT c.case_id,c.kind,c.subject_id,c.charge_id,c.status,c.outcome,c.decided_tick FROM court_cases c
           JOIN police_charges q ON q.grid_name=c.grid_name AND q.charge_id=c.charge_id
           WHERE c.grid_name = ? AND c.status='decided'`, [grid]);
    return history.verdicts.every((event) => {
        const matches = rows.filter((row) => row.case_id === event.id);
        return matches.length === 1 && matches[0]!.kind === event.kind && matches[0]!.outcome === event.outcome &&
            tick(matches[0]!.decided_tick) === event.lifetime && history.verdicts.filter((e) => e.id === event.id).length === 1;
    });
}

/** Police route ticks are boot-relative; court decisions use lifetime ticks.
 * A committed execution overwrites the charge resolution tick with the execution boot tick. */
async function sanctionStanding(conn: PoolConnection, grid: string, civic: Pick<CivicRow, 'civic_did' | 'existence_did'>, now: number, history: StandingHistory, issued?: number): Promise<boolean | null> {
    const [sanctions] = await conn.query<SanctionRow[]>(
        `SELECT sanction_id,charge_id,accused_civic_did,sanction_type,executed_at_tick,duration_ticks
           FROM police_sanctions WHERE grid_name = ? AND accused_civic_did IN (?, ?) FOR UPDATE`, [grid, civic.civic_did, civic.existence_did]);
    const [charges] = await conn.query<(ChargeRow & { recommended_sanction: string })[]>(
        `SELECT charge_id,accused_civic_did,filed_at_tick,resolved_at_tick,status,gov_session_id,recommended_sanction
           FROM police_charges WHERE grid_name = ? AND accused_civic_did IN (?, ?) FOR UPDATE`, [grid, civic.civic_did, civic.existence_did]);
    const accused = new Set([hash(civic.civic_did), hash(civic.existence_did)]);
    if (history.sanctions.some((e) => accused.has(e.accusedHash) && !sanctions.some((r) => r.sanction_id === e.id)) ||
        history.charges.some((e) => accused.has(e.accusedHash) && !charges.some((r) => r.charge_id === e.id))) return null;
    const usedSanctions = new Set<string>();
    let active = false, historicalAmbiguity = false;
    for (const charge of charges) {
        const filed = policeRecord(history.charges, charge.accused_civic_did, charge.charge_id, charge.charge_id, charge.filed_at_tick, charge.recommended_sanction);
        if (!filed || filed.lifetime === null || filed.lifetime > now) return null;
        const matchingSanctions = sanctions.filter((row) => row.charge_id === charge.charge_id);
        const [cases] = await conn.query<CourtRow[]>(
            `SELECT case_id,kind,subject_id,charge_id,status,outcome,decided_tick FROM court_cases WHERE grid_name = ? AND charge_id = ? FOR UPDATE`, [grid, charge.charge_id]);
        if (charge.status === 'filed') {
            if (matchingSanctions.length !== 0 || charge.gov_session_id !== null || charge.resolved_at_tick !== null ||
                cases.some((row) => row.status === 'decided' || history.verdicts.some((event) => event.id === row.case_id))) return null;
            continue;
        }
        if (!['convicted', 'acquitted', 'executed'].includes(charge.status) || !charge.gov_session_id) return null;
        const verdict = charge.status === 'acquitted' ? 'acquitted' : 'convicted';
        const trial = courtDecision(cases, history, 'trial', charge.gov_session_id, charge.charge_id, charge.charge_id, verdict);
        if (trial === null || trial < filed.lifetime || trial > now) return null;
        if (charge.status !== 'executed') {
            if (matchingSanctions.length !== 0 || tick(charge.resolved_at_tick) !== trial) return null;
            if (charge.status === 'convicted' && issued !== undefined && trial >= issued) historicalAmbiguity = true;
            continue;
        }
        if (matchingSanctions.length !== 1) return null;
        const sanction = matchingSanctions[0]!;
        if (sanction.accused_civic_did !== charge.accused_civic_did || sanction.sanction_type !== charge.recommended_sanction ||
            tick(charge.resolved_at_tick) !== tick(sanction.executed_at_tick)) return null;
        const executed = policeRecord(history.sanctions, sanction.accused_civic_did, sanction.sanction_id, charge.charge_id, sanction.executed_at_tick, sanction.sanction_type);
        const duration = sanction.duration_ticks === null ? null : tick(sanction.duration_ticks);
        if (!executed || executed.lifetime === null || executed.lifetime < trial || executed.lifetime > now ||
            (sanction.duration_ticks !== null && duration === null)) return null;
        usedSanctions.add(sanction.sanction_id);
        const [appeals] = await conn.query<AppealRow[]>(
            `SELECT appeal_id,status,resolved_at_tick FROM police_appeals WHERE grid_name = ? AND sanction_id = ? FOR UPDATE`, [grid, sanction.sanction_id]);
        if (appeals.length > 1) return null;
        const appeal = appeals[0];
        if (appeal && appeal.status !== 'pending') {
            if (!['overturned','upheld'].includes(appeal.status)) return null;
            const caseRows = cases.filter((row) => row.kind === 'appeal' && row.subject_id === appeal.appeal_id);
            if (caseRows.length !== 1) return null;
            const decided = courtDecision(cases, history, 'appeal', caseRows[0]!.case_id, appeal.appeal_id, charge.charge_id, appeal.status);
            if (decided === null || decided < executed.lifetime || decided > now || tick(appeal.resolved_at_tick) !== decided) return null;
            if (appeal.status === 'overturned') continue;
        }
        if (duration === null || now - executed.lifetime < duration) active = true;
        // Historic sanction categories are not machine-readable; uncertain classification holds.
        else if (issued !== undefined && executed.lifetime >= issued) historicalAmbiguity = true;
    }
    if (usedSanctions.size !== sanctions.length) return null;
    return active ? false : historicalAmbiguity ? null : true;
}

async function currentStanding(conn: PoolConnection, grid: string, civic: CivicRow, issued: number, now: number, history: StandingHistory): Promise<boolean | null> {
    const sanctioned = await sanctionStanding(conn, grid, civic, now, history, issued);
    if (sanctioned !== true) return sanctioned;
    const [dues] = await conn.query<DueRow[]>(`SELECT due_id,period,status,due_tick FROM civic_dues WHERE grid_name = ? AND civic_did = ? FOR UPDATE`, [grid, civic.civic_did]);
    return dueStanding(dues, issued, now, history);
}

export function authoritativeCivicMinimums(audit: AuditChain, clock: () => number): CivicMinimumsVerifier {
    const verify: CivicMinimumsVerifier = async (subject, conn) => {
        const { gridName: grid, requestId, typeBDid: existence } = subject;
        const [registrations] = await conn.query<RegistrationRow[]>(
            `SELECT request_id,nous_type,registrant_did,nous_did,target_grid FROM nous_registrations
              WHERE target_grid = ? AND status = 'approved' AND (nous_did = ? OR registrant_did = ?) FOR UPDATE`, [grid, existence, requestId]);
        if (registrations.length !== 1 || registrations[0]!.nous_type !== 'B' || registrations[0]!.registrant_did !== requestId ||
            registrations[0]!.nous_did !== existence || registrations[0]!.target_grid !== grid) return 'unverified';
        const [citizens] = await conn.query<CivicRow[]>(
            `SELECT grid_name,civic_did,existence_did,status,frozen,issued_at_tick,issued_lifetime_tick FROM civic_did_registry WHERE grid_name = ? AND existence_did = ? FOR UPDATE`,
            [grid, existence]);
        if (citizens.length !== 1 || citizens[0]!.grid_name !== grid || citizens[0]!.existence_did !== existence || !citizens[0]!.civic_did) return 'unverified';
        const civic = citizens[0]!;
        if (civic.civic_did === subject.sponsorDid || civic.existence_did === subject.sponsorDid) return 'unverified';
        const marker = tick(civic.issued_lifetime_tick);
        if (marker === null) return 'unverified';
        const history = auditHistory(audit, clock, civic, grid, marker);
        if (!history || history.now !== subject.tick) return 'unverified';
        const { issued, now } = history;
        if (now - issued < REFUND_ELIGIBLE_TICKS) return 'too_early';
        if (civic.status !== 'active' || Number(civic.frozen) !== 0) return 'unmet';
        if (!await attributableCourtHistory(conn, grid, history.standing)) return 'unverified';
        const standing = await currentStanding(conn, grid, civic, issued, now, history.standing);
        if (standing === null) return 'unverified';
        if (!standing) return 'unmet';
        const [works] = await conn.query<WorkRow[]>(
            `SELECT work_id,card_json,card_hash FROM works WHERE grid_name = ? AND builder_civic_did = ? FOR UPDATE`, [grid, civic.civic_did]);
        const outcomes = verifiedOutcomes(works, history.works, civic.civic_did, grid);
        if (outcomes === null) return 'unverified';
        const [messages] = await conn.query<MessageRow[]>(
            `SELECT id,sender_civic_did,recipient_civic_did,peer_sent_lifetime_tick,peer_ack_lifetime_tick FROM civic_message_queue
              WHERE grid_name = ? AND (sender_civic_did = ? OR recipient_civic_did = ?) AND status='delivered'
                AND peer_sent_lifetime_tick >= ? FOR UPDATE`,
            [grid, civic.civic_did, civic.civic_did, issued]);
        const peers: PeerReceipt[] = [];
        const eligible = new Map<string, boolean>();
        for (const row of messages) {
            const outgoing = row.sender_civic_did === civic.civic_did;
            if (!outgoing && row.recipient_civic_did !== civic.civic_did) return 'unverified';
            const peer = outgoing ? row.recipient_civic_did : row.sender_civic_did;
            if (peer === civic.civic_did || peer === subject.sponsorDid) continue;
            if (!eligible.has(peer)) {
                const [records] = await conn.query<CivicRow[]>(
                    `SELECT r.grid_name,r.civic_did,r.existence_did,r.status,r.frozen FROM civic_did_registry r
                     WHERE r.grid_name = ? AND r.civic_did = ?
                       AND NOT EXISTS (SELECT 1 FROM civic_dues d WHERE d.grid_name = r.grid_name AND d.civic_did = r.civic_did
                           AND (d.status = 'delinquent' OR (d.status = 'assessed' AND d.due_tick < ?))) FOR UPDATE`, [grid, peer, now]);
                const r = records[0];
                const identity = records.length === 1 && r!.grid_name === grid && r!.civic_did === peer && r!.status === 'active' && Number(r!.frozen) === 0 &&
                    r!.existence_did !== subject.sponsorDid && NOUS_EXISTENCE_DID_RE.test(r!.existence_did);
                eligible.set(peer, identity && await sanctionStanding(conn, grid, r!, now, history.standing) === true);
            }
            if (!eligible.get(peer)) continue;
            const sent = tick(row.peer_sent_lifetime_tick), acknowledged = tick(row.peer_ack_lifetime_tick);
            if (sent === null || acknowledged === null || !/^[1-9]\d*$/.test(String(row.id))) return 'unverified';
            peers.push({ id: String(row.id), peer, direction: outgoing ? 'sent' : 'received', sent, acknowledged });
        }
        if (clock() !== now) return 'unverified';
        return assessBondEvidence({ issued, now, complete: true, clearStanding: true, outcomes, peers });
    };
    return Object.assign(verify, { lifetimeTick: clock });
}
