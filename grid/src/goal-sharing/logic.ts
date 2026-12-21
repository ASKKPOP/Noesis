import { CIVIC_DID_RE } from '../util/id-patterns.js';

export const GRID_DAY_TICKS = 2_880;
const UUID_RE = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export const validId = (v: unknown): v is string => typeof v === 'string' && v.length === 36 && UUID_RE.test(v);
export const validDid = (v: unknown): v is string => typeof v === 'string' && v.length <= 255 && CIVIC_DID_RE.test(v) && v.trim() === v;
export const validVersion = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v < Number.MAX_SAFE_INTEGER;
export type VisitPair = readonly [string, string];
type MeetingAction = 'meeting_offer' | 'meeting_confirm' | 'meeting_withdraw' | 'meeting_block' | 'meeting_unblock';
export type Meeting = {
    version: number;
    id: string | null;
    offeredBy: string | null;
    visit: VisitPair | null;
    state: 'offered' | 'confirmed' | 'withdrawn';
    confirmed: number | null;
    expiry: number | null;
    blockedBy: string[];
};
export const emptyMeeting = (): Meeting => ({ version: 0, id: null, offeredBy: null, visit: null, state: 'withdrawn',
    confirmed: null, expiry: null, blockedBy: [] });
const sameVisit = (a: VisitPair | null, b: VisitPair | null) => a !== null && b !== null && a[0] === b[0] && a[1] === b[1];

/** P-GOALSHARE-01. Only the server's verified lease pair is supplied to this transition. */
export function meetingChange(row: Meeting, action: MeetingAction, actor: string, peer: string, version: number,
    now: number, bothActive: boolean, visit: VisitPair | null, id: string | null, newId: string): Meeting | null {
    if (actor === peer || version !== row.version || !validVersion(version) || !validVersion(now)) return null;
    const next = { ...row, version: row.version + 1 };
    if (action === 'meeting_block') {
        return { ...next, state: 'withdrawn', confirmed: null, expiry: null,
            blockedBy: [...new Set([...row.blockedBy, actor])].sort() };
    }
    if (action === 'meeting_unblock') return row.blockedBy.includes(actor)
        ? { ...next, blockedBy: row.blockedBy.filter(d => d !== actor) } : null;
    if (action === 'meeting_withdraw') return { ...next, state: 'withdrawn', confirmed: null, expiry: null };
    if (!bothActive || row.blockedBy.length || !visit) return null;
    if (action === 'meeting_offer') {
        if (sameVisit(row.visit, visit)) return null;
        return { ...next, id: newId, offeredBy: actor, visit, state: 'offered', confirmed: null, expiry: null };
    }
    if (row.state !== 'offered' || row.id !== id || row.offeredBy !== peer || !sameVisit(row.visit, visit)
        || now > Number.MAX_SAFE_INTEGER - GRID_DAY_TICKS) return null;
    return { ...next, state: 'confirmed', confirmed: now, expiry: now + GRID_DAY_TICKS };
}

export function encounterAllows(row: Meeting, now: number, bothActive: boolean): boolean {
    return bothActive && validVersion(now) && row.blockedBy.length === 0 && row.state === 'confirmed'
        && row.confirmed !== null && row.expiry !== null && now >= row.confirmed && now < row.expiry;
}

export function meetingProjection(row: Meeting, actor: string, now: number, bothActive: boolean) {
    return { version: row.version, id: row.id, state: row.blockedBy.length ? 'blocked'
        : row.state === 'confirmed' && !encounterAllows(row, now, bothActive) ? 'expired' : row.state,
        offered_by_you: row.offeredBy === actor, blocked_by_you: row.blockedBy.includes(actor),
        confirmed_tick: encounterAllows(row, now, bothActive) ? row.confirmed : null,
        expires_tick: encounterAllows(row, now, bothActive) ? row.expiry : null };
}

export type Member = 'invited' | 'accepted' | 'active' | 'left';
export type Brief = {
    // An opaque sharing reference, never the private goal ID or its hash.
    share_ref: string;
    goal_revision: number;
    card_version: number;
    milestone: string;
    constraints: string[];
    allowed_evidence: string[];
};
export type Workspace = { version: number; members: Record<string, Member>; brief: Brief | null; linkRevisions: Record<string, number> };
export const emptyWorkspace = (): Workspace => ({ version: 0, members: {}, brief: null, linkRevisions: {} });
export type WorkCommand =
    | { action: 'work_status' | 'work_read'; work_id: string; card_version: number; version?: number }
    | { action: 'work_invite' | 'work_activate' | 'work_remove'; work_id: string; card_version: number; version: number; peer: string }
    | { action: 'work_accept' | 'work_leave' | 'work_unlink'; work_id: string; card_version: number; version: number }
    | { action: 'work_link'; work_id: string; card_version: number; version: number; brief: Brief }
    | { action: 'work_unlink_exact'; work_id: string; card_version: number; version: number; share_ref: string; goal_revision: number };
type WorkAccess = { owner: string; cardVersion: number; open: boolean; actorActive: boolean; peerActive: boolean; blocked: boolean };

/** P-GOALSHARE-02. Actor is authenticated, and access comes from the locked current card and pair. */
export function canReadBrief(row: Workspace, caller: string, cmd: { card_version: number; version?: number }, access: WorkAccess): boolean {
    return access.actorActive && access.open && !!row.brief && cmd.card_version === access.cardVersion
        && row.brief.card_version === access.cardVersion && cmd.version === row.version
        && (caller === access.owner || (access.peerActive && !access.blocked && row.members[caller] === 'active'));
}

/** P-GOALSHARE-03. The roster is independent of builder/verification and every write is versioned. */
export function workChange(row: Workspace, caller: string, cmd: WorkCommand, access: WorkAccess): Workspace | null {
    if (!access.actorActive || cmd.version !== row.version || cmd.card_version !== access.cardVersion || !validVersion(row.version)) return null;
    const owner = caller === access.owner;
    const next = { ...row, version: row.version + 1, members: { ...row.members } };
    if (cmd.action === 'work_unlink') return owner ? { ...next, brief: null } : null;
    if (cmd.action === 'work_unlink_exact') return owner && row.brief?.share_ref === cmd.share_ref && row.brief?.goal_revision === cmd.goal_revision
        ? { ...next, brief: null } : null;
    if (cmd.action === 'work_leave') {
        if (owner || !row.members[caller] || row.members[caller] === 'left') return null;
        next.members[caller] = 'left';
        return next;
    }
    if (cmd.action === 'work_remove') {
        if (!owner || !row.members[cmd.peer] || row.members[cmd.peer] === 'left') return null;
        next.members[cmd.peer] = 'left';
        return next;
    }
    if (!access.open) return null;
    if (cmd.action === 'work_link') {
        if (!owner || cmd.brief.card_version !== access.cardVersion) return null;
        // For an existing link, a revision cannot move backwards.
        const high = row.linkRevisions[cmd.brief.share_ref] ?? 0;
        if (cmd.brief.goal_revision < high) return null;
        return { ...next, brief: cmd.brief, linkRevisions: { ...row.linkRevisions, [cmd.brief.share_ref]: cmd.brief.goal_revision } };
    }
    if (!access.peerActive || access.blocked) return null;
    if (cmd.action === 'work_accept' && !owner && row.members[caller] === 'invited') {
        next.members[caller] = 'accepted';
        return next;
    }
    if (!owner) return null;
    if (cmd.action === 'work_invite' && cmd.peer !== caller && (!row.members[cmd.peer] || row.members[cmd.peer] === 'left')) {
        next.members[cmd.peer] = 'invited';
        return next;
    }
    if (cmd.action === 'work_activate' && row.members[cmd.peer] === 'accepted') {
        next.members[cmd.peer] = 'active';
        return next;
    }
    return null;
}

const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 1000 && v.trim() === v;
const texts = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 20 && v.every(text);
function object(v: unknown): Record<string, unknown> | null {
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
}
function keys(v: Record<string, unknown>, expected: string[]): boolean {
    return Object.keys(v).length === expected.length && expected.every(k => Object.hasOwn(v, k));
}
function parseBrief(v: unknown, card_version: number): Brief | null {
    const b = object(v);
    if (!b || !keys(b, ['share_ref', 'goal_revision', 'milestone', 'constraints', 'allowed_evidence'])
        || !validId(b.share_ref) || !validVersion(b.goal_revision) || b.goal_revision === 0
        || !text(b.milestone) || !texts(b.constraints) || !texts(b.allowed_evidence)) return null;
    return { share_ref: b.share_ref, goal_revision: b.goal_revision, card_version,
        milestone: b.milestone, constraints: [...b.constraints], allowed_evidence: [...b.allowed_evidence] };
}
export type MeetingCommand = { action: 'meeting_status'; peer: string }
    | { action: Exclude<MeetingAction, 'meeting_confirm'>; peer: string; version: number }
    | { action: 'meeting_confirm'; peer: string; version: number; id: string };
export type SharingCommand = MeetingCommand | WorkCommand;

/** Strictly allowlisted projections. Additional private fields are rejected before storage. */
export function parseSharingCommand(input: unknown): SharingCommand | null {
    const b = object(input);
    if (!b) return null;
    const { action, peer, version, work_id, card_version } = b;
    if (typeof action !== 'string') return null;
    if (action.startsWith('meeting_')) {
        if (!validDid(peer)) return null;
        if (action === 'meeting_status') return keys(b, ['action','peer']) ? { action, peer } : null;
        if (!validVersion(version)) return null;
        if (action === 'meeting_confirm') return keys(b, ['action','peer','version','id']) && validId(b.id)
            ? { action, peer, version, id: b.id } : null;
        if (action === 'meeting_offer' || action === 'meeting_withdraw' || action === 'meeting_block' || action === 'meeting_unblock')
            return keys(b, ['action','peer','version']) ? { action, peer, version } : null;
        return null;
    }
    if (!validId(work_id) || !validVersion(card_version) || card_version === 0) return null;
    const base = { work_id, card_version };
    const baseKeys = ['action','work_id','card_version'];
    if (action === 'work_status') return keys(b, baseKeys) ? { action, ...base } : null;
    if (!validVersion(version)) return null;
    const revision = { ...base, version };
    baseKeys.push('version');
    switch (action) {
        case 'work_read': case 'work_accept': case 'work_leave': case 'work_unlink':
            return keys(b, baseKeys) ? { action, ...revision } : null;
        case 'work_invite': case 'work_activate': case 'work_remove':
            return keys(b, [...baseKeys, 'peer']) && validDid(peer) ? { action, ...revision, peer } : null;
        case 'work_unlink_exact':
            return keys(b,[...baseKeys,'share_ref','goal_revision']) && validId(b.share_ref) && validVersion(b.goal_revision) && b.goal_revision>0
                ? {action,...revision,share_ref:b.share_ref,goal_revision:b.goal_revision}:null;
        case 'work_link': {
            const brief = parseBrief(b.brief, card_version);
            return keys(b, [...baseKeys, 'brief']) && brief ? { action, ...revision, brief } : null;
        }
        default: return null;
    }
}
