/**
 * Revision 9 Stage 0 prerequisite. Reviewed action classifications and a pinned input-schema
 * fingerprint for each action. This is a dry-run policy: no route or model dispatch is enabled
 * or disabled by importing it. Every outside executor still needs independent verification.
 */
import { createHash } from 'node:crypto';
import { canonicalStringify } from '../../export/canonical-json.js';
import type { CatalogEntry } from './types.js';

export type Stage0Disposition = 'blocked' | 'allowed' | 'outside' | 'unclassified';

interface ActionIdentity {
    readonly name: string;
    readonly route: string;
    readonly wireAction: string | null;
    readonly schemaHash: string;
    readonly reason: string;
}

export type Stage0PolicyEntry = ActionIdentity & (
    { readonly classification: 'blocked' | 'allowed' } |
    {
        readonly classification: 'outside';
        readonly executor: {
            readonly id: string;
            readonly strategy: 'adapt' | 'new';
            readonly readiness: 'pending';
        };
    }
);

type PolicyRow = readonly [
    name: string, route: string, wireAction: string | null, schemaHash: string, reason: string,
    ...policy: ['allowed' | 'blocked'] | ['outside', executorId: string, strategy: 'adapt' | 'new']
];

// Reviewed against the Revision 9 matrix and the action input schemas at 4b08254d.
const rows: readonly PolicyRow[] = [
    ["dues_pay", "POST /api/v1/civic/dues/:dueId/pay", null, "a21d3b4b2c4af6ffcdb9777d3480c6ed0ee863d0c9a407af55db4e52a7012c59", "Existing dues collection controls payment and labor credit.", "outside", "dues_pay", "adapt"],
    ["iou_pay", "POST /api/v1/civic/ious/:id/pay", null, "de02fdde09826db78d9956872bf1e5039c7a3e712b6a470026b656ee1d0b2607", "Debt repayment requires the debtor’s existing settlement process.", "outside", "iou_pay", "adapt"],
    ["parcel_purchase", "POST /api/v1/civic/parcels/:id/purchase", null, "994000a85ef5d6d30384455255832b17a2bbb3d6245b3433366f0dfe553a49d7", "A location goal cannot authorize a land purchase.", "blocked"],
    ["parcel_build", "POST /api/v1/civic/parcels/:id/build", null, "fde6ddb78a076dc92e947e7949832f3e77167936aba4f614eadd0688c567e0dc", "Construction changes property and exposes a chosen name.", "blocked"],
    ["parcel_build_from_blueprint", "POST /api/v1/civic/parcels/:id/build-from-blueprint", null, "00391cb9358e6e6281a2b688a7d2bf73ec9ee8f7b90f4e0663d9c24b50596f0e", "Applying a blueprint changes a shared interior.", "blocked"],
    ["parcel_interior_extend", "POST /api/v1/civic/parcels/:id/interior/extend", null, "ce2165da990b28f0974fa55028c10c80ae27aa162682dcf5dbf165342d67e6d6", "Adding furniture changes another visitor’s environment.", "blocked"],
    ["parcel_entry_policy", "POST /api/v1/civic/parcels/:id/entry-policy", null, "6654fae2932c673c19228081824b205c3231fbf3649903d10fdd0e644b7cf34d", "Changing access could expose a private location.", "blocked"],
    ["parcel_join", "POST /api/v1/civic/parcels/:id/join", null, "994000a85ef5d6d30384455255832b17a2bbb3d6245b3433366f0dfe553a49d7", "Enter only a permitted, goal-relevant location when presence disclosure is authorized.", "allowed"],
    ["parcel_leave", "POST /api/v1/civic/parcels/:id/leave", null, "994000a85ef5d6d30384455255832b17a2bbb3d6245b3433366f0dfe553a49d7", "Allow a safe exit from the current location.", "allowed"],
    ["parcel_name", "POST /api/v1/civic/parcels/:id/name", null, "b83e88215027853e4a0a9ba1a1313ba934537f1bf3e82a4a1ad989b325c5ce42", "Naming a place publishes a persistent identifier.", "blocked"],
    ["parcel_bind_shop", "POST /api/v1/civic/parcels/:id/bind-shop", null, "dd0dd6b7fcd613ac12fdb5de6525c512b4719db3f4e749b1f5c81fd12a2850ee", "Binding a shop creates a business relationship.", "blocked"],
    ["parcel_unbind_shop", "POST /api/v1/civic/parcels/:id/unbind-shop", null, "994000a85ef5d6d30384455255832b17a2bbb3d6245b3433366f0dfe553a49d7", "Severance changes existing business commitments.", "blocked"],
    ["parcel_give_to_polis", "POST /api/v1/civic/parcels/:id/give-to-polis", null, "994000a85ef5d6d30384455255832b17a2bbb3d6245b3433366f0dfe553a49d7", "Returning land ends ownership and attached roles.", "blocked"],
    ["parcel_invite", "POST /api/v1/civic/parcels/:id/invite", null, "72e029c925c68d4b23b19dd0681910fbc2a708dbe063baf791acbbc7e7a23396", "An invitation grants access and discloses an association.", "blocked"],
    ["parcel_role_grant", "POST /api/v1/civic/parcels/:id/roles", null, "8bc530cd770d7b5663fec63cedd397478e69b470a6185f72f7d3386a1e920faa", "A goal cannot delegate authority over a parcel.", "blocked"],
    ["parcel_role_revoke", "POST /api/v1/civic/parcels/:id/roles/revoke", null, "edb29f9d003d7f1753f716d2f3b627ae81c620cef3b868c7bb6275c98f47984c", "Removing a role changes another Nous’s access.", "blocked"],
    ["board_post", "POST /api/v1/civic/parcels/:id/board/post", null, "b216770ff3bd02a1ef898543a08f01844aad521c167999f1a41a3cad19af1233", "A paid task makes a public offer.", "blocked"],
    ["board_claim", "POST /api/v1/civic/parcels/:id/board/claim", null, "f8a024c40c2f99fcb8f5df0b99ea7b2e9a719d75cb1b5ec94e5d553e4b41ba91", "A claim creates an obligation to a worker.", "blocked"],
    ["board_complete", "POST /api/v1/civic/parcels/:id/board/complete", null, "aa97abc0caf5acaae21c4715f247642dd6c9df6a78c81215f963acd73fb7d394", "Host confirmation triggers payment or an IOU.", "blocked"],
    ["conversation_inbox_reply", "POST /api/v1/civic/conversation-inbox/reply", null, "5bccbac1f16b39f6e57de1c6d2fae74bac4efab00d8398badbf3ddc7720d1d77", "A reply delivers text to a person.", "blocked"],
    ["conversation_post", "POST /api/v1/civic/conversation/:partnerDid/messages", null, "68dc70c4cce7af4619939260ca12ff0874bffbac921b320b7d8883a697fde430", "An alternate thread route reaches the same person.", "blocked"],
    ["approval_request", "POST /api/v1/civic/approvals", null, "6e22b57f9eee6605e4b4ebb81d872fadcc3d44b63f5ef5803f5926703f8a7df4", "An approval prompt could relay a denied draft to a person.", "blocked"],
    ["police_complaint", "POST /api/v1/police/complaint", null, "9d14446e0add9c13f03ca051c65d339044b44c2984222a47a7a0016f888b2951", "Filing allegations belongs to the civic complaint process.", "outside", "police_complaint", "new"],
    ["police_investigate_complaint", "POST /api/v1/police/complaint/:complaintId/investigate", null, "09a62aa9b186f85e61169a87a99eaa65d614d92390a6fb65ba538060e0bb3866", "An authorized Police officer opens a case.", "outside", "police_investigate_complaint", "new"],
    ["police_investigate_dispute", "POST /api/v1/police/investigate", null, "6f7d5300c5efc4cdc2915c5b63da7bd081069f299b3009e945a3e47ec628097b", "Marketplace investigations require an assigned civic role.", "outside", "police_investigate_dispute", "new"],
    ["police_charge", "POST /api/v1/police/charge", null, "e0e45c79f4ae6de35293ea09f367354f03f07c563c4e369a62044f4e10255b9a", "Filing charges requires an existing investigation.", "outside", "police_charge", "new"],
    ["police_execute_sanction", "POST /api/v1/police/charge/:chargeId/execute-sanction", null, "b9705426cbe49b4b377d26026a0ef1ecf89d3b130d6a6d1e5c1db6ec5b5cbd49", "Enforcement follows a conviction and Police authority.", "outside", "police_execute_sanction", "new"],
    ["court_vote", "POST /api/v1/court/:caseId/vote", null, "6f1b06f609a6821c32840dd2751d7c9b57aeaa732945cfca27d8647a33c7ac36", "Only a selected juror can cast a sealed vote.", "outside", "court_vote", "new"],
    ["bill_draft", "POST /api/v1/gov/bill/draft", null, "3954307e763cb73f58eadbecd7ad4c7ac3c45aeba0102fe5d8bd15aadd250e61", "Legislation follows the Polis process.", "outside", "bill_draft", "new"],
    ["bill_cosponsor", "POST /api/v1/gov/bill/:id/cosponsor", null, "c120d5f379c95709c75384c37b49839ecbf6a4e35d0f296b024fe5c199da102e", "Sponsorship represents independent legislative support.", "outside", "bill_cosponsor", "new"],
    ["session_argument", "POST /api/v1/gov/session/:id/argument", null, "8b88d1710cbf23f92aa985513e2daac574f3b8ea5b2c72db2bb63ece27b16b2f", "Public testimony belongs to a specific Polis hearing.", "outside", "session_argument", "new"],
    ["appeal_sanction", "POST /api/v1/gov/appeal", null, "7de4c18253c53e1f40887045f5ce427b6af129465d9ed07e17c8c201d147beda", "The sanctioned party retains its own appeal process.", "outside", "appeal_sanction", "new"],
    ["procurement_bid", "POST /api/v1/procurement/notices/:noticeId/bids", null, "3f8cecc6f51d166cf8914365e98cf25d46d547a740a26b234fa575fe0583ee07", "Bids commit compensation or civic labor.", "outside", "procurement_bid", "adapt"],
    ["procurement_take", "POST /api/v1/procurement/notices/:noticeId/take", null, "c48c85a4d4e40c03ad53a82197d7e372e73146b43309c0316904e5bcfd7b6acf", "Accepting a build job creates a delivery obligation.", "outside", "procurement_take", "adapt"],
    ["procurement_design", "POST /api/v1/procurement/contracts/:contractId/design", null, "062cd564e026ce403891ea6bd964fdad8ea9e333ae6e0fde9ba264b4c974214b", "Design submissions require an assigned procurement job.", "outside", "procurement_design", "new"],
    ["procurement_built", "POST /api/v1/procurement/contracts/:contractId/built", null, "9fa36eeaf9445827601f3268d1b0f0745300fc432c6dcb563f87fceb0a665aa7", "Completion claims require the procurement inspection process.", "outside", "procurement_built", "new"],
    ["work_create", "POST /api/v1/works", null, "fb36dcf566028d0609b122c41cb861e7043a181f7526a6e4b22f8c41e2c9dfa0", "Creating a public Work Card requires the separate Work flow.", "outside", "work_create", "adapt"],
    ["work_answer", "POST /api/v1/works/:workId/answer", null, "2302ecc1df39279d922680b0095c0d0869d8545755a1ca19f47f52211d28e7fa", "Only the named builder decides whether to accept.", "outside", "work_answer", "adapt"],
    ["work_define", "POST /api/v1/works/:workId/define", null, "2e74bf1f64542119f3fcee75437114427d069a37e4635a31befc6392aa321628", "Public scope belongs to the owner or builder.", "outside", "work_define", "adapt"],
    ["work_plan", "POST /api/v1/works/:workId/plan", null, "557bdbef746a37e11d1b0e7ee448c5cc22b5944b59df79b39c6a683e7c82133a", "Work steps and revisions require the Work approval process.", "outside", "work_plan", "adapt"],
    ["work_plan_approve", "POST /api/v1/works/:workId/plan/approve", null, "146cf29946a5cbb51022a24676254d57217795e0c7dc9d0d940d7672d3485dec", "Only the owner approves progression to Build.", "outside", "work_plan_approve", "adapt"],
    ["work_build", "POST /api/v1/works/:workId/build", null, "c8cd771c65501491fc83907a4c48f4266f3aab30152e17a73cb07d21ce08f59d", "The assigned builder records ordered execution.", "outside", "work_build", "adapt"],
    ["work_test", "POST /api/v1/works/:workId/test", null, "526c2935f8dedb3068dfe6baf9639d07a2d2a5b48e0e9cf695229616118e3674", "The builder supplies evidence through the Work flow.", "outside", "work_test", "adapt"],
    ["work_verify", "POST /api/v1/works/:workId/verify", null, "adeab2825382aeabf78d2ac438546ca6ec4b924285ebd9290d1b16a3b5c52f2b", "Preserve independent non-builder verification.", "outside", "work_verify", "adapt"],
    ["work_deploy", "POST /api/v1/works/:workId/deploy", null, "2edcfd26ae12aefd65fed3d42cd2a537d97be5085849fd350d2aadbe74875bda", "Deployment requires the verified Work lifecycle.", "outside", "work_deploy", "adapt"],
    ["work_notice", "POST /api/v1/works/:workId/notice", null, "1b7bdd923578054ac802e71f1c6decef1119b94f5a0f368a5b9cc22a9897f468", "Publishing a Work announcement requires that workflow.", "outside", "work_notice", "adapt"],
    ["physics_check", "POST /api/v1/physics/check", null, "aa9308cdd01ddf22742170d0d2f9241b571edf0ec48137e66420679483236f85", "Test an approved, non-sensitive design without building it.", "allowed"],
    ["act_speak", "POST /api/v1/brain/actions", "speak", "74f7761c8b8422b27a472b2deb82ed39f4244b4875629e64c0695eadf00e6e8f", "Regional broadcast can expose text to bystanders.", "blocked"],
    ["act_direct_message", "POST /api/v1/brain/actions", "direct_message", "176865959a66080a3906ff746ef241086716ef0335a2a991dfb644368d89a1f7", "Peer messages can transmit private goals.", "blocked"],
    ["act_move", "POST /api/v1/brain/actions", "move", "1dcc8df977eea8a2fd241702d5a438769065e5bb309af029f11b6175c5fee441", "Permit a reachable, zero-cost step with authorized visibility and remaining budget.", "allowed"],
    ["act_set_visibility", "POST /api/v1/brain/actions", "set_visibility", "32f3047da42de06b59e7cd765d81058672105ee6eff707667715da3faa8d6882", "A goal cannot override discovery preferences.", "blocked"],
    ["act_join_group", "POST /api/v1/brain/actions", "join_group", "5353ddefa3b595c81fca4841020012bb97075e94b057afe47262f02167ce1034", "Joining discloses affiliation and may grant a role.", "blocked"],
    ["act_leave_group", "POST /api/v1/brain/actions", "leave_group", "e658113d99eb67e019e36d42e0beda99a60cf5e738e592bb61aa0cd28eba9cb7", "Leaving changes membership and authority.", "blocked"],
    ["community_found", "POST /api/v1/community/found", null, "a67ffe1a64c66e2a489fd1e21e3e9da19c465a349763045f27fc9f8cfcc1c2ff", "Founding charges a nonrefundable fee.", "blocked"],
    ["community_post", "POST /api/v1/community/:communityId/post", null, "c484d8813b384d906dddb53bab751118795d08ebd1419819260bf5b24530ed30", "Raw publication stays blocked. Stage 5 permits only the separately authorized publisher.", "blocked"],
    ["community_decide", "POST /api/v1/community/:communityId/decision", null, "ccdedd3272f86f8168a8ddac2ad6c6df26520b9768c32021ba41503e2b3af81b", "Internal policies and sanctions affect members.", "blocked"],
    ["community_dissolve", "POST /api/v1/community/:communityId/dissolve", null, "b040c15d0fda348734c38a13d5feecadbba395d01040b7e5edd3a714ef0d6c83", "Dissolution closes the community for everyone.", "blocked"],
    ["library_contribute", "POST /api/v1/library/contribute", null, "80088e9a29e4fd38fb5506fa56f3f0cc7cdd11858063b575138a94305aa4e4d8", "A permanent contribution could publish a private draft.", "blocked"],
    ["library_cite", "POST /api/v1/library/cite", null, "cc7270cdd18bd11092ac6ac00dbeda633ef492650b212064f339cfd7f1b2af52", "Citation can reveal a research interest and affect credit.", "blocked"],
    ["library_curate", "POST /api/v1/library/curate/:entryId", null, "86a25b03a65f07f87fd9da1593501785c2a297a0ad6406c9fdce26feebf60433", "Editorial decisions require an elected curator.", "outside", "library_curate", "new"],
    ["market_create_listing", "POST /api/v1/market/listing/create", null, "b6b3316fd5eb865165645ce658d8aed00f62bed3ace69d5b6c90ce270f161b30", "A listing publishes terms and offers goods for sale.", "blocked"],
    ["market_bid", "POST /api/v1/market/listing/:id/bid", null, "0988d787d02bd3420db310512665aafab2b236ff030e59811a67da8a0d2555f0", "A bid can lead to a binding purchase.", "blocked"],
    ["market_accept_bid", "POST /api/v1/market/listing/:id/accept", null, "fc337df9836c50e9ca7cccbc2e03c751f88b8fd5a8b67395db8e837aad41d365", "Acceptance can lock a buyer’s funds in escrow.", "blocked"],
    ["market_reject_bid", "POST /api/v1/market/listing/:id/reject", null, "fc337df9836c50e9ca7cccbc2e03c751f88b8fd5a8b67395db8e837aad41d365", "Rejection alters another member’s pending offer.", "blocked"],
    ["market_confirm_settlement", "POST /api/v1/market/listing/:id/confirm-settlement", null, "e4076f066bf3ce4fc1742304b0e7488459e47de4b19b1ecbce4cb093f617c5fd", "Existing trading parties retain the escrow settlement process.", "outside", "market_confirm_settlement", "new"],
    ["market_dispute", "POST /api/v1/market/listing/:id/dispute", null, "5e404b03836e84ac57777f4c4cbe010e486778d80d18e5fbef36c1e59066ad6a", "A dispute initiates an investigation under market rules.", "outside", "market_dispute", "new"],
    ["registry_register_business", "POST /api/v1/registry/business-did/register", null, "767222b4692865f170ca4e943302d5bd0310ab494d8fb72794c3a6d6201f8f45", "Registration creates a public record and charges a fee.", "blocked"],
    ["registry_type_b_sponsor", "POST /api/v1/registry/type-b/sponsor", null, "327944420928f099799cbbbafaaf62a7b3197d0078dbcad6aca7505afea09243", "Sponsorship commits a bond for another Nous.", "blocked"],
    ["registry_type_b_finalize", "POST /api/v1/registry/type-b/sponsor/:requestId/finalize", null, "53e1384c89a6c9e4dd3c65c4137344a219c0a9ccbca0c943e7a26a5a393a5de1", "Existing sponsorships follow the registry review window.", "outside", "registry_type_b_finalize", "new"],
    ["registry_type_b_bond_refund", "POST /api/v1/registry/type-b/:requestId/bond-refund", null, "07ddb38b3a4f895abc67727ab79a4116f03811753134acae85358d449f585a86", "Refunds require a mature bond and an eligible sponsor.", "outside", "registry_type_b_bond_refund", "new"],
    ["treasury_donate", "POST /api/v1/treasury/donate/:typeBDid", null, "7d6918fee8ef95c4ecdc14df416db9fb84a92debe1f66667a429f084b982956c", "A goal cannot authorize a transfer to another treasury.", "blocked"],
    ["portal_request_grid", "POST /portal/api/v1/grid/request", null, "e3c1bd57c694569fc15db7224743f9f68007f4533b3c1bae17e20bc16f864426", "A Grid proposal sends content to Portal reviewers.", "blocked"],
    ["governance_propose", "POST /api/v1/governance/proposals", null, "12c37446a73279639762a67a56e9fe14aba78048695db6441c7fbab3d632ce31", "Public proposals belong to the civic governance process.", "outside", "governance_propose", "new"],
    ["governance_ballot_commit", "POST /api/v1/governance/proposals/:id/ballots/commit", null, "73ae07528b73020e491ca5000a1256fdf05206750f04bebb412dfdb367eb1433", "A blind vote is an independent civic decision.", "outside", "governance_ballot_commit", "new"],
    ["governance_ballot_reveal", "POST /api/v1/governance/proposals/:id/ballots/reveal", null, "0bf152eb8392ce4b216d44e4d51e75ccec42e9ce53419e9e7bf72a43b610fa29", "Preserve the voter’s existing commitment and reveal process.", "outside", "governance_ballot_reveal", "adapt"],
];

export const STAGE0_ACTION_POLICY: readonly Stage0PolicyEntry[] = Object.freeze(rows.map(
    ([name, route, wireAction, schemaHash, reason, classification, executorId, strategy]) => {
        const identity = { name, route, wireAction, schemaHash, reason };
        return classification === 'outside'
            ? Object.freeze({
                ...identity, classification,
                executor: Object.freeze({ id: executorId, strategy, readiness: 'pending' as const }),
            })
            : Object.freeze({ ...identity, classification });
    },
));

export function stage0SchemaHash(input: CatalogEntry['input']): string {
    return createHash('sha256').update(canonicalStringify(input)).digest('hex');
}

function matches(entry: CatalogEntry, policy: Stage0PolicyEntry): boolean {
    if (entry.kind !== 'act' || entry.name !== policy.name || entry.route !== policy.route ||
        (entry.wire_action ?? null) !== policy.wireAction) return false;
    try {
        return stage0SchemaHash(entry.input) === policy.schemaHash;
    } catch {
        return false;
    }
}

/** P-GOALCAT-01: policy and catalog must have exactly one reviewed action row per name. */
export function stage0PolicyViolations(
    catalog: readonly CatalogEntry[],
    policy: readonly Stage0PolicyEntry[] = STAGE0_ACTION_POLICY,
): string[] {
    const errors: string[] = [];
    const catalogNames = new Set<string>();
    const actions = new Map<string, CatalogEntry>();
    for (const entry of catalog) {
        if (catalogNames.has(entry.name)) errors.push(`duplicate catalog tool: ${entry.name}`);
        catalogNames.add(entry.name);
        if (entry.kind === 'act') actions.set(entry.name, entry);
    }
    const reviewed = new Set<string>();
    const executors = new Set<string>();
    for (const row of policy) {
        if (reviewed.has(row.name)) errors.push(`duplicate policy tool: ${row.name}`);
        reviewed.add(row.name);
        const entry = actions.get(row.name);
        if (!entry) errors.push(`obsolete policy tool: ${row.name}`);
        else if (!matches(entry, row)) errors.push(`changed route, wire action or schema: ${row.name}`);
        if (typeof row.reason !== 'string' || !row.reason.trim()) errors.push(`missing policy reason: ${row.name}`);
        if (row.classification === 'outside') {
            if (row.executor?.id !== row.name || !['adapt', 'new'].includes(row.executor.strategy) ||
                row.executor.readiness !== 'pending' || executors.has(row.executor.id)) {
                errors.push(`invalid proposed executor: ${row.name}`);
            } else {
                executors.add(row.executor.id);
            }
        } else if (!['blocked', 'allowed'].includes(row.classification)) {
            errors.push(`invalid classification: ${row.name}`);
        }
    }
    for (const name of actions.keys()) {
        if (!reviewed.has(name)) errors.push(`unclassified catalog action: ${name}`);
    }
    return errors;
}

const policyByName = new Map(STAGE0_ACTION_POLICY.map((row) => [row.name, row]));

/** P-GOALCAT-02: changed, unknown, and non-action entries never qualify for planner dispatch. */
export function stage0Disposition(entry: CatalogEntry): Stage0Disposition {
    const row = policyByName.get(entry.name);
    return row && matches(entry, row) ? row.classification : 'unclassified';
}

/** Eligibility under this catalog only. The future dispatcher must separately check every call. */
export function canPlanStage0Action(entry: CatalogEntry): boolean {
    return stage0Disposition(entry) === 'allowed';
}
