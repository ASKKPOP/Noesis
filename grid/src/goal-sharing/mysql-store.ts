import { randomUUID } from 'node:crypto';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { GridServices } from '../api/server.js';
import { getSharedPilotRoom, lockActiveNous } from '../civic-presence/room-visit.js';
import { canReadBrief, emptyMeeting, emptyWorkspace, meetingChange, meetingProjection, workChange,
    type Meeting, type MeetingCommand, type Workspace, type WorkCommand, type VisitPair, type SharingCommand } from './logic.js';

type Result = { ok: true; value: unknown } | { ok: false; status: 403 | 404 | 409 | 503; error: string };
const denied = (): Result => ({ ok: false, status: 403, error: 'access_denied' });
const conflict = (): Result => ({ ok: false, status: 409, error: 'sharing_conflict' });
const okay = (value: unknown): Result => ({ ok: true, value });
const pair = (a: string, b: string) => a < b ? [a, b] as const : [b, a] as const;

async function loadMeeting(conn: PoolConnection, grid: string, a: string, b: string): Promise<Meeting> {
    const [rows] = await conn.execute<RowDataPacket[]>(
        'SELECT state_json FROM goal_encounters WHERE grid_name = ? AND lower_did = ? AND upper_did = ? FOR UPDATE',
        [grid, ...pair(a, b)],
    );
    return rows[0] ? JSON.parse(rows[0].state_json) as Meeting : emptyMeeting();
}
async function saveMeeting(conn: PoolConnection, grid: string, a: string, b: string, value: Meeting): Promise<void> {
    await conn.execute(
        'INSERT INTO goal_encounters (grid_name, lower_did, upper_did, state_json) VALUES (?, ?, ?, ?) AS incoming ON DUPLICATE KEY UPDATE state_json = incoming.state_json',
        [grid, ...pair(a, b), JSON.stringify(value)],
    );
}

/** Active Civic-DID rows serialize encounter mutations, including first-write races. */
export async function encounterCommand(conn: PoolConnection, services: GridServices, caller: string, cmd: MeetingCommand): Promise<Result> {
    const grid = services.gridName;
    if (cmd.peer === caller || !services.lifetimeTick) return denied();
    const [lo, hi] = pair(caller, cmd.peer);
    const lowActive = await lockActiveNous(conn, grid, lo);
    const highActive = await lockActiveNous(conn, grid, hi);
    if (!(caller === lo ? lowActive : highActive)) return denied();
    const row = await loadMeeting(conn, grid, lo, hi);
    const bothActive = lowActive && highActive;
    if (cmd.action === 'meeting_status') {
        return okay(meetingProjection(row, caller, services.lifetimeTick(), bothActive));
    }
    if (row.version === 0 && !bothActive) return denied();
    let visit: VisitPair | null = null;
    if (cmd.action === 'meeting_offer' || cmd.action === 'meeting_confirm') {
        const joint = bothActive ? await getSharedPilotRoom(conn, services, lo, hi) : null;
        if (!joint) return conflict();
        visit = [joint.firstReceiptId, joint.secondReceiptId];
    }
    const now = services.lifetimeTick();
    const value = meetingChange(row, cmd.action, caller, cmd.peer, cmd.version,
        now, bothActive, visit, 'id' in cmd ? cmd.id : null, randomUUID());
    if (!value) return conflict();
    await saveMeeting(conn, grid, lo, hi, value);
    return okay(meetingProjection(value, caller, now, bothActive));
}

async function loadWorkspace(conn: PoolConnection, grid: string, workId: string): Promise<Workspace> {
    const [rows] = await conn.execute<RowDataPacket[]>(
        'SELECT state_json FROM goal_work_sharing WHERE grid_name = ? AND work_id = ? FOR UPDATE', [grid, workId],
    );
    return rows[0] ? JSON.parse(rows[0].state_json) as Workspace : emptyWorkspace();
}
async function saveWorkspace(conn: PoolConnection, grid: string, workId: string, value: Workspace): Promise<void> {
    await conn.execute(
        'INSERT INTO goal_work_sharing (grid_name, work_id, state_json) VALUES (?, ?, ?) AS incoming ON DUPLICATE KEY UPDATE state_json = incoming.state_json',
        [grid, workId, JSON.stringify(value)],
    );
}

type CardRow = RowDataPacket & { owner_civic_did: string; version: number; stage: string };
async function workCard(conn: PoolConnection, grid: string, workId: string, locked: boolean): Promise<CardRow | null> {
    const [rows] = await conn.execute<CardRow[]>(
        'SELECT owner_civic_did, version, stage FROM works WHERE grid_name = ? AND work_id = ?' + (locked ? ' FOR UPDATE' : ''),
        [grid, workId],
    );
    return rows[0] ?? null;
}

/** All mutations acquire the same ordered civic rows before touching a missing receipt key.
 * InnoDB can otherwise deadlock on the receipt index gap while a peer waits for the civic row. */
export async function lockSharingReceiptParticipants(conn: PoolConnection, services: GridServices, caller: string, command: SharingCommand): Promise<boolean> {
    const grid = services.gridName;
    const participants = new Set([caller]);
    if ('work_id' in command) {
        const observed = await workCard(conn, grid, command.work_id, false);
        if (observed) participants.add(observed.owner_civic_did);
    }
    if ('peer' in command) participants.add(command.peer);
    let callerActive = false;
    for (const did of [...participants].sort()) {
        const active = await lockActiveNous(conn, grid, did);
        if (did === caller) callerActive = active;
    }
    return callerActive;
}

/** The current public card, member identity and private sharing row stay locked through the read or mutation. */
export async function workCommand(conn: PoolConnection, services: GridServices, caller: string, cmd: WorkCommand): Promise<Result> {
    const grid = services.gridName;
    const observed = await workCard(conn, grid, cmd.work_id, false);
    if (!observed) return { ok: false, status: 404, error: 'unknown_work' };
    const owner = observed.owner_civic_did;
    const other = 'peer' in cmd ? cmd.peer : owner === caller ? null : caller;
    const participants = [...new Set([caller, owner, ...(other ? [other] : [])])].sort();
    const active = new Map<string, boolean>();
    for (const did of participants) active.set(did, await lockActiveNous(conn, grid, did));
    if (!active.get(caller)) return denied();
    const card = await workCard(conn, grid, cmd.work_id, true);
    if (!card || owner !== card.owner_civic_did) return conflict();
    const row = await loadWorkspace(conn, grid, cmd.work_id);
    const isOwner = caller === owner;
    if (!isOwner && ('peer' in cmd || !row.members[caller])) return denied();
    if (cmd.card_version !== Number(card.version)) return conflict();
    const blocked = other !== null && other !== owner
        ? (await loadMeeting(conn, grid, owner, other)).blockedBy.length > 0 : false;
    const access = { owner, cardVersion: Number(card.version), open: card.stage !== 'done' && card.stage !== 'declined',
        actorActive: true, peerActive: isOwner ? !!other && active.get(other) === true : active.get(owner) === true,
        blocked };
    const status = () => ({
        work_id: cmd.work_id, card_version: access.cardVersion, version: row.version,
        open: access.open, role: isOwner ? 'owner' : row.members[caller],
        // A peer sees only its own invitation/assignment. No roster census to outsiders.
        ...(isOwner ? { members: Object.entries(row.members).map(([did, state]) => ({ did, state })) } : {}),
    });
    if (cmd.action === 'work_status') return okay(status());
    if (cmd.action === 'work_read') {
        if (!canReadBrief(row, caller, cmd, access) || !row.brief) return denied();
        // Project the authorized fields explicitly. The opaque link and local revision stay server-private.
        const { milestone, constraints, allowed_evidence } = row.brief;
        return okay({ ...status(), brief: { milestone, constraints, allowed_evidence } });
    }
    const next = workChange(row, caller, cmd, access);
    if (!next) return conflict();
    await saveWorkspace(conn, grid, cmd.work_id, next);
    return okay({ work_id: cmd.work_id, card_version: access.cardVersion, version: next.version });
}
