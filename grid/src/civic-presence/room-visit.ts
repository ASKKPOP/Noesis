import { randomUUID } from 'node:crypto';
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { GridServices } from '../api/server.js';
import { CREW_BUILT_GRID, crewParcelOf, registryParcelOf } from '../civic/founding-law.js';
import { mayEnter } from '../civic/parcel-registry.js';
import { CIVIC_DID_RE, NOUS_ACTOR_DID_RE } from '../util/id-patterns.js';

export const PILOT_ROOM = 'B-01-d1';
export const ROOM_LEASE_MS = 60_000;

type Sharing = { share_avatar: boolean; avatar: number };
export type LeaseCommand =
    | { action: 'renew' | 'leave'; lease_epoch: number }
    | ({ action: 'sharing'; lease_epoch: number } & Sharing);
export type VisitCommand = LeaseCommand
    | { action: 'status'; action_key?: string }
    | ({ action: 'enter'; action_key: string } & Sharing);
export type Lease = {
    civic_did: string;
    receipt_id: string;
    lease_epoch: number;
    expires_at_ms: number;
    sharing_active: boolean;
    avatar: number;
};
type Receipt = Pick<Lease, 'receipt_id' | 'lease_epoch'>;
type Occupant = Pick<Lease, 'civic_did' | 'avatar' | 'expires_at_ms'> & {
    existence_did: string;
    sharing_active: boolean | number;
};
type VisitResult = {
    visit: (Pick<Lease, 'receipt_id' | 'lease_epoch' | 'expires_at_ms' | 'sharing_active'> & { room: string }) | null;
    visitors: Array<{ civic_did: string; avatar: number }>;
    anonymous_peers: number;
    action_receipt?: Receipt;
};

function validCivicDid(did: string): boolean {
    return did.length <= 255 && CIVIC_DID_RE.test(did);
}

const actionKey = (key: unknown): key is string =>
    typeof key === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(key);
const sharingValid = (flag: unknown, avatar: unknown): boolean =>
    typeof flag === 'boolean' && Number.isInteger(avatar) && Number(avatar) >= 0 && Number(avatar) <= 7;

export function parseRoomVisit(input: unknown): VisitCommand | null {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
    const body = input as Record<string, unknown>;
    const epoch = body.lease_epoch;
    switch (body.action) {
        case 'status':
            if (body.action_key === undefined) return { action: 'status' };
            return actionKey(body.action_key) ? { action: 'status', action_key: body.action_key } : null;
        case 'enter':
            if (body.room !== PILOT_ROOM || !actionKey(body.action_key) || !sharingValid(body.share_avatar, body.avatar)) return null;
            return { action: 'enter', action_key: body.action_key, share_avatar: body.share_avatar as boolean, avatar: body.avatar as number };
        case 'renew':
        case 'leave':
        case 'sharing':
            if (typeof epoch !== 'number' || !Number.isSafeInteger(epoch) || epoch < 1) return null;
            if (body.action !== 'sharing') return { action: body.action, lease_epoch: epoch };
            if (!sharingValid(body.share_avatar, body.avatar)) return null;
            return { action: 'sharing', lease_epoch: epoch, share_avatar: body.share_avatar as boolean, avatar: body.avatar as number };
        default:
            return null;
    }
}

// P-ROOMSOCIAL-04. Admission and the current epoch are required to extend a live lease.
export function leaseMutation(current: Lease | null, command: LeaseCommand, now: number, admitted: boolean): Lease | null {
    if (!current || current.lease_epoch !== command.lease_epoch) return null;
    if (command.action === 'leave') {
        return { ...current, sharing_active: false, expires_at_ms: Math.min(now, current.expires_at_ms) };
    }
    if (current.expires_at_ms <= now || (command.action === 'renew' && !admitted)) return null;
    if (command.action === 'renew') return { ...current, expires_at_ms: now + ROOM_LEASE_MS };
    if (command.action === 'sharing') {
        if (command.share_avatar && !admitted) return null;
        return { ...current, avatar: command.avatar, sharing_active: command.share_avatar };
    }
    return null;
}

function admittedToPilot(services: GridServices, did: string): boolean {
    if (services.gridName !== CREW_BUILT_GRID) return false;
    const parcelId = registryParcelOf(PILOT_ROOM);
    if (!parcelId || crewParcelOf(parcelId) !== PILOT_ROOM) return false;
    const parcel = services.parcels?.registry.get(parcelId);
    return !!parcel && (parcel.condition !== 'derelict' || parcel.ownerDid === did) && mayEnter(parcel, did);
}

export async function lockActiveNous(conn: PoolConnection, grid: string, did: string): Promise<boolean> {
    const [rows] = await conn.execute<RowDataPacket[]>(
        'SELECT civic_did, existence_did, status, frozen FROM civic_did_registry WHERE grid_name = ? AND civic_did = ? FOR UPDATE',
        [grid, did],
    );
    const row = rows[0];
    return !!row && row.civic_did === did && row.status === 'active' && !Number(row.frozen) && NOUS_ACTOR_DID_RE.test(row.existence_did);
}

async function getLease(conn: PoolConnection, grid: string, did: string): Promise<Lease | null> {
    const [rows] = await conn.execute<(RowDataPacket & Lease)[]>(
        'SELECT civic_did, receipt_id, lease_epoch, expires_at_ms, sharing_active, avatar FROM pilot_room_visits WHERE grid_name = ? AND civic_did = ? FOR UPDATE',
        [grid, did],
    );
    const row = rows[0];
    return row ? {
        civic_did: row.civic_did, receipt_id: row.receipt_id,
        lease_epoch: Number(row.lease_epoch), expires_at_ms: Number(row.expires_at_ms),
        sharing_active: Number(row.sharing_active) === 1, avatar: row.avatar,
    } : null;
}

function live(services: GridServices, lease: Lease | null, now: number): lease is Lease {
    return !!lease && lease.expires_at_ms > now && admittedToPilot(services, lease.civic_did);
}

/** P-ROOMSOCIAL-04. Hold both active identity and occupancy locks for the caller's transaction. */
export async function getSharedPilotRoom(
    conn: PoolConnection, services: GridServices, first: string, second: string,
): Promise<{ firstReceiptId: string; secondReceiptId: string } | null> {
    if (services.gridName !== CREW_BUILT_GRID || first === second || !validCivicDid(first) || !validCivicDid(second)) return null;
    const peers = [first, second].sort();
    for (const did of peers) {
        if (!(await lockActiveNous(conn, services.gridName, did))) return null;
    }
    const left = await getLease(conn, services.gridName, peers[0]!);
    const right = await getLease(conn, services.gridName, peers[1]!);
    const now = Date.now();
    if (!live(services, left, now) || !live(services, right, now) || !left.sharing_active || !right.sharing_active) return null;
    return left.civic_did === first
        ? { firstReceiptId: left.receipt_id, secondReceiptId: right.receipt_id }
        : { firstReceiptId: right.receipt_id, secondReceiptId: left.receipt_id };
}

async function getReceipt(conn: PoolConnection, grid: string, did: string, key: string): Promise<Receipt | undefined> {
    const [rows] = await conn.execute<(RowDataPacket & Receipt)[]>(
        'SELECT receipt_id, lease_epoch FROM pilot_room_receipts WHERE grid_name = ? AND civic_did = ? AND action_key = ? FOR UPDATE',
        [grid, did, key],
    );
    const row = rows[0];
    return row ? { receipt_id: row.receipt_id, lease_epoch: Number(row.lease_epoch) } : undefined;
}

async function saveLease(conn: PoolConnection, grid: string, lease: Lease): Promise<void> {
    await conn.execute(
        `INSERT INTO pilot_room_visits (grid_name, civic_did, receipt_id, lease_epoch, expires_at_ms, sharing_active, avatar)
         VALUES (?, ?, ?, ?, ?, ?, ?) AS incoming
         ON DUPLICATE KEY UPDATE receipt_id = incoming.receipt_id, lease_epoch = incoming.lease_epoch,
             expires_at_ms = incoming.expires_at_ms, sharing_active = incoming.sharing_active, avatar = incoming.avatar`,
        [grid, lease.civic_did, lease.receipt_id, lease.lease_epoch, lease.expires_at_ms, lease.sharing_active, lease.avatar],
    );
}

async function readVisit(
    conn: PoolConnection, services: GridServices, lease: Lease | null, receipt?: Receipt,
): Promise<VisitResult> {
    const now = Date.now();
    const result: VisitResult = { visit: null, visitors: [], anonymous_peers: 0 };
    if (receipt) result.action_receipt = receipt;
    if (!live(services, lease, now)) return result;
    result.visit = {
        room: PILOT_ROOM, receipt_id: lease.receipt_id, lease_epoch: lease.lease_epoch,
        expires_at_ms: lease.expires_at_ms, sharing_active: lease.sharing_active,
    };
    const [rows] = await conn.execute<(RowDataPacket & Occupant)[]>(
        `SELECT r.civic_did, r.avatar, r.expires_at_ms, r.sharing_active, c.existence_did FROM pilot_room_visits r
         JOIN civic_did_registry c ON c.grid_name = r.grid_name AND c.civic_did = r.civic_did
         WHERE r.grid_name = ? AND r.civic_did <> ? AND r.expires_at_ms > ?
             AND c.status = 'active' AND c.frozen = 0 ORDER BY r.civic_did`,
        [services.gridName, lease.civic_did, now],
    );
    const checkedAt = Date.now();
    if (!live(services, lease, checkedAt)) return { ...result, visit: null };
    const occupants = rows.filter(row => admittedToPilot(services, row.civic_did));
    return { ...result, ...projectRoomOccupants(occupants, lease, checkedAt) };
}

// P-FLOORAV-01. A private co-occupant contributes one pin without revealing its identity.
export function projectRoomOccupants(rows: Occupant[], viewer: Lease, now: number) {
    const occupants = rows.filter(row => row.civic_did !== viewer.civic_did
        && row.expires_at_ms > now && NOUS_ACTOR_DID_RE.test(row.existence_did));
    const visitors = viewer.sharing_active
        ? occupants.filter(row => Number(row.sharing_active) === 1)
            .map(row => ({ civic_did: row.civic_did, avatar: row.avatar }))
        : [];
    return { visitors, anonymous_peers: occupants.length - visitors.length };
}

type VisitError = { status: 403 | 409; error: string };

export async function runRoomVisit(
    pool: Pool, services: GridServices, did: string, command: VisitCommand,
): Promise<VisitResult | VisitError> {
    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        const result = await applyVisit(conn, services, did, command);
        await conn.commit();
        return result;
    } catch (err) {
        await conn.rollback();
        throw err;
    } finally {
        conn.release();
    }
}

async function applyVisit(
    conn: PoolConnection, services: GridServices, did: string, command: VisitCommand,
): Promise<VisitResult | VisitError> {
    const grid = services.gridName;
    if (!validCivicDid(did) || grid !== CREW_BUILT_GRID || !(await lockActiveNous(conn, grid, did))) {
        return { status: 403, error: 'active_nous_required' };
    }
    let lease = await getLease(conn, grid, did);
    const receipt = 'action_key' in command && command.action_key
        ? await getReceipt(conn, grid, did, command.action_key)
        : undefined;
    // P-ROOMSOCIAL-05. A committed action is read-only on replay, even after leave or expiry.
    if (command.action === 'status' || receipt) return readVisit(conn, services, lease, receipt);
    const now = Date.now();
    const admitted = admittedToPilot(services, did);
    if (command.action === 'enter') {
        if (!admitted) return { status: 403, error: 'room_admission_denied' };
        const nextEpoch = (lease?.lease_epoch ?? 0) + 1;
        if (live(services, lease, now)) return { status: 409, error: 'room_lease_already_active' };
        const entered = {
            civic_did: did, receipt_id: randomUUID(), lease_epoch: nextEpoch,
            expires_at_ms: now + ROOM_LEASE_MS, sharing_active: command.share_avatar, avatar: command.avatar,
        };
        await saveLease(conn, grid, entered);
        await conn.execute(
            'INSERT INTO pilot_room_receipts (grid_name, civic_did, action_key, receipt_id, lease_epoch) VALUES (?, ?, ?, ?, ?)',
            [grid, did, command.action_key, entered.receipt_id, entered.lease_epoch],
        );
        return readVisit(conn, services, entered, { receipt_id: entered.receipt_id, lease_epoch: entered.lease_epoch });
    }
    lease = leaseMutation(lease, command, now, admitted);
    if (!lease) return { status: 409, error: 'room_lease_unavailable' };
    await saveLease(conn, grid, lease);
    return readVisit(conn, services, lease);
}
