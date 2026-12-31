/**
 * Revision 9 Stage 0 wire inventory. stage0-gate.ts refuses the blocked verbs;
 * nothing here permits one. In particular, an internal/independent action needs a separately verified trusted dispatch path.
 */
import type { BrainAction } from '../../integration/types.js';
import { CATALOG } from './index.js';
import type { CatalogEntry } from './types.js';
import { stage0Disposition, type Stage0Disposition } from './stage0-policy.js';
import { WIRE_ROUTE } from './check.js';

export type Stage0WireDisposition = Stage0Disposition | 'internal';

type WirePolicy =
    | { readonly kind: 'catalog'; readonly tool: string }
    | { readonly kind: 'outside'; readonly tool: string; readonly reason: string }
    | { readonly kind: 'blocked' | 'internal'; readonly reason: string };

// The compiler requires every wire union member to have a reviewed decision.
const inventory = {
    speak: { kind: 'catalog', tool: 'act_speak' },
    direct_message: { kind: 'catalog', tool: 'act_direct_message' },
    move: { kind: 'catalog', tool: 'act_move' },
    set_visibility: { kind: 'catalog', tool: 'act_set_visibility' },
    join_group: { kind: 'catalog', tool: 'act_join_group' },
    leave_group: { kind: 'catalog', tool: 'act_leave_group' },
    noop: { kind: 'internal', reason: 'No effect. A trusted no-op must carry no private data.' },
    tool_used: { kind: 'internal', reason: 'Mirror a completed tool invocation by digest and reviewed tool name only.' },
    trade_request: { kind: 'blocked', reason: 'A new trade may settle money and expose memory references.' },
    telos_refined: { kind: 'internal', reason: 'Record validated hashes from a genuine local refinement, never its private text.' },
    drive_crossed: { kind: 'internal', reason: 'Typed internal drive transition only.' },
    whisper_send: { kind: 'blocked', reason: 'Encrypted outbound peer delivery still discloses the message to its recipient.' },
    propose: { kind: 'outside', tool: 'governance_propose', reason: 'Alternative wire path to the independent civic proposal workflow.' },
    vote_commit: { kind: 'outside', tool: 'governance_ballot_commit', reason: 'Keep the eligible Nous’s independent ballot commitment path.' },
    vote_reveal: { kind: 'outside', tool: 'governance_ballot_reveal', reason: 'Keep the eligible Nous’s existing sealed-ballot reveal path.' },
    iris_belief_revised: { kind: 'internal', reason: 'A genuine internal belief revision emits only validated metadata.' },
    iris_context_invoked: { kind: 'internal', reason: 'Report a genuine context invocation with a validated count.' },
    iris_contradiction_detected: { kind: 'internal', reason: 'Report a genuine contradiction by validated identifier and hash.' },
    iris_prior_seeded: { kind: 'internal', reason: 'Report a genuine prior seed by validated identifier and hash.' },
    skill_taught: { kind: 'blocked', reason: 'Teaching broadcasts information to a peer.' },
    skill_inferred: { kind: 'internal', reason: 'Record only a genuine inferred-skill digest.' },
    skill_rejected: { kind: 'internal', reason: 'Record only a genuine rejection with a closed reason enum.' },
    lore_contribute: { kind: 'blocked', reason: 'Contributing lore publishes a new shared reference.' },
    lore_cited: { kind: 'blocked', reason: 'A citation discloses a research interest.' },
    lore_request: { kind: 'blocked', reason: 'Delivers a request to another Nous through the peer queue.' },
    lore_response: { kind: 'blocked', reason: 'Delivers a response and its encoded content through the peer queue.' },
} as const satisfies Record<BrainAction['action_type'], WirePolicy>;

for (const rule of Object.values(inventory)) Object.freeze(rule);
export const STAGE0_WIRE_POLICY: Readonly<Record<BrainAction['action_type'], WirePolicy>> = Object.freeze(inventory);

function reviewedWireRule(verb: string): WirePolicy | undefined {
    if (!Object.hasOwn(STAGE0_WIRE_POLICY, verb)) return undefined;
    return STAGE0_WIRE_POLICY[verb as BrainAction['action_type']];
}

/** P-GOALWIRE-01/02: detect aliases that are absent or disagree with the reviewed action rows. */
export function stage0WirePolicyViolations(catalog: readonly CatalogEntry[] = CATALOG): string[] {
    const errors: string[] = [];
    for (const [verb, rule] of Object.entries(STAGE0_WIRE_POLICY)) {
        if (rule.kind !== 'catalog' && rule.kind !== 'outside') continue;
        const expected = catalog.filter((entry) => entry.name === rule.tool);
        if (expected.length !== 1 || stage0WireDisposition(verb, catalog) === 'unclassified') {
            errors.push(`missing or changed catalog action for wire verb: ${verb}`);
        }
    }
    for (const entry of catalog) {
        if (entry.route !== WIRE_ROUTE && entry.wire_action === undefined) continue;
        const rule = reviewedWireRule(entry.wire_action ?? '');
        if (entry.kind !== 'act' || entry.route !== WIRE_ROUTE || rule?.kind !== 'catalog' || rule.tool !== entry.name) {
            errors.push(`unexpected catalog wire alias: ${entry.name}`);
        }
    }
    return errors;
}

/** A candidate policy disposition, never transport authorization. Unknown verbs fail closed. */
export function stage0WireDisposition(verb: string, catalog: readonly CatalogEntry[] = CATALOG): Stage0WireDisposition {
    const rule = reviewedWireRule(verb);
    if (!rule) return 'unclassified';
    if (!('tool' in rule)) return rule.kind;
    const entries = catalog.filter((entry) => entry.name === rule.tool);
    const entry = entries[0];
    if (entries.length !== 1 || !entry) return 'unclassified';
    const disposition = stage0Disposition(entry);
    if (rule.kind === 'outside') return disposition === 'outside' ? 'outside' : 'unclassified';
    if (entry.route !== WIRE_ROUTE || entry.wire_action !== verb) return 'unclassified';
    return disposition;
}

export function canPlanStage0Wire(verb: string, catalog: readonly CatalogEntry[] = CATALOG): boolean {
    return stage0WireDisposition(verb, catalog) === 'allowed';
}
