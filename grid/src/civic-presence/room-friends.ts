import { CIVIC_DID_RE } from '../util/id-patterns.js';

const UUID_RE = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}(?![\s\S])/;
export const FRIEND_OFFER_MS = 15 * 60_000;

export type FriendState = 'offered' | 'friends' | 'declined' | 'withdrawn' | 'removed';
export type FriendAction = 'accept' | 'decline' | 'withdraw' | 'remove';
export type FriendRole = 'proposer' | 'recipient' | 'outsider';
export type FriendCommand =
    | { action: 'list' }
    | { action: 'offer'; peer: string }
    | { action: FriendAction; id: string; version: number };

export type Friendship = {
    id: string;
    version: number;
    lower_did: string;
    upper_did: string;
    offered_by_lower: boolean;
    state: FriendState;
    expires_at_ms: number | null;
};

export function parseFriendCommand(input: unknown): FriendCommand | null {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
    const body = input as Record<string, unknown>;
    const size = Object.keys(body).length;
    switch (body.action) {
        case 'list':
            return size === 1 ? { action: 'list' } : null;
        case 'offer':
            return size === 2 && typeof body.peer === 'string' && body.peer.length <= 255
                && body.peer.trim() === body.peer && CIVIC_DID_RE.test(body.peer)
                ? { action: 'offer', peer: body.peer } : null;
        case 'accept':
        case 'decline':
        case 'withdraw':
        case 'remove':
            return size === 3 && typeof body.id === 'string' && UUID_RE.test(body.id)
                && typeof body.version === 'number' && Number.isSafeInteger(body.version) && body.version > 0
                ? { action: body.action, id: body.id, version: body.version } : null;
        default:
            return null;
    }
}

export function friendRole(row: Friendship, caller: string): FriendRole {
    if (caller !== row.lower_did && caller !== row.upper_did) return 'outsider';
    return (caller === row.lower_did) === row.offered_by_lower ? 'proposer' : 'recipient';
}

// P-ROOMSOCIAL-01 and P-ROOMSOCIAL-02. Only addressed, current assent can form a
// friendship. Either participant can end it, including after leaving the room.
export function nextFriendState(
    state: FriendState, action: FriendAction, role: FriendRole, sameReceipts: boolean, current: boolean, fresh: boolean,
): FriendState | null {
    if (role === 'outsider' || !current) return null;
    if (action === 'remove' && state === 'friends') return 'removed';
    if (state !== 'offered' || !fresh) return null;
    if (action === 'accept' && role === 'recipient' && sameReceipts) return 'friends';
    if (action === 'decline' && role === 'recipient') return 'declined';
    if (action === 'withdraw' && role === 'proposer') return 'withdrawn';
    return null;
}

// P-ROOMSOCIAL-02. The public fields of a card are only the peer's Grid address.
// An outsider and a pending or ended relationship provide no route to a card.
export function projectFriend(row: Friendship, caller: string, grid: string, now: number) {
    const role = friendRole(row, caller);
    if (role === 'outsider') return null;
    const peer = caller === row.lower_did ? row.upper_did : row.lower_did;
    const state = row.state === 'offered' && (row.expires_at_ms ?? 0) <= now ? 'expired' : row.state;
    return {
        id: row.id,
        version: row.version,
        peer,
        direction: role === 'proposer' ? 'sent' : 'received',
        state,
        ...(state === 'friends' ? { contact: { civic_did: peer, grid } } : {}),
    };
}
