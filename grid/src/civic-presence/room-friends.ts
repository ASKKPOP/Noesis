import { CIVIC_DID_RE } from '../util/id-patterns.js';

const UUID_RE = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}(?![\s\S])/;
export const FRIEND_OFFER_MS = 15 * 60_000;

export type FriendState = 'offered' | 'friends' | 'declined' | 'withdrawn' | 'removed';
export type FriendAction = 'accept' | 'decline' | 'withdraw' | 'remove';
export type FriendRole = 'proposer' | 'recipient' | 'outsider';
export type GreetingCommand =
    | { action: 'greet'; id: string; version: number }
    | { action: 'ack_greeting'; id: string; version: number; greeting_id: string };
export type ReferenceCommand = {
    action: 'exchange_reference'; id: string; version: number; greeting_id: string;
    entry_id: 'genesis-battery-sources-2026-12-13';
};
export type FriendCommand =
    | ReferenceCommand
    | { action: 'list' }
    | { action: 'offer'; peer: string }
    | { action: FriendAction; id: string; version: number }
    | GreetingCommand;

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
    const { id, version } = body;
    const target = typeof id === 'string' && UUID_RE.test(id)
        && typeof version === 'number' && Number.isSafeInteger(version) && version > 0
        ? { id, version } : null;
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
            return size === 3 && target ? { action: body.action, ...target } : null;
        case 'exchange_reference':
            return size === 5 && target && typeof body.greeting_id === 'string' && UUID_RE.test(body.greeting_id)
                && body.entry_id === 'genesis-battery-sources-2026-12-13'
                ? { action: body.action, ...target, greeting_id: body.greeting_id, entry_id: body.entry_id } : null;
        case 'greet':
            return size === 3 && target ? { action: body.action, ...target } : null;
        case 'ack_greeting':
            return size === 4 && target && typeof body.greeting_id === 'string' && UUID_RE.test(body.greeting_id)
                ? { action: body.action, ...target, greeting_id: body.greeting_id } : null;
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

export type RoomGreeting = {
    id: string;
    visitHash: string;
    fromLower: boolean;
    acknowledged: boolean;
};

// P-ROOMSOCIAL-10. The current mutual friendship and shared visit authorize
// exactly one greeting. Only the opposite member may acknowledge the exact receipt.
export function roomGreetingDecision(
    friendship: Friendship, previous: RoomGreeting | null, caller: string,
    command: GreetingCommand, visitHash: string | null,
): 'offer' | 'acknowledge' | 'keep' | 'reject' {
    if (friendRole(friendship, caller) === 'outsider' || friendship.state !== 'friends'
        || friendship.id !== command.id || friendship.version !== command.version || !visitHash) return 'reject';
    const current = previous?.visitHash === visitHash ? previous : null;
    if (command.action === 'greet') return current ? 'keep' : 'offer';
    if (!current || current.id !== command.greeting_id || current.fromLower === (caller === friendship.lower_did)) {
        return 'reject';
    }
    return current.acknowledged ? 'keep' : 'acknowledge';
}

// P-REFSHARE-01. A server restart forgets offers. Each new visit has a fresh greeting UUID.
export function referenceOffers() {
    const offers = new Map<string, { expires: number; lower: boolean; upper: boolean }>();
    return (pair: Friendship, greeting: RoomGreeting | null, caller: string, cmd: ReferenceCommand,
        visit: string, now: number): 'waiting' | 'exchanged' | null => {
        if (pair.state !== 'friends' || pair.id !== cmd.id || pair.version !== cmd.version
            || friendRole(pair, caller) === 'outsider' || !visit || greeting?.visitHash !== visit
            || !greeting.acknowledged || greeting.id !== cmd.greeting_id) return null;
        for (const [id, value] of offers) if (value.expires <= now) offers.delete(id);
        const existing = offers.get(greeting.id);
        if (!existing && offers.size >= 1024) return null;
        const offer = existing ?? { expires: now + 300_000, lower: false, upper: false };
        if (caller === pair.lower_did) offer.lower = true;
        else offer.upper = true;
        offers.set(greeting.id, offer);
        return offer.lower && offer.upper ? 'exchanged' : 'waiting';
    };
}
