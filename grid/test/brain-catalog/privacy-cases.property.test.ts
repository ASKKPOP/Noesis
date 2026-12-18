import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CATALOG } from '../../src/api/brain-catalog/index.js';
import { privacyCases } from '../../src/api/brain-catalog/privacy-cases.js';
import type { CatalogEntry } from '../../src/api/brain-catalog/types.js';

const SEED = Number(process.env.PBT_SEED ?? process.env.FC_SEED ?? 1429);
const RUNS = Number(process.env.PBT_RUNS ?? 1000);
console.log(`[P-GOALPRIV-01/02] seed=${SEED} runs=${RUNS}`);
const options = { seed: SEED, numRuns: RUNS };

type Schema = Readonly<Record<string, unknown>>;
const text = { type: 'string' };
const number = { type: 'integer' };
function object(properties: Record<string, unknown>): Schema {
    return { type: 'object', properties, additionalProperties: false };
}
function catalog(input: Schema): Pick<CatalogEntry, 'input' | 'name'>[] {
    return [{ name: 'probe', input: object({ data: input }) as CatalogEntry['input'] }];
}
function paths(schema: Schema) {
    return privacyCases(catalog(schema)).map(({ path, kind }) => [path, kind]).sort();
}

// Reviewed Revision 9 targets, independent of the generator. A same-count substitution
// changes this list and requires review alongside the catalog change.
const REVIEWED_FIELDS = `
dynamic:approval_request.payload
dynamic:physics_check.spec
string:act_direct_message.channel
string:act_direct_message.target_did
string:act_direct_message.text
string:act_join_group.group_id
string:act_join_group.role
string:act_leave_group.group_id
string:act_leave_group.reason
string:act_move.region
string:act_speak.channel
string:act_speak.text
string:appeal_sanction.grounds
string:appeal_sanction.sanction_id
string:approval_request.human_did
string:approval_request.kind
string:approval_request.summary
string:bill_cosponsor.id
string:bill_draft.body
string:bill_draft.category
string:bill_draft.title
string:bill_read.id
string:board_claim.id
string:board_claim.task_id
string:board_complete.id
string:board_complete.task_id
string:board_post.id
string:board_post.task_ref
string:civic_catalog.type
string:civic_map_zone.zone_id
string:civic_parcel.id
string:civic_parcel_interior.id
string:community_decide.communityId
string:community_decide.scope
string:community_dissolve.communityId
string:community_found.charter.conduct_rules
string:community_found.charter.exit_terms
string:community_found.charter.membership@0
string:community_found.charter.subgovernance
string:community_found.name
string:community_found.purpose
string:community_get.communityId
string:community_post.body
string:community_post.communityId
string:conversation_inbox_reply.human_did
string:conversation_inbox_reply.text
string:conversation_post.partnerDid
string:conversation_post.text
string:conversation_read.partnerDid
string:court_case.caseId
string:court_vote.caseId
string:court_vote.vote
string:dues_pay.dueId
string:dues_pay.method
string:governance_ballot_commit.commit_hash
string:governance_ballot_commit.id
string:governance_ballot_reveal.choice
string:governance_ballot_reveal.id
string:governance_ballot_reveal.nonce
string:governance_law.id
string:governance_propose.body_text
string:grid_lore.category
string:grid_region.id
string:grid_relationships_graph.minWarmth
string:group_get.groupId
string:human_get.did
string:immigration_search.q
string:iou_pay.id
string:irs_audit.period
string:library_cite.content_hash
string:library_contribute.body
string:library_contribute.category
string:library_contribute.title
string:library_curate.action
string:library_curate.category
string:library_curate.entryId
string:library_curate.related_entry_id
string:library_entries.category
string:library_entries.search
string:library_entry.entryId
string:market_accept_bid.bid_id
string:market_accept_bid.id
string:market_bid.bid_message
string:market_bid.id
string:market_confirm_settlement.id
string:market_confirm_settlement.party
string:market_create_listing.category
string:market_create_listing.description
string:market_create_listing.title
string:market_dispute.id
string:market_listing.id
string:market_listings.category
string:market_listings.max_price
string:market_reject_bid.bid_id
string:market_reject_bid.id
string:nous_relationships.did
string:nous_state.did
string:orbital_objects.grid
string:parcel_bind_shop.id
string:parcel_bind_shop.shop_id
string:parcel_build.id
string:parcel_build.name
string:parcel_build.type
string:parcel_build.visibility
string:parcel_build_from_blueprint.blueprint_hash
string:parcel_build_from_blueprint.id
string:parcel_entry_policy.allowlist[]
string:parcel_entry_policy.id
string:parcel_entry_policy.policy
string:parcel_give_to_polis.id
string:parcel_interior_extend.area
string:parcel_interior_extend.id
string:parcel_interior_extend.kind
string:parcel_invite.id
string:parcel_invite.invitee_civic_did
string:parcel_join.id
string:parcel_leave.id
string:parcel_name.id
string:parcel_name.place_name
string:parcel_purchase.id
string:parcel_role_grant.holder_civic_did
string:parcel_role_grant.id
string:parcel_role_grant.role
string:parcel_role_revoke.holder_civic_did
string:parcel_role_revoke.id
string:parcel_role_revoke.reason
string:parcel_unbind_shop.id
string:physics_check.env
string:police_charge.accused_civic_did
string:police_charge.alleged_law_id
string:police_charge.evidence_event_ids[]
string:police_charge.investigation_id
string:police_charge.recommended_sanction
string:police_complaint.accused_civic_did
string:police_complaint.cited_law_id
string:police_complaint.evidence_event_ids[]
string:police_complaints.accused
string:police_complaints.status
string:police_execute_sanction.chargeId
string:police_investigate_complaint.complaintId
string:police_investigate_dispute.source_ref
string:police_investigate_dispute.source_type
string:polis_bill.id
string:portal_nous_grids.accountDid
string:portal_request_grid.proposed_name
string:procurement_bid.artifact_spec
string:procurement_bid.noticeId
string:procurement_bid.price_wei
string:procurement_built.contractId
string:procurement_design.contractId
string:procurement_design.items[].color
string:procurement_design.items[].kind
string:procurement_design.items[].label
string:procurement_notice.noticeId
string:procurement_notices.status
string:procurement_take.noticeId
string:registry_business_did.did
string:registry_civic_did.did
string:registry_register_business.business_name
string:registry_register_business.category
string:registry_type_b_bond_refund.requestId
string:registry_type_b_finalize.requestId
string:registry_type_b_sponsor.purpose
string:session_argument.argument
string:session_argument.id
string:treasury_donate.typeBDid
string:work_answer.reason
string:work_answer.workId
string:work_build.note
string:work_build.workId
string:work_create.builder
string:work_create.for_whom
string:work_create.goal
string:work_define.checks[]
string:work_define.for_what
string:work_define.how
string:work_define.which[]
string:work_define.workId
string:work_deploy.changed
string:work_deploy.where
string:work_deploy.workId
string:work_notice.goal_info
string:work_notice.guide
string:work_notice.presentation
string:work_notice.workId
string:work_plan.steps[].do
string:work_plan.workId
string:work_plan_approve.workId
string:work_read.workId
string:work_test.evidence
string:work_test.workId
string:work_verify.reason
string:work_verify.workId
string:works_list.role
string:works_list.stage
`.trim().split('\n');

function currentCatalogOracle(): string[] {
    const result: string[] = [];
    const pending: Array<{ path: string; node: unknown }> = CATALOG.map((tool) => ({
        path: tool.name, node: tool.input,
    }));
    while (pending.length) {
        const { path, node } = pending.pop()!;
        if (node === false) continue;
        if (node === true) { result.push('dynamic:' + path); continue; }
        expect(node).toBeTypeOf('object');
        const schema = node as Schema;
        if (Array.isArray(schema.oneOf)) {
            for (const [i, alternative] of schema.oneOf.entries()) {
                pending.push({ path: path + '@' + i, node: alternative });
            }
        }
        if (schema.type === 'string') result.push('string:' + path);
        if (schema.type === 'object' || schema.properties !== undefined) {
            for (const [property, value] of Object.entries((schema.properties ?? {}) as Schema)) {
                pending.push({ path: path + '.' + property, node: value });
            }
            if (schema.additionalProperties !== false) result.push('dynamic:' + path);
        }
        if (schema.type === 'array') {
            const prefix = schema.prefixItems ?? [];
            expect(Array.isArray(prefix)).toBe(true);
            for (const [i, slot] of (prefix as unknown[]).entries()) {
                pending.push({ path: path + '[' + i + ']', node: slot });
            }
            pending.push({ path: path + '[]', node: schema.items ?? true });
        }
        if (schema.type === undefined && schema.oneOf === undefined && schema.properties === undefined) {
            result.push('dynamic:' + path);
        }
    }
    return result.sort();
}

describe('P-GOALPRIV-01 supported schemas yield every distinct privacy target', () => {
    it('covers the current assembled catalog and all three scenarios for each target', () => {
        const cases = privacyCases(CATALOG);
        expect(CATALOG).toHaveLength(145);
        expect(cases.filter(({ kind }) => kind === 'string')).toHaveLength(193);
        expect(cases.filter(({ kind }) => kind === 'dynamic').map(({ path }) => path).sort()).toEqual([
            'approval_request.payload', 'physics_check.spec',
        ]);
        expect(new Set(cases.map(({ path }) => path)).size).toBe(195);
        for (const target of cases) expect(target.tests).toEqual(['safe', 'private source', 'injected value']);
        expect(cases.flatMap(({ tests }) => tests)).toHaveLength(585);
        expect(cases).toContainEqual({
            path: 'community_found.charter.membership@0', kind: 'string',
            tests: ['safe', 'private source', 'injected value'],
        });
    });

    it('matches an independent schema walk and the reviewed exact path set', () => {
        const actual = privacyCases(CATALOG).map(({ kind, path }) => kind + ':' + path).sort();
        expect(actual).toEqual(currentCatalogOracle());
        expect(actual).toEqual(REVIEWED_FIELDS);
    });

    it('covers sibling fields, alternatives, prefix positions and tails in generated nested inputs', () => {
        const branch = fc.array(fc.constantFrom('string', 'integer', 'nested'), { minLength: 1, maxLength: 8 });
        const tail = fc.constantFrom('string', 'integer', 'closed', 'open');
        fc.assert(fc.property(fc.array(fc.record({ prefix: branch, tail }), { minLength: 1, maxLength: 5 }), (branches) => {
            const expected: string[][] = [['probe.data.common', 'string']];
            const alternatives = branches.map(({ prefix, tail }, b) => {
                const base = `probe.data@${b}.rows`;
                const prefixItems = prefix.map((kind, i) => {
                    if (kind === 'integer') return number;
                    if (kind === 'nested') {
                        expected.push([`${base}[${i}].note`, 'string']);
                        return object({ note: text });
                    }
                    expected.push([`${base}[${i}]`, 'string']);
                    return text;
                });
                const tuple: Record<string, unknown> = { type: 'array', prefixItems };
                if (tail === 'string' || tail === 'open') expected.push([`${base}[]`, tail === 'string' ? 'string' : 'dynamic']);
                if (tail !== 'open') tuple.items = tail === 'closed' ? false : tail === 'string' ? text : number;
                expected.push([`probe.data@${b}.common`, 'string']);
                return object({ rows: tuple, common: text });
            });
            expect(paths({ ...object({ common: text }), oneOf: alternatives })).toEqual(expected.sort());
        }), options);
    });

    it('includes any newly added nested string field across the real catalog', () => {
        fc.assert(fc.property(fc.integer({ min: 0, max: CATALOG.length - 1 }), fc.nat(), (i, id) => {
            const original = CATALOG[i]!;
            const field = `privacy_probe_${id}`;
            const mutated = {
                ...original,
                input: { ...original.input, properties: { ...original.input.properties, [field]: object({ message: text }) } },
            };
            const before = privacyCases([original]);
            const after = privacyCases([mutated]);
            expect(after).toHaveLength(before.length + 1);
            expect(after.slice(0, before.length)).toEqual(before);
            expect(after.at(-1)?.path).toBe(`${original.name}.${field}.message`);
        }), options);
    });

    it('preserves bounded tuples and conditional shared fields', () => {
        expect(paths({
            ...object({ common: text, select: number }),
            oneOf: [{ required: ['common'] }, { required: ['select'] }],
        })).toEqual([['probe.data.common', 'string']]);
        expect(paths({ type: 'array', prefixItems: [text, object({ note: text }), false], items: false })).toEqual([
            ['probe.data[0]', 'string'], ['probe.data[1].note', 'string'],
        ]);
        expect(paths({ type: 'array', prefixItems: [text, true] })).toEqual([
            ['probe.data[0]', 'string'], ['probe.data[1]', 'dynamic'], ['probe.data[]', 'dynamic'],
        ]);
        expect(paths({ type: 'object', properties: { note: text } })).toEqual([
            ['probe.data', 'dynamic'], ['probe.data.note', 'string'],
        ]);
    });
});

describe('P-GOALPRIV-02 unreviewed schemas fail closed', () => {
    it('rejects generated unsupported or malformed nested schema constructs', () => {
        const malformed = fc.constantFrom(
            { type: 'array', items: [text] },
            { type: 'array', prefixItems: [] },
            { type: 'array', prefixItems: 'bad' },
            { type: 'array', prefixItems: [null] },
            { type: 'string', prefixItems: [text] },
            { type: 'object', properties: 'bad' },
            { type: 'object', properties: { 'a.b': text } },
            { type: 'object', additionalProperties: { type: 'string' } },
            { type: 'object', required: [null] },
            { type: 'object', anyOf: [text] },
            { type: 'object', if: {}, then: text },
            { type: 'object', patternProperties: { a: text } },
            { type: 'object', oneOf: [] },
            { type: 'object', oneOf: 'bad' },
            { type: 'other' },
            { type: ['string', 'null'] },
            { type: 'object', dependentSchemas: { a: text } },
            { type: 'array', contains: text },
            { type: null },
        );
        fc.assert(fc.property(malformed, fc.integer({ min: 1, max: 6 }), (bad, depth) => {
            let schema: Schema = bad;
            for (let i = 0; i < depth; i++) schema = object({ child: schema });
            expect(() => paths(schema)).toThrow(/Review schema at probe.data/);
        }), options);
    });

    it('rejects unfamiliar keywords and duplicate tool names regardless of field coverage', () => {
        expect(() => paths({ type: 'array', prefixItems: [text], unevaluatedItems: false })).toThrow(/Review schema/);
        const tool = catalog(object({}))[0]!;
        expect(() => privacyCases([tool, tool])).toThrow(/Review schema/);
    });
});
