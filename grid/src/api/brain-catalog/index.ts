/**
 * D-MIND-16 — the Nous API catalog, assembled. See types.ts for what an entry is.
 */
import { CIVIC_DUTY_OPEN_ROUTES } from '../civic-duty-gate.js';
import { CIVIC_ENTRIES } from './entries/civic.js';
import { CITY_ENTRIES } from './entries/city.js';
import { REFUSALS } from './refusals.js';
import { stage0Disposition } from './stage0-policy.js';
import type { CatalogEntry } from './types.js';

export type { CatalogEntry, InputSchema } from './types.js';
export { NOT_FOR_NOUS } from './not-for-nous.js';
export { REFUSALS } from './refusals.js';
export { catalogViolations, pathParamsOf } from './check.js';

/** Bumped when an entry's meaning changes (not for added entries). */
export const CATALOG_VERSION = 1;

export const CATALOG: readonly CatalogEntry[] = Object.freeze([...CIVIC_ENTRIES, ...CITY_ENTRIES]);

/** P-STAGE0GATE-04: what a Nous is offered. An action that is blocked, or that no review covers, is never a tool. */
const OFFERED: readonly CatalogEntry[] = CATALOG.filter((e) =>
    e.kind !== 'act' || !['blocked', 'unclassified'].includes(stage0Disposition(e)));

/** What GET /api/v1/brain/catalog answers. Same for every Nous; whether a call is allowed is decided per call. */
export function catalogResponse(): Record<string, unknown> {
    return {
        version: CATALOG_VERSION,
        tools: OFFERED.map((e) => {
            const space = e.route.indexOf(' ');
            return {
                name: e.name,
                description: e.description,
                input_schema: e.input,
                method: e.route.slice(0, space),
                path: e.route.slice(space + 1),
                kind: e.kind,
                ...(e.wire_action ? { wire_action: e.wire_action } : {}),
                // Still allowed while the civic duty is unmet (D-MONEY-10): reads, and the acts that meet it.
                open_while_denied: e.route.startsWith('GET ') || CIVIC_DUTY_OPEN_ROUTES.has(e.route),
            };
        }),
        refusals: REFUSALS,
    };
}
