/**
 * D-V3-48 Area B / Task B3 — the inside gate: nobody reaches an `inside` route without passing
 * the border (a live visitor pass) or being a citizen of this Grid.
 *
 * Runs after the policy hook has resolved the caller (tryDid). An inside route answers only for:
 *   visitor        a live pass of this Grid, not frozen or exiled here since (checked in tryDid)
 *   civic_member   a Civic-DID bearer — refused 409 when its Civic-DID is frozen
 *   human_visitor  a signed-in person who holds an in-force Civic-DID here (a citizen person)
 *   government     a verified Government session
 * and for the exempt: operator_only routes and operator-scoped prefixes keep their own gate
 * (D-V3-36), and the Grid's own system agents (sophia, hermes, themis) are part of the Grid.
 * Everyone else gets 401 {error:'immigration_required', border:'/api/v1/immigration/admit'}.
 * Outside routes never consult the border: they answer whatever the border's state.
 *
 * Mode (Ruling R-B3): `report` logs "[immigration] would refuse <method> <route>" and lets the
 * request through; `enforce` refuses. Any lookup error refuses (fail-closed): 503 in enforce.
 *
 * `gateDecision` is the rule as a pure function (P-IMM-07, verification/PROPERTIES.md).
 */
import type { DIDContext } from './types.js';
import type { RouteClass } from '../route-class.js';
import type { RouteDIDPolicy } from '../policy.js';
import type { ImmigrationMode } from '../../immigration/service.js';
import { EXISTENCE_DID_RE, SYSTEM_AGENT_DID_RE } from '../../util/id-patterns.js';
import type { PassportStanding } from '../../portal-identity/types.js';
import { PortalIdentityError } from '../../portal-identity/standing.js';

export const BORDER_PATH = '/api/v1/immigration/admit';

/** Operator-scoped surfaces: their own audited operator gate (D-V3-36), not the border. */
export const OPERATOR_SCOPED_PREFIXES = [
    '/api/v1/admin/',
    '/api/v1/operator/',
    '/api/v1/grid-manager/',
    '/api/v1/portal-manager/',
] as const;


/** What the gate knows about a caller's citizenship here, looked up only when needed. */
export type CitizenState = 'citizen' | 'frozen' | 'exiled' | 'none' | 'error';

export type GateVerdict =
    | { allow: true }
    | { allow: false; status: 401 | 403 | 409 | 503; error: 'immigration_required' | 'civic_did_frozen' | 'immigration_refused' | 'immigration_unavailable' };

export function isExempt(policy: RouteDIDPolicy, routePath: string, ctx: DIDContext | null | undefined): boolean {
    if (policy === 'operator_only') return true;
    if (OPERATOR_SCOPED_PREFIXES.some((p) => routePath.startsWith(p))) return true;
    if (ctx && (SYSTEM_AGENT_DID_RE.test(ctx.did) || (ctx.operatorDid !== undefined && SYSTEM_AGENT_DID_RE.test(ctx.operatorDid)))) return true;
    return false;
}

/** Whether the gate needs the caller's citizenship for this tier (so it is looked up lazily). */
export function needsCitizenState(ctx: DIDContext | null | undefined): boolean {
    return ctx?.tier === 'civic_member' || ctx?.tier === 'human_visitor';
}

const REFUSE_401: GateVerdict = { allow: false, status: 401, error: 'immigration_required' };

/** The rule. `citizen` is consulted only for civic_member and human_visitor. */
export function gateDecision(input: {
    readonly cls: RouteClass;
    readonly exempt: boolean;
    readonly ctx: DIDContext | null | undefined;
    readonly citizen: CitizenState;
}): GateVerdict {
    if (input.cls === 'outside' || input.exempt) return { allow: true };
    const tier = input.ctx?.tier;
    if (tier === 'visitor' || tier === 'government') return { allow: true };
    if (tier === 'civic_member' || tier === 'human_visitor') {
        if (input.citizen === 'citizen') return { allow: true };
        if (input.citizen === 'frozen') return { allow: false, status: 409, error: 'civic_did_frozen' };
        if (input.citizen === 'exiled') return { allow: false, status: 403, error: 'immigration_refused' };
        if (input.citizen === 'error') return { allow: false, status: 503, error: 'immigration_unavailable' };
        return REFUSE_401;
    }
    return REFUSE_401;
}

/**
 * The caller's citizenship in this Grid, by the same Portal standing the border uses (Area A).
 * A Civic-DID bearer is a citizen unless it is frozen (presence, as requireDid — Phase 41 — or
 * the standing) or exiled here (an exile leaves the Civic-DID active: Police v3 records it only).
 * A signed-in person is a citizen when the standing shows an in-force Civic-DID here. Order as the
 * border: frozen, then exiled, then citizen. Throws on a lookup error (the gate refuses).
 */
export async function citizenStateOf(
    ctx: DIDContext,
    deps: {
        readonly presenceService?: { isFrozen(civicDid: string): Promise<boolean> };
        readonly standing: { standing(existenceDid: string): Promise<Pick<PassportStanding, 'citizenOf' | 'frozenIn' | 'exiledFrom'>> };
        /** The existence-DID a Civic-DID was issued to (civic registry); null when unknown. */
        readonly existenceOf?: (civicDid: string) => Promise<string | null>;
        readonly gridName: string;
    },
): Promise<CitizenState> {
    const here = deps.gridName.toLowerCase();
    const judge = async (existenceDid: string, fallback: CitizenState): Promise<CitizenState> => {
        let s: Pick<PassportStanding, 'citizenOf' | 'frozenIn' | 'exiledFrom'>;
        try {
            s = await deps.standing.standing(existenceDid);
        } catch (err) {
            if (err instanceof PortalIdentityError) return fallback; // not a passport DID
            throw err;
        }
        if (s.frozenIn.some((g) => g.toLowerCase() === here)) return 'frozen';
        if (s.exiledFrom.some((e) => e.grid.toLowerCase() === here)) return 'exiled';
        if (s.citizenOf.some((g) => g.toLowerCase() === here)) return 'citizen';
        return fallback;
    };
    if (ctx.tier === 'civic_member') {
        if (deps.presenceService && (await deps.presenceService.isFrozen(ctx.did))) return 'frozen';
        const existence = ctx.operatorDid !== undefined && EXISTENCE_DID_RE.test(ctx.operatorDid)
            ? ctx.operatorDid
            : (deps.existenceOf ? await deps.existenceOf(ctx.did) : null);
        // The bearer's Civic-DID was verified by tryDid; the standing can only take it away.
        return existence ? judge(existence, 'citizen') : 'citizen';
    }
    if (ctx.tier === 'human_visitor') return judge(ctx.did, 'none');
    return 'none';
}

export interface InsideGateDeps {
    readonly mode: ImmigrationMode;
    /** Citizenship of the caller in this Grid (civic_member: by Civic-DID; human_visitor: by
     *  existence-DID). Throws → 'error'. */
    citizenState(ctx: DIDContext): Promise<CitizenState>;
    /** Report-mode log line (default console.info, deduplicated per route per minute). */
    log?(line: string): void;
}

export interface GateOutcome { readonly verdict: GateVerdict; readonly enforced: boolean }

const lastLogged = new Map<string, number>();
function defaultLog(line: string): void {
    const now = Date.now();
    if ((lastLogged.get(line) ?? 0) > now - 60_000) return;
    lastLogged.set(line, now);
    if (lastLogged.size > 5_000) lastLogged.clear();
    console.info(line);
}

/** Runs the gate for one request. In report mode a refusal is logged and not enforced. */
export async function runInsideGate(
    req: { method: string; routePath: string; policy: RouteDIDPolicy; cls: RouteClass; ctx: DIDContext | null | undefined },
    deps: InsideGateDeps,
): Promise<GateOutcome> {
    const exempt = isExempt(req.policy, req.routePath, req.ctx);
    let citizen: CitizenState = 'none';
    if (req.cls === 'inside' && !exempt && req.ctx && needsCitizenState(req.ctx)) {
        try {
            citizen = await deps.citizenState(req.ctx);
        } catch {
            citizen = 'error';
        }
    }
    const verdict = gateDecision({ cls: req.cls, exempt, ctx: req.ctx, citizen });
    if (verdict.allow) return { verdict, enforced: false };
    if (deps.mode !== 'enforce') {
        (deps.log ?? defaultLog)(`[immigration] would refuse ${req.method} ${req.routePath} (${verdict.error}, tier=${req.ctx?.tier ?? 'anonymous'})`);
        return { verdict, enforced: false };
    }
    return { verdict, enforced: true };
}
