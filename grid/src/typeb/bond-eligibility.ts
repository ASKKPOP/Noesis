/** P-GOALBONDEVID-01/02: authoritative refund evidence, evaluated under the registry transaction. */
import { createHash } from 'node:crypto';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { AuditChain } from '../audit/chain.js';
import { DUE_PERIOD_TICKS } from '../economy/civic-due-driver.js';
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
    civic_did: string; existence_did: string; status: string; frozen: number;
    issued_at_tick: number; issued_lifetime_tick: number | string | null;
}
interface RegistrationRow extends RowDataPacket { request_id: string; nous_type: string; registrant_did: string; nous_did: string; target_grid: string; }
interface DueRow extends RowDataPacket { period: string; status: string; due_tick: number | string; }
interface SanctionRow extends RowDataPacket { sanction_id: string; charge_id: string; overturned: number; executed_at_tick: number | string; duration_ticks: number | string | null; }
interface ChargeRow extends RowDataPacket { charge_id: string; resolved_at_tick: number | string | null; status: string; }
interface WorkRow extends RowDataPacket { work_id: string; card_json: string; card_hash: string; }
interface MessageRow extends RowDataPacket {
    id: number | string; sender_civic_did: string; recipient_civic_did: string;
    peer_sent_lifetime_tick: number | string; peer_ack_lifetime_tick: number | string;
}

interface TimedWork {
    workId: string; from: string; to: string; actorHash: string; cardHash: string; lifetime: number;
}

/** Use the append-only issuance event's position in the lifetime clock, not its boot tick. */
function auditHistory(audit: AuditChain, clock: () => number, civic: CivicRow, grid: string, marker: number): { issued: number; now: number; works: TimedWork[]; sanctionIds: Set<string>; chargeIds: Set<string> } | null {
    if (!audit.verify().valid) return null;
    let lifetime = 0;
    let issued: number | null = null;
    const works: TimedWork[] = [];
    const sanctionIds = new Set<string>(), chargeIds = new Set<string>();
    const accused = new Set([hash(civic.civic_did), hash(civic.existence_did)]);
    for (const event of audit.all()) {
        if (event.eventType === 'tick') { lifetime++; continue; }
        if (event.eventType === 'registry.civic_did_issued' && event.payload.grid_name === grid &&
            (event.payload.civic_did === civic.civic_did || event.payload.existence_did === civic.existence_did)) {
            if (issued !== null || event.payload.civic_did !== civic.civic_did || event.payload.existence_did !== civic.existence_did ||
                event.payload.issued_at_tick !== Number(civic.issued_at_tick) || lifetime < marker) return null;
            issued = lifetime;
        }
        if (accused.has(String(event.payload.accused_did_hash))) {
            if (event.eventType === 'police.sanction_executed') {
                if (typeof event.payload.sanction_id !== 'string' || sanctionIds.has(event.payload.sanction_id)) return null;
                sanctionIds.add(event.payload.sanction_id);
            }
            if (event.eventType === 'police.charges_filed') {
                if (typeof event.payload.charge_id !== 'string' || chargeIds.has(event.payload.charge_id)) return null;
                chargeIds.add(event.payload.charge_id);
            }
        }
        if (issued !== null && event.eventType === 'work.stage_changed') {
            const p = event.payload;
            if (typeof p.work_id === 'string' && typeof p.from_stage === 'string' && typeof p.to_stage === 'string' &&
                typeof p.actor_did_hash === 'string' && typeof p.card_hash === 'string') {
                works.push({ workId: p.work_id, from: p.from_stage, to: p.to_stage,
                    actorHash: p.actor_did_hash, cardHash: p.card_hash, lifetime });
            }
        }
    }
    return issued === null || lifetime !== clock() ? null : { issued, now: lifetime, works, sanctionIds, chargeIds };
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
function dueStanding(rows: readonly DueRow[], issued: number, now: number): boolean | null {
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
    // A request cannot claim an unassessed period passed without an attributable row.
    if (end - start + 1 > byPeriod.size) return null;
    for (let period = start; period <= end; period++) if (!byPeriod.has(`p${period}`)) return null;
    return clear;
}

async function currentStanding(conn: PoolConnection, grid: string, civic: CivicRow, issued: number, now: number, sanctionIds: Set<string>, chargeIds: Set<string>): Promise<boolean | null> {
    const [sanctions] = await conn.query<SanctionRow[]>(
        `SELECT s.sanction_id,s.charge_id,s.executed_at_tick,s.duration_ticks,
            EXISTS (SELECT 1 FROM police_appeals a JOIN court_cases c ON c.grid_name=a.grid_name AND c.kind='appeal' AND c.subject_id=a.appeal_id
                WHERE a.grid_name=s.grid_name AND a.sanction_id=s.sanction_id AND a.status='overturned' AND c.status='decided' AND c.outcome='overturned') AS overturned
            FROM police_sanctions s WHERE s.grid_name = ? AND s.accused_civic_did IN (?, ?) FOR UPDATE`,
        [grid, civic.civic_did, civic.existence_did]);
    if ([...sanctionIds].some((id) => !sanctions.some((row) => row.sanction_id === id))) return null;
    let clear = true;
    const overturned = new Set<string>();
    for (const row of sanctions) {
        const executed = tick(row.executed_at_tick), duration = row.duration_ticks === null ? null : tick(row.duration_ticks);
        if (executed === null || executed > now || (row.duration_ticks !== null && duration === null)) return null;
        if (Number(row.overturned) === 1) { overturned.add(row.charge_id); continue; }
        if (duration === null || now - executed < duration) clear = false;
        // No machine-readable classification of historic civic laws exists. A sanction
        // during observation cannot be proven non-sybil/non-spam without that evidence.
        else if (executed >= issued) return null;
    }
    const [charges] = await conn.query<ChargeRow[]>(
        `SELECT charge_id,resolved_at_tick,status FROM police_charges WHERE grid_name = ? AND accused_civic_did IN (?, ?) FOR UPDATE`,
        [grid, civic.civic_did, civic.existence_did]);
    if ([...chargeIds].some((id) => !charges.some((row) => row.charge_id === id))) return null;
    for (const row of charges) {
        if (!['convicted','executed'].includes(row.status) || overturned.has(row.charge_id)) continue;
        const resolved = tick(row.resolved_at_tick);
        if (resolved === null || resolved > now) return null;
        if (resolved >= issued && clear) return null;
    }
    const [dues] = await conn.query<DueRow[]>(`SELECT period,status,due_tick FROM civic_dues WHERE grid_name = ? AND civic_did = ? FOR UPDATE`, [grid, civic.civic_did]);
    const dueClear = dueStanding(dues, issued, now);
    return dueClear === null ? null : clear && dueClear;
}

export function authoritativeCivicMinimums(audit: AuditChain, clock: () => number): CivicMinimumsVerifier {
    return async (subject, conn) => {
        const { gridName: grid, requestId, typeBDid: existence } = subject;
        const [registrations] = await conn.query<RegistrationRow[]>(
            `SELECT request_id,nous_type,registrant_did,nous_did,target_grid FROM nous_registrations
              WHERE target_grid = ? AND status = 'approved' AND (nous_did = ? OR registrant_did = ?) FOR UPDATE`, [grid, existence, requestId]);
        if (registrations.length !== 1 || registrations[0]!.nous_type !== 'B' || registrations[0]!.registrant_did !== requestId ||
            registrations[0]!.nous_did !== existence || registrations[0]!.target_grid !== grid) return 'unverified';
        const [citizens] = await conn.query<CivicRow[]>(
            `SELECT civic_did,existence_did,status,frozen,issued_at_tick,issued_lifetime_tick FROM civic_did_registry WHERE grid_name = ? AND existence_did = ? FOR UPDATE`,
            [grid, existence]);
        if (citizens.length !== 1 || citizens[0]!.existence_did !== existence || !citizens[0]!.civic_did) return 'unverified';
        const civic = citizens[0]!;
        if (civic.civic_did === subject.sponsorDid || civic.existence_did === subject.sponsorDid) return 'unverified';
        const marker = tick(civic.issued_lifetime_tick);
        if (marker === null) return 'unverified';
        const history = auditHistory(audit, clock, civic, grid, marker);
        if (!history) return 'unverified';
        const { issued, now } = history;
        if (now - issued < REFUND_ELIGIBLE_TICKS) return 'too_early';
        if (civic.status !== 'active' || Number(civic.frozen) !== 0) return 'unmet';
        const standing = await currentStanding(conn, grid, civic, issued, now, history.sanctionIds, history.chargeIds);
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
                    `SELECT r.civic_did,r.existence_did,r.status,r.frozen FROM civic_did_registry r
                     WHERE r.grid_name = ? AND r.civic_did = ? AND NOT EXISTS (
                         SELECT 1 FROM police_sanctions s WHERE s.grid_name = r.grid_name AND s.accused_civic_did IN (r.civic_did,r.existence_did)
                           AND (s.duration_ticks IS NULL OR s.executed_at_tick + s.duration_ticks > ?))
                       AND NOT EXISTS (SELECT 1 FROM civic_dues d WHERE d.grid_name = r.grid_name AND d.civic_did = r.civic_did
                           AND (d.status = 'delinquent' OR (d.status = 'assessed' AND d.due_tick < ?))) FOR UPDATE`, [grid, peer, now, now]);
                const r = records[0];
                eligible.set(peer, records.length === 1 && r!.civic_did === peer && r!.status === 'active' && Number(r!.frozen) === 0 &&
                    r!.existence_did !== subject.sponsorDid && r!.existence_did.startsWith('did:noesis:') && !r!.existence_did.startsWith('did:noesis:human:'));
            }
            if (!eligible.get(peer)) continue;
            const sent = tick(row.peer_sent_lifetime_tick), acknowledged = tick(row.peer_ack_lifetime_tick);
            if (sent === null || acknowledged === null || !/^[1-9]\d*$/.test(String(row.id))) return 'unverified';
            peers.push({ id: String(row.id), peer, direction: outgoing ? 'sent' : 'received', sent, acknowledged });
        }
        return assessBondEvidence({ issued, now, complete: true, clearStanding: true, outcomes, peers });
    };
}
