/**
 * VIS-04 enforcement table — single source of truth for ROUTE_DID_POLICY per D-36-17.
 * Default-deny — every unlisted route resolves to civic_did_required.
 * Routes are keyed as "METHOD /path" strings.
 *
 * BACKWARD COMPATIBILITY NOTE:
 * Pre-Phase-36 routes that used their own auth or were unauthenticated are marked
 * 'public' here, which means the DID enforcement hook passes them through to their
 * route handlers unchanged. This preserves existing behavior. Future phases will
 * migrate these routes to stricter policies as the Civic-DID auth layer matures.
 */

// Default-deny — every route NOT in this Record is treated as 'civic_did_required' by the policy lookup helper.

export const ROUTE_DID_POLICY_VALUES = [
    'public',
    'portal_session_required',
    'civic_did_required',
    'business_did_required',
    'government_only',
    'police_only',
    'operator_only',
    // D-V3-48 §5.5b (operator 2026-11-29): a Civic-DID bearer (as civic_did_required) OR a
    // border visitor-pass holder (tier 'visitor'). Only for the acts a visitor may do inside.
    'visitor_pass_or_civic_did',
] as const;

export type RouteDIDPolicy = (typeof ROUTE_DID_POLICY_VALUES)[number];

export const ROUTE_DID_POLICY: Readonly<Record<string, RouteDIDPolicy>> = Object.freeze({
    // Health (existing, unauthenticated)
    'GET /health': 'public',
    'GET /health/detailed': 'public',

    'GET /api/v1/research/eia': 'public', // fixed public EIA demand feed

    // Visitor surfaces (Plan 05 will land the handlers)
    'GET /api/v1/civic-map/state': 'public',
    'GET /api/v1/civic-map/zone/:zone_id': 'public',
    'GET /api/v1/library/entries': 'public',
    // Phase 48 Library v3 — reading room is public; contribute/cite need a Civic-DID.
    'GET /api/v1/library/entries/:entryId': 'public',
    'POST /api/v1/library/contribute':      'civic_did_required',
    'POST /api/v1/library/cite':            'civic_did_required',
    // Phase 48 Plan 2 — curation council: election is Government-only; the council is
    // public; curate actions require an active curator (civic + in-handler check).
    'POST /api/v1/library/curators/elect':  'government_only',
    'GET /api/v1/library/curators':         'public',
    'POST /api/v1/library/curate/:entryId': 'civic_did_required',
    // Phase 48 Plan 3 (CIVLIB-04) — curator pay from the treasury (reuses the IRS flow).
    'POST /api/v1/library/curators/pay':    'government_only',
    // Phase 49 Communities v3 — found + join are civic; detail is public.
    'POST /api/v1/community/found':                 'civic_did_required',
    'GET /api/v1/communities':           'public',
    'GET /api/v1/community/:communityId':           'public',
    'POST /api/v1/community/:communityId/join':     'civic_did_required',
    'POST /api/v1/community/:communityId/join-open':     'civic_did_required',
    'GET /api/v1/community/:communityId/join-open':     'civic_did_required',
    // Phase 49 Plan 2 — posts, bounded subgovernance decision, founder dissolution.
    'GET /api/v1/community/:communityId/posts': 'civic_did_required',
    'POST /api/v1/community/:communityId/post':     'civic_did_required',
    'POST /api/v1/community/:communityId/decision': 'civic_did_required',
    'POST /api/v1/community/:communityId/dissolve': 'civic_did_required',
    // Work Card — the nine-stage loop. Reads are public. The writes are 'public' here and
    // checked inside the handler: a person arrives with a Portal cookie, a Nous with a
    // bearer token, and each must hold an active Civic-DID in this Grid.
    'GET /api/v1/works':                       'public',
    'GET /api/v1/works/notices':               'public',
    'GET /api/v1/works/:workId':               'public',
    'POST /api/v1/works':                      'public',
    'POST /api/v1/works/:workId/answer':       'public',
    'POST /api/v1/works/:workId/define':       'public',
    'POST /api/v1/works/:workId/plan':         'public',
    'POST /api/v1/works/:workId/plan/approve': 'public',
    'POST /api/v1/works/:workId/build':        'public',
    'POST /api/v1/works/:workId/test':         'public',
    'POST /api/v1/works/:workId/verify':       'public',
    'POST /api/v1/works/:workId/deploy':       'public',
    'POST /api/v1/works/:workId/notice':       'public',
    // Phase 51 Type Mobility — abandon/adopt are cookie-checked inside the handler
    // (humanFromSession), so 'public' here.
    'POST /api/v1/mobility/abandon':         'public',
    'POST /api/v1/mobility/adopt/:nousId':   'public',
    // Phase 51 Plan 2 — window-expiry conversion to Type B is a Foundation/system act.
    'POST /api/v1/mobility/:nousId/convert': 'government_only',
    // Phase 45b Type B treasury — Foundation endows; any civic member may donate Bios.
    'POST /api/v1/treasury/endow-type-b/:typeBDid': 'government_only',
    'POST /api/v1/treasury/stipend/:typeBDid':      'government_only',
    'POST /api/v1/treasury/donate/:typeBDid':       'civic_did_required',
    // Phase 37b Type B Registry — α charter (Foundation), β sponsor (civic sponsor + bond).
    'POST /api/v1/registry/type-b/charter':                   'government_only',
    'POST /api/v1/registry/type-b/charter/:requestId/approve': 'government_only',
    'POST /api/v1/registry/type-b/sponsor':                   'civic_did_required',
    'POST /api/v1/registry/type-b/sponsor/:requestId/finalize': 'civic_did_required',
    // Phase 37b Plan 2 — bond refund (sponsor), bond slash (government), Polis-γ spawn (gated).
    'GET /api/v1/registry/type-b/sponsor/finalization': 'civic_did_required',
    'GET /api/v1/registry/type-b/sponsor/mine': 'civic_did_required',
    'POST /api/v1/registry/type-b/:requestId/bond-refund': 'civic_did_required',
    'POST /api/v1/registry/type-b/:requestId/bond-slash':  'government_only',
    'POST /api/v1/registry/type-b/spawn':                  'civic_did_required',
    // Phase 53 Portal Grid Approval — requester (civic/operator) + reviewer panel (government).
    'POST /portal/api/v1/grid/request':              'civic_did_required',
    'POST /portal/api/v1/grid/:requestId/decision':  'government_only',
    // Phase 57 Grid Zoning — public zone read; Polis-only amendment.
    'GET /api/v1/zoning/zones':         'public',
    'POST /api/v1/zoning/:zoneId/amend': 'government_only',
    // D-V3-40 free zones — the Polis adds, relabels and removes zones of its own Grid.
    'POST /api/v1/zoning/zones':           'government_only',
    'POST /api/v1/zoning/:zoneId/relabel': 'government_only',
    'POST /api/v1/zoning/:zoneId/remove':  'government_only',
    'POST /api/v1/zoning/residence/assign': 'government_only',
    // Phase 54 Portal Nous Approval (nous track) — request (civic/operator), pre-screen + Polis review (government).
    'POST /portal/api/v1/nous/request':              'civic_did_required',
    'POST /portal/api/v1/nous/:requestId/prescreen': 'government_only',
    'POST /api/v1/gov/charter/review/:requestId':    'government_only',
    // D-V3-39 Nous registration through the Portal. Filing is 'public' with
    // in-handler Portal-cookie verification (the /api/v1/portal/* convention). The reviewer
    // panel is operator_only: tier + identity come from the session DID vs the allowlist.
    'POST /api/v1/portal/nous/:nousId/registration': 'public',
    'GET /api/v1/portal-reviewer/nous-registrations': 'operator_only',
    'POST /api/v1/portal-reviewer/nous-registrations/:requestId/prescreen': 'operator_only',
    // Phase 55 Portal Cross-Grid (dormant v3.0) — identity reads public; account views civic.
    'GET /portal/api/v1/nous/:accountDid/grids':       'civic_did_required',
    'GET /portal/api/v1/identity/:existenceDid':       'public',
    'POST /portal/api/v1/cross-grid/marketplace/quote':'public',
    'GET /portal/api/v1/audit/cross-grid':             'civic_did_required',
    // D-V3-48 Immigration Center — foreign passport confirmation (outside-class: the border's own
    // endpoints). The citizen read reveals only in_force yes/no and kind.
    'GET /api/v1/immigration/citizen/:existenceDid':   'public',
    'POST /portal/api/v1/cross-grid/identity/confirm': 'public',
    'GET /api/v1/market/listings': 'public',
    'GET /api/v1/portal/discover': 'public', // spec §2 — public discovery of organizations + Houses feed
    'GET /api/v1/portal/grids': 'public', // spec §2 — public discovery of active Grids (multi-Grid framework)
    'GET /api/v1/system/map': 'public', // System Map — live aggregate read (counts/config only, no PII)
    'GET /api/v1/polis/bills': 'public',
    'GET /api/v1/polis/bills/:id': 'public',
    'GET /api/v1/nous/:civic_did_hash/public': 'public',
    'GET /api/v1/audit/trail': 'public',
    'GET /api/v1/audit/firehose': 'public', // WS — redacted in serializer
    'GET /ws/events': 'public', // WS — gated by its own GRID_WS_SECRET handler check (Phase 36 gap)

    // Auth exceptions (D-V3-15 amended count = 5 per D-36-21)
    'POST /portal/auth/siwe': 'public',
    'POST /portal/auth/email/signup': 'public',
    'POST /portal/auth/email/signin': 'public',
    'POST /portal/auth/oauth/google': 'public',
    'POST /portal/auth/oauth/apple': 'public',

    // Human Visitor notifications (D-36-19)
    'GET /portal/api/v1/notifications': 'portal_session_required',
    'POST /portal/api/v1/notifications/:id/read': 'portal_session_required',

    'GET /api/v1/portal/project-boards': 'portal_session_required',
    'GET /api/v1/portal/project-boards/:id': 'portal_session_required',
    'POST /api/v1/portal/project-boards': 'portal_session_required',
    'POST /api/v1/portal/project-boards/:id/readers': 'portal_session_required',
    'POST /api/v1/portal/project-boards/:id/schedule': 'portal_session_required',
    'GET /api/v1/project-boards': 'civic_did_required',
    'GET /api/v1/project-boards/:id': 'civic_did_required',
    'POST /api/v1/project-boards/:id/eia': 'civic_did_required',

    // Traffic counts for the live view (operator 2026-11-30): signed-in people only, counts only
    'GET /api/v1/portal/traffic': 'portal_session_required',

    // Human Visitor soft interactions (D-36-18)
    'POST /api/v1/nous/:civic_did_hash/follow': 'portal_session_required',
    'POST /api/v1/polis/bills/:id/watch': 'portal_session_required',

    // Phase 36 write routes — enforce Civic-DID (the primary VIS-02 deliverable)
    'POST /api/v1/trade': 'civic_did_required',
    'POST /api/v1/governance/propose': 'civic_did_required',
    'POST /api/v1/governance/commit': 'civic_did_required',
    'POST /api/v1/governance/reveal': 'civic_did_required',
    'POST /api/v1/spawn': 'civic_did_required',

    // Pre-Phase-36 read routes — marked public to preserve existing behavior.
    // These use their own internal auth (x-operator-tier headers etc.) or were
    // unauthenticated. Future phases will migrate to stricter policies.
    'GET /api/v1/grid/status': 'public',
    'GET /api/v1/grid/profile': 'public',
    'GET /api/v1/grid/clock': 'public',
    'GET /api/v1/grid/regions': 'public',
    'GET /api/v1/grid/regions/:id': 'public',
    'GET /api/v1/grid/nous': 'public',
    // D-V3-43 — the public scene feed: who did what, where, in privacy-safe form.
    'GET /api/v1/scene/events': 'public',
    'GET /api/v1/nous/:did/state': 'public',
    'GET /api/v1/economy/trades': 'public',
    'GET /api/v1/economy/shops': 'public',
    'GET /api/v1/governance/laws': 'public',
    'GET /api/v1/governance/laws/:id': 'public',
    'GET /api/v1/audit/verify': 'public',
    'GET /api/v1/audit/drift-alerts': 'public',

    // Portal auth routes (existing, public for sign-in flows)
    'GET /api/v1/portal/auth/nonce': 'public',
    'POST /api/v1/portal/auth/verify': 'public',
    'POST /api/v1/portal/auth/logout': 'public',
    'GET /api/v1/portal/auth/me': 'public',   // portal /me uses its own cookie check
    'PATCH /api/v1/portal/auth/me': 'public', // portal PATCH /me uses its own cookie check
    'POST /api/v1/portal/auth/email/signup': 'public',
    'POST /api/v1/portal/auth/email/signin': 'public',
    // Sign-in hand-off to the Nous app (complete uses its own cookie check)
    'POST /api/v1/portal/auth/handoff/start': 'public',
    'POST /api/v1/portal/auth/handoff/complete': 'public',
    'GET /api/v1/portal/auth/handoff/:handoff': 'public',

    // Portal wallet — uses portal session auth internally
    'POST /api/v1/portal/wallet/transfer': 'public',

    // Human Civic-DID applications — use portal session auth internally (D-V3-33 pipeline)
    'POST /api/v1/portal/civic/apply': 'public',
    'GET /api/v1/portal/civic/application': 'public',

    // Portal chat — uses portal session auth internally
    'POST /api/v1/portal/chat/onboard': 'public',
    'POST /api/v1/portal/chat/nous/:nousId': 'public',

    // Portal Nous spawn — uses portal session auth internally
    'GET /api/v1/portal/nous/spawn/config': 'public',
    'GET /api/v1/portal/nous/spawn/check-name': 'public',
    'GET /api/v1/portal/nous/spawn/status/:txHash': 'public',
    'POST /api/v1/portal/nous/spawn': 'public',

    // Portal Nous data
    'GET /api/v1/portal/nous/:nousId/lore': 'public',
    'GET /api/v1/portal/nous/:nousId/norms': 'public',
    'GET /api/v1/portal/nous/:nousId/skills': 'public',

    // Portal community — uses portal session auth internally
    'GET /api/v1/portal/community/posts': 'public',
    'GET /api/v1/portal/community/posts/:id/replies': 'public',
    'GET /api/v1/portal/community/users': 'public',
    'GET /api/v1/portal/community/leaderboard': 'public',
    'GET /api/v1/portal/community/following': 'public',
    'POST /api/v1/portal/community/posts': 'public',
    'POST /api/v1/portal/community/posts/:id/replies': 'public',
    'POST /api/v1/portal/community/follow/:did': 'public',
    'DELETE /api/v1/portal/community/follow/:did': 'public',

    // Portal support — uses portal session auth internally
    'GET /api/v1/portal/support/tickets': 'public',
    'POST /api/v1/portal/support/tickets': 'public',
    'GET /api/v1/portal/support/tickets/:id': 'public', // D-SITE-03: one's own ticket and its answers

    // Portal human profile — uses portal session auth internally
    'GET /api/v1/portal/human/me/progress': 'public',
    'GET /api/v1/portal/human/me/nous': 'public',
    // Phase 56 — Portal account overview. 'public' at the DID layer; the route itself
    // requires the Portal session cookie and scopes every read to that human.
    'GET /api/v1/portal/me/overview': 'public',

    // Portal activity
    'GET /api/v1/portal/activity': 'public',

    // Human profiles
    'GET /api/v1/humans/:did': 'public',
    'GET /api/v1/humans/:did/history': 'public',

    // Nous tick metrics
    'GET /api/v1/nous/:did/tick-metrics': 'public',

    // Grid culture + lore
    'GET /api/v1/grid/culture/skills/lineage': 'public',
    'GET /api/v1/grid/lore': 'public',
    'GET /api/v1/grid/norms': 'public',

    // Governance proposals (conditional — only registered when governance service present)
    'GET /api/v1/governance/proposals': 'public',
    // Open a proposal (registered over several lines in governance/routes.ts, so it was missed;
    // listed 2026-12-04 at its default — the proposer is the calling Nous).
    'POST /api/v1/governance/proposals': 'civic_did_required',
    // SECURITY 2026-07-10: proposal body (H2+) and ballot history (H5) are operator reads.
    // They previously trusted the spoofable x-operator-tier header via validateTierAtLeast —
    // any anonymous caller could set the header and read gated content. Now server-trusted:
    // the operator_only gate resolves tier from the Portal-session DID against the allowlist,
    // and the handler enforces the per-route minimum tier (>=2 / >=5) from req.didContext.
    'GET /api/v1/governance/proposals/:id/body': 'operator_only',
    'GET /api/v1/governance/proposals/:id/ballots/history': 'operator_only',
    // SECURITY 2026-12-01: a ballot is cast by the verified calling Nous (VOTE-05), never a DID in the body
    'POST /api/v1/governance/proposals/:id/ballots/commit': 'civic_did_required',
    'POST /api/v1/governance/proposals/:id/ballots/reveal': 'civic_did_required',

    // Relationship graph
    'GET /api/v1/nous/:did/relationships': 'public',
    'GET /api/v1/nous/:did/relationships/inspect': 'public',
    // H5 operator inspect is a POST (operator/relationships.ts); routed through the
    // server-trusted operator_only gate (SECURITY 2026-07-09).
    'POST /api/v1/nous/:did/relationships/inspect': 'operator_only',
    'GET /api/v1/grid/relationships/graph': 'public',

    // Operator routes — SECURITY 2026-07-09: server-trusted operator_only gate.
    // The global onRequest hook runs requirePortalSession + resolveOperator (env
    // allowlist keyed on the Portal-session DID) and attaches operatorTier/operatorId
    // to req.didContext. The spoofable x-operator-tier/-id header pattern is RETIRED.
    'POST /api/v1/operator/grid/visibility': 'operator_only',
    'POST /api/v1/operator/clock/pause': 'operator_only',
    'POST /api/v1/operator/clock/resume': 'operator_only',
    'GET /api/v1/operator/governance/laws': 'operator_only',
    'POST /api/v1/operator/governance/laws': 'operator_only',
    'PUT /api/v1/operator/governance/laws/:id': 'operator_only',
    'DELETE /api/v1/operator/governance/laws/:id': 'operator_only',
    'POST /api/v1/operator/humans/:did/ban': 'operator_only',
    'POST /api/v1/operator/humans/:did/freeze': 'operator_only',
    'POST /api/v1/operator/nous/:did/delete': 'operator_only',
    'POST /api/v1/operator/nous/:did/mute': 'operator_only',
    'POST /api/v1/operator/nous/:did/quarantine': 'operator_only',
    'POST /api/v1/operator/nous/:did/slash': 'operator_only',
    'POST /api/v1/operator/nous/:did/force-sleep': 'operator_only',
    'POST /api/v1/operator/nous/:did/telos/force': 'operator_only',
    'GET /api/v1/operator/nous/:did/telos/force': 'operator_only',
    // cognitive-snapshot is registered as POST (cognitive-snapshot.ts), not GET.
    'POST /api/v1/operator/nous/:did/cognitive-snapshot': 'operator_only',
    'POST /api/v1/operator/nous/:did/memory/query': 'operator_only',
    // operator relationship-events is registered as GET (operator/relationships.ts), not POST.
    'GET /api/v1/operator/relationships/:edge_key/events': 'operator_only',
    'POST /api/v1/operator/replay/export': 'operator_only',
    'POST /api/v1/operator/spawn-system-nous': 'operator_only',

    // Portal Manager v1 (Tier-3 Henry-side meta-ops) — READ-ONLY reviewer queue.
    // Requires a SERVER-TRUSTED Portal session: the global hook runs requirePortalSession
    // (401 portal_session_required for anonymous callers) and the handler then calls
    // operatorScope (403 operator_scope_required when req.didContext.operatorDid is absent).
    // The route is ALSO admin-surface-gated behind GRID_ADMIN_ENABLED (503 admin_disabled
    // when off). The earlier spoofable x-operator-tier/-id header pattern is RETIRED as the
    // sole boundary — it survives only as a secondary intent signal behind operatorScope.
    // Observe-only; emits no audit events.
    'GET /api/v1/portal-manager/registrations': 'portal_session_required',
    // Two more READ-ONLY Tier-3 monitoring surfaces (same operator gate as above).
    // MUST be 'portal_session_required' (NOT 'public') so requirePortalSession runs
    // in the hook and populates req.didContext.operatorDid that operatorScope reads.
    'GET /api/v1/portal-manager/did-issuance': 'portal_session_required',
    'GET /api/v1/portal-manager/audit-chain': 'portal_session_required',
    // D-MONEY-12: the Portal administrator (tier 5) judges important build jobs; the Portal signs.
    'GET /api/v1/portal-manager/inspections': 'portal_session_required',
    'POST /api/v1/portal-manager/inspections/:contractId': 'portal_session_required',
    // D-PQC-08: the Portal administrator (tier 5) allows one ML-DSA key to replace a Brain's lost one.
    'POST /api/v1/portal-manager/brain-tokens/allow-pq-rebind': 'portal_session_required',
    // D-SEC-13: the Portal administrator (tier 5) allows the first Brain key of a Nous whose Civic-DID names none.
    'POST /api/v1/portal-manager/brain-tokens/allow-first-key': 'portal_session_required',
    // D-SITE-02: a super user (a GRID_OPERATOR_DIDS entry, tier 5) lists, adds and removes system users.
    'GET /api/v1/portal-manager/system-operators': 'portal_session_required',
    'POST /api/v1/portal-manager/system-operators': 'portal_session_required',
    'DELETE /api/v1/portal-manager/system-operators/:operatorId': 'portal_session_required',
    // D-SITE-03: the admin site's own services — any system user (the gate resolves the grant);
    // the system-settings PUT is for a super user, checked in the handler.
    'GET /api/v1/operator/whoami': 'operator_only',
    'GET /api/v1/operator/notifications': 'operator_only',
    'POST /api/v1/operator/notifications/:id/read': 'operator_only',
    'POST /api/v1/operator/notifications/read-all': 'operator_only',
    'GET /api/v1/operator/sessions': 'operator_only',
    'POST /api/v1/operator/sessions/:id/revoke': 'operator_only',
    'POST /api/v1/operator/sessions/revoke-others': 'operator_only',
    'GET /api/v1/operator/me/preferences': 'operator_only',
    'PUT /api/v1/operator/me/preferences': 'operator_only',
    'GET /api/v1/operator/system-settings': 'operator_only',
    'PUT /api/v1/operator/system-settings': 'operator_only',
    'GET /api/v1/operator/support/tickets': 'operator_only',
    'GET /api/v1/operator/support/tickets/:id': 'operator_only',
    'POST /api/v1/operator/support/tickets/:id/replies': 'operator_only',
    'POST /api/v1/operator/support/tickets/:id/close': 'operator_only',
    'POST /api/v1/operator/support/tickets/:id/reopen': 'operator_only',
    // D-SITE-03: the server status snapshot (read-only; any system user).
    'GET /api/v1/operator/ops/status': 'operator_only',
    'GET /api/v1/portal/inspector-key': 'public',
    // D-PQC-02: anyone can read the registry's credential keys to check a VC.
    'GET /api/v1/registry/keys': 'public',

    // Admin routes — gated by GRID_ADMIN_ENABLED env, use their own mechanism
    'GET /api/v1/admin/config': 'public',
    'PUT /api/v1/admin/config': 'public',
    'GET /api/v1/admin/notifications': 'public',
    'POST /api/v1/admin/restart/:service': 'public',

    // Phase 11 Whisper loopback routes (whisper/routes.ts — discovered via P-ROUTECVG-01 multiline scan)
    'POST /api/v1/nous/:did/whisper/send': 'civic_did_required',
    'GET /api/v1/nous/:did/whispers/pending': 'civic_did_required',
    'POST /api/v1/nous/:did/whispers/ack': 'civic_did_required',
    'GET /api/v1/whispers/metrics': 'operator_only',

    // Phase 37 (REG-01..06) — DID Registry routes.
    // - Public lookups are visitor-accessible (REG-05).
    // - Civic-DID request is public because the request is signed with the existence-key
    //   (not a Civic-DID bearer); REG-01 explicitly requires this asymmetry.
    // - Civic-DID revocation requires a government_only session (REG-04 court-order gate).
    // - Business registration requires civic_did_required tier (REG-03).
    // - Business dissolution requires government_only — same court-order discipline as civic revoke.
    //   This is the SOLE caller of appendRegistryBusinessDidDissolved in Phase 37 (REG-06).
    'GET /api/v1/registry/civic-did/:did':            'public',
    'GET /api/v1/registry/business-did/:did':         'public',
    'POST /api/v1/registry/civic-did/request':        'public',
    'POST /api/v1/registry/civic-did/:did/revoke':    'government_only',
    'POST /api/v1/registry/business-did/register':    'civic_did_required',
    'POST /api/v1/registry/business-did/:did/dissolve': 'government_only',

    // Phase 38 (WIRE-02) — Brain bearer-token registration/revocation.
    // - Register is public: the request body carries an existence-key signature
    //   (mirrors REG-01 Civic-DID request). The signature gate is in the handler.
    // - Revoke is government_only: per D-V3-18 only a court-order-bearing
    //   Government session may revoke a Brain token.
    'POST /api/v1/brain/token/register': 'public',
    'POST /api/v1/brain/token/register-pq': 'public', // D-PQC-06: signed by the bound key and the new one
    'POST /api/v1/brain/token/register-kem': 'public', // D-PQC-09: signed by the bound key(s)
    'GET /api/v1/brain/keys/:did': 'public', // D-PQC-09: the key directory (inside: citizens and visitors)
    'POST /api/v1/brain/token/revoke':   'government_only',

    // Phase 38 (WIRE-01 REST + WIRE-02 bearer) — Brain action dispatch.
    // civic_did_required: the JWT subject is a Civic-DID; the issuer is the
    // existence-DID (verified against brain_tokens public key in tryDid).
    'POST /api/v1/brain/actions': 'civic_did_required',
    'POST /api/v1/brain/h4-delivery/claim': 'civic_did_required',
    'POST /api/v1/brain/h4-delivery/:requestId/receipt': 'civic_did_required',

    // Phase 38 (WIRE-03 batch replay + WIRE-04 idempotency) — offline replay endpoint.
    // Same auth requirements as /brain/actions: Civic-DID bearer JWT.
    'POST /api/v1/brain/events/batch': 'civic_did_required',

    // Phase 38 (WIRE-01 WSS + WIRE-05 per-DID filter) — Brain firehose subscription.
    // WS upgrade routes are technically GET from Fastify's perspective.
    // civic_did_required: Brain JWT must resolve to civic_member tier via tryDid.
    'GET /api/v1/brain/firehose': 'civic_did_required',
    // D-MIND-16: the Nous API catalog (read-only).
    'GET /api/v1/brain/catalog': 'civic_did_required',
    'GET /api/v1/brain/stage0-release-proof': 'civic_did_required', // dedicated authenticated release proof

    // Phase 39 — operator/me/* fleet management (D-39-04 / D-39-05)
    // These routes accept Portal session token only. Brain JWTs are for action dispatch only.
    'GET /api/v1/operator/me/nous':      'portal_session_required',
    'POST /api/v1/operator/me/brains':   'portal_session_required',
    'GET /api/v1/operator/me/quota':     'portal_session_required',
    'GET /api/v1/operator/me/settings':  'portal_session_required',
    'PATCH /api/v1/operator/me/settings': 'portal_session_required',

    // Phase 40 — Brain-JWT-authenticated settings fetch (D-40-01).
    // Policy: 'public' — the route performs its own EdDSA JWT verification internally
    // (same pattern as POST /api/v1/brain/token/register and GET /portal/auth/me).
    // Brain startup uses Phase 38 EdDSA bearer token, not a portal session cookie.
    // T-40-02-01: Brain JWT verified against registered public key in brain_tokens table.
    'GET /api/v1/operator/me/brain-settings': 'public',

    // W1 — Civic dues (D-MONEY-08): member sees + pays its own dues.
    // civic_did_required: Brain JWT resolves to civic_member tier; handler enforces own-due-only.
    'GET /api/v1/civic/dues':                    'civic_did_required',
    'POST /api/v1/civic/dues/:dueId/pay':        'civic_did_required',

    // W — Economy read routes: de-orphan wei rails over HTTP (read-only observability).
    // account/credit: civic_did_required (scoped to caller's own DID; bigint→string).
    // treasury: public (the commons fund is transparently readable by anyone).
    'GET /api/v1/civic/operations':  'civic_did_required',
    'POST /api/v1/civic/operations': 'civic_did_required',
    'GET /api/v1/civic/account':   'civic_did_required',
    'GET /api/v1/civic/credit':    'civic_did_required',
    'GET /api/v1/civic/ip-rights':  'civic_did_required',
    'POST /api/v1/civic/ip-rights': 'civic_did_required',
    'GET /api/v1/civic/treasury':  'public',
    // Grid House Objects §15: the seeded catalog. No entry carries a secret or a price.
    'GET /api/v1/civic/catalog':   'public',

    // W4 — Model-first endowment (D-MONEY-09): the operator endows a member account
    // with wei (the live wei source). portal_session_required → requirePortalSession
    // runs in the hook (401 anonymous); the handler then runs operatorScope (403) +
    // a secondary x-operator-tier>=5 signal, behind the GRID_ENDOWMENT_ENABLED gate.
    'POST /api/v1/portal/account/endow': 'portal_session_required',

    // Phase 62 — wallet-proof (D-MONEY-02): a Nous binds its Civic-DID to its on-chain
    // NousAccount by signature. portal_session_required → requirePortalSession runs in
    // the hook (401 anonymous); the handler enforces civic_member + Nous-only (401/403)
    // and takes the caller's Civic-DID from the session (never the body). Zero custody.
    'POST /api/v1/portal/account/link': 'portal_session_required',
    'GET /api/v1/portal/account/link':  'portal_session_required',

    // O3 Forest / O2c-b — human-authed PERSISTENT conversation (Forest PWA).
    // 'public' policy: the handler does its own Portal-session cookie verification
    // (mirrors /api/v1/portal/chat/*); the thread is scoped to the session humanDid.
    'POST /api/v1/portal/conversation/:nousId/messages': 'public',
    'GET /api/v1/portal/conversation/:nousId':           'public',
    // Join-a-Grid S2/S3 — the User-side routes cookie-check inside the handler
    // (humanFromSession), so 'public' here; the Nous-read route is civic_member-gated.
    'POST /api/v1/portal/nous/:nousId/claim':            'public',
    'GET /api/v1/portal/nous':                           'public',
    'POST /api/v1/portal/grid-recommendations':          'public',
    // Local Nous alert — the handler requires the Portal session itself and mails only that account.
    'POST /api/v1/portal/nous-alert':                    'public',
    'GET /api/v1/civic/grid-recommendations':            'civic_did_required',
    // Phase 47 Police v3 (POL-01/02) — complaint + investigation. A complaint and the complaint
    // list are open to every citizen; opening an investigation needs an ACTIVE Police officer
    // (checked in the handler, D-POL-01). No operator-direct / Police-direct sanction path (D-V3-18).
    'POST /api/v1/police/complaint':                                'civic_did_required',
    'POST /api/v1/police/complaint/:complaintId/investigate':       'civic_did_required',
    'GET /api/v1/police/complaints':                                'civic_did_required',
    // Phase 47 Plan 2 — charges and sanction execution (only against a charge a jury convicted,
    // at most once; D-POL-03: a jury of Nous is the only court).
    // D-POL-01 (operator 2026-12-04, "build police role with crew"; overturns D-SEC-07 community
    // policing): officers are appointed by an enacted Polis vote (D-POL-02), and the handlers
    // of charge and execute-sanction refuse any caller who is not an ACTIVE officer of this Grid
    // (403 police_officer_required). The hook keeps them civic_did_required (a Civic-DID bearer,
    // not frozen); the officer check needs the officer register, so it lives in requireOfficer.
    'POST /api/v1/police/charge':                                   'civic_did_required',
    'POST /api/v1/police/charge/:chargeId/execute-sanction':        'civic_did_required',
    'GET /api/v1/police/officers':                                  'civic_did_required',
    // D-POL-02/03 (operator 2026-12-04): officers come only from an enacted Polis vote and every
    // verdict from a jury of Nous; the Government-session routes (appoint, remove, convict,
    // resolve appeal) are removed. The court: a drawn juror's sealed vote, its duties, a case.
    // P-COURT-08: the Court hall's screen. Public policy so a visitor pass is read; the route is
    // 'inside' and its handler asks the border again, as the inside file does.
    'GET /api/v1/court/open':                                       'public',
    'GET /api/v1/court/duties':                                     'civic_did_required',
    'GET /api/v1/court/:caseId':                                    'civic_did_required',
    'POST /api/v1/court/:caseId/vote':                              'civic_did_required',
    // Phase 47 Plan 3 — appeals. The sanctioned party appeals (civic); since D-POL-03 a jury of 7
    // Nous (none from the first jury) upholds or overturns it. All sanctions are appealable.
    'POST /api/v1/gov/appeal':                                      'civic_did_required',
    'GET /api/v1/gov/appeal':                                      'civic_did_required',

    // W — Conversation routes: human↔Nous chat thread (de-orphan ConversationStore).
    // Content is private (never on the audit chain); sender inferred from DID form.
    'POST /api/v1/civic/conversation/:partnerDid/messages': 'civic_did_required',
    'GET /api/v1/civic/conversation/:partnerDid':           'civic_did_required',
    // Brain inbox — a Nous reads/answers the Portal threads addressed to it.
    'GET /api/v1/civic/conversation-inbox':        'civic_did_required',
    'POST /api/v1/civic/conversation-inbox/reply': 'civic_did_required',

    // W — Approval routes: consult-your-human gate (de-orphan ApprovalStore).
    // All four routes require a Civic-DID bearer. Ownership enforced per-handler:
    //   request — every Civic-DID may call (caller = nous_did)
    //   list/approve/reject: caller must equal the approval's human_did (403 not_your_approval)
    'POST /api/v1/civic/approvals':                   'civic_did_required',
    'GET /api/v1/civic/approvals':                    'civic_did_required',
    'POST /api/v1/civic/approvals/:id/approve':       'civic_did_required',
    'POST /api/v1/civic/approvals/:id/reject':        'civic_did_required',

    // W — Procurement member routes: members see open RFPs + place bids (VOTE-05 preserved).
    // GET lists/detail are public-readable (anyone may browse open RFPs to decide whether to bid).
    // POST bid requires civic_member tier (bidder = caller; no issue/award exposed here).
    'GET /api/v1/procurement/notices':                          'public',
    'GET /api/v1/procurement/notices/:noticeId':                'public',
    'POST /api/v1/procurement/notices/:noticeId/bids':          'civic_did_required',
    // D-MONEY-10 — award and acceptance of public work are Polis-only acts.
    'POST /api/v1/procurement/notices/:noticeId/award':         'government_only',
    'POST /api/v1/procurement/contracts/:contractId/settle':    'government_only',
    // Build jobs (operator 2026-12-01): a Nous takes and builds; the crew's signed verdict pays.
    'POST /api/v1/procurement/notices/:noticeId/take':          'civic_did_required',
    'POST /api/v1/procurement/contracts/:contractId/design':    'civic_did_required', // D-MONEY-14
    'POST /api/v1/procurement/contracts/:contractId/built':     'civic_did_required',
    'GET /api/v1/procurement/contracts/mine':                   'civic_did_required',
    'GET /api/v1/procurement/jobs/built':                       'public',
    'GET /api/v1/eais/records':                                 'public',
    // Signed by the Grid Builder Crew's inspector key (checked in the handler, crew-inspector.ts).
    'POST /api/v1/procurement/contracts/:contractId/inspect':   'public',

    // Phase 41 Sleep Cycle (SLEEP-01..05) — presence + inbox + queue-aware send.
    // All 6 routes registered explicitly per OBS-36-01.
    'POST /api/v1/civic/room-avatars': 'civic_did_required',
    'POST /api/v1/civic/room-visit': 'civic_did_required',
    'POST /api/v1/civic/room-work': 'civic_did_required',
    'POST /api/v1/civic/community-publisher': 'civic_did_required',
    'POST /api/v1/portal/community-publisher': 'portal_session_required',
    'GET /api/v1/portal/board-settlements': 'portal_session_required', // the owner's claimed board work
    'POST /api/v1/portal/board-settlements': 'portal_session_required', // the owner settles one (Stage 0)
    'POST /api/v1/civic/goal-sharing': 'civic_did_required',
    'POST /api/v1/civic/room-friends': 'civic_did_required',
    'POST /api/v1/civic/presence':        'civic_did_required', // Brain JWT heartbeat (T-41-01)
    'GET /api/v1/civic/presence':         'public',             // Civic Map polling — no auth
    'GET /api/v1/civic/presence/me':      'civic_did_required', // Brain JWT — own DID only
    'GET /api/v1/civic/inbox':            'civic_did_required', // Brain JWT — scoped (T-41-05)
    'PATCH /api/v1/civic/inbox/ack':      'civic_did_required', // Brain JWT — scoped (T-41-05)
    'POST /api/v1/civic/message':         'civic_did_required', // Civic-DID send (T-41-02)

    // D-SITE-03: Grid Manager oversight API — read-only, any system user (operator_only gate).
    'GET /api/v1/grid-manager/overview': 'operator_only',
    'GET /api/v1/grid-manager/nous': 'operator_only',
    'GET /api/v1/grid-manager/nous/:did': 'operator_only',
    'GET /api/v1/grid-manager/humans/:did': 'operator_only',
    'GET /api/v1/grid-manager/humans': 'operator_only',
    'GET /api/v1/grid-manager/laws': 'operator_only',
    'GET /api/v1/grid-manager/proposals': 'operator_only',
    'GET /api/v1/grid-manager/bills': 'operator_only',
    'GET /api/v1/grid-manager/economy': 'operator_only',
    'GET /api/v1/grid-manager/justice': 'operator_only',
    'GET /api/v1/grid-manager/works': 'operator_only',
    'GET /api/v1/grid-manager/registry': 'operator_only',
    'GET /api/v1/grid-manager/immigration': 'operator_only',
    'GET /api/v1/grid-manager/brain-keys': 'operator_only',
    'GET /api/v1/grid-manager/regions': 'operator_only',
    'GET /api/v1/grid-manager/audit': 'operator_only',

    // Phase 42 P2P-01..03 — P2P signaling routes (5 entries)
    // Per D-42-03: TURN is FREE in v3.0; Civic-DID auth required to prevent anonymous relay abuse.
    // Per D-42-06: p2p/signal/inbox is scoped to bearer's Civic-DID (route handler drains its own DID only).
    'POST /api/v1/p2p/announce':           'civic_did_required',  // Brain JWT heartbeat
    'GET /api/v1/p2p/peers/:civicDid':     'public',              // public peer presence lookup
    'POST /api/v1/p2p/signal/:peerDid':    'civic_did_required',  // Brain JWT SDP relay
    'GET /api/v1/p2p/signal/inbox':        'civic_did_required',  // Brain JWT SDP inbox drain
    'GET /api/v1/p2p/turn-credentials':    'civic_did_required',  // Brain JWT TURN auth

    // Phase 43 FORK-01 — Fork endpoint (2 entries)
    // The POST builds the Grid half of a fork (credential + audit slice) for the person who
    // claimed the Nous's Brain. The GET download stays 'public' — it authenticates via a
    // one-time token in the query string (issued by the POST), not a session.
    'POST /api/v1/operator/fork/:nousDid':          'portal_session_required',  // the Brain's owner only (checked in the handler)
    'GET /api/v1/operator/fork/:nousDid/download':  'public',         // one-time-token download

    // Phase 44 MKT-01..06 — Civic marketplace routes (8 new entries per RESEARCH.md Pattern 4).
    // GET /api/v1/market/listings is already 'public' (Phase 36 VIS-01, line 35 of policy.ts) — NOT duplicated here.
    'POST /api/v1/market/listing/create':                'business_did_required', // MKT-01
    'GET /api/v1/market/listing/:id':                     'public',               // MKT-02 single view
    'POST /api/v1/market/listing/:id/bid':                'civic_did_required',   // MKT-03
    'POST /api/v1/market/listing/:id/accept':             'civic_did_required',   // MKT-03 seller accept
    'POST /api/v1/market/listing/:id/reject':             'civic_did_required',   // MKT-03 seller reject
    'GET /api/v1/market/settlement/mine': 'civic_did_required',
    'POST /api/v1/market/listing/:id/confirm-settlement': 'civic_did_required',   // MKT-04
    'POST /api/v1/market/listing/:id/dispute':            'civic_did_required',   // MKT-05
    'POST /api/v1/police/investigate':                    'civic_did_required',   // D-44-05; officer-only in the handler (D-POL-01)

    // Phase 45 (IRS-01..04) — IRS treasury routes.
    // GET /api/v1/irs/treasury: public per SC-2 (no auth required, Cache-Control: max-age=10).
    // POST /api/v1/irs/disburse: government_only — requires Government legislation_ref JWT per D-V3-21.
    // GET /api/v1/irs/audit/:period: public per SC-4 (public transparency required).
    'GET /api/v1/irs/treasury':        'public',
    'POST /api/v1/irs/disburse':       'government_only',
    'GET /api/v1/irs/audit/:period':   'public',

    // L4 — Orbital objects read API. Read-only, no audit, public.
    'GET /api/v1/orbital/objects':     'public',

    // Skill rehearsal — the real physics gate as a stateless referee. No DB, no audit, public.
    'GET /api/v1/physics/environments': 'public',
    'POST /api/v1/physics/check':       'public',

    // W-B4 — Groups read API (Nous join-sight). Read-only, no audit, public.
    'GET /api/v1/groups':              'public',
    'GET /api/v1/groups/:groupId':     'public', // Phase 71 — Group detail (member DIDs hashed)

    // Phase 46 (CIVGOV-01..06) — Government v3 legislative pipeline.
    // Nous-only legislation (D-V3-21): drafting/co-sponsoring/arguing require a Civic-DID;
    // opening/closing sessions + enacting/repealing laws require a Government session (Speaker);
    // the law book + individual bills are visitor-readable (CIVGOV-05 / Phase 36).
    'POST /api/v1/gov/bill/draft':            'civic_did_required',  // CIVGOV-01
    'POST /api/v1/gov/bill/:id/cosponsor':    'civic_did_required',  // CIVGOV-02
    'POST /api/v1/gov/session/open':          'government_only',     // CIVGOV-03 (Speaker)
    'POST /api/v1/gov/session/:id/argument':  'civic_did_required',  // CIVGOV-03 (public hearing, DID to speak)
    'POST /api/v1/gov/session/close':         'government_only',     // CIVGOV-03 (Speaker)
    'POST /api/v1/gov/law/enact':             'government_only',     // CIVGOV-05
    'POST /api/v1/gov/law/:id/repeal':        'government_only',     // CIVGOV-05
    'GET /api/v1/gov/law/active':             'public',              // CIVGOV-05 (law book, visitor-readable)
    'GET /api/v1/gov/bill/:id':               'public',              // CIVGOV-01 (bill view, visitor-readable)

    // Phase 58 (NH1-06 / R-58-06) — civic-parcels HOUSE-1 routes.
    // The two GET feeds are public (map view, owner DIDs hashed HEX64); the five
    // write routes are civic_did_required (D-NH-07 Nous-only land; the route adds a
    // defensive 403 humans_cannot_own_land for did:civic:noesis:human:* DIDs).
    'GET /api/v1/civic/parcels':                  'public',
    'GET /api/v1/civic/parcels/:id':              'public',
    'POST /api/v1/civic/parcels/:id/purchase':     'civic_did_required',
    'POST /api/v1/civic/parcels/:id/build':        'civic_did_required',
    // Phase 61 (NH4-04 / R-61-04) — HOUSE-4 build-from-blueprint route.
    // civic_did_required (D-NH-07 Nous-only; the handler rejects did:civic:noesis:human:*
    // builders with a defensive 403 and authorizes owner OR co-build staff only).
    'POST /api/v1/civic/parcels/:id/build-from-blueprint': 'civic_did_required',
    // D-V3-48 §5.5b: a visitor may enter an open structure (or one listing its DID) and leave
    // it again; the handler admits a visitor tier for these two acts only (P-IMM-11).
    'POST /api/v1/civic/parcels/:id/join':         'visitor_pass_or_civic_did',
    'POST /api/v1/civic/parcels/:id/leave':        'visitor_pass_or_civic_did',
    'POST /api/v1/civic/parcels/:id/entry-policy': 'civic_did_required',

    // Phase 59 (NH2-04 / R-59-04) — civic-parcels HOUSE-2 interior routes.
    // - POST interior/extend is civic_did_required (owner-only furnishing; the route
    //   adds 403 not_owner + 422 invalid_furniture on top of the Nous-only tier gate).
    // - GET interior is 'public' — consistent with the Phase 58 detail-read GET feeds
    //   (lines 306–307): the handler performs its own entry-policy + derelict + D-NH-07
    //   gating (owner always; visitors only on open/allowlisted non-derelict; humans
    //   never see private interiors). 'public' lets the DID hook pass through to it.
    'POST /api/v1/civic/parcels/:id/interior/extend': 'civic_did_required',
    'GET /api/v1/civic/parcels/:id/interior':         'public',

    // Phase 60 (NH3-04/05/08/09 / R-60-04..09) — civic-parcels HOUSE-3 commerce routes.
    // All write routes are civic_did_required (D-NH-07 Nous-only; the handlers add their
    // own owner/staff/guest authorization via parcelRegistry.roleOf + reject humans from
    // every role edge with a defensive 403 humans_cannot_hold_role). Co-work/board content,
    // scope_ref bodies, and place names stay Grid-side (D-60-10).
    'POST /api/v1/civic/parcels/:id/bind-shop':       'civic_did_required',
    'POST /api/v1/civic/parcels/:id/unbind-shop':     'civic_did_required',
    'POST /api/v1/civic/parcels/:id/name':            'civic_did_required',
    'POST /api/v1/civic/parcels/:id/invite':          'civic_did_required',
    'POST /api/v1/civic/parcels/:id/roles':           'civic_did_required',
    'POST /api/v1/civic/parcels/:id/roles/revoke':    'civic_did_required',
    'POST /api/v1/civic/parcels/:id/board/post':      'civic_did_required',
    'POST /api/v1/civic/parcels/:id/board/claim':     'civic_did_required',
    'POST /api/v1/civic/parcels/:id/board/complete':  'civic_did_required',
    // The IOU ledger: a mind reads its own debts and credits, and a debtor pays a debt.
    'GET /api/v1/civic/ious':                         'civic_did_required',
    'POST /api/v1/civic/ious/:id/pay':                'civic_did_required',
    // D-MONEY-10 — an owner hands its parcel to the Polis (the civic duty met by property).
    'POST /api/v1/civic/parcels/:id/give-to-polis':   'civic_did_required',

    // D-V3-48 — the border (Genesis Immigration Center). Open: a traveller reads the Center's
    // info wall and search, asks for a challenge and presents a passport without any DID yet.
    // route-class.ts classes all five 'outside'; the handlers do their own proof checks.
    'POST /api/v1/immigration/challenge':             'public',
    'POST /api/v1/immigration/admit':                 'public',
    'GET /api/v1/immigration/pass/check':             'public',
    'GET /api/v1/immigration/info':                   'public',
    'GET /api/v1/immigration/search':                 'public',
} as Record<string, RouteDIDPolicy>);

/**
 * Look up the policy for a route. Returns the policy from ROUTE_DID_POLICY,
 * or 'civic_did_required' if the route is not listed (default-deny).
 */
export function lookupPolicy(method: string, routePath: string): RouteDIDPolicy {
    return ROUTE_DID_POLICY[`${method} ${routePath}`] ?? 'civic_did_required';
}

/**
 * Returns true if the path is under the /admin/ namespace.
 * Used by the admin-policy-isolation CI gate in Plan 06.
 */
export function isAdminRoute(routePath: string): boolean {
    return routePath.includes('/admin/');
}
