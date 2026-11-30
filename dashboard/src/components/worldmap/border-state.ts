/**
 * The border panel's state (D-V3-48): where a person stands at a Grid's Immigration Center, as a pure
 * step function. The inside of a Grid (its rooms, and the crew's inside model file) opens on the map
 * only while the state is `visitor` or `citizen`, and only the Grid's own word opens it: a successful
 * `POST /api/v1/immigration/admit`, or `GET /api/v1/immigration/pass/check` answering 204. Any later
 * "no" — the pass expired, pass/check refused or could not be asked, the inside file or an inside
 * route answered 401/403 — returns the person to the Center panel, never to a blank view.
 *
 * The store (lib/stores/border-store.ts) makes the requests and feeds this the answers.
 * Property P-IMMMAP-01 (verification/PROPERTIES.md; Lean: verification/lean/Verification/ImmigrationMap.lean).
 */

/** The border's refusal reasons (grid/src/immigration/border.ts `RefusalReason`). */
export const REFUSAL_REASONS = ['unknown_did', 'frozen', 'exiled', 'foreign_unconfirmed', 'not_permitted', 'lookup_failed', 'bad_proof'] as const;
export type RefusalReason = (typeof REFUSAL_REASONS)[number];

/** Why the panel is back at the Center: first visit, the pass ran out (or was refused since), or the border could not be asked. */
export type CenterNote = 'none' | 'expired' | 'error';

export type BorderState =
    | { at: 'center'; note: CenterNote }
    /** "Show your DID" pressed: waiting for the border's answer. */
    | { at: 'checking' }
    /** The border needs a Portal sign-in before it can look at the DID. */
    | { at: 'signin' }
    | { at: 'refused'; reason: RefusalReason }
    /** A live visitor pass; `expiresAt` (ms) is null when the pass was found by pass/check, not just issued. */
    | { at: 'visitor'; expiresAt: number | null }
    | { at: 'citizen' };

export const INITIAL_BORDER: BorderState = { at: 'center', note: 'none' };

export type BorderEvent =
    /** The person pressed "Show your DID". */
    | { type: 'show' }
    /** The admit answer: HTTP status and JSON body (null when the body was not JSON or the request failed). */
    | { type: 'admit'; status: number; body: unknown; now: number }
    /** The pass/check answer: 204 → 'pass', 401 → 'none', anything else (or no answer) → 'error'. */
    | { type: 'probe'; result: 'pass' | 'none' | 'error' }
    /** The clock. */
    | { type: 'tick'; now: number }
    /** The inside model file or an inside route answered 401/403 (`immigration_required`). */
    | { type: 'inside_refused' };

/** P-IMMMAP-01: the inside opens exactly in these two states. */
export const insideOpen = (s: BorderState): boolean => s.at === 'visitor' || s.at === 'citizen';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isReason = (v: unknown): v is RefusalReason => typeof v === 'string' && (REFUSAL_REASONS as readonly string[]).includes(v);

/** The admit answer as a state. Anything not exactly one of B2's answers is an error at the Center (fail-closed). */
export function admitState(status: number, body: unknown, now: number): BorderState {
    if (status === 200 && isObj(body)) {
        if (body.status === 'citizen') return { at: 'citizen' };
        const exp = body.expires_at;
        if (body.status === 'visitor' && typeof exp === 'number' && Number.isFinite(exp) && exp > now) return { at: 'visitor', expiresAt: exp };
        return { at: 'center', note: 'error' };
    }
    if (status === 401 && isObj(body) && body.error === 'portal_session_required') return { at: 'signin' };
    if (status >= 400 && isObj(body) && body.status === 'refused' && isReason(body.reason)) return { at: 'refused', reason: body.reason };
    return { at: 'center', note: 'error' };
}

/** P-IMMMAP-01: the next state. */
export function borderStep(s: BorderState, e: BorderEvent): BorderState {
    switch (e.type) {
        case 'show':
            return s.at === 'center' || s.at === 'refused' || s.at === 'signin' ? { at: 'checking' } : s;
        case 'admit':
            return s.at === 'checking' ? admitState(e.status, e.body, e.now) : s; // a stale answer changes nothing
        case 'probe':
            if (e.result === 'pass') return insideOpen(s) ? s : s.at === 'center' ? { at: 'visitor', expiresAt: null } : s;
            return insideOpen(s) ? { at: 'center', note: e.result === 'none' ? 'expired' : 'error' } : s;
        case 'tick':
            return s.at === 'visitor' && s.expiresAt !== null && e.now >= s.expiresAt ? { at: 'center', note: 'expired' } : s;
        case 'inside_refused':
            return insideOpen(s) ? { at: 'center', note: 'expired' } : s;
    }
}

/** Rooms whose inside is open to everyone: the Immigration Center itself (its info wall and search). */
export const OPEN_ROOMS: readonly string[] = ['immigration'];

/** P-IMMMAP-01: the rooms the map may open — every room the viewer lists while the inside is open, else only the open ones. */
export function roomsOpen(s: BorderState, rooms: readonly string[]): string[] {
    return insideOpen(s) ? [...rooms] : rooms.filter((r) => OPEN_ROOMS.includes(r));
}
