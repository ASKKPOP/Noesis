/**
 * Stage 0 enforcement at the Grid: the actions the reviewed policy blocks are refused here, whoever's
 * model asked for them. The Grid cannot tell a Nous's model from its other callers (one credential), so
 * a blocked action is refused to every Nous. A person keeps their own path: a human Civic-DID is issued
 * by the Grid itself (`did:civic:noesis:human:<uuid>`), so it is an identity, not a label a caller sends.
 *
 * The decision comes from the reviewed tables only (stage0-policy.ts, stage0-wire-policy.ts).
 */
import type { BrainAction } from '../../integration/types.js';
import { CIVIC_HUMAN_DID_PREFIX_RE, NOUS_EXISTENCE_DID_RE } from '../../util/id-patterns.js';
import { STAGE0_ACTION_POLICY } from './stage0-policy.js';
import { STAGE0_WIRE_POLICY, stage0WireDisposition } from './stage0-wire-policy.js';

export const STAGE0_BLOCKED = 'stage0_blocked';

/** Blocked actions with a route of their own, as "METHOD /route". Those on the shared action wire are judged per item. */
export const STAGE0_BLOCKED_ROUTES: ReadonlySet<string> = new Set(
    STAGE0_ACTION_POLICY.filter((row) => row.classification === 'blocked' && row.wireAction === null).map((row) => row.route),
);

const DENIED_VERBS: ReadonlySet<string> = new Set(
    Object.keys(STAGE0_WIRE_POLICY).filter((verb) => ['blocked', 'unclassified'].includes(stage0WireDisposition(verb))),
);

/** P-STAGE0GATE-01/02: a blocked route is refused to everyone except a person acting under their own Civic-DID. */
export function stage0RouteDenies(
    method: string,
    routePath: string,
    ctx: { did?: string | null; tier?: string; operatorDid?: string } | null | undefined,
): boolean {
    if (!STAGE0_BLOCKED_ROUTES.has(`${method} ${routePath}`)) return false;
    const person = ctx?.tier === 'civic_member'
        && CIVIC_HUMAN_DID_PREFIX_RE.test(ctx.did ?? '')
        && !NOUS_EXISTENCE_DID_RE.test(ctx.operatorDid ?? '');
    return !person;
}

/** P-STAGE0GATE-03: a wire action that is blocked, or that no review covers, is refused. Only a Nous uses the wire. */
export function stage0WireDenies(action: Pick<BrainAction, 'action_type'>): boolean {
    return !Object.hasOwn(STAGE0_WIRE_POLICY, action.action_type) || DENIED_VERBS.has(action.action_type);
}
