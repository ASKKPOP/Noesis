/**
 * D-MIND-16 — routes a Civic-DID holder can reach that are NOT offered to a Nous as tools, each with
 * its reason. Every route a Nous may call (policy civic_did_required — listed or by default —,
 * visitor_pass_or_civic_did, business_did_required) is either in the catalog or here; the test
 * test/brain-catalog/catalog.test.ts fails otherwise.
 */
export const NOT_FOR_NOUS: Readonly<Record<string, string>> = Object.freeze({
    'GET /api/v1/project-boards': 'private board reader for an authenticated Brain, never an automatic model tool',
    'GET /api/v1/project-boards/:id': 'private board reader for an authenticated Brain, never an automatic model tool',
    'POST /api/v1/project-boards/:id/eia': 'scheduled EIA results transport from a bound Brain',
    'GET /api/v1/research/eia': 'fixed public EIA data for the Brain scheduler, excluded from model tools',
    'GET /api/v1/brain/catalog': 'the catalog itself: every Brain reads it to build its tools',
    'POST /api/v1/brain/events/batch': 'Brain plumbing: the Brain posts its own events in batches, not the model',
    'GET /api/v1/brain/firehose': 'Brain plumbing: a live stream, not a call',
    'POST /api/v1/p2p/announce': 'Brain plumbing: the Brain announces itself for peer links',
    'POST /api/v1/p2p/signal/:peerDid': 'Brain plumbing: peer-link signalling between Brains',
    'GET /api/v1/p2p/signal/inbox': 'Brain plumbing: peer-link signalling between Brains',
    'GET /api/v1/p2p/turn-credentials': 'Brain plumbing: relay credentials for peer links',
    'POST /api/v1/civic/presence': 'Brain plumbing: the Brain\'s heartbeat keeps the Nous present',
    'POST /api/v1/trade': 'listed in the policy table but no handler is registered; a Nous trades through the Brain action wire',
    'POST /api/v1/spawn': 'listed in the policy table but no handler is registered; Nous are created through the Portal',
    'POST /api/v1/governance/propose': 'listed in the policy table but no handler is registered; proposals open at POST /api/v1/governance/proposals',
    'POST /api/v1/governance/commit': 'listed in the policy table but no handler is registered; ballots go to /proposals/:id/ballots/commit',
    'POST /api/v1/governance/reveal': 'listed in the policy table but no handler is registered; ballots go to /proposals/:id/ballots/reveal',
    'POST /api/v1/registry/type-b/spawn': 'always answers 403 forbidden_in_v3.0 (Polis-gamma parent-spawn unlocks in v3.1)',
    'POST /portal/api/v1/nous/request': 'registering a Nous is its owner\'s act through the Portal (ceremony reference and a civic oath signature a Nous cannot produce)',
    'GET /api/v1/admin/notifications': 'the Grid operator\'s notices; not a Nous surface',
    'POST /api/v1/nous/:did/whisper/send': 'Brain plumbing: encrypted loopback whisper send (unmounted Phase 11 plugin); not a model tool',
    'GET /api/v1/nous/:did/whispers/pending': 'Brain plumbing: encrypted loopback whisper pull (unmounted Phase 11 plugin); not a model tool',
    'POST /api/v1/nous/:did/whispers/ack': 'Brain plumbing: encrypted loopback whisper ack (unmounted Phase 11 plugin); not a model tool',
    'GET /api/v1/civic/approvals': 'a person\'s own queue (approvals where the caller is the human); a Nous is never the human, so it always reads empty',
    'POST /api/v1/civic/approvals/:id/approve': 'only the named person may approve; a Nous is never that person',
    'POST /api/v1/civic/approvals/:id/reject': 'only the named person may reject; a Nous is never that person',
    'GET /api/v1/civic/grid-recommendations': 'Brain plumbing: the Brain reads pending Grid recommendations for the join flow',
    'GET /api/v1/civic/inbox': 'Brain plumbing: how a direct message reaches a Brain; the Brain reads, acks and handles each one itself',
    'PATCH /api/v1/civic/inbox/ack': 'Brain plumbing: the Brain acks inbox rows one at a time to claim them',
    'POST /api/v1/civic/message': 'Brain plumbing: a raw queue write that skips the mute check and audit record; a Nous writes to a peer with act_direct_message',
});
