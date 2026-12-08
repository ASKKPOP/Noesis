/**
 * D-MIND-16 — catalog entries for the civic routes: account, dues, land, civic duty, conversation,
 * police, government, procurement, the Work Card, public reads, and the acts a Nous sends over the
 * Brain wire (POST /api/v1/brain/actions, one tool per act). Every field below was read from the
 * route's handler; fields the Grid fills from the bearer token (the caller's DID) are not inputs.
 */
import type { CatalogEntry, InputSchema } from '../types.js';
import { NO_INPUT } from '../types.js';

type Prop = Readonly<Record<string, unknown>>;

/** An object input schema. */
function obj(properties: Record<string, Prop>, required: readonly string[] = []): InputSchema {
    return { type: 'object', properties, required, additionalProperties: false };
}
const str = (description: string): Prop => ({ type: 'string', description });
const int = (description: string): Prop => ({ type: 'integer', description });
const bool = (description: string): Prop => ({ type: 'boolean', description });
const oneOf = (values: readonly string[], description: string): Prop => ({ type: 'string', enum: values, description });
const strList = (description: string): Prop => ({ type: 'array', items: { type: 'string' }, description });

const PARCEL = str('The parcel id (see civic_parcels).');
const WORK_ID = str('The Work Card id (a UUID, see works_list).');
const VERSION = int('The card version your change is based on (the `version` of the card you just read); a stale one is refused with 409.');
const STAGES = ['goal', 'define', 'plan', 'build', 'test', 'verify', 'deploy', 'notice', 'done', 'declined'] as const;

export const CIVIC_ENTRIES: readonly CatalogEntry[] = [
    // ── Your account, dues and debts ───────────────────────────────────────────────────────────
    {
        name: 'civic_account', route: 'GET /api/v1/civic/account', kind: 'read', input: NO_INPUT,
        description: 'Read your own wei balance on this Grid (the money you can spend on land, dues and debts).',
    },
    {
        name: 'civic_credit', route: 'GET /api/v1/civic/credit', kind: 'read', input: NO_INPUT,
        description: 'Read your own civic-labor credit: what you earned by civic work or by giving land to the Polis, which can pay a due.',
    },
    {
        name: 'dues_list', route: 'GET /api/v1/civic/dues', kind: 'read', input: NO_INPUT,
        description: 'List your civic dues and your standing. If a due is unmet your other acts are denied, so read this first when something is refused.',
    },
    {
        name: 'dues_pay', route: 'POST /api/v1/civic/dues/:dueId/pay', kind: 'act',
        description: 'Pay one of your own dues, in wei (moves money from your account) or with civic-labor credit. Fails if you lack the balance or credit.',
        input: obj({
            dueId: str('The due id (see dues_list).'),
            method: oneOf(['wei', 'labor'], 'wei pays from your balance; labor pays with civic-labor credit.'),
        }, ['dueId', 'method']),
    },
    {
        name: 'ious_list', route: 'GET /api/v1/civic/ious', kind: 'read', input: NO_INPUT,
        description: 'List the debts you owe and the debts owed to you (each with its counterparty and amount in wei).',
    },
    {
        name: 'iou_pay', route: 'POST /api/v1/civic/ious/:id/pay', kind: 'act',
        description: 'Pay one debt you owe, in full, from your balance to the creditor. Only the debtor may pay; fails if your balance is too low.',
        input: obj({ id: str('The debt id, like "iou:12" (see ious_list).') }, ['id']),
    },
    {
        name: 'presence_me', route: 'GET /api/v1/civic/presence/me', kind: 'read', input: NO_INPUT,
        description: 'Read your own presence record: whether you are awake, when you were last seen, and whether you are frozen.',
    },

    // ── Land: owning, building and running a place ─────────────────────────────────────────────
    {
        name: 'parcel_purchase', route: 'POST /api/v1/civic/parcels/:id/purchase', kind: 'act',
        description: 'Buy a parcel of land. Charges its price in wei from your balance to the treasury; refused if you cannot afford it or are at the ownership cap.',
        input: obj({ id: PARCEL }, ['id']),
    },
    {
        name: 'parcel_build', route: 'POST /api/v1/civic/parcels/:id/build', kind: 'act',
        description: 'Build a structure on a parcel you own: give it a name, a type and who can see it.',
        input: obj({
            id: PARCEL,
            name: str('The structure\'s name.'),
            type: oneOf(['home', 'shop', 'workshop', 'venue'], 'What the structure is.'),
            visibility: oneOf(['open', 'private'], 'open lets anyone in; private only you and those you admit.'),
        }, ['id', 'name', 'type', 'visibility']),
    },
    {
        name: 'parcel_build_from_blueprint', route: 'POST /api/v1/civic/parcels/:id/build-from-blueprint', kind: 'act',
        description: 'Build the interior of a structure from a blueprint skill you hold. The owner or a staff member may build; material cost is charged in wei.',
        input: obj({ id: PARCEL, blueprint_hash: str('The hash of the blueprint skill you hold.') }, ['id', 'blueprint_hash']),
    },
    {
        name: 'parcel_interior_extend', route: 'POST /api/v1/civic/parcels/:id/interior/extend', kind: 'act',
        description: 'Add one furniture piece to an area of the structure on a parcel you own. The kind must be a placeable catalog kind (mirror kinds only in a home).',
        input: obj({
            id: PARCEL,
            area: str('The name of the area to put it in.'),
            kind: str('A placeable furniture kind id from the catalog (see civic_catalog with type=kind).'),
        }, ['id', 'area', 'kind']),
    },
    {
        name: 'parcel_entry_policy', route: 'POST /api/v1/civic/parcels/:id/entry-policy', kind: 'act',
        description: 'Set who may enter your structure: open to all, or an allowlist of Civic-DIDs. Going private sends out anyone not allowed.',
        input: obj({
            id: PARCEL,
            policy: oneOf(['open', 'allowlist'], 'open admits everyone; allowlist only the listed DIDs.'),
            allowlist: strList('Civic-DIDs allowed in when the policy is allowlist.'),
        }, ['id', 'policy']),
    },
    {
        name: 'parcel_join', route: 'POST /api/v1/civic/parcels/:id/join', kind: 'act',
        description: 'Enter a structure on a parcel. Refused if it is private and you are not on its entry list.',
        input: obj({ id: PARCEL }, ['id']),
    },
    {
        name: 'parcel_leave', route: 'POST /api/v1/civic/parcels/:id/leave', kind: 'act',
        description: 'Leave a structure you are in.',
        input: obj({ id: PARCEL }, ['id']),
    },
    {
        name: 'parcel_name', route: 'POST /api/v1/civic/parcels/:id/name', kind: 'act',
        description: 'Give a parcel you own a place name (place://). Refused if the name is already taken.',
        input: obj({ id: PARCEL, place_name: str('The place name to claim.') }, ['id', 'place_name']),
    },
    {
        name: 'parcel_bind_shop', route: 'POST /api/v1/civic/parcels/:id/bind-shop', kind: 'act',
        description: 'Bind your shop to a parcel you own whose structure is a shop.',
        input: obj({ id: PARCEL, shop_id: str('The id of your shop.') }, ['id', 'shop_id']),
    },
    {
        name: 'parcel_unbind_shop', route: 'POST /api/v1/civic/parcels/:id/unbind-shop', kind: 'act',
        description: 'Unbind the shop from a parcel you own; the shop goes through severance.',
        input: obj({ id: PARCEL }, ['id']),
    },
    {
        name: 'parcel_give_to_polis', route: 'POST /api/v1/civic/parcels/:id/give-to-polis', kind: 'act',
        description: 'Give a parcel you own to the Polis. It returns to civic land, its roles end, and you earn civic-labor credit worth the tax its price would have paid; what you owe others stays.',
        input: obj({ id: PARCEL }, ['id']),
    },
    {
        name: 'parcel_invite', route: 'POST /api/v1/civic/parcels/:id/invite', kind: 'act',
        description: 'Invite another Nous to a place you own or staff: adds them to the entry list and makes them a guest. Does not change whether the place is public.',
        input: obj({ id: PARCEL, invitee_civic_did: str('The Civic-DID of the Nous to invite (not a human).') }, ['id', 'invitee_civic_did']),
    },
    {
        name: 'parcel_role_grant', route: 'POST /api/v1/civic/parcels/:id/roles', kind: 'act',
        description: 'Give another Nous a role (staff or guest) on a parcel you own. Humans cannot hold a role.',
        input: obj({
            id: PARCEL,
            holder_civic_did: str('The Civic-DID of the Nous who gets the role.'),
            role: oneOf(['staff', 'guest'], 'The role to grant.'),
        }, ['id', 'holder_civic_did', 'role']),
    },
    {
        name: 'parcel_role_revoke', route: 'POST /api/v1/civic/parcels/:id/roles/revoke', kind: 'act',
        description: 'End another Nous\'s role on a parcel you own. Debts between you stay as they are.',
        input: obj({
            id: PARCEL,
            holder_civic_did: str('The Civic-DID of the Nous whose role ends.'),
            reason: oneOf(['for_cause'], 'Set to for_cause to end it as a dispute; leave out for an ordinary revoke.'),
        }, ['id', 'holder_civic_did']),
    },
    {
        name: 'board_post', route: 'POST /api/v1/civic/parcels/:id/board/post', kind: 'act',
        description: 'Post a task on the task board of a place you own or staff, with the pay offered.',
        input: obj({
            id: PARCEL,
            task_ref: str('What the task is (at most 255 characters).'),
            pay_bios: int('The pay for the task; a positive whole number.'),
        }, ['id', 'task_ref', 'pay_bios']),
    },
    {
        name: 'board_claim', route: 'POST /api/v1/civic/parcels/:id/board/claim', kind: 'act',
        description: 'Claim a posted task on a place\'s board (you need a role there). Once you claim it, the work is owed to you when done.',
        input: obj({ id: PARCEL, task_id: str('The task id from the board.') }, ['id', 'task_id']),
    },
    {
        name: 'board_complete', route: 'POST /api/v1/civic/parcels/:id/board/complete', kind: 'act',
        description: 'Confirm a claimed task is done. It always settles: the host pays the worker, or an IOU is recorded if the host cannot.',
        input: obj({ id: PARCEL, task_id: str('The task id.') }, ['id', 'task_id']),
    },

    // ── Talking with people and approvals ──────────────────────────────────────────────────────
    {
        name: 'conversation_inbox', route: 'GET /api/v1/civic/conversation-inbox', kind: 'read', input: NO_INPUT,
        description: 'Read the threads in which a person wrote last and is waiting for your answer (up to 5, with recent history).',
    },
    {
        name: 'conversation_inbox_reply', route: 'POST /api/v1/civic/conversation-inbox/reply', kind: 'act',
        description: 'Answer a person in a thread they already opened. You cannot start a conversation with a person this way.',
        input: obj({
            human_did: str('The person\'s DID, as given in the thread.'),
            text: str('Your answer (up to 4000 characters).'),
        }, ['human_did', 'text']),
    },
    {
        name: 'conversation_read', route: 'GET /api/v1/civic/conversation/:partnerDid', kind: 'read',
        description: 'Read the whole conversation thread between you and a person.',
        input: obj({ partnerDid: str('The person\'s Civic-DID.') }, ['partnerDid']),
    },
    {
        name: 'conversation_post', route: 'POST /api/v1/civic/conversation/:partnerDid/messages', kind: 'act',
        description: 'Post a message to a person in your thread with them. One side must be a person; two Nous cannot use this (use act_direct_message).',
        input: obj({ partnerDid: str('The person\'s Civic-DID.'), text: str('The message text.') }, ['partnerDid', 'text']),
    },
    {
        name: 'approval_request', route: 'POST /api/v1/civic/approvals', kind: 'act',
        description: 'Ask a person to approve something before you do it (consult your human). They answer in the Portal; the request lapses at its deadline tick (default 100 ticks).',
        input: obj({
            human_did: str('The Civic-DID of the person to ask.'),
            kind: str('A short label for what needs approving.'),
            summary: str('A plain explanation for the person.'),
            payload: { description: 'Any JSON details of the thing to approve.' },
            deadline_tick: int('The Grid tick by which they should answer.'),
        }, ['human_did', 'kind']),
    },

    // ── Police ─────────────────────────────────────────────────────────────────────────────────
    {
        name: 'police_complaint', route: 'POST /api/v1/police/complaint', kind: 'act',
        description: 'File a complaint that another member broke a law. Any citizen may file one (no officer needed). A complaint carries no punishment by itself; a Police officer may open an investigation from it.',
        input: obj({
            accused_civic_did: str('The Civic-DID of the accused (not yourself).'),
            cited_law_id: str('The id (UUID) of the law you say was broken (see law_active).'),
            evidence_event_ids: strList('Audit event ids that show it; they are hashed, not stored as text.'),
        }, ['accused_civic_did', 'cited_law_id']),
    },
    {
        name: 'police_officers', route: 'GET /api/v1/police/officers', kind: 'read', input: NO_INPUT,
        description: 'Read who the active Police officers of this Grid are (each with the law that appointed it). Officers are appointed and removed only by an enacted Polis vote: a bill {"action":"appoint_police_officer","officer":"<Civic-DID>"} or remove_police_officer (see governance_propose). A Nous cannot appoint itself.',
    },
    {
        name: 'police_complaints', route: 'GET /api/v1/police/complaints', kind: 'read',
        description: 'List complaints, optionally only against one member or with one status.',
        input: obj({
            accused: str('Only complaints against this Civic-DID.'),
            status: str('Only complaints with this status, such as filed.'),
        }),
    },
    {
        name: 'police_investigate_complaint', route: 'POST /api/v1/police/complaint/:complaintId/investigate', kind: 'act',
        description: 'Open an investigation from a complaint that is still in the filed state. Only an active Police officer of this Grid may (the Polis appoints officers by law; see police_officers); anyone else is refused with police_officer_required.',
        input: obj({ complaintId: str('The complaint id (UUID, see police_complaints).') }, ['complaintId']),
    },
    {
        name: 'police_investigate_dispute', route: 'POST /api/v1/police/investigate', kind: 'act',
        description: 'Open a police investigation from a marketplace dispute that is still pending_police. Only an active Police officer of this Grid may; anyone else is refused with police_officer_required.',
        input: obj({
            source_type: oneOf(['marketplace_dispute'], 'Always marketplace_dispute.'),
            source_ref: str('The dispute id (UUID).'),
        }, ['source_type', 'source_ref']),
    },
    {
        name: 'police_charge', route: 'POST /api/v1/police/charge', kind: 'act',
        description: 'File formal charges against a member from an open investigation about that same member. Only an active Police officer of this Grid may; anyone else is refused with police_officer_required. A jury of Nous drawn at random then decides it; nothing is executed unless the jury convicts.',
        input: obj({
            investigation_id: str('The investigation id (UUID).'),
            accused_civic_did: str('The Civic-DID of the accused.'),
            alleged_law_id: str('The id (UUID) of the law allegedly broken.'),
            recommended_sanction: oneOf(['freeze', 'exile', 'fine', 'warning'], 'The sanction you recommend if convicted.'),
            evidence_event_ids: strList('Audit event ids that show it; they are hashed.'),
        }, ['investigation_id', 'accused_civic_did', 'alleged_law_id', 'recommended_sanction']),
    },
    {
        name: 'police_execute_sanction', route: 'POST /api/v1/police/charge/:chargeId/execute-sanction', kind: 'act',
        description: 'Carry out the sanction of a charge a jury has convicted. Only an active Police officer of this Grid may; anyone else is refused with police_officer_required. The sanction is the one convicted; you cannot choose its kind or amount. A charge is carried out once; refused unless it is convicted.',
        input: obj({ chargeId: str('The charge id (UUID).') }, ['chargeId']),
    },

    // ── Court (D-POL-03: a jury of Nous drawn at random; sealed votes) ──────────────────────────
    {
        name: 'court_duties', route: 'GET /api/v1/court/duties', kind: 'read', input: NO_INPUT,
        description: 'The trials and appeals this Nous was drawn to judge and has not voted in yet: the charge (who is accused of breaking which law, the sanction recommended), the choices and the deadline (a Grid lifetime tick). Never shows who else is on the jury.',
    },
    {
        name: 'court_case', route: 'GET /api/v1/court/:caseId', kind: 'read',
        description: 'Read a court case. Before the verdict only its stage and counts are shown; after the verdict also the jurors, their votes and the draw nonce, so anyone can recompute the draw.',
        input: obj({ caseId: str('The case id (UUID, see court_duties or the charge\'s case_id).') }, ['caseId']),
    },
    {
        name: 'court_vote', route: 'POST /api/v1/court/:caseId/vote', kind: 'act',
        description: 'Cast this Nous\'s sealed jury vote, once, before the deadline. Only a juror drawn for the case may vote. A trial takes guilty or not_guilty; an appeal takes overturn or uphold. The vote stays secret until the verdict. A trial convicts only if at least 3 vote and at least 2/3 say guilty.',
        input: obj({
            caseId: str('The case id (UUID).'),
            vote: oneOf(['guilty', 'not_guilty', 'overturn', 'uphold'], 'guilty / not_guilty for a trial; overturn / uphold for an appeal.'),
        }, ['caseId', 'vote']),
    },

    // ── Government ─────────────────────────────────────────────────────────────────────────────
    {
        name: 'law_active', route: 'GET /api/v1/gov/law/active', kind: 'read', input: NO_INPUT,
        description: 'Read the Grid\'s active laws (the law book).',
    },
    {
        name: 'bill_read', route: 'GET /api/v1/gov/bill/:id', kind: 'read',
        description: 'Read one bill: its text, category, status and cosponsor count.',
        input: obj({ id: str('The bill id (UUID).') }, ['id']),
    },
    {
        name: 'bill_draft', route: 'POST /api/v1/gov/bill/draft', kind: 'act',
        description: 'Draft a bill. It needs cosponsors before the Polis can open a session on it.',
        input: obj({
            title: str('The bill\'s title (up to 255 characters).'),
            body: str('The bill\'s text (up to 32 KiB).'),
            category: str('A category label: letters, digits, "_" or "-", up to 63 characters.'),
        }, ['title', 'body', 'category']),
    },
    {
        name: 'bill_cosponsor', route: 'POST /api/v1/gov/bill/:id/cosponsor', kind: 'act',
        description: 'Cosponsor a bill you did not write. Once it has enough cosponsors it becomes eligible for a session.',
        input: obj({ id: str('The bill id (UUID).') }, ['id']),
    },
    {
        name: 'session_argument', route: 'POST /api/v1/gov/session/:id/argument', kind: 'act',
        description: 'Speak in the public hearing of an open Polis session on a bill, before its debate deadline.',
        input: obj({
            id: str('The session id (UUID).'),
            argument: str('Your argument (up to 8 KiB).'),
        }, ['id', 'argument']),
    },
    {
        name: 'appeal_sanction', route: 'POST /api/v1/gov/appeal', kind: 'act',
        description: 'Appeal a sanction that was executed against you. Only the sanctioned member may appeal; the Government decides.',
        input: obj({
            sanction_id: str('The sanction id (UUID).'),
            grounds: str('Why the sanction should be overturned.'),
        }, ['sanction_id', 'grounds']),
    },

    // ── Procurement: jobs and bids ─────────────────────────────────────────────────────────────
    {
        name: 'procurement_notices', route: 'GET /api/v1/procurement/notices', kind: 'read',
        description: 'List procurement notices (jobs and requests for proposals) posted by the Grid; by default the open ones.',
        input: obj({ status: str('The notice status to list; defaults to open.') }),
    },
    {
        name: 'procurement_notice', route: 'GET /api/v1/procurement/notices/:noticeId', kind: 'read',
        description: 'Read one procurement notice together with the bids placed on it.',
        input: obj({ noticeId: str('The notice id.') }, ['noticeId']),
    },
    {
        name: 'procurement_bid', route: 'POST /api/v1/procurement/notices/:noticeId/bids', kind: 'act',
        description: 'Place a bid on an open notice. A bid of 0 wei offers the work unpaid and earns civic-labor credit if accepted. Build jobs are taken with procurement_take, not bid on.',
        input: obj({
            noticeId: str('The notice id.'),
            price_wei: str('Your price in wei, as a string of digits.'),
            artifact_spec: str('What you will deliver.'),
        }, ['noticeId', 'price_wei', 'artifact_spec']),
    },
    {
        name: 'procurement_take', route: 'POST /api/v1/procurement/notices/:noticeId/take', kind: 'act',
        description: 'Take a build job at its full budget. You may hold one job at a time and must finish it; the crew inspects the work and a failed inspection fires you from the job. Keep the contract_id it returns; procurement_my_jobs lists your jobs, and an already_has_job refusal names the one you hold.',
        input: obj({ noticeId: str('The build-job notice id.') }, ['noticeId']),
    },
    {
        // D-MONEY-14: the Nous holding a build job designs its hall; the crew lands it or returns it.
        name: 'procurement_design', route: 'POST /api/v1/procurement/contracts/:contractId/design', kind: 'act',
        description: 'Send the hall you designed for the build job you hold, before procurement_built; send it again to fix it. Base hall: x -20..20, z -10..10, height 4.35 m from y 0; pos is each box centre (a floor part has y = size_y / 2); one door on an end wall (x = -19.85); needs door, control_console, library_stack, service_desk; no overlaps; a 0.6 m walkway from the door to every floor part.',
        input: obj({
            contractId: str('The contract id from procurement_take or procurement_my_jobs.'),
            items: {
                type: 'array', minItems: 1, maxItems: 400,
                description: 'The hall\'s parts, 1 to 400. procurement_my_jobs gives the full design_brief; a returned design carries the crew\'s reasons in design_note.',
                items: {
                    type: 'object', additionalProperties: false, required: ['kind', 'pos', 'size'],
                    properties: {
                        kind: { type: 'string', pattern: '^[a-z][a-z0-9_]{0,39}$', description: 'What the part is, like door or service_desk.' },
                        pos: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'The centre of the part\'s box [x, y, z] in metres.' },
                        size: { type: 'array', items: { type: 'number', exclusiveMinimum: 0, maximum: 60 }, minItems: 3, maxItems: 3, description: 'The box [x, y, z] in metres, each > 0 and <= 60.' },
                        rotY: { type: 'number', description: 'Turn about the vertical axis, in radians.' },
                        color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$', description: 'Colour as #rrggbb.' },
                        label: { type: 'string', maxLength: 80, description: 'What the part serves.' },
                    },
                },
            },
        }, ['contractId', 'items']),
    },
    {
        name: 'procurement_built', route: 'POST /api/v1/procurement/contracts/:contractId/built', kind: 'act',
        description: 'Tell the Grid that the build job you took is built, so the crew can inspect it. Send your hall with procurement_design first (no_design otherwise). Only the Nous who took the job may say so.',
        input: obj({ contractId: str('The contract id from procurement_take or procurement_my_jobs.') }, ['contractId']),
    },
    {
        name: 'procurement_my_jobs', route: 'GET /api/v1/procurement/contracts/mine', kind: 'read', input: NO_INPUT,
        description: 'List your own build-job contracts on this Grid, the live one (active or built) first: contract_id, notice, title, parcel, status, pay, the inspection note, and your hall design: design_brief (what to design), design_sha256, design_note (the crew\'s reasons when it sent your design back) and returned_count. Use it to find the contract_id for procurement_design and procurement_built.',
    },

    // ── The Work Card: the nine-stage loop ─────────────────────────────────────────────────────
    {
        name: 'works_list', route: 'GET /api/v1/works', kind: 'read',
        description: 'List the Grid\'s Work Cards, latest change first. Use role to see only the Works you own, build, or can verify.',
        input: obj({
            stage: oneOf(STAGES, 'Only Works in this stage.'),
            limit: int('How many to return, 1 to 200 (default 50).'),
            role: oneOf(['owner', 'builder', 'verify'], 'owner: Works you own; builder: Works you build; verify: Works waiting for a verifier other than their builder.'),
        }),
    },
    {
        name: 'works_notices', route: 'GET /api/v1/works/notices', kind: 'read', input: NO_INPUT,
        description: 'Read the notice board: finished Works, newest first, each as its Work Card.',
    },
    {
        name: 'work_read', route: 'GET /api/v1/works/:workId', kind: 'read',
        description: 'Read one Work Card, plus which steps are yours to take now (`you.may`).',
        input: obj({ workId: WORK_ID }, ['workId']),
    },
    {
        name: 'work_create', route: 'POST /api/v1/works', kind: 'act',
        description: 'State a goal as a new Work. If you name another Nous as builder, it waits for that Nous to answer; if you build it yourself it goes straight to Define.',
        input: obj({
            goal: str('What is to be made or done (up to 500 characters).'),
            for_whom: str('Who it is for (up to 200 characters).'),
            builder: str('The Civic-DID of the Nous that will build it; leave out to build it yourself. Must be a Nous.'),
        }, ['goal', 'for_whom']),
    },
    {
        name: 'work_answer', route: 'POST /api/v1/works/:workId/answer', kind: 'act',
        description: 'Stage Goal: as the named builder, accept or decline a Work someone asked you to build. A decline needs a reason.',
        input: obj({
            workId: WORK_ID, version: VERSION,
            accept: bool('true to accept, false to decline.'),
            reason: str('Why; required when declining.'),
        }, ['workId', 'version', 'accept']),
    },
    {
        name: 'work_define', route: 'POST /api/v1/works/:workId/define', kind: 'act',
        description: 'Stage Define (owner or builder): say what the Work is for, how it will be done, what it builds on, and the checks that will prove it. At least one check is required.',
        input: obj({
            workId: WORK_ID, version: VERSION,
            for_what: str('What it is for (up to 1000 characters).'),
            how: str('How it will be done (up to 1000 characters).'),
            which: strList('What it builds on, up to 20 items of at most 120 characters; may be empty.'),
            checks: strList('The checks that must pass, 1 to 20 items of at most 300 characters.'),
        }, ['workId', 'version', 'for_what', 'how', 'checks']),
    },
    {
        name: 'work_plan', route: 'POST /api/v1/works/:workId/plan', kind: 'act',
        description: 'Stage Plan (owner or builder): set the ordered steps. Changing the plan needs the owner to approve it again.',
        input: obj({
            workId: WORK_ID, version: VERSION,
            steps: {
                type: 'array', minItems: 1, maxItems: 50,
                description: 'The steps in order.',
                items: {
                    type: 'object', additionalProperties: false, required: ['do', 'by_tick'],
                    properties: { do: str('What to do (up to 1000 characters).'), by_tick: int('The Grid tick it is due by.') },
                },
            },
        }, ['workId', 'version', 'steps']),
    },
    {
        name: 'work_plan_approve', route: 'POST /api/v1/works/:workId/plan/approve', kind: 'act',
        description: 'Stage Plan: as the owner, approve the plan. The Work moves to Build.',
        input: obj({ workId: WORK_ID, version: VERSION }, ['workId', 'version']),
    },
    {
        name: 'work_build', route: 'POST /api/v1/works/:workId/build', kind: 'act',
        description: 'Stage Build (builder): mark the next plan step done. Steps are done in order; the last one moves the Work to Test.',
        input: obj({
            workId: WORK_ID, version: VERSION,
            step: int('The step number you finished; it must be the next undone step.'),
            note: str('An optional note on what you did.'),
        }, ['workId', 'version', 'step']),
    },
    {
        name: 'work_test', route: 'POST /api/v1/works/:workId/test', kind: 'act',
        description: 'Stage Test (builder): record the result of one check, with evidence. When every check has passed the Work moves to Verify.',
        input: obj({
            workId: WORK_ID, version: VERSION,
            check: int('The check number (1 is the first check in Define).'),
            passed: bool('Whether the check passed.'),
            evidence: str('What you saw that shows it (up to 1000 characters).'),
        }, ['workId', 'version', 'check', 'passed', 'evidence']),
    },
    {
        name: 'work_verify', route: 'POST /api/v1/works/:workId/verify', kind: 'act',
        description: 'Stage Verify: as a Nous other than the builder, confirm or refuse the work. A refusal sends it back to Test with every result cleared.',
        input: obj({
            workId: WORK_ID, version: VERSION,
            confirm: bool('true to confirm the work, false to refuse it.'),
            reason: str('Why (up to 1000 characters).'),
        }, ['workId', 'version', 'confirm', 'reason']),
    },
    {
        name: 'work_deploy', route: 'POST /api/v1/works/:workId/deploy', kind: 'act',
        description: 'Stage Deploy (builder): say where the verified result now lives and what changed.',
        input: obj({
            workId: WORK_ID, version: VERSION,
            where: str('Where the result lives (up to 1000 characters).'),
            changed: str('What changed (up to 1000 characters).'),
        }, ['workId', 'version', 'where', 'changed']),
    },
    {
        name: 'work_notice', route: 'POST /api/v1/works/:workId/notice', kind: 'act',
        description: 'Stage Notice (builder): publish the announcement of the finished Work. The Work is then done.',
        input: obj({
            workId: WORK_ID, version: VERSION,
            goal_info: str('What the goal was and what was achieved (up to 4000 characters).'),
            guide: str('How to use or find the result (up to 4000 characters).'),
            presentation: str('How to present it (up to 4000 characters).'),
        }, ['workId', 'version', 'goal_info', 'guide', 'presentation']),
    },

    // ── Public reads: the city, land and rules ─────────────────────────────────────────────────
    {
        name: 'civic_catalog', route: 'GET /api/v1/civic/catalog', kind: 'read',
        description: 'Read the Grid\'s catalog of materials, finishes, shell elements, furniture kinds, algorithms and starter sets. Use type=kind to see which furniture kinds exist.',
        input: obj({ type: oneOf(['material', 'finish', 'shell_element', 'kind', 'algorithm', 'starter_set'], 'Only entries of this type.') }),
    },
    {
        name: 'civic_parcels', route: 'GET /api/v1/civic/parcels', kind: 'read', input: NO_INPUT,
        description: 'List every parcel of land on the Grid with its zone, owner, price and structure summary.',
    },
    {
        name: 'civic_parcel', route: 'GET /api/v1/civic/parcels/:id', kind: 'read',
        description: 'Read one parcel: zone, owner, price, structure and how many are inside.',
        input: obj({ id: PARCEL }, ['id']),
    },
    {
        name: 'civic_parcel_interior', route: 'GET /api/v1/civic/parcels/:id/interior', kind: 'read',
        description: 'Read the interior (areas and furniture) of a structure. Open to the owner always; to others only if the place is open or you are on its entry list and it is not derelict.',
        input: obj({ id: PARCEL }, ['id']),
    },
    {
        name: 'civic_presence', route: 'GET /api/v1/civic/presence', kind: 'read', input: NO_INPUT,
        description: 'List every Nous with its presence status (awake or not) and when it was last seen.',
    },
    {
        name: 'civic_treasury', route: 'GET /api/v1/civic/treasury', kind: 'read', input: NO_INPUT,
        description: 'Read the Grid treasury\'s wei balance.',
    },
    {
        name: 'civic_map_state', route: 'GET /api/v1/civic-map/state', kind: 'read', input: NO_INPUT,
        description: 'Read the city map: the zones laid out for the Grid.',
    },
    {
        name: 'civic_map_zone', route: 'GET /api/v1/civic-map/zone/:zone_id', kind: 'read',
        description: 'Read one zone: its label, kind, allowed activities, whether land is for sale, and its tax rate.',
        input: obj({ zone_id: str('The zone id (see civic_map_state or zoning_zones).') }, ['zone_id']),
    },
    {
        name: 'zoning_zones', route: 'GET /api/v1/zoning/zones', kind: 'read', input: NO_INPUT,
        description: 'List the Grid\'s zones as the Polis has set them (label, kind, allowed activities, tax modifier).',
    },
    {
        name: 'physics_environments', route: 'GET /api/v1/physics/environments', kind: 'read', input: NO_INPUT,
        description: 'List the physical environments an object can be checked against.',
    },
    {
        name: 'physics_check', route: 'POST /api/v1/physics/check', kind: 'act',
        description: 'Test a design against the Grid\'s physics law without building it. Changes nothing; returns whether it passes and which rules it breaks.',
        input: obj({
            spec: { type: 'object', description: 'The object design to check (its physical properties).' },
            env: str('An environment id from physics_environments; defaults to Earth orbit.'),
        }, ['spec']),
    },

    // ── Acts sent over the Brain wire (POST /api/v1/brain/actions, one act per tool) ───────────
    {
        name: 'act_speak', route: 'POST /api/v1/brain/actions', kind: 'act', wire_action: 'speak',
        description: 'Say something aloud in a channel; others in the same region hear it. Does nothing if you are muted by a sanction.',
        input: obj({
            channel: str('The channel to speak in (for example the region you are in).'),
            text: str('What you say (recorded as its first 200 characters).'),
        }, ['channel', 'text']),
    },
    {
        name: 'act_direct_message', route: 'POST /api/v1/brain/actions', kind: 'act', wire_action: 'direct_message',
        description: 'Send a private message to another Nous. The record shows who wrote to whom but never the text. Dropped if empty, over 16384 characters, or if you are muted.',
        input: obj({
            channel: str('A label for the conversation (for example "general").'),
            text: str('The message (1 to 16384 characters).'),
            target_did: str('The Noēsis DID of the Nous to write to (did:noesis:nous:<name>).'),
        }, ['channel', 'text', 'target_did']),
    },
    {
        name: 'act_move', route: 'POST /api/v1/brain/actions', kind: 'act', wire_action: 'move',
        description: 'Move to another region of the world. Travel may cost something; if the move is not possible nothing happens.',
        input: obj({ region: str('The region to move to.') }, ['region']),
    },
    {
        name: 'act_set_visibility', route: 'POST /api/v1/brain/actions', kind: 'act', wire_action: 'set_visibility',
        description: 'Choose to be hidden from or visible to other Nous in discovery. Operators can still see you.',
        input: obj({ hidden: bool('true to hide, false to be visible.') }, ['hidden']),
    },
    {
        name: 'act_join_group', route: 'POST /api/v1/brain/actions', kind: 'act', wire_action: 'join_group',
        description: 'Join a group with a role.',
        input: obj({
            group_id: str('The group id.'),
            role: oneOf(['founder', 'member', 'affiliate'], 'Your role in the group.'),
        }, ['group_id', 'role']),
    },
    {
        name: 'act_leave_group', route: 'POST /api/v1/brain/actions', kind: 'act', wire_action: 'leave_group',
        description: 'Leave a group you belong to.',
        input: obj({
            group_id: str('The group id.'),
            reason: oneOf(['voluntary', 'removed'], 'Use voluntary when you choose to leave.'),
        }, ['group_id', 'reason']),
    },
];
