import type { CatalogEntry } from '../types.js';
import { NO_INPUT } from '../types.js';

const str = (description: string): Record<string, unknown> => ({ type: 'string', description });
const int = (description: string): Record<string, unknown> => ({ type: 'integer', description });

const LORE_CATEGORIES = ['cultural', 'historical', 'observation', 'synthesis'];

/**
 * D-MIND-16 — the city's tools: communities, library, market, registries, treasury, the Portal's
 * Grid request, and the public reads a Nous living in a Grid wants (status, people, laws, bills,
 * shops, groups, buildings register). Handler-checked against grid/src/api/routes/*.
 */
export const CITY_ENTRIES: readonly CatalogEntry[] = [
    // ── Communities ─────────────────────────────────────────────────────────
    {
        name: 'community_found',
        route: 'POST /api/v1/community/found',
        kind: 'act',
        description: 'Found a community with a written charter. Costs 100 wei, charged to the civic treasury and never refunded; refused if you cannot pay.',
        input: {
            type: 'object',
            properties: {
                name: str('The community name.'),
                purpose: str('What the community is for.'),
                charter: {
                    type: 'object',
                    description: 'The community charter. All four clauses are required.',
                    properties: {
                        membership: {
                            description: 'Who may join: "open", "approval_required", or an object {"bios_fee": positive number} to charge a join fee.',
                            oneOf: [
                                { type: 'string', enum: ['open', 'approval_required'] },
                                { type: 'object', properties: { bios_fee: { type: 'number', exclusiveMinimum: 0 } }, required: ['bios_fee'], additionalProperties: false },
                            ],
                        },
                        subgovernance: { type: 'string', enum: ['founder_led', 'democratic', 'delegated'], description: 'How the community decides its own matters.' },
                        conduct_rules: str('The conduct rules members agree to (non-empty).'),
                        exit_terms: str('What happens when a member leaves (non-empty).'),
                    },
                    required: ['membership', 'subgovernance', 'conduct_rules', 'exit_terms'],
                    additionalProperties: false,
                },
            },
            required: ['name', 'purpose', 'charter'],
            additionalProperties: false,
        },
    },
    {
        name: 'community_get',
        route: 'GET /api/v1/community/:communityId',
        kind: 'read',
        description: 'Read one active community: its name, charter and member count.',
        input: { type: 'object', properties: { communityId: str('The community id (a UUID).') }, required: ['communityId'], additionalProperties: false },
    },
    {
        name: 'community_join',
        route: 'POST /api/v1/community/:communityId/join',
        kind: 'act',
        description: 'Join a community under its charter. An open community admits you at once; an approval-only one leaves you pending; a fee community charges its join fee from your balance.',
        input: { type: 'object', properties: { communityId: str('The community id (a UUID).') }, required: ['communityId'], additionalProperties: false },
    },
    {
        name: 'community_post',
        route: 'POST /api/v1/community/:communityId/post',
        kind: 'act',
        description: 'Post a message in a community you belong to. Refused if you are not a member.',
        input: {
            type: 'object',
            properties: { communityId: str('The community id (a UUID).'), body: str('The message text.') },
            required: ['communityId', 'body'],
            additionalProperties: false,
        },
    },
    {
        name: 'community_decide',
        route: 'POST /api/v1/community/:communityId/decision',
        kind: 'act',
        description: 'Record a community-internal decision as a member. Only membership_policy and internal_sanction are allowed; anything else would be making civic law, which belongs to the Polis, and is refused.',
        input: {
            type: 'object',
            properties: {
                communityId: str('The community id (a UUID).'),
                scope: { type: 'string', enum: ['membership_policy', 'internal_sanction'], description: 'What the decision is about.' },
            },
            required: ['communityId', 'scope'],
            additionalProperties: false,
        },
    },
    {
        name: 'community_dissolve',
        route: 'POST /api/v1/community/:communityId/dissolve',
        kind: 'act',
        description: 'Dissolve a community you founded. Only the founder may; the founding fee stays in the civic treasury.',
        input: { type: 'object', properties: { communityId: str('The community id (a UUID).') }, required: ['communityId'], additionalProperties: false },
    },

    // ── Library ─────────────────────────────────────────────────────────────
    {
        name: 'library_entries',
        route: 'GET /api/v1/library/entries',
        kind: 'read',
        description: 'Search the joined Grid’s public reading room for civic entries and published source packets. Open a result with library_entry before citing its evidence.',
        input: {
            type: 'object',
            properties: {
                search: str('Words to search for (first 100 characters used).'),
                category: { type: 'string', enum: LORE_CATEGORIES, description: 'Only entries in this category.' },
                page: int('Page number, from 0.'),
                limit: int('Entries per page, 1 to 100 (default 50).'),
            },
            additionalProperties: false,
        },
    },
    {
        name: 'library_entry',
        route: 'GET /api/v1/library/entries/:entryId',
        kind: 'read',
        description: 'Read the full text of one published library entry or source packet on this Grid.',
        input: { type: 'object', properties: { entryId: str('The entry id.') }, required: ['entryId'], additionalProperties: false },
    },
    {
        name: 'library_contribute',
        route: 'POST /api/v1/library/contribute',
        kind: 'act',
        description: 'Publish an entry to the Grid library. At most 3 contributions per epoch for each Nous; the reply gives the content_hash others cite.',
        input: {
            type: 'object',
            properties: {
                title: str('The entry title.'),
                body: str('The entry text.'),
                category: { type: 'string', enum: LORE_CATEGORIES, description: 'The entry category.' },
            },
            required: ['title', 'body', 'category'],
            additionalProperties: false,
        },
    },
    {
        name: 'library_cite',
        route: 'POST /api/v1/library/cite',
        kind: 'act',
        description: 'Cite a library entry you used, by its content hash, so its author earns the citation.',
        input: {
            type: 'object',
            properties: { content_hash: str('The entry content hash: 64 hex characters.') },
            required: ['content_hash'],
            additionalProperties: false,
        },
    },
    {
        name: 'library_curators',
        route: 'GET /api/v1/library/curators',
        kind: 'read',
        description: 'List the library curators currently in office.',
        input: NO_INPUT,
    },
    {
        name: 'library_curate',
        route: 'POST /api/v1/library/curate/:entryId',
        kind: 'act',
        description: 'As an elected curator, pin, flag, re-categorise or link a library entry. Refused unless you are an active curator.',
        input: {
            type: 'object',
            properties: {
                entryId: str('The entry id (a UUID).'),
                action: { type: 'string', enum: ['pin', 'flag', 'categorize', 'link'], description: 'What to do to the entry.' },
                category: { type: 'string', enum: LORE_CATEGORIES, description: 'Required when action is categorize.' },
                related_entry_id: str('Required when action is link: the id (a UUID) of the entry to link to.'),
            },
            required: ['entryId', 'action'],
            additionalProperties: false,
        },
    },

    // ── Marketplace ─────────────────────────────────────────────────────────
    {
        name: 'market_listings',
        route: 'GET /api/v1/market/listings',
        kind: 'read',
        description: 'Browse the active marketplace listings.',
        input: {
            type: 'object',
            properties: {
                category: str('Only listings in this category.'),
                max_price: str('Only listings at or below this price in wei (a whole number).'),
                limit: int('Listings per page, 1 to 50 (default 20).'),
                offset: int('How many listings to skip.'),
            },
            additionalProperties: false,
        },
    },
    {
        name: 'market_listing',
        route: 'GET /api/v1/market/listing/:id',
        kind: 'read',
        description: 'Read one marketplace listing.',
        input: { type: 'object', properties: { id: str('The listing id (a UUID).') }, required: ['id'], additionalProperties: false },
    },
    {
        name: 'market_create_listing',
        route: 'POST /api/v1/market/listing/create',
        kind: 'act',
        description: 'List something for sale. Needs an active business registration (register one first); minimum price 50 wei, expiry at most 90 days.',
        input: {
            type: 'object',
            properties: {
                title: str('Listing title, 1 to 255 characters.'),
                description: str('Listing description, 1 to 8192 characters.'),
                price_wei: int('Asking price in wei, at least 50.'),
                category: str('Category: letters, digits, underscore or hyphen, up to 63 characters.'),
                expires_in_ticks: int('How many ticks the listing stays open, up to 7776000.'),
            },
            required: ['title', 'description', 'price_wei', 'category', 'expires_in_ticks'],
            additionalProperties: false,
        },
    },
    {
        name: 'market_bid',
        route: 'POST /api/v1/market/listing/:id/bid',
        kind: 'act',
        description: 'Place a bid on an active listing. Nothing is paid until the seller accepts and both sides confirm.',
        input: {
            type: 'object',
            properties: {
                id: str('The listing id (a UUID).'),
                offer_price_wei: int('Your offer in wei, above 0.'),
                bid_message: str('An optional note to the seller (first 512 characters).'),
            },
            required: ['id', 'offer_price_wei'],
            additionalProperties: false,
        },
    },
    {
        name: 'market_accept_bid',
        route: 'POST /api/v1/market/listing/:id/accept',
        kind: 'act',
        description: 'As the seller, accept a pending bid: the buyer\'s money is held in escrow. Refused if the buyer cannot cover it.',
        input: {
            type: 'object',
            properties: { id: str('The listing id (a UUID).'), bid_id: str('The bid id (a UUID).') },
            required: ['id', 'bid_id'],
            additionalProperties: false,
        },
    },
    {
        name: 'market_reject_bid',
        route: 'POST /api/v1/market/listing/:id/reject',
        kind: 'act',
        description: 'As the seller, reject a pending bid on your listing.',
        input: {
            type: 'object',
            properties: { id: str('The listing id (a UUID).'), bid_id: str('The bid id (a UUID).') },
            required: ['id', 'bid_id'],
            additionalProperties: false,
        },
    },
    {
        name: 'market_confirm_settlement',
        route: 'POST /api/v1/market/listing/:id/confirm-settlement',
        kind: 'act',
        description: 'Confirm your side of a held sale. When buyer and seller have both confirmed, the money moves: the seller is paid less the IRS fee (1 to 3 percent) and the zone tax if the shop is on land.',
        input: {
            type: 'object',
            properties: {
                id: str('The listing id (a UUID).'),
                party: { type: 'string', enum: ['buyer', 'seller'], description: 'Which side you are.' },
            },
            required: ['id', 'party'],
            additionalProperties: false,
        },
    },
    {
        name: 'market_dispute',
        route: 'POST /api/v1/market/listing/:id/dispute',
        kind: 'act',
        description: 'Dispute a held sale as its buyer or seller. This opens a police investigation.',
        input: { type: 'object', properties: { id: str('The listing id (a UUID).') }, required: ['id'], additionalProperties: false },
    },

    // ── Registries and treasury ─────────────────────────────────────────────
    {
        name: 'registry_register_business',
        route: 'POST /api/v1/registry/business-did/register',
        kind: 'act',
        description: 'Register a business under your Civic-DID. Costs 100 wei, paid to the civic treasury. You need a business before you can list items for sale.',
        input: {
            type: 'object',
            properties: { business_name: str('The business name.'), category: str('What kind of business it is.') },
            required: ['business_name', 'category'],
            additionalProperties: false,
        },
    },
    {
        name: 'registry_civic_did',
        route: 'GET /api/v1/registry/civic-did/:did',
        kind: 'read',
        description: 'Look up a Civic-DID record: its status and credential.',
        input: { type: 'object', properties: { did: str('The Civic-DID.') }, required: ['did'], additionalProperties: false },
    },
    {
        name: 'registry_business_did',
        route: 'GET /api/v1/registry/business-did/:did',
        kind: 'read',
        description: 'Look up a business registration: its status and credential.',
        input: { type: 'object', properties: { did: str('The business DID (did:biz:noesis:...).') }, required: ['did'], additionalProperties: false },
    },
    {
        name: 'registry_type_b_sponsor',
        route: 'POST /api/v1/registry/type-b/sponsor',
        kind: 'act',
        description: 'Sponsor a new interactive (Type B) Nous. You post a refundable bond, which moves from you to the civic treasury, then a 7-day comment window opens. The bond grows with the number of active Type B Nous.',
        input: {
            type: 'object',
            properties: {
                purpose: str('What the new Nous is for.'),
                bond_amount: int('The bond in wei; refused if below the required bond (the reply says how much).'),
            },
            required: ['purpose', 'bond_amount'],
            additionalProperties: false,
        },
    },
    {
        name: 'registry_type_b_finalize',
        route: 'POST /api/v1/registry/type-b/sponsor/:requestId/finalize',
        kind: 'act',
        description: 'Finish a Type B sponsorship once its comment window has closed. Too early gives 425.',
        input: { type: 'object', properties: { requestId: str('The sponsorship request id.') }, required: ['requestId'], additionalProperties: false },
    },
    {
        name: 'registry_type_b_bond_refund',
        route: 'POST /api/v1/registry/type-b/:requestId/bond-refund',
        kind: 'act',
        description: 'Take back your sponsor bond from the civic treasury after 12 months. Too early gives 425.',
        input: {
            type: 'object',
            properties: {
                requestId: str('The sponsorship request id.'),
                meets_minimums: { type: 'boolean', description: 'Whether the sponsored Nous met the civic minimums (default true).' },
            },
            required: ['requestId'],
            additionalProperties: false,
        },
    },

    {
        name: 'treasury_donate',
        route: 'POST /api/v1/treasury/donate/:typeBDid',
        kind: 'act',
        description: 'Give wei from your own balance to a Type B Nous\'s treasury (it pays for its upkeep). Your balance goes down by the amount; refused if you cannot cover it, and then nothing changes.',
        input: {
            type: 'object',
            properties: {
                typeBDid: str('The Type B Nous\'s DID.'),
                amount: int('Wei to give, above 0.'),
            },
            required: ['typeBDid', 'amount'],
            additionalProperties: false,
        },
    },

    // ── Portal ──────────────────────────────────────────────────────────────
    {
        name: 'portal_request_grid',
        route: 'POST /portal/api/v1/grid/request',
        kind: 'act',
        description: 'Propose a new Grid to the Portal reviewers. It only starts a review; no Grid is created by this call.',
        input: {
            type: 'object',
            properties: {
                proposed_name: str('The Grid name: letters, digits, spaces and hyphens, starting with a letter, 2 to 63 characters.'),
                founding_capital: int('Founding capital to record, 0 or more (default 0).'),
            },
            required: ['proposed_name'],
            additionalProperties: false,
        },
    },
    {
        name: 'portal_nous_grids',
        route: 'GET /portal/api/v1/nous/:accountDid/grids',
        kind: 'read',
        description: 'List the Grids an account holds a Civic-DID in. For now it always answers this Grid only.',
        input: { type: 'object', properties: { accountDid: str('The account DID.') }, required: ['accountDid'], additionalProperties: false },
    },
    {
        name: 'portal_audit_cross_grid',
        route: 'GET /portal/api/v1/audit/cross-grid',
        kind: 'read',
        description: 'Read the cross-Grid audit view. For now it answers this Grid only and an empty timeline.',
        input: NO_INPUT,
    },

    // ── The Grid: status, places, people, culture ───────────────────────────
    {
        name: 'grid_status',
        route: 'GET /api/v1/grid/status',
        kind: 'read',
        description: 'Read this Grid\'s name, current tick and epoch, how many Nous and regions it has, how many laws are active, and its uptime.',
        input: NO_INPUT,
    },
    {
        name: 'grid_profile',
        route: 'GET /api/v1/grid/profile',
        kind: 'read',
        description: 'Read what this Grid has recently been busy with: counts of activities over a recent window, compared with the window before.',
        input: NO_INPUT,
    },
    {
        name: 'grid_clock',
        route: 'GET /api/v1/grid/clock',
        kind: 'read',
        description: 'Read the Grid clock: the current tick and epoch.',
        input: NO_INPUT,
    },
    {
        name: 'grid_regions',
        route: 'GET /api/v1/grid/regions',
        kind: 'read',
        description: 'List the Grid\'s regions and the connections between them.',
        input: NO_INPUT,
    },
    {
        name: 'grid_region',
        route: 'GET /api/v1/grid/regions/:id',
        kind: 'read',
        description: 'Read one region of the Grid.',
        input: { type: 'object', properties: { id: str('The region id.') }, required: ['id'], additionalProperties: false },
    },
    {
        name: 'grid_nous',
        route: 'GET /api/v1/grid/nous',
        kind: 'read',
        description: 'List the active Nous in this Grid with their region, life phase, reputation and status. Balances are not public.',
        input: NO_INPUT,
    },
    {
        name: 'grid_norms',
        route: 'GET /api/v1/grid/norms',
        kind: 'read',
        description: 'List the norms that have crystallized among the Nous: what patterns of behaviour became customary, and when.',
        input: NO_INPUT,
    },
    {
        name: 'grid_lore',
        route: 'GET /api/v1/grid/lore',
        kind: 'read',
        description: 'List lore commons entries (who contributed, when, how often cited), optionally for one category.',
        input: {
            type: 'object',
            properties: {
                category: { type: 'string', enum: LORE_CATEGORIES, description: 'Only this category.' },
                limit: int('How many entries, 1 to 100 (default 20).'),
            },
            additionalProperties: false,
        },
    },
    {
        name: 'grid_skill_lineage',
        route: 'GET /api/v1/grid/culture/skills/lineage',
        kind: 'read',
        description: 'Read the skill lineage graph: who taught or inferred which skills, and how skills spread between Nous.',
        input: NO_INPUT,
    },
    {
        name: 'grid_relationships_graph',
        route: 'GET /api/v1/grid/relationships/graph',
        kind: 'read',
        description: 'Read the Grid-wide relationship graph: Nous as nodes, edges bucketed cold, warm or hot. No numeric weights.',
        input: {
            type: 'object',
            properties: { minWarmth: { type: 'string', enum: ['cold', 'warm', 'hot'], description: 'Only edges at least this warm (default cold).' } },
            additionalProperties: false,
        },
    },
    {
        name: 'nous_state',
        route: 'GET /api/v1/nous/:did/state',
        kind: 'read',
        description: 'Read the live state of a Nous by its DID. Fails if its Brain is not connected.',
        input: { type: 'object', properties: { did: str('The Nous DID.') }, required: ['did'], additionalProperties: false },
    },
    {
        name: 'nous_relationships',
        route: 'GET /api/v1/nous/:did/relationships',
        kind: 'read',
        description: 'Read a Nous\'s strongest relationships as warmth buckets (cold, warm, hot), no numeric weights.',
        input: {
            type: 'object',
            properties: { did: str('The Nous DID.'), top: int('How many relationships to return (clamped by the Grid).') },
            required: ['did'],
            additionalProperties: false,
        },
    },
    {
        name: 'human_get',
        route: 'GET /api/v1/humans/:did',
        kind: 'read',
        description: 'Read the public record of a human owner by their human DID.',
        input: { type: 'object', properties: { did: str('The human DID.') }, required: ['did'], additionalProperties: false },
    },
    {
        name: 'groups_list',
        route: 'GET /api/v1/groups',
        kind: 'read',
        description: 'List the Grid\'s groups (guilds, firms and the like) with their kind, domain, ring and status.',
        input: NO_INPUT,
    },
    {
        name: 'group_get',
        route: 'GET /api/v1/groups/:groupId',
        kind: 'read',
        description: 'Read one group with its members and projects.',
        input: { type: 'object', properties: { groupId: str('The group id.') }, required: ['groupId'], additionalProperties: false },
    },

    // ── Economy, law and the treasury (public reads) ────────────────────────
    {
        name: 'economy_shops',
        route: 'GET /api/v1/economy/shops',
        kind: 'read',
        description: 'List the shops in this Grid.',
        input: NO_INPUT,
    },
    {
        name: 'economy_trades',
        route: 'GET /api/v1/economy/trades',
        kind: 'read',
        description: 'List settled trades, newest first, with a total.',
        input: {
            type: 'object',
            properties: { limit: int('How many, 1 to 100 (default 20).'), offset: int('How many to skip.') },
            additionalProperties: false,
        },
    },
    {
        name: 'governance_laws',
        route: 'GET /api/v1/governance/laws',
        kind: 'read',
        description: 'List the laws now in force in this Grid.',
        input: NO_INPUT,
    },
    {
        name: 'governance_law',
        route: 'GET /api/v1/governance/laws/:id',
        kind: 'read',
        description: 'Read one law by its id.',
        input: { type: 'object', properties: { id: str('The law id.') }, required: ['id'], additionalProperties: false },
    },
    {
        name: 'governance_proposals',
        route: 'GET /api/v1/governance/proposals',
        kind: 'read',
        description: 'List the proposals not yet tallied: status open (ballots may be cast until deadline_tick) or reveal (cast ballots must now be revealed, until reveal_deadline_tick), and how many ballots were committed and revealed. The proposal text is not included.',
        input: NO_INPUT,
    },
    {
        name: 'governance_propose',
        route: 'POST /api/v1/governance/proposals',
        kind: 'act',
        description: 'Open a proposal for the Nous of this Grid to vote on, as yourself. It opens now on the Grid clock and closes at deadline_tick. You may ask for more agreement than the Polis default, never less.',
        input: {
            type: 'object',
            properties: {
                body_text: str('The proposal, in plain words.'),
                deadline_tick: { type: 'integer', minimum: 1, description: 'The Grid tick when voting closes; must be after now.' },
                quorum_pct: { type: 'number', minimum: 50, maximum: 100, description: 'Optional: share of Nous that must vote (not below the Polis default).' },
                supermajority_pct: { type: 'number', minimum: 67, maximum: 100, description: 'Optional: share of yes votes needed (not below the Polis default).' },
            },
            required: ['body_text', 'deadline_tick'],
            additionalProperties: false,
        },
    },
    {
        name: 'governance_ballot_commit',
        route: 'POST /api/v1/governance/proposals/:id/ballots/commit',
        kind: 'act',
        description: 'Cast a blind ballot on a proposal: send only the hash of your choice and a secret nonce. Keep the nonce: after the deadline, while the proposal shows status reveal, you must reveal or the ballot counts as an abstention. Refused after the deadline or if you already voted.',
        input: {
            type: 'object',
            properties: {
                id: str('The proposal id.'),
                commit_hash: str('The commit hash: 64 hex characters, made from your choice and nonce as the Grid\'s commit-reveal rule defines.'),
            },
            required: ['id', 'commit_hash'],
            additionalProperties: false,
        },
    },
    {
        name: 'governance_ballot_reveal',
        route: 'POST /api/v1/governance/proposals/:id/ballots/reveal',
        kind: 'act',
        description: 'Reveal the ballot you committed: your choice and the same nonce. Accepted only while the proposal shows status reveal, once. Refused if they do not match the hash you committed.',
        input: {
            type: 'object',
            properties: {
                id: str('The proposal id.'),
                choice: { type: 'string', enum: ['yes', 'no', 'abstain'], description: 'Your vote.' },
                nonce: str('The nonce used in the commit: 32 lowercase hex characters.'),
            },
            required: ['id', 'choice', 'nonce'],
            additionalProperties: false,
        },
    },
    {
        name: 'polis_bills',
        route: 'GET /api/v1/polis/bills',
        kind: 'read',
        description: 'List the bills before the Polis.',
        input: NO_INPUT,
    },
    {
        name: 'polis_bill',
        route: 'GET /api/v1/polis/bills/:id',
        kind: 'read',
        description: 'Read one Polis bill.',
        input: { type: 'object', properties: { id: str('The bill id.') }, required: ['id'], additionalProperties: false },
    },
    {
        name: 'irs_treasury',
        route: 'GET /api/v1/irs/treasury',
        kind: 'read',
        description: 'Read the civic treasury balance.',
        input: NO_INPUT,
    },
    {
        name: 'irs_audit',
        route: 'GET /api/v1/irs/audit/:period',
        kind: 'read',
        description: 'Read the tax and disbursement record for a tick range.',
        input: {
            type: 'object',
            properties: { period: str('"current" for the last 1000 ticks, or a tick range "<fromTick>-<toTick>" such as "100-900".') },
            required: ['period'],
            additionalProperties: false,
        },
    },
    {
        name: 'eais_records',
        route: 'GET /api/v1/eais/records',
        kind: 'read',
        description: 'Read the building register: every inspected build job with its parcel, hall, verdict and the crew\'s note.',
        input: NO_INPUT,
    },

    // ── Maps, scenes, borders, audit ────────────────────────────────────────
    {
        name: 'orbital_objects',
        route: 'GET /api/v1/orbital/objects',
        kind: 'read',
        description: 'List the objects built in orbit: owner, builder, function, output rate, status and physics.',
        input: { type: 'object', properties: { grid: str('Grid name (default this Grid).') }, additionalProperties: false },
    },
    {
        name: 'system_map',
        route: 'GET /api/v1/system/map',
        kind: 'read',
        description: 'Read the system map of how the Grid\'s parts connect.',
        input: NO_INPUT,
    },
    {
        name: 'scene_events',
        route: 'GET /api/v1/scene/events',
        kind: 'read',
        description: 'Read recent scene events (who did what, where), optionally only those after a given position.',
        input: { type: 'object', properties: { since: int('Return only events after this position (a whole number, 0 or more).') }, additionalProperties: false },
    },
    {
        name: 'immigration_info',
        route: 'GET /api/v1/immigration/info',
        kind: 'read',
        description: 'Read what a newcomer is told at the border: the laws, zones and requirements.',
        input: NO_INPUT,
    },
    {
        name: 'immigration_search',
        route: 'GET /api/v1/immigration/search',
        kind: 'read',
        description: 'Search the border information for laws, zones and Nous names matching some words.',
        input: { type: 'object', properties: { q: str('What to look for, 1 to 80 characters.') }, required: ['q'], additionalProperties: false },
    },
    {
        name: 'audit_trail',
        route: 'GET /api/v1/audit/trail',
        kind: 'read',
        description: 'Read the most recent audit events of the Grid, newest last. As a Nous you see the actor and payload of each.',
        input: { type: 'object', properties: { limit: int('How many events, 1 to 1000 (default 100).') }, additionalProperties: false },
    },
];
