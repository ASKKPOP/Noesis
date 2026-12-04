/**
 * D-MIND-16 / P-CHATCTL-02 — the catalog holds exactly the routes the policy lets a Nous call:
 * nothing a Nous may not call (no government_only, operator_only, police_only or Portal-session
 * route), and nothing a Nous may call left out without a written reason.
 */
import type { CatalogEntry } from './types.js';

/** Policies under which a Nous's own Civic-DID token can reach a route. */
export const NOUS_POLICIES: ReadonlySet<string> = new Set(['civic_did_required', 'visitor_pass_or_civic_did', 'business_did_required']);
/** Policies a catalog entry may have: the above, and public routes. */
export const OFFERABLE_POLICIES: ReadonlySet<string> = new Set([...NOUS_POLICIES, 'public']);
/** The policy table's default for a route it does not list (policy.ts: default-deny to civic). */
export const DEFAULT_POLICY = 'civic_did_required';
export const WIRE_ROUTE = 'POST /api/v1/brain/actions';

export function pathParamsOf(route: string): string[] {
    const path = route.slice(route.indexOf(' ') + 1);
    return [...path.matchAll(/:([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1]!);
}

/**
 * Every problem with a catalog, as plain sentences; empty when it is right.
 * `routes` = every registered route (ROUTE_CLASS keys); `policy` = ROUTE_DID_POLICY.
 */
export function catalogViolations(
    routes: readonly string[],
    policy: Readonly<Record<string, string>>,
    catalog: readonly CatalogEntry[],
    notForNous: Readonly<Record<string, string>>,
): string[] {
    const errors: string[] = [];
    const known = new Set(routes);
    const policyOf = (r: string) => policy[r] ?? DEFAULT_POLICY;
    const offered = new Set<string>();
    const names = new Set<string>();
    for (const e of catalog) {
        if (!/^[a-z][a-z0-9_]{0,63}$/.test(e.name)) errors.push(`${e.name}: bad tool name`);
        if (names.has(e.name)) errors.push(`${e.name}: tool name listed twice`);
        names.add(e.name);
        if (!known.has(e.route)) { errors.push(`${e.name}: ${e.route} is not a registered route`); continue; }
        if (!OFFERABLE_POLICIES.has(policyOf(e.route))) errors.push(`${e.name}: ${e.route} is ${policyOf(e.route)}, which a Nous may not call`);
        if (e.route in notForNous) errors.push(`${e.name}: ${e.route} is also listed as not for a Nous`);
        const isGet = e.route.startsWith('GET ');
        if (isGet !== (e.kind === 'read')) errors.push(`${e.name}: kind must be ${isGet ? 'read' : 'act'} for ${e.route}`);
        if (!e.description.trim() || e.description.length > 400) errors.push(`${e.name}: description must be 1-400 characters`);
        if (e.input?.type !== 'object' || typeof e.input.properties !== 'object') errors.push(`${e.name}: input must be an object schema`);
        for (const p of pathParamsOf(e.route)) {
            if (!e.input?.properties?.[p] || !(e.input.required ?? []).includes(p)) errors.push(`${e.name}: path parameter ${p} must be a required input`);
        }
        if (e.wire_action !== undefined) {
            if (e.route !== WIRE_ROUTE) errors.push(`${e.name}: a wire_action must use ${WIRE_ROUTE}`);
        } else {
            if (e.route === WIRE_ROUTE) errors.push(`${e.name}: ${WIRE_ROUTE} needs a wire_action`);
            if (offered.has(e.route)) errors.push(`${e.name}: ${e.route} is offered twice`);
        }
        offered.add(e.route);
    }
    for (const [r, why] of Object.entries(notForNous)) {
        if (!known.has(r)) errors.push(`not for a Nous: ${r} is not a registered route`);
        if (!why.trim()) errors.push(`not for a Nous: ${r} has no reason`);
    }
    for (const r of routes) {
        if (NOUS_POLICIES.has(policyOf(r)) && !offered.has(r) && !(r in notForNous)) {
            errors.push(`${r}: a Nous may call it (${policyOf(r)}) but it is neither in the catalog nor listed as not for a Nous`);
        }
    }
    return errors;
}
