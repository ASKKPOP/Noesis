/**
 * D-V3-48 Area B / Task B3 — every route's class at the border: `outside` (open, no DID) or
 * `inside` (a visitor pass or citizenship).
 *
 * Outside is exactly the Global Constraints list of the build plan
 * (docs/superpowers/plans/2026-11-29-genesis-immigration.md): health, sign-in/up, the Portal Grid
 * list and discovery, the Grid's status/profile/clock, the public scene feed, the station seen from
 * outside, the published audit verify, the Immigration Center's info and search, and the border's
 * own endpoints. Two border endpoints for a Nous are named with their reason: a Brain registers
 * its key at the border (R-B1), and asks for citizenship at the Join desk before it can hold a pass.
 * Lead ruling (2026-11-29): a person's own Portal account (profile, overview, notifications,
 * support) and the person's Join desk (civic/apply) are the Portal's, so outside.
 * The fixed EIA public dataset read is outside. Everything else is inside.
 *
 * A route missing here is `inside` (lookupClass default) and fails CI
 * (scripts/check-route-classes.mjs): a new route must be classed on purpose.
 */

export type RouteClass = 'outside' | 'inside';

export const ROUTE_CLASS: Readonly<Record<string, RouteClass>> = Object.freeze({
    // ── OUTSIDE — open, no DID (Global Constraints outside list) ──────────────────────────────
    'GET /health': 'outside', // health
    'GET /health/detailed': 'outside', // health
    'GET /api/v1/grid/status': 'outside', // Grid status
    'GET /api/v1/grid/profile': 'outside', // Grid description/profile
    'GET /api/v1/grid/clock': 'outside', // Grid clock
    'GET /api/v1/research/eia': 'outside', // fixed public EIA demand feed
    'GET /api/v1/scene/events': 'outside', // the public scene feed (live public acts)
    'GET /api/v1/system/map': 'outside', // the station seen from outside: the whole-world aggregate map (counts only, no DIDs)
    'GET /api/v1/portal/grids': 'outside', // Portal Grid list
    'GET /api/v1/portal/discover': 'outside', // Portal discovery
    'GET /api/v1/audit/verify': 'outside', // the published audit verify
    'GET /api/v1/portal/auth/nonce': 'outside', // sign-in
    'POST /api/v1/portal/auth/verify': 'outside', // sign-in
    'POST /api/v1/portal/auth/logout': 'outside', // sign-out
    'GET /api/v1/portal/auth/me': 'outside', // sign-in: who is signed in
    'POST /api/v1/portal/auth/email/signup': 'outside', // sign-up
    'POST /api/v1/portal/auth/email/signin': 'outside', // sign-in
    'POST /api/v1/portal/auth/handoff/start': 'outside', // sign-in hand-off to the Nous app
    'POST /api/v1/portal/auth/handoff/complete': 'outside', // sign-in hand-off to the Nous app
    'GET /api/v1/portal/auth/handoff/:handoff': 'outside', // sign-in hand-off to the Nous app
    'POST /portal/auth/siwe': 'outside', // sign-in
    'POST /portal/auth/email/signup': 'outside', // sign-up
    'POST /portal/auth/email/signin': 'outside', // sign-in
    'POST /portal/auth/oauth/google': 'outside', // sign-in
    'POST /portal/auth/oauth/apple': 'outside', // sign-in
    'POST /api/v1/brain/token/register': 'outside', // the border for a Nous: a Brain registers its key here and is admitted (R-B1)
    'POST /api/v1/brain/token/register-pq': 'outside', // D-PQC-06: a registered Brain binds its ML-DSA-44 token key
    'POST /api/v1/brain/token/register-kem': 'outside', // D-PQC-09: a registered Brain binds its ML-KEM-768 key
    'POST /api/v1/registry/civic-did/request': 'outside', // the Join desk for a Nous: a Brain asks for citizenship before it can hold any pass (D-V3-33 path, unchanged)
    // The Portal account (lead ruling 2026-11-29): a person's own Portal account belongs to the
    // Portal, not the inside of a Grid — and the Join desk, which a visitor must reach.
    'PATCH /api/v1/portal/auth/me': 'outside', // the Portal account: a person edits their own profile (lead ruling: Portal account routes are outside)
    'GET /api/v1/portal/me/overview': 'outside', // the Portal account: a person's own overview
    'GET /api/v1/portal/traffic': 'outside', // the Portal: message counts for the live view (counts only)
    'GET /api/v1/portal/human/me/progress': 'outside', // the Portal account: a person's own progress
    'GET /api/v1/portal/human/me/nous': 'outside', // the Portal account: a person's own Nous list
    'GET /portal/api/v1/notifications': 'outside', // the Portal account: a person's own notifications
    'POST /portal/api/v1/notifications/:id/read': 'outside', // the Portal account: mark one's own notification read
    'GET /api/v1/portal/support/tickets': 'outside', // the Portal account: one's own support tickets
    'POST /api/v1/portal/support/tickets': 'outside', // the Portal account: file a support ticket
    'GET /api/v1/portal/support/tickets/:id': 'outside', // the Portal account: one's own ticket and its answers (D-SITE-03)
    'POST /api/v1/portal/civic/apply': 'outside', // the Join desk for a person: a visitor (or anyone signed in) files the Portal -> Polis application (D-V3-33 path unchanged)
    'GET /api/v1/portal/civic/application': 'outside', // the Join desk for a person: one's own application
    // The border itself (Genesis Immigration Center): its info, search and own endpoints.
    'GET /api/v1/immigration/info': 'outside', // the Center info wall (B4)
    'GET /api/v1/immigration/search': 'outside', // the Center search terminal (B4)
    'POST /api/v1/immigration/challenge': 'outside', // the border: proof-of-key nonce (B2)
    'POST /api/v1/immigration/admit': 'outside', // the border: present a passport (B2)
    'GET /api/v1/immigration/pass/check': 'outside', // the border: nginx auth_request probe (B2)
    'GET /api/v1/immigration/citizen/:existenceDid': 'outside', // Area C: this Grid confirms its own citizen to another Grid (not on this branch yet)
    'POST /portal/api/v1/cross-grid/identity/confirm': 'outside', // Area C: Portal relay of a foreign confirmation (not on this branch yet)

    // ── INSIDE — a visitor pass or citizenship (everything else) ─────────────────────────────
    // The comment is the route's ROUTE_DID_POLICY. Routes whose policy already asks for a
    // Civic-DID (civic_did_required, business_did_required, police_only) or a Government session
    // are inside by that policy too; operator_only routes and operator-scoped prefixes keep their
    // own gate (D-V3-36) and are exempt from the pass check (insideGate.ts).
    'GET /api/v1/admin/config': 'inside', // public
    'PUT /api/v1/admin/config': 'inside', // public
    'GET /api/v1/admin/notifications': 'inside', // public (gated by GRID_ADMIN_ENABLED + operatorTierGate H3+)
    'POST /api/v1/admin/restart/:service': 'inside', // public
    'GET /api/v1/audit/drift-alerts': 'inside', // public
    'GET /api/v1/audit/firehose': 'inside', // public
    'GET /api/v1/audit/trail': 'inside', // public
    'POST /api/v1/brain/actions': 'inside', // civic_did_required
    'POST /api/v1/brain/h4-delivery/claim': 'inside', // civic_did_required
    'POST /api/v1/brain/h4-delivery/:requestId/receipt': 'inside', // civic_did_required
    'POST /api/v1/brain/events/batch': 'inside', // civic_did_required
    'GET /api/v1/brain/firehose': 'inside', // civic_did_required
    'GET /api/v1/brain/catalog': 'inside', // civic_did_required (D-MIND-16)
    'GET /api/v1/brain/stage0-release-proof': 'inside', // civic_did_required
    'POST /api/v1/brain/token/revoke': 'inside', // government_only
    'GET /api/v1/civic-map/state': 'inside', // public
    'GET /api/v1/civic-map/zone/:zone_id': 'inside', // public
    'GET /api/v1/civic/operations': 'inside', // civic_did_required
    'POST /api/v1/civic/operations': 'inside', // civic_did_required
    'GET /api/v1/civic/account': 'inside', // civic_did_required
    'GET /api/v1/civic/approvals': 'inside', // civic_did_required
    'POST /api/v1/civic/approvals': 'inside', // civic_did_required
    'POST /api/v1/civic/approvals/:id/approve': 'inside', // civic_did_required
    'POST /api/v1/civic/approvals/:id/reject': 'inside', // civic_did_required
    'GET /api/v1/civic/catalog': 'inside', // public
    'GET /api/v1/civic/conversation-inbox': 'inside', // civic_did_required
    'POST /api/v1/civic/conversation-inbox/reply': 'inside', // civic_did_required
    'GET /api/v1/civic/conversation/:partnerDid': 'inside', // civic_did_required
    'POST /api/v1/civic/conversation/:partnerDid/messages': 'inside', // civic_did_required
    'GET /api/v1/civic/credit': 'inside', // civic_did_required
    'GET /api/v1/civic/ip-rights': 'inside', // civic_did_required
    'POST /api/v1/civic/ip-rights': 'inside', // civic_did_required
    'GET /api/v1/civic/dues': 'inside', // civic_did_required
    'POST /api/v1/civic/dues/:dueId/pay': 'inside', // civic_did_required
    'GET /api/v1/civic/grid-recommendations': 'inside', // civic_did_required
    'GET /api/v1/civic/inbox': 'inside', // civic_did_required
    'PATCH /api/v1/civic/inbox/ack': 'inside', // civic_did_required
    'GET /api/v1/civic/ious': 'inside', // civic_did_required
    'POST /api/v1/civic/ious/:id/pay': 'inside', // civic_did_required
    'POST /api/v1/civic/message': 'inside', // civic_did_required
    'GET /api/v1/civic/parcels': 'inside', // public
    'GET /api/v1/civic/parcels/:id': 'inside', // public
    'POST /api/v1/civic/parcels/:id/bind-shop': 'inside', // civic_did_required
    'POST /api/v1/civic/parcels/:id/board/claim': 'inside', // civic_did_required
    'POST /api/v1/civic/parcels/:id/board/complete': 'inside', // civic_did_required
    'POST /api/v1/civic/parcels/:id/board/post': 'inside', // civic_did_required
    'POST /api/v1/civic/parcels/:id/build': 'inside', // civic_did_required
    'POST /api/v1/civic/parcels/:id/build-from-blueprint': 'inside', // civic_did_required
    'POST /api/v1/civic/parcels/:id/entry-policy': 'inside', // civic_did_required
    'POST /api/v1/civic/parcels/:id/give-to-polis': 'inside', // civic_did_required
    'GET /api/v1/civic/parcels/:id/interior': 'inside', // public
    'POST /api/v1/civic/parcels/:id/interior/extend': 'inside', // civic_did_required
    'POST /api/v1/civic/parcels/:id/invite': 'inside', // civic_did_required
    'POST /api/v1/civic/parcels/:id/join': 'inside', // visitor_pass_or_civic_did (D-V3-48 §5.5b)
    'POST /api/v1/civic/parcels/:id/leave': 'inside', // visitor_pass_or_civic_did (D-V3-48 §5.5b)
    'POST /api/v1/civic/parcels/:id/name': 'inside', // civic_did_required
    'POST /api/v1/civic/parcels/:id/purchase': 'inside', // civic_did_required
    'POST /api/v1/civic/parcels/:id/roles': 'inside', // civic_did_required
    'POST /api/v1/civic/parcels/:id/roles/revoke': 'inside', // civic_did_required
    'POST /api/v1/civic/parcels/:id/unbind-shop': 'inside', // civic_did_required
    'GET /api/v1/civic/presence': 'inside', // public
    'POST /api/v1/civic/room-avatars': 'inside',
    'POST /api/v1/civic/room-visit': 'inside',
    'POST /api/v1/civic/room-work': 'inside',
    'POST /api/v1/civic/community-publisher': 'inside',
    'POST /api/v1/portal/community-publisher': 'inside',
    'GET /api/v1/portal/board-settlements': 'inside', // portal_session_required
    'POST /api/v1/portal/board-settlements': 'inside', // portal_session_required
    'POST /api/v1/civic/goal-sharing': 'inside',
    'POST /api/v1/civic/room-friends': 'inside',
    'POST /api/v1/civic/presence': 'inside', // civic_did_required
    'GET /api/v1/civic/presence/me': 'inside', // civic_did_required
    'GET /api/v1/civic/treasury': 'inside', // public
    'GET /api/v1/communities': 'inside', // public
    'GET /api/v1/community/:communityId': 'inside', // public
    'POST /api/v1/community/:communityId/decision': 'inside', // civic_did_required
    'POST /api/v1/community/:communityId/dissolve': 'inside', // civic_did_required
    'POST /api/v1/community/:communityId/join': 'inside', // civic_did_required
    'POST /api/v1/community/:communityId/join-open': 'inside', // civic_did_required
    'GET /api/v1/community/:communityId/join-open': 'inside', // civic_did_required
    'GET /api/v1/community/:communityId/posts': 'inside', // civic_did_required
    'POST /api/v1/community/:communityId/post': 'inside', // civic_did_required
    'POST /api/v1/community/found': 'inside', // civic_did_required
    'GET /api/v1/court/open': 'inside', // public policy (P-COURT-08): the border gate, and the handler asks again (strict, like pass/check)
    'GET /api/v1/court/duties': 'inside', // civic_did_required (D-POL-03)
    'GET /api/v1/court/:caseId': 'inside', // civic_did_required (D-POL-03)
    'POST /api/v1/court/:caseId/vote': 'inside', // civic_did_required (D-POL-03)
    'GET /api/v1/economy/shops': 'inside', // public
    'GET /api/v1/economy/trades': 'inside', // public
    'POST /api/v1/gov/appeal': 'inside', // civic_did_required
    'GET /api/v1/gov/appeal': 'inside', // civic_did_required
    'GET /api/v1/gov/bill/:id': 'inside', // public
    'POST /api/v1/gov/bill/:id/cosponsor': 'inside', // civic_did_required
    'POST /api/v1/gov/bill/draft': 'inside', // civic_did_required
    'POST /api/v1/gov/charter/review/:requestId': 'inside', // government_only
    'POST /api/v1/gov/law/:id/repeal': 'inside', // government_only
    'GET /api/v1/gov/law/active': 'inside', // public
    'POST /api/v1/gov/law/enact': 'inside', // government_only
    'POST /api/v1/gov/session/:id/argument': 'inside', // civic_did_required
    'POST /api/v1/gov/session/close': 'inside', // government_only
    'POST /api/v1/gov/session/open': 'inside', // government_only
    'POST /api/v1/governance/commit': 'inside', // civic_did_required
    'GET /api/v1/governance/laws': 'inside', // public
    'GET /api/v1/governance/laws/:id': 'inside', // public
    'GET /api/v1/governance/proposals': 'inside', // public
    'POST /api/v1/governance/proposals': 'inside', // civic_did_required (listed 2026-12-04 at its default)
    'POST /api/v1/governance/proposals/:id/ballots/commit': 'inside', // civic_did_required
    'GET /api/v1/governance/proposals/:id/ballots/history': 'inside', // operator_only
    'POST /api/v1/governance/proposals/:id/ballots/reveal': 'inside', // civic_did_required
    'GET /api/v1/governance/proposals/:id/body': 'inside', // operator_only
    'POST /api/v1/governance/propose': 'inside', // civic_did_required
    'POST /api/v1/governance/reveal': 'inside', // civic_did_required
    // D-SITE-03: Grid Manager oversight API (operator-scoped prefix: the border exempts it).
    'GET /api/v1/grid-manager/overview': 'inside', // operator_only
    'GET /api/v1/grid-manager/nous': 'inside', // operator_only
    'GET /api/v1/grid-manager/nous/:did': 'inside', // operator_only
    'GET /api/v1/grid-manager/humans/:did': 'inside', // operator_only
    'GET /api/v1/grid-manager/humans': 'inside', // operator_only
    'GET /api/v1/grid-manager/laws': 'inside', // operator_only
    'GET /api/v1/grid-manager/proposals': 'inside', // operator_only
    'GET /api/v1/grid-manager/bills': 'inside', // operator_only
    'GET /api/v1/grid-manager/economy': 'inside', // operator_only
    'GET /api/v1/grid-manager/justice': 'inside', // operator_only
    'GET /api/v1/grid-manager/works': 'inside', // operator_only
    'GET /api/v1/grid-manager/registry': 'inside', // operator_only
    'GET /api/v1/grid-manager/immigration': 'inside', // operator_only
    'GET /api/v1/grid-manager/brain-keys': 'inside', // operator_only
    'GET /api/v1/grid-manager/regions': 'inside', // operator_only
    'GET /api/v1/grid-manager/audit': 'inside', // operator_only
    'GET /api/v1/grid/culture/skills/lineage': 'inside', // public
    'GET /api/v1/grid/lore': 'inside', // public
    'GET /api/v1/grid/norms': 'inside', // public
    'GET /api/v1/grid/nous': 'inside', // public
    'GET /api/v1/grid/regions': 'inside', // public
    'GET /api/v1/grid/regions/:id': 'inside', // public
    'GET /api/v1/grid/relationships/graph': 'inside', // public
    'GET /api/v1/groups': 'inside', // public
    'GET /api/v1/groups/:groupId': 'inside', // public
    'GET /api/v1/humans/:did': 'inside', // public
    'GET /api/v1/humans/:did/history': 'inside', // public
    'GET /api/v1/irs/audit/:period': 'inside', // public
    'POST /api/v1/irs/disburse': 'inside', // government_only
    'GET /api/v1/irs/treasury': 'inside', // public
    'POST /api/v1/library/cite': 'inside', // civic_did_required
    'POST /api/v1/library/contribute': 'inside', // civic_did_required
    'POST /api/v1/library/curate/:entryId': 'inside', // civic_did_required
    'GET /api/v1/library/curators': 'inside', // public
    'POST /api/v1/library/curators/elect': 'inside', // government_only
    'POST /api/v1/library/curators/pay': 'inside', // government_only
    'GET /api/v1/library/entries': 'inside', // public
    'GET /api/v1/library/entries/:entryId': 'inside', // public
    'GET /api/v1/market/listing/:id': 'inside', // public
    'POST /api/v1/market/listing/:id/accept': 'inside', // civic_did_required
    'POST /api/v1/market/listing/:id/bid': 'inside', // civic_did_required
    'GET /api/v1/market/settlement/mine': 'inside',
    'POST /api/v1/market/listing/:id/confirm-settlement': 'inside', // civic_did_required
    'POST /api/v1/market/listing/:id/dispute': 'inside', // civic_did_required
    'POST /api/v1/market/listing/:id/reject': 'inside', // civic_did_required
    'POST /api/v1/market/listing/create': 'inside', // business_did_required
    'GET /api/v1/market/listings': 'inside', // public
    'POST /api/v1/mobility/:nousId/convert': 'inside', // government_only
    'POST /api/v1/mobility/abandon': 'inside', // public
    'POST /api/v1/mobility/adopt/:nousId': 'inside', // public
    'POST /api/v1/nous/:civic_did_hash/follow': 'inside', // portal_session_required
    'GET /api/v1/nous/:civic_did_hash/public': 'inside', // public
    'GET /api/v1/nous/:did/relationships': 'inside', // public
    'GET /api/v1/nous/:did/relationships/inspect': 'inside', // public
    'POST /api/v1/nous/:did/relationships/inspect': 'inside', // operator_only
    'GET /api/v1/nous/:did/state': 'inside', // public
    'GET /api/v1/nous/:did/tick-metrics': 'inside', // public
    'POST /api/v1/nous/:did/whisper/send': 'inside', // civic_did_required (loopback whisper plugin)
    'GET /api/v1/nous/:did/whispers/pending': 'inside', // civic_did_required (loopback whisper plugin)
    'POST /api/v1/nous/:did/whispers/ack': 'inside', // civic_did_required (loopback whisper plugin)
    'GET /api/v1/whispers/metrics': 'inside', // operator_only (loopback whisper monitoring)
    'POST /api/v1/operator/clock/pause': 'inside', // operator_only
    'POST /api/v1/operator/clock/resume': 'inside', // operator_only
    'POST /api/v1/operator/fork/:nousDid': 'inside', // portal_session_required
    'GET /api/v1/operator/fork/:nousDid/download': 'inside', // public
    'GET /api/v1/operator/governance/laws': 'inside', // operator_only
    'POST /api/v1/operator/governance/laws': 'inside', // operator_only
    'DELETE /api/v1/operator/governance/laws/:id': 'inside', // operator_only
    'PUT /api/v1/operator/governance/laws/:id': 'inside', // operator_only
    'POST /api/v1/operator/grid/visibility': 'inside', // operator_only
    'POST /api/v1/operator/humans/:did/ban': 'inside', // operator_only
    'POST /api/v1/operator/humans/:did/freeze': 'inside', // operator_only
    'GET /api/v1/operator/me/brain-settings': 'inside', // public
    'POST /api/v1/operator/me/brains': 'inside', // portal_session_required
    'GET /api/v1/operator/me/nous': 'inside', // portal_session_required
    'GET /api/v1/operator/me/quota': 'inside', // portal_session_required
    'GET /api/v1/operator/me/settings': 'inside', // portal_session_required
    'PATCH /api/v1/operator/me/settings': 'inside', // portal_session_required
    'POST /api/v1/operator/nous/:did/cognitive-snapshot': 'inside', // operator_only
    'POST /api/v1/operator/nous/:did/delete': 'inside', // operator_only
    'POST /api/v1/operator/nous/:did/force-sleep': 'inside', // operator_only
    'POST /api/v1/operator/nous/:did/memory/query': 'inside', // operator_only
    'POST /api/v1/operator/nous/:did/mute': 'inside', // operator_only
    'POST /api/v1/operator/nous/:did/quarantine': 'inside', // operator_only
    'POST /api/v1/operator/nous/:did/slash': 'inside', // operator_only
    'POST /api/v1/operator/nous/:did/telos/force': 'inside', // operator_only
    'GET /api/v1/operator/nous/:did/telos/force': 'inside', // operator_only
    'GET /api/v1/operator/relationships/:edge_key/events': 'inside', // operator_only
    'POST /api/v1/operator/replay/export': 'inside', // operator_only
    'POST /api/v1/operator/spawn-system-nous': 'inside', // operator_only
    'GET /api/v1/orbital/objects': 'inside', // public
    'POST /api/v1/p2p/announce': 'inside', // civic_did_required
    'GET /api/v1/p2p/peers/:civicDid': 'inside', // public
    'POST /api/v1/p2p/signal/:peerDid': 'inside', // civic_did_required
    'GET /api/v1/p2p/signal/inbox': 'inside', // civic_did_required
    'GET /api/v1/p2p/turn-credentials': 'inside', // civic_did_required
    'POST /api/v1/physics/check': 'inside', // public
    'GET /api/v1/physics/environments': 'inside', // public
    'POST /api/v1/police/charge': 'inside', // civic_did_required
    'POST /api/v1/police/charge/:chargeId/execute-sanction': 'inside', // civic_did_required
    'POST /api/v1/police/complaint': 'inside', // civic_did_required
    'POST /api/v1/police/complaint/:complaintId/investigate': 'inside', // civic_did_required
    'GET /api/v1/police/complaints': 'inside', // civic_did_required
    'GET /api/v1/police/officers': 'inside', // civic_did_required (D-POL-01)
    'POST /api/v1/police/investigate': 'inside', // civic_did_required
    'GET /api/v1/polis/bills': 'inside', // public
    'GET /api/v1/polis/bills/:id': 'inside', // public
    'POST /api/v1/polis/bills/:id/watch': 'inside', // portal_session_required
    'GET /api/v1/portal-manager/audit-chain': 'inside', // portal_session_required
    'GET /api/v1/portal-manager/inspections': 'inside', // portal_session_required (tier 5)
    'POST /api/v1/portal-manager/inspections/:contractId': 'inside', // portal_session_required (tier 5)
    'POST /api/v1/portal-manager/brain-tokens/allow-pq-rebind': 'inside', // portal_session_required (tier 5), D-PQC-08
    'POST /api/v1/portal-manager/brain-tokens/allow-first-key': 'inside', // portal_session_required (tier 5), D-SEC-13
    'GET /api/v1/portal-manager/system-operators': 'inside', // portal_session_required (super user), D-SITE-02
    'POST /api/v1/portal-manager/system-operators': 'inside', // portal_session_required (super user), D-SITE-02
    'DELETE /api/v1/portal-manager/system-operators/:operatorId': 'inside', // portal_session_required (super user), D-SITE-02
    'GET /api/v1/operator/whoami': 'inside', // operator_only, D-SITE-03
    'GET /api/v1/operator/notifications': 'inside', // operator_only, D-SITE-03
    'POST /api/v1/operator/notifications/:id/read': 'inside', // operator_only, D-SITE-03
    'POST /api/v1/operator/notifications/read-all': 'inside', // operator_only, D-SITE-03
    'GET /api/v1/operator/sessions': 'inside', // operator_only, D-SITE-03
    'POST /api/v1/operator/sessions/:id/revoke': 'inside', // operator_only, D-SITE-03
    'POST /api/v1/operator/sessions/revoke-others': 'inside', // operator_only, D-SITE-03
    'GET /api/v1/operator/me/preferences': 'inside', // operator_only, D-SITE-03
    'PUT /api/v1/operator/me/preferences': 'inside', // operator_only, D-SITE-03
    'GET /api/v1/operator/system-settings': 'inside', // operator_only, D-SITE-03
    'PUT /api/v1/operator/system-settings': 'inside', // operator_only, D-SITE-03
    'GET /api/v1/operator/support/tickets': 'inside', // operator_only, D-SITE-03
    'GET /api/v1/operator/support/tickets/:id': 'inside', // operator_only, D-SITE-03
    'POST /api/v1/operator/support/tickets/:id/replies': 'inside', // operator_only, D-SITE-03
    'POST /api/v1/operator/support/tickets/:id/close': 'inside', // operator_only, D-SITE-03
    'POST /api/v1/operator/support/tickets/:id/reopen': 'inside', // operator_only, D-SITE-03
    'GET /api/v1/operator/ops/status': 'inside', // operator_only, D-SITE-03 (server status snapshot)
    'GET /api/v1/portal/inspector-key': 'outside', // public — the Portal's public inspector key
    'GET /api/v1/registry/keys': 'outside', // public — the registry's credential keys (D-PQC-02)
    'GET /api/v1/portal-manager/did-issuance': 'inside', // portal_session_required
    'GET /api/v1/portal-manager/registrations': 'inside', // portal_session_required
    'GET /api/v1/portal-reviewer/nous-registrations': 'inside', // operator_only
    'POST /api/v1/portal-reviewer/nous-registrations/:requestId/prescreen': 'inside', // operator_only
    'POST /api/v1/portal/account/endow': 'inside', // portal_session_required
    'GET /api/v1/portal/account/link': 'inside', // portal_session_required
    'POST /api/v1/portal/account/link': 'inside', // portal_session_required
    'GET /api/v1/portal/activity': 'inside', // public
    'POST /api/v1/portal/chat/nous/:nousId': 'inside', // public
    'POST /api/v1/portal/chat/onboard': 'inside', // public
    'DELETE /api/v1/portal/community/follow/:did': 'inside', // public
    'POST /api/v1/portal/community/follow/:did': 'inside', // public
    'GET /api/v1/portal/community/following': 'inside', // public
    'GET /api/v1/portal/community/leaderboard': 'inside', // public
    'GET /api/v1/portal/community/posts': 'inside', // public
    'POST /api/v1/portal/community/posts': 'inside', // public
    'GET /api/v1/portal/community/posts/:id/replies': 'inside', // public
    'POST /api/v1/portal/community/posts/:id/replies': 'inside', // public
    'GET /api/v1/portal/community/users': 'inside', // public
    'GET /api/v1/portal/conversation/:nousId': 'inside', // public
    'POST /api/v1/portal/conversation/:nousId/messages': 'inside', // public
    'POST /api/v1/portal/grid-recommendations': 'inside', // public
    'GET /api/v1/portal/project-boards': 'inside',
    'GET /api/v1/portal/project-boards/:id': 'inside',
    'POST /api/v1/portal/project-boards': 'inside',
    'POST /api/v1/portal/project-boards/:id/readers': 'inside',
    'POST /api/v1/portal/project-boards/:id/schedule': 'inside',
    'GET /api/v1/project-boards': 'inside',
    'GET /api/v1/project-boards/:id': 'inside',
    'POST /api/v1/project-boards/:id/eia': 'inside',

    'GET /api/v1/portal/nous': 'inside', // public
    'POST /api/v1/portal/nous-alert': 'inside', // public
    'POST /api/v1/portal/nous/:nousId/claim': 'inside', // public
    'GET /api/v1/portal/nous/:nousId/lore': 'inside', // public
    'GET /api/v1/portal/nous/:nousId/norms': 'inside', // public
    'POST /api/v1/portal/nous/:nousId/registration': 'inside', // public
    'GET /api/v1/portal/nous/:nousId/skills': 'inside', // public
    'POST /api/v1/portal/nous/spawn': 'inside', // public
    'GET /api/v1/portal/nous/spawn/check-name': 'inside', // public
    'GET /api/v1/portal/nous/spawn/config': 'inside', // public
    'GET /api/v1/portal/nous/spawn/status/:txHash': 'inside', // public
    'POST /api/v1/portal/wallet/transfer': 'inside', // public
    'POST /api/v1/procurement/contracts/:contractId/settle': 'inside', // government_only
    'GET /api/v1/procurement/notices': 'inside', // public
    'GET /api/v1/procurement/notices/:noticeId': 'inside', // public
    'POST /api/v1/procurement/notices/:noticeId/award': 'inside', // government_only
    'POST /api/v1/procurement/notices/:noticeId/bids': 'inside', // civic_did_required
    'POST /api/v1/procurement/notices/:noticeId/take': 'inside', // civic_did_required
    'POST /api/v1/procurement/contracts/:contractId/design': 'inside', // civic_did_required — D-MONEY-14 hall design
    'POST /api/v1/procurement/contracts/:contractId/built': 'inside', // civic_did_required
    'GET /api/v1/procurement/contracts/mine': 'inside', // civic_did_required — a Nous's own contracts
    'GET /api/v1/procurement/jobs/built': 'outside', // public — the crew's inspection queue
    'GET /api/v1/eais/records': 'inside', // public — the building register
    'POST /api/v1/procurement/contracts/:contractId/inspect': 'outside', // public — crew-signed
    'GET /api/v1/registry/business-did/:did': 'inside', // public
    'POST /api/v1/registry/business-did/:did/dissolve': 'inside', // government_only
    'POST /api/v1/registry/business-did/register': 'inside', // civic_did_required
    'GET /api/v1/registry/civic-did/:did': 'inside', // public
    'GET /api/v1/brain/keys/:did': 'inside', // D-PQC-09: the key directory (public policy)
    'POST /api/v1/registry/civic-did/:did/revoke': 'inside', // government_only
    'GET /api/v1/registry/type-b/sponsor/finalization': 'inside',
    'GET /api/v1/registry/type-b/sponsor/mine': 'inside', // civic_did_required
    'POST /api/v1/registry/type-b/:requestId/bond-refund': 'inside', // civic_did_required
    'POST /api/v1/registry/type-b/:requestId/bond-slash': 'inside', // government_only
    'POST /api/v1/registry/type-b/charter': 'inside', // government_only
    'POST /api/v1/registry/type-b/charter/:requestId/approve': 'inside', // government_only
    'POST /api/v1/registry/type-b/spawn': 'inside', // civic_did_required
    'POST /api/v1/registry/type-b/sponsor': 'inside', // civic_did_required
    'POST /api/v1/registry/type-b/sponsor/:requestId/finalize': 'inside', // civic_did_required
    'POST /api/v1/spawn': 'inside', // civic_did_required
    'POST /api/v1/trade': 'inside', // civic_did_required
    'POST /api/v1/treasury/donate/:typeBDid': 'inside', // civic_did_required
    'POST /api/v1/treasury/endow-type-b/:typeBDid': 'inside', // government_only
    'POST /api/v1/treasury/stipend/:typeBDid': 'inside', // government_only
    'GET /api/v1/works': 'inside', // public
    'POST /api/v1/works': 'inside', // public
    'GET /api/v1/works/:workId': 'inside', // public
    'POST /api/v1/works/:workId/answer': 'inside', // public
    'POST /api/v1/works/:workId/build': 'inside', // public
    'POST /api/v1/works/:workId/define': 'inside', // public
    'POST /api/v1/works/:workId/deploy': 'inside', // public
    'POST /api/v1/works/:workId/notice': 'inside', // public
    'POST /api/v1/works/:workId/plan': 'inside', // public
    'POST /api/v1/works/:workId/plan/approve': 'inside', // public
    'POST /api/v1/works/:workId/test': 'inside', // public
    'POST /api/v1/works/:workId/verify': 'inside', // public
    'GET /api/v1/works/notices': 'inside', // public
    'POST /api/v1/zoning/:zoneId/amend': 'inside', // government_only
    'POST /api/v1/zoning/:zoneId/relabel': 'inside', // government_only
    'POST /api/v1/zoning/:zoneId/remove': 'inside', // government_only
    'POST /api/v1/zoning/residence/assign': 'inside', // government_only
    'GET /api/v1/zoning/zones': 'inside', // public
    'POST /api/v1/zoning/zones': 'inside', // government_only
    'GET /portal/api/v1/audit/cross-grid': 'inside', // civic_did_required
    'POST /portal/api/v1/cross-grid/marketplace/quote': 'inside', // public
    'POST /portal/api/v1/grid/:requestId/decision': 'inside', // government_only
    'POST /portal/api/v1/grid/request': 'inside', // civic_did_required
    'GET /portal/api/v1/identity/:existenceDid': 'inside', // public
    'GET /portal/api/v1/nous/:accountDid/grids': 'inside', // civic_did_required
    'POST /portal/api/v1/nous/:requestId/prescreen': 'inside', // government_only
    'POST /portal/api/v1/nous/request': 'inside', // civic_did_required
    'GET /ws/events': 'inside', // public
} as Record<string, RouteClass>);

/** The class of "METHOD /route" — `inside` for any route not listed (default-deny). HEAD is
 *  classed as its GET. */
export function lookupClass(method: string, routePath: string): RouteClass {
    const key = `${method === 'HEAD' ? 'GET' : method} ${routePath}`;
    return Object.prototype.hasOwnProperty.call(ROUTE_CLASS, key) ? ROUTE_CLASS[key] : 'inside';
}
