import { CIVIC_DID_RE } from '../util/id-patterns.js';

export const ROOM_WORK_KIND = 'verify_room_arrivals';
export const ROOM_WORK_ROOM = 'B-01-d1';
const UUID_RE = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export type RoomWorkState = 'offered' | 'accepted' | 'declined' | 'withdrawn' | 'verified';
export type RoomWorkAction = 'accept' | 'decline' | 'withdraw' | 'verify';
export type RoomWorkActor = 'proposer' | 'peer' | 'outsider';

type RoomWorkCommand =
    | { action: 'list' }
    | { action: 'offer'; peer: string }
    | { action: RoomWorkAction; id: string; version: number };

export function parseRoomWorkCommand(input: unknown): RoomWorkCommand | null {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
    const body = input as Record<string, unknown>;
    const size = Object.keys(body).length;
    switch (body.action) {
        case 'list':
            return size === 1 ? { action: 'list' } : null;
        case 'offer':
            return size === 2 && typeof body.peer === 'string' && body.peer.length <= 255 && CIVIC_DID_RE.test(body.peer)
                ? { action: 'offer', peer: body.peer } : null;
        case 'accept':
        case 'decline':
        case 'withdraw':
        case 'verify':
            return size === 3 && typeof body.id === 'string' && UUID_RE.test(body.id)
                && typeof body.version === 'number' && Number.isSafeInteger(body.version) && body.version > 0
                ? { action: body.action, id: body.id, version: body.version } : null;
        default:
            return null;
    }
}

// P-ROOMSOCIAL-03, P-ROOMSOCIAL-06. Each signed action has a single role and a specific version.
export function nextRoomWorkState(
    state: RoomWorkState,
    action: RoomWorkAction,
    actor: RoomWorkActor,
    shared: boolean,
    current: boolean,
    fresh: boolean,
): RoomWorkState | null {
    if (actor === 'outsider' || !current) return null;
    if (action === 'accept' && actor === 'peer' && state === 'offered' && shared && fresh) return 'accepted';
    if (action === 'decline' && actor === 'peer' && state === 'offered') return 'declined';
    if (action === 'withdraw' && (state === 'offered' || state === 'accepted')) return 'withdrawn';
    if (action === 'verify' && actor === 'proposer' && state === 'accepted' && shared && fresh) return 'verified';
    return null;
}
