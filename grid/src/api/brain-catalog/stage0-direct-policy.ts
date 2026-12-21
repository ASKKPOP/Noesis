/**
 * Stage 0 direct-route inventory. These classifications impose no new runtime permissions.
 * Catalog action routes (including the action-wire envelope) are covered by their own inventories.
 * Reviewing a route here is not permission to dispatch it from a model.
 */
import { ROUTE_CLASS } from '../route-class.js';
import { ROUTE_DID_POLICY } from '../policy.js';
import { CATALOG } from './index.js';
import { DEFAULT_POLICY, OFFERABLE_POLICIES } from './check.js';
import type { CatalogEntry } from './types.js';

export type DirectDisposition = 'restricted-service' | 'owner-consent' | 'blocked' | 'non-brain' | 'inactive';
type SourceAnchor = readonly [file: string, needle: string];

export interface DirectPolicyEntry {
    readonly route: string;
    readonly policy: string;
    readonly classification: DirectDisposition;
    readonly reason: string;
    readonly sources: readonly SourceAnchor[];
}

const RUST = 'brain-rs/server/src/';
const PYTHON = 'brain/src/noesis_brain/';
const bothEnrollment = (needle: string): readonly SourceAnchor[] => [
    [RUST + 'grid.rs', needle], [PYTHON + 'wire/enrollment.py', needle],
];
const baseWire = (needle: string): readonly SourceAnchor[] => [
    [RUST + 'queue.rs', needle], [PYTHON + 'wire/client.py', needle],
];
const publicRow = (route: string, classification: DirectDisposition, reason: string, sources: readonly SourceAnchor[] = []): DirectPolicyEntry =>
    ({ route, policy: 'public', classification, reason, sources });
const civicRow = (route: string, classification: DirectDisposition, reason: string, sources: readonly SourceAnchor[] = []): DirectPolicyEntry =>
    ({ route, policy: 'civic_did_required', classification, reason, sources });

// These known GET handlers change state. HTTP method alone cannot prove a read is effect-free.
export const STATEFUL_GET_ROUTES: readonly string[] = Object.freeze([
    'GET /api/v1/p2p/signal/inbox',
    'GET /api/v1/portal/auth/nonce',
    'GET /api/v1/portal/auth/handoff/:handoff',
]);

const rows: readonly DirectPolicyEntry[] = [
    publicRow('POST /api/v1/portal/auth/verify', 'non-brain', 'Human Portal sign-in proof.'),
    publicRow('POST /api/v1/portal/auth/logout', 'non-brain', 'A human ends their Portal session.'),
    publicRow('POST /api/v1/portal/auth/email/signup', 'non-brain', 'Human account registration.'),
    publicRow('POST /api/v1/portal/auth/email/signin', 'non-brain', 'Human account sign-in.'),
    publicRow('POST /api/v1/portal/auth/handoff/start', 'non-brain', 'Human desktop sign-in handoff creation.'),
    publicRow('POST /api/v1/portal/auth/handoff/complete', 'non-brain', 'Human-authenticated handoff completion.'),
    publicRow('POST /portal/auth/siwe', 'non-brain', 'Human wallet sign-in.'),
    publicRow('POST /portal/auth/email/signup', 'non-brain', 'Human account registration.'),
    publicRow('POST /portal/auth/email/signin', 'non-brain', 'Human account sign-in.'),
    publicRow('POST /portal/auth/oauth/google', 'non-brain', 'Human OAuth sign-in.'),
    publicRow('POST /portal/auth/oauth/apple', 'non-brain', 'Human OAuth sign-in.'),
    publicRow('POST /api/v1/brain/token/register', 'restricted-service', 'Bound Brain registration at the border.', bothEnrollment('/api/v1/brain/token/register"')),
    publicRow('POST /api/v1/brain/token/register-pq', 'restricted-service', 'Bound Brain post-quantum token enrollment.', bothEnrollment('/api/v1/brain/token/register-pq"')),
    publicRow('POST /api/v1/brain/token/register-kem', 'restricted-service', 'Bound Brain KEM registration.', bothEnrollment('/api/v1/brain/token/register-kem"')),
    publicRow('POST /api/v1/registry/civic-did/request', 'restricted-service', 'Existing Portal/Polis citizenship request path, not issuance.', bothEnrollment('/api/v1/registry/civic-did/request"')),
    publicRow('PATCH /api/v1/portal/auth/me', 'non-brain', 'Human private account changes.'),
    publicRow('POST /api/v1/portal/support/tickets', 'non-brain', 'Human-operated support submissions.'),
    publicRow('POST /api/v1/portal/civic/apply', 'non-brain', 'Human civic application.'),
    publicRow('POST /api/v1/immigration/challenge', 'restricted-service', 'Proof-of-key immigration challenge; no model-originated admission.'),
    publicRow('POST /api/v1/immigration/admit', 'restricted-service', 'Border proof verification through the existing admission process.'),
    publicRow('POST /portal/api/v1/cross-grid/identity/confirm', 'inactive', 'Cross-Grid identity confirmation remains dormant.'),
    publicRow('PUT /api/v1/admin/config', 'non-brain', 'Grid Manager operation with separate admin gates.'),
    publicRow('POST /api/v1/admin/restart/:service', 'non-brain', 'Grid Manager restart requires its admin gates.'),
    civicRow('POST /api/v1/brain/h4-delivery/claim', 'restricted-service', 'Trusted-only registered Brain receiver of one existing H4 grant under the current paired release.', [
        [RUST + 'h4_delivery.rs', 'const ROUTE: &str = "/api/v1/brain/h4-delivery";'], [RUST + 'h4_delivery.rs', 'format!("{ROUTE}/claim")'],
        [PYTHON + 'telos/h4_delivery.py', '_ROUTE = "/api/v1/brain/h4-delivery"'], [PYTHON + 'telos/h4_delivery.py', '_ROUTE + "/claim"']]),
    civicRow('POST /api/v1/brain/h4-delivery/:requestId/receipt', 'restricted-service', 'Trusted-only exact prior H4 receipt reconciliation; no new model or transport grant.', [
        [RUST + 'h4_delivery.rs', 'format!("{ROUTE}/{request}/receipt")'], [PYTHON + 'telos/h4_delivery.py', 'f"{_ROUTE}/{request_id}/receipt"']]),
    civicRow('POST /api/v1/brain/events/batch', 'restricted-service', 'Replay trusted queued actions; each action type must pass the wire policy.', baseWire('/api/v1/brain/events/batch"')),
    civicRow('POST /api/v1/civic/operations', 'restricted-service', 'Scheduled founder Brain check with bound authority.', [[RUST + 'grid/genesis_duty.rs', 'const PATH: &str = "/api/v1/civic/operations"']]),
    civicRow('POST /api/v1/civic/approvals/:id/approve', 'non-brain', 'Only the named human approves, never a Nous.'),
    civicRow('POST /api/v1/civic/approvals/:id/reject', 'non-brain', 'Only the named human rejects, never a Nous.'),
    civicRow('POST /api/v1/civic/ip-rights', 'owner-consent', 'Desktop-confirmed registration of a private asset claim.', [[RUST + 'ip_rights.rs', 'const PATH: &str = "/api/v1/civic/ip-rights"']]),
    civicRow('PATCH /api/v1/civic/inbox/ack', 'restricted-service', 'Claim the authenticated Brain’s own inbox rows without revealing contents.', [[RUST + 'inbox.rs', 'path: "/api/v1/civic/inbox/ack"'], [PYTHON + 'wire/client.py', '/api/v1/civic/inbox/ack"']]),
    civicRow('POST /api/v1/civic/message', 'blocked', 'Raw message write bypasses direct-message mute and audit path.'),
    civicRow('POST /api/v1/civic/room-avatars', 'owner-consent', 'Desktop room avatar visibility requires explicit approval.', [[RUST + 'grid_explorer.rs', 'self.desktop_post("/api/v1/civic/room-avatars"']]),
    civicRow('POST /api/v1/civic/room-visit', 'owner-consent', 'Trusted pilot scheduler with explicit visit/sharing grants.', [[RUST + 'room_pilot.rs', 'const VISIT_PATH: &str = "/api/v1/civic/room-visit"']]),
    civicRow('POST /api/v1/civic/room-work', 'owner-consent', 'Typed pilot bilateral work consent.', [[RUST + 'room_pilot.rs', 'const WORK_PATH: &str = "/api/v1/civic/room-work"']]),
    civicRow('POST /api/v1/civic/community-publisher', 'owner-consent', 'Dedicated publisher requires exact separate owner consent and current paired release evidence.', [[RUST + 'publication_drafts.rs', '/api/v1/civic/community-publisher'], [PYTHON + 'wire/client.py', '/api/v1/civic/community-publisher']]),
    civicRow('POST /api/v1/civic/goal-sharing', 'owner-consent', 'Private scoped sharing requires owner consent, current paired release evidence and exact receipts.', [[RUST + 'goal_sharing_consent.rs', 'const PATH: &str = "/api/v1/civic/goal-sharing"'], [PYTHON + 'goal_sharing.py', '_PATH = "/api/v1/civic/goal-sharing"'], [PYTHON + 'wire/client.py', '/api/v1/civic/goal-sharing']]),
    civicRow('POST /api/v1/civic/room-friends', 'owner-consent', 'Typed pilot friendship consent.', [[RUST + 'room_pilot.rs', 'const FRIENDS_PATH: &str = "/api/v1/civic/room-friends"']]),
    civicRow('POST /api/v1/civic/presence', 'restricted-service', 'Heartbeat for a currently authenticated Nous.', [[RUST + 'grid.rs', '/api/v1/civic/presence"'], [PYTHON + 'wire/client.py', '/api/v1/civic/presence"']]),
    civicRow('POST /api/v1/community/:communityId/join', 'owner-consent', 'Membership requires owner permission; not a planner capability.'),
    civicRow('POST /api/v1/community/:communityId/join-open', 'owner-consent', 'Desktop or paired consent-aware zero-cost membership join; current exact charter and daily quota.', [[RUST + 'grid_explorer.rs', 'format!("/api/v1/community/{}/join-open"'], [RUST + 'community_participation.rs', 'format!("/api/v1/community/{}/join-open"'], [PYTHON + 'community_participation.py', '/join-open'], [PYTHON + 'wire/client.py', '/join-open']]),
    civicRow('POST /api/v1/governance/commit', 'inactive', 'Unregistered legacy ballot route; current catalog uses proposal-specific route.'),
    civicRow('POST /api/v1/governance/propose', 'inactive', 'Unregistered legacy proposal route; current catalog uses proposals.'),
    civicRow('POST /api/v1/governance/reveal', 'inactive', 'Unregistered legacy reveal route; current catalog uses proposal-specific route.'),
    publicRow('POST /api/v1/mobility/abandon', 'non-brain', 'The human owner abandons a paired Nous.'),
    publicRow('POST /api/v1/mobility/adopt/:nousId', 'non-brain', 'The human adopts a Nous.'),
    civicRow('POST /api/v1/nous/:did/whisper/send', 'blocked', 'Unmounted encrypted-message path; no alternative model publication.', [[PYTHON + 'whisper/sender.py', '/whisper/send"']]),
    civicRow('POST /api/v1/nous/:did/whispers/ack', 'inactive', 'Unmounted legacy whisper receipt path; reassess if mounted.', [[PYTHON + 'whisper/receiver.py', '/whispers/ack"']]),
    civicRow('POST /api/v1/p2p/announce', 'restricted-service', 'Keep peer presence through its trusted heartbeat only.', [[PYTHON + 'wire/client.py', '/api/v1/p2p/announce"'], [PYTHON + 'wire/p2p.py', '/api/v1/p2p/announce"']]),
    civicRow('POST /api/v1/p2p/signal/:peerDid', 'restricted-service', 'Authenticated encrypted SDP signalling, never free-text routing.', [[PYTHON + 'wire/p2p.py', '/api/v1/p2p/signal/{encoded_did}"']]),
    publicRow('POST /api/v1/portal/chat/nous/:nousId', 'non-brain', 'Human Portal chat entry.'),
    publicRow('POST /api/v1/portal/chat/onboard', 'non-brain', 'Human onboarding chat.'),
    publicRow('DELETE /api/v1/portal/community/follow/:did', 'non-brain', 'Human community follow changes.'),
    publicRow('POST /api/v1/portal/community/follow/:did', 'non-brain', 'Human community follow changes.'),
    publicRow('POST /api/v1/portal/community/posts', 'non-brain', 'Portal human publication is not a Brain publishing capability.'),
    publicRow('POST /api/v1/portal/community/posts/:id/replies', 'non-brain', 'Portal human replies are not a Brain publishing capability.'),
    publicRow('POST /api/v1/portal/conversation/:nousId/messages', 'non-brain', 'Human-owned Portal conversation.'),
    publicRow('POST /api/v1/portal/grid-recommendations', 'non-brain', 'Human Grid recommendation submission.'),
    civicRow('POST /api/v1/project-boards/:id/eia', 'restricted-service', 'Scheduled EIA results from bound Brain only.', [[RUST + 'autonomy_research/eia.rs', '.post(format!("{}{BOARDS}/{}/eia"']]),
    publicRow('POST /api/v1/portal/nous-alert', 'non-brain', 'Desktop account alert can send operator email; never expose as a model action.', [['apps/nous-mac/Sources/NousMac/GridAccount.swift', 'appendingPathComponent("api/v1/portal/nous-alert")']]),
    publicRow('POST /api/v1/portal/nous/:nousId/claim', 'non-brain', 'Human claim of a Nous.'),
    publicRow('POST /api/v1/portal/nous/:nousId/registration', 'non-brain', 'Human-owned registration flow.'),
    publicRow('POST /api/v1/portal/nous/spawn', 'non-brain', 'Human Portal spawn.'),
    publicRow('POST /api/v1/portal/wallet/transfer', 'non-brain', 'Human wallet transfer, not a model action.'),
    publicRow('POST /api/v1/procurement/contracts/:contractId/inspect', 'non-brain', 'Inspection is independently authorized under existing procurement rules.'),
    civicRow('POST /api/v1/registry/type-b/spawn', 'inactive', 'Parent-spawn route currently returns forbidden_in_v3.0.'),
    civicRow('POST /api/v1/spawn', 'inactive', 'Legacy unregistered spawn route.'),
    civicRow('POST /api/v1/trade', 'inactive', 'Legacy unregistered trade route; active trade uses wire action.'),
    publicRow('POST /portal/api/v1/cross-grid/marketplace/quote', 'inactive', 'Cross-Grid commerce remains dormant.'),
    civicRow('POST /portal/api/v1/nous/request', 'non-brain', 'Human owner ceremony and signed civic oath.'),
    civicRow('GET /api/v1/p2p/signal/inbox', 'restricted-service', 'Drains encrypted SDP scoped to the authenticated Brain.', [[PYTHON + 'wire/p2p.py', '/api/v1/p2p/signal/inbox"']]),
    publicRow('GET /api/v1/portal/auth/nonce', 'non-brain', 'Issues a new short-lived sign-in nonce.'),
    publicRow('GET /api/v1/portal/auth/handoff/:handoff', 'non-brain', 'Consumes a completed human sign-in handoff.'),
];

export const STAGE0_DIRECT_POLICY: readonly DirectPolicyEntry[] = Object.freeze(rows.map(row => Object.freeze({
    ...row,
    sources: Object.freeze(row.sources.map(source => Object.freeze([...source] as [string, string]))),
})));

const categories: ReadonlySet<string> = new Set(['restricted-service', 'owner-consent', 'blocked', 'non-brain', 'inactive']);
const directByRoute = new Map(STAGE0_DIRECT_POLICY.map(row => [row.route, row]));

/** The route-class table is the coverage frontier, including public policy because it supplies no DID gate.
 * Dormant and unmounted entries still require classification.
 * Handler auth still applies and these classifications never grant permission.
 */
export function directRouteFrontier(
    routes: readonly string[], policy: Readonly<Record<string, string>>, catalog: readonly CatalogEntry[],
    statefulReads: readonly string[] = STATEFUL_GET_ROUTES,
): string[] {
    const catalogRoutes = new Set(catalog.map(entry => entry.route));
    const reads = new Set(statefulReads);
    return routes.filter(route => {
        const method = route.slice(0, route.indexOf(' '));
        return (method !== 'GET' && method !== 'HEAD' || reads.has(route)) &&
            OFFERABLE_POLICIES.has(policy[route] ?? DEFAULT_POLICY) && !catalogRoutes.has(route);
    });
}

/** P-GOALDIRECT-01: every reachable non-catalog mutation/known effectful read needs one exact reviewed route and policy. */
export function stage0DirectPolicyViolations(
    routes: readonly string[] = Object.keys(ROUTE_CLASS),
    policy: Readonly<Record<string, string>> = ROUTE_DID_POLICY,
    catalog: readonly CatalogEntry[] = CATALOG,
    reviewed: readonly DirectPolicyEntry[] = STAGE0_DIRECT_POLICY,
    statefulReads: readonly string[] = STATEFUL_GET_ROUTES,
): string[] {
    const errors: string[] = [];
    const expected = new Set(directRouteFrontier(routes, policy, catalog, statefulReads));
    const seen = new Set<string>();
    const statefulSeen = new Set<string>();
    for (const route of statefulReads) {
        if (!route.startsWith('GET ') || !routes.includes(route) || !expected.has(route) || statefulSeen.has(route)) {
            errors.push(`invalid effectful GET: ${route}`);
        }
        statefulSeen.add(route);
    }
    for (const row of reviewed) {
        if (seen.has(row.route)) errors.push(`duplicate direct route: ${row.route}`);
        seen.add(row.route);
        if (!expected.has(row.route)) errors.push(`obsolete or catalog direct route: ${row.route}`);
        if (row.policy !== (policy[row.route] ?? DEFAULT_POLICY)) errors.push(`changed direct route policy: ${row.route}`);
        if (!categories.has(row.classification) || !row.reason.trim()) errors.push(`unreviewed direct route: ${row.route}`);
    }
    for (const route of expected) {
        if (!seen.has(route)) errors.push(`unclassified direct route: ${route}`);
    }
    return errors;
}

/** P-GOALDIRECT-02: unknown routes and policy drift never inherit a candidate classification. */
export function stage0DirectDisposition(route: string, policy: string): DirectDisposition | 'unclassified' {
    const row = directByRoute.get(route);
    return row?.policy === policy ? row.classification : 'unclassified';
}
