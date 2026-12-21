/**
 * P-REGFLOW-01..03 — Constitutional Portal -> Polis two-gate Nous registration
 * statechart (D-V3-33 / D-V3-36 / D-V3-39 / Phase 54).
 *
 * Correctness-critical Civic-DID issuance gate:
 *   - 10,000 pure charter & transition cases per seed
 *   - 1,250 multi-step stateful sequences (avg ~9 steps -> >10,000 generated actions) per seed
 *   - Verified across 10 seeds (Rule 0.4 / V-5)
 *
 * Exercises the REAL:
 *   - reviewNousRegistration (grid/src/civic-registry/nous-charter-review.ts)
 *   - NousRegistrationStore (grid/src/portal-workflows/nous-registration-store.ts)
 *   - ResidenceStore (grid/src/zoning/residence-store.ts)
 *   - AuditChain (grid/src/audit/chain.ts)
 *   - Fastify POST /api/v1/portal-reviewer/nous-registrations/:requestId/prescreen
 *     separation-of-duties guard (grid/src/api/routes/portal-nous-registration.ts)
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import type { Pool } from 'mysql2/promise';
import { AuditChain } from '../../src/audit/chain.js';
import {
    NousRegistrationStore,
    type NousRegListRow,
    type NousRegStatus,
} from '../../src/portal-workflows/nous-registration-store.js';
import {
    NOUS_REJECT_REASONS,
    type NousRejectReason,
    type NousType,
} from '../../src/portal-workflows/nous-registration-types.js';
import { reviewNousRegistration } from '../../src/civic-registry/nous-charter-review.js';
import { registerPortalNousRegistrationRoutes } from '../../src/api/routes/portal-nous-registration.js';
import type { GridServices } from '../../src/api/server.js';

const SEED = Number(process.env.FC_SEED ?? 20261212);
const PURE_RUNS = Number(process.env.FC_RUNS ?? 10_000);
const SEQ_RUNS = Number(process.env.FC_SEQ_RUNS ?? 1_250);

console.log(`[P-REGFLOW-01..03] seed=${SEED} pureRuns=${PURE_RUNS} seqRuns=${SEQ_RUNS}`);

interface StoredCeremony {
    grid_name: string;
    request_id: string;
    type_b_did: string;
    sponsor_did: string;
    ceremony: 'alpha' | 'beta' | 'gamma';
    status: 'comment_window' | 'issued' | 'rejected';
    bond_amount: number;
    filed_lifetime_tick: number | null;
    eligible_lifetime_tick: number | null;
    approved_registration_id: string | null;
    approval_lifetime_tick: number | null;
}

interface StoredRegRow extends NousRegListRow {
    brain_key_x: string | null;
    brain_pq_kid: string | null;
}

/** Faithful in-memory SQL interpreter for nous_registrations + residence_assignments + human_users. */
function makeInMemoryRegPool() {
    const regs = new Map<string, StoredRegRow>();
    const residences = new Map<string, { grid_name: string; civic_did: string; residence_id: string; assigned_tick: number }>();
    const humanFlags = new Map<string, { frozen: 0 | 1; banned: 0 | 1 }>();
    const ceremonies = new Map<string, StoredCeremony>();
    const members = new Map<string, {grid_name:string;civic_did:string;existence_did:string;status:string;frozen:0|1}>();
    const exile = new Set<string>();

    const query = async (sql: string, params: unknown[] = []): Promise<[unknown, unknown]> => {
        const norm = sql.replace(/\s+/g, ' ').trim();

        if (norm.startsWith('INSERT INTO nous_registrations')) {
            const [request_id, nous_type, registrant_did, nous_did, target_grid, brain_key_x, brain_pq_kid, filed_tick] =
                params as [string, string, string, string, string, string | null, string | null, number];
            if (regs.has(request_id)) {
                const err = new Error('Duplicate entry') as Error & { code: string };
                err.code = 'ER_DUP_ENTRY';
                throw err;
            }
            regs.set(request_id, {
                request_id,
                nous_type,
                registrant_did,
                nous_did,
                target_grid,
                brain_key_x: brain_key_x ?? null,
                brain_pq_kid: brain_pq_kid ?? null,
                status: 'requested',
                reason_code: null,
                filed_tick,
            });
            return [[], {}];
        }

        if (norm.startsWith('SELECT request_id, nous_type, registrant_did, nous_did, target_grid, status FROM nous_registrations WHERE request_id = ? AND target_grid = ?')) {
            const [id, grid] = params as [string, string];
            const r = regs.get(id);
            return [r && r.target_grid === grid ? [{ ...r }] : [], {}];
        }

        if (norm.startsWith('SELECT request_id, nous_type, registrant_did, nous_did, target_grid, status FROM nous_registrations WHERE request_id = ?')) {
            const [id] = params as [string];
            const r = regs.get(id);
            return [r ? [{ ...r }] : [], {}];
        }

        if (norm.includes("FROM nous_registrations WHERE target_grid = ? AND nous_did = ? AND `status` <> 'rejected'")) {
            const [grid, nousDid] = params as [string, string];
            const found = [...regs.values()].find(
                (r) => r.target_grid === grid && r.nous_did === nousDid && r.status !== 'rejected',
            );
            return [found ? [{ ...found }] : [], {}];
        }

        if (norm.startsWith('SELECT brain_key_x, brain_pq_kid,nous_type,registrant_did,request_id FROM nous_registrations')) {
            const [grid, nousDid] = params as [string, string];
            const found = [...regs.values()].find(
                (r) => r.target_grid === grid && r.nous_did === nousDid && r.status === 'approved',
            );
            return [found ? [{brain_key_x:found.brain_key_x,brain_pq_kid:found.brain_pq_kid,nous_type:found.nous_type,registrant_did:found.registrant_did,request_id:found.request_id}] : [], {}];
        }

        if (norm.startsWith('SELECT request_id FROM type_b_registry WHERE grid_name=BINARY ?')) {
            const [grid,ceremonyId,nousDid,registrationId]=params as [string,string,string,string];
            const row=ceremonies.get(ceremonyId);
            const matches=row?.grid_name===grid&&row.request_id===ceremonyId&&row.type_b_did===nousDid&&row.status==='issued'&&(row.ceremony!=='beta'||row.approved_registration_id===registrationId);
            return [matches?[{request_id:row.request_id}]:[],{}];
        }

        if (norm.includes('FROM civic_did_registry WHERE grid_name') && norm.includes('civic_did = BINARY ?')) {
            const [grid,did]=params as [string,string];
            const row=members.get(`${grid}|${did}`);
            return [row?[{...row}]:[],{}];
        }
        if (norm.startsWith('SELECT existence_did,status,frozen FROM civic_did_registry')) {
            const [grid,did]=params as [string,string];
            const row=members.get(`${grid}|${did}`);
            return [row?[{...row}]:[],{}];
        }
        if (norm.startsWith('SELECT grid_name, kind FROM portal_sanction_register')) {
            const [did]=params as [string];
            return [[...exile].filter(key=>key.startsWith(`${did}|`)).map(key=>({grid_name:key.split('|')[1],kind:'exile'})),{}];
        }
        if (norm.startsWith('SELECT * FROM type_b_registry WHERE grid_name=BINARY ?')) {
            const [grid,id,sponsor]=params as [string,string,string];
            const row=ceremonies.get(id);
            return [row?.grid_name===grid&&row.request_id===id&&row.sponsor_did===sponsor&&row.ceremony==='beta'&&row.status==='comment_window'&&row.bond_amount>0?[{...row}]:[],{}];
        }
        if (norm.startsWith('SELECT request_id FROM nous_registrations WHERE target_grid=BINARY ?')) {
            const [grid,nousDid]=params as [string,string];
            return [[...regs.values()].filter(row=>row.target_grid===grid&&row.nous_did===nousDid&&row.status!=='rejected').map(row=>({request_id:row.request_id})),{}];
        }
        if (norm.startsWith('SELECT brain_key_x FROM nous_registrations WHERE request_id=BINARY ?')) {
            const [id,grid]=params as [string,string];
            const row=regs.get(id);
            return [row?.target_grid===grid?[{brain_key_x:row.brain_key_x}]:[],{}];
        }
        if (norm.startsWith('SELECT civic_did FROM civic_did_registry WHERE grid_name=BINARY ? AND existence_did=BINARY ?')) {
            const [grid,existenceDid]=params as [string,string];
            return [[...members.values()].filter(row=>row.grid_name===grid&&row.existence_did===existenceDid).map(row=>({civic_did:row.civic_did})),{}];
        }
        if (norm.startsWith('UPDATE type_b_registry SET approved_registration_id=')) {
            const [registrationId,tick,grid,id]=params as [string,number,string,string];
            const row=ceremonies.get(id);
            if(row?.grid_name===grid){row.approved_registration_id=registrationId;row.approval_lifetime_tick=tick;return [{affectedRows:1},{}];}
            return [{affectedRows:0},{}];
        }
        if (norm==='SET TRANSACTION ISOLATION LEVEL REPEATABLE READ') return [[],{}];

        if (norm.startsWith('SELECT registrant_did FROM nous_registrations')) {
            const [grid, nousDid] = params as [string, string];
            const found = [...regs.values()].find(
                (r) =>
                    r.target_grid === grid &&
                    r.nous_did === nousDid &&
                    r.status === 'approved' &&
                    r.nous_type === 'A' &&
                    r.brain_key_x !== null,
            );
            return [found ? [{ registrant_did: found.registrant_did }] : [], {}];
        }

        if (norm.startsWith("UPDATE nous_registrations SET status = 'polis_pending' WHERE request_id = ? AND target_grid = ? AND status = 'requested'")) {
            const [id, grid] = params as [string, string];
            const r = regs.get(id);
            if (r && r.target_grid === grid && r.status === 'requested') {
                r.status = 'polis_pending';
                return [{ affectedRows: 1 }, {}];
            }
            return [{ affectedRows: 0 }, {}];
        }

        if (norm.startsWith("UPDATE nous_registrations SET status = 'approved' WHERE request_id = ? AND target_grid = ? AND status = 'polis_pending'")) {
            const [id, grid] = params as [string, string];
            const r = regs.get(id);
            if (r && r.target_grid === grid && r.status === 'polis_pending') {
                r.status = 'approved';
                return [{ affectedRows: 1 }, {}];
            }
            return [{ affectedRows: 0 }, {}];
        }

        if (norm.startsWith("UPDATE nous_registrations SET status = 'rejected', reason_code = ? WHERE request_id = ? AND target_grid = ? AND status = 'requested'")) {
            const [reason, id, grid] = params as [string, string, string];
            const r = regs.get(id);
            if (r && r.target_grid === grid && r.status === 'requested') {
                r.status = 'rejected';
                r.reason_code = reason;
                return [{ affectedRows: 1 }, {}];
            }
            return [{ affectedRows: 0 }, {}];
        }

        if (norm.startsWith("UPDATE nous_registrations SET status = 'rejected', reason_code = ? WHERE request_id = ? AND target_grid = ? AND status = 'polis_pending'")) {
            const [reason, id, grid] = params as [string, string, string];
            const r = regs.get(id);
            if (r && r.target_grid === grid && r.status === 'polis_pending') {
                r.status = 'rejected';
                r.reason_code = reason;
                return [{ affectedRows: 1 }, {}];
            }
            return [{ affectedRows: 0 }, {}];
        }

        if (norm.startsWith('INSERT INTO residence_assignments')) {
            const [grid_name, civic_did, residence_id, assigned_tick] = params as [string, string, string, number];
            residences.set(`${grid_name}|${civic_did}`, { grid_name, civic_did, residence_id, assigned_tick });
            return [[], {}];
        }

        if (norm.startsWith('SELECT frozen, banned FROM human_users WHERE did = ?')) {
            const [did] = params as [string];
            const f = humanFlags.get(did) ?? { frozen: 0, banned: 0 };
            return [[f], {}];
        }

        throw new Error(`Unhandled SQL in registration PBT pool: ${norm}`);
    };

    const conn = {
        query,
        beginTransaction: async () => undefined,
        commit: async () => undefined,
        rollback: async () => undefined,
        release: () => undefined,
    };

    return {
        pool: { query, getConnection: async () => conn } as unknown as Pool,
        regs,
        residences,
        humanFlags,
        ceremonies,
        members,
        exile,
    };
}

describe('P-REGFLOW-01..03 — Portal -> Polis registration statechart (D-V3-33)', () => {
    it('P-REGFLOW-01 (pure charter): reviewNousRegistration approves iff all 5 civic preconditions hold (10,000 cases)', () => {
        fc.assert(
            fc.property(
                fc.record({
                    targetsThisGrid: fc.boolean(),
                    sponsorIsActiveCitizen: fc.boolean(),
                    sponsorFrozen: fc.boolean(),
                    sponsorBanned: fc.boolean(),
                    nousAlreadyCitizen: fc.boolean(),
                }),
                (inp) => {
                    const res = reviewNousRegistration(inp);
                    const expectedApproved =
                        inp.targetsThisGrid &&
                        inp.sponsorIsActiveCitizen &&
                        !inp.sponsorFrozen &&
                        !inp.sponsorBanned &&
                        !inp.nousAlreadyCitizen;
                    expect(res.approved).toBe(expectedApproved);
                    if (!res.approved) {
                        if (!inp.targetsThisGrid) {
                            expect(res.reasonCode).toBe('grid_not_accepting');
                        } else {
                            expect(res.reasonCode).toBe('charter_incompatible');
                        }
                    }
                },
            ),
            { seed: SEED, numRuns: PURE_RUNS },
        );
    });

    it('P-REGFLOW-01..02 (stateful store + audit chain): two-gate monotonicity, terminal absorption, single live filing per Nous, and re-file after reject', async () => {
        const operators = ['did:noesis:human:op1', 'did:noesis:human:op2', 'did:noesis:human:op3'] as const;
        const nousPool = ['did:noesis:nous:n1', 'did:noesis:nous:n2', 'did:noesis:nous:n3'] as const;

        type Step =
            | { kind: 'file'; opIdx: number; nousIdx: number; nousType: NousType; keySuffix: string }
            | { kind: 'prescreen'; slot: number; reviewerIdx: number; pass: boolean; reason: NousRejectReason }
            | {
                  kind: 'polis';
                  slot: number;
                  targetsThisGrid: boolean;
                  sponsorActive: boolean;
                  sponsorFrozen: boolean;
                  sponsorBanned: boolean;
                  alreadyCitizen: boolean;
              }
            | { kind: 'unknown_prescreen' }
            | { kind: 'unknown_polis' };

        const stepArb: fc.Arbitrary<Step> = fc.oneof(
            fc.record({
                kind: fc.constant('file' as const),
                opIdx: fc.integer({ min: 0, max: operators.length - 1 }),
                nousIdx: fc.integer({ min: 0, max: nousPool.length - 1 }),
                nousType: fc.constantFrom<NousType>('A', 'B'),
                keySuffix: fc.stringMatching(/^[a-zA-Z0-9_-]{8,16}$/),
            }),
            fc.record({
                kind: fc.constant('prescreen' as const),
                slot: fc.integer({ min: 0, max: 5 }),
                reviewerIdx: fc.integer({ min: 0, max: operators.length - 1 }),
                pass: fc.boolean(),
                reason: fc.constantFrom(...NOUS_REJECT_REASONS),
            }),
            fc.record({
                kind: fc.constant('polis' as const),
                slot: fc.integer({ min: 0, max: 5 }),
                targetsThisGrid: fc.boolean(),
                sponsorActive: fc.boolean(),
                sponsorFrozen: fc.boolean(),
                sponsorBanned: fc.boolean(),
                alreadyCitizen: fc.boolean(),
            }),
            fc.constant<Step>({ kind: 'unknown_prescreen' }),
            fc.constant<Step>({ kind: 'unknown_polis' }),
        );

        await fc.assert(
            fc.asyncProperty(fc.array(stepArb, { minLength: 6, maxLength: 14 }), async (steps) => {
                const { pool, regs, residences } = makeInMemoryRegPool();
                const audit = new AuditChain();
                const store = new NousRegistrationStore(pool, audit);
                const grid = 'genesis';

                interface ModelFiling {
                    requestId: string;
                    nousType: NousType;
                    nousDid: string;
                    registrantDid: string;
                    brainKeyX: string;
                    status: NousRegStatus;
                    prescreenedBy: string | null;
                    polisChecked: boolean;
                }

                const modelFilings: ModelFiling[] = [];
                let tick = 1;

                for (const step of steps) {
                    tick += 1;
                    const auditBefore = audit.length;

                    if (step.kind === 'unknown_prescreen') {
                        const res = await store.preScreen({
                            requestId: '00000000-0000-0000-0000-000000000099',
                            pass: true,
                            tick,
                        });
                        expect(res).toEqual({ ok: false, reason: 'not_found' });
                        expect(audit.length).toBe(auditBefore);
                    } else if (step.kind === 'unknown_polis') {
                        const res = await store.polisReview({
                            requestId: '00000000-0000-0000-0000-000000000099',
                            decision: 'approve',
                            tick,
                        });
                        expect(res).toEqual({ ok: false, reason: 'not_found' });
                        expect(audit.length).toBe(auditBefore);
                    } else if (step.kind === 'file') {
                        const registrantDid = operators[step.opIdx]!;
                        const nousDid = nousPool[step.nousIdx]!;
                        const liveNow = await store.liveForNous(grid, nousDid);
                        const modelLive = modelFilings.find((f) => f.nousDid === nousDid && f.status !== 'rejected');
                        expect(liveNow !== null).toBe(modelLive !== undefined);

                        if (liveNow === null) {
                            const brainKeyX = `key_${step.keySuffix}_${tick}`;
                            const { requestId } = await store.request({
                                type: step.nousType,
                                registrantDid,
                                nousDid,
                                targetGrid: grid,
                                tick,
                                brainKeyX,
                            });
                            modelFilings.push({
                                requestId,
                                nousType: step.nousType,
                                nousDid,
                                registrantDid,
                                brainKeyX,
                                status: 'requested',
                                prescreenedBy: null,
                                polisChecked: false,
                            });
                            expect(audit.length).toBe(auditBefore + 1);
                        }
                    } else if (step.kind === 'prescreen') {
                        if (modelFilings.length === 0) continue;
                        const target = modelFilings[step.slot % modelFilings.length]!;
                        const reviewerDid = operators[step.reviewerIdx]!;

                        // Separation of duties guard (P-REGFLOW-03) before preScreen:
                        if (reviewerDid === target.registrantDid) {
                            expect(audit.length).toBe(auditBefore);
                            continue;
                        }

                        const prevStatus = target.status;
                        const res = await store.preScreen({
                            requestId: target.requestId,
                            pass: step.pass,
                            reason: step.reason,
                            tick,
                        });

                        if (prevStatus !== 'requested') {
                            expect(res).toEqual({ ok: false, reason: 'bad_state' });
                            expect(audit.length).toBe(auditBefore);
                        } else if (step.pass) {
                            expect(res).toEqual({ ok: true, forwarded: true });
                            target.status = 'polis_pending';
                            target.prescreenedBy = reviewerDid;
                            expect(audit.length).toBe(auditBefore + 1);
                        } else {
                            expect(res).toEqual({ ok: true, forwarded: false });
                            target.status = 'rejected';
                            target.prescreenedBy = reviewerDid;
                            expect(audit.length).toBe(auditBefore + 1);
                        }
                    } else if (step.kind === 'polis') {
                        if (modelFilings.length === 0) continue;
                        const target = modelFilings[step.slot % modelFilings.length]!;
                        const prevStatus = target.status;

                        const otherApproved = modelFilings.some(
                            (f) => f.nousDid === target.nousDid && f.status === 'approved',
                        );
                        const verdict = reviewNousRegistration({
                            targetsThisGrid: step.targetsThisGrid,
                            sponsorIsActiveCitizen: step.sponsorActive,
                            sponsorFrozen: step.sponsorFrozen,
                            sponsorBanned: step.sponsorBanned,
                            nousAlreadyCitizen: step.alreadyCitizen || otherApproved,
                        });

                        const res = await store.polisReview({
                            requestId: target.requestId,
                            decision: verdict.approved ? 'approve' : 'reject',
                            reason: verdict.approved ? undefined : verdict.reasonCode,
                            tick,
                        });

                        if (prevStatus !== 'polis_pending') {
                            expect(res).toEqual({ ok: false, reason: 'bad_state' });
                            expect(audit.length).toBe(auditBefore);
                        } else if (verdict.approved && target.nousType === 'B') {
                            // The old direct filing had no prospective ceremony or explicit target approval.
                            // Even a positive charter verdict cannot advance such a Type B row.
                            expect(res).toEqual({ok:false,reason:'bad_state'});
                            expect(audit.length).toBe(auditBefore);
                        } else if (verdict.approved) {
                            expect(res.ok).toBe(true);
                            target.status = 'approved';
                            target.polisChecked = true;
                            // Emits nous.registration_approved + zoning.residence_assigned
                            expect(audit.length).toBe(auditBefore + 2);
                        } else {
                            expect(res).toEqual({ ok: true });
                            target.status = 'rejected';
                            target.polisChecked = true;
                            expect(audit.length).toBe(auditBefore + 1);
                        }
                    }

                    // Global statechart invariants after EVERY step:
                    for (const f of modelFilings) {
                        const row = regs.get(f.requestId);
                        expect(row?.status).toBe(f.status);
                        if (f.status === 'polis_pending') {
                            expect(f.prescreenedBy).not.toBeNull();
                            expect(f.prescreenedBy).not.toBe(f.registrantDid);
                        }
                        if (f.status === 'approved') {
                            // P-REGFLOW-01: approved requires both gates + residence + bound key
                            expect(f.prescreenedBy).not.toBeNull();
                            expect(f.prescreenedBy).not.toBe(f.registrantDid);
                            expect(f.polisChecked).toBe(true);
                            expect(residences.has(`${grid}|${f.nousDid}`)).toBe(true);
                        }
                    }

                    for (const nousDid of nousPool) {
                        // P-REGFLOW-02: at most one live filing per (grid, nousDid)
                        const liveRows = [...regs.values()].filter(
                            (r) => r.target_grid === grid && r.nous_did === nousDid && r.status !== 'rejected',
                        );
                        expect(liveRows.length).toBeLessThanOrEqual(1);

                        const approvedModel = modelFilings.find(
                            (f) => f.nousDid === nousDid && f.status === 'approved',
                        );
                        const keys = await store.approvedBrainKeys(grid, nousDid);
                        if (approvedModel) {
                            expect(keys?.x).toBe(approvedModel.brainKeyX);
                            expect(await store.approvedSponsor(grid, nousDid)).toBe(approvedModel.registrantDid);
                        } else {
                            expect(keys).toBeUndefined();
                        }
                    }
                }
            }),
            { seed: SEED, numRuns: SEQ_RUNS },
        );
    });

    it('P-REGFLOW-01: a Type B key remains unavailable until its exact prospective ceremony and Portal approval have finalized',async()=>{
        const {pool,regs,residences,ceremonies,members,exile}=makeInMemoryRegPool();
        const audit=new AuditChain(),store=new NousRegistrationStore(pool,audit),grid='genesis';
        const ceremonyId='a'.repeat(32),nousDid='did:noesis:nous:typeb:'+'b'.repeat(16),sponsor='did:civic:noesis:genesis:nous:sponsor';
        const passport='did:noesis:nous:sponsor';
        members.set(`${grid}|${sponsor}`,{grid_name:grid,civic_did:sponsor,existence_did:passport,status:'active',frozen:0});
        const ceremony:StoredCeremony={grid_name:grid,request_id:ceremonyId,type_b_did:nousDid,sponsor_did:sponsor,ceremony:'beta',status:'comment_window',bond_amount:1000,filed_lifetime_tick:1,eligible_lifetime_tick:20161,approved_registration_id:null,approval_lifetime_tick:null};
        ceremonies.set(ceremonyId,ceremony);
        const {requestId}=await store.request({type:'B',registrantDid:ceremonyId,nousDid,targetGrid:grid,tick:1,brainKeyX:'key_x',brainPqKid:'pq_key',typeBSponsor:sponsor});
        const approve={requestId,targetGrid:grid,decision:'approve' as const,tick:20161};
        expect(await store.polisReview(approve)).toEqual({ok:false,reason:'bad_state'});
        expect(await store.preScreen({requestId,targetGrid:grid,pass:true,tick:2})).toEqual({ok:true,forwarded:true});
        expect(await store.polisReview(approve)).toEqual({ok:false,reason:'bad_state'});
        expect(await store.polisReview({...approve,typeBApproval:{sponsor,lifetime:()=>20160}})).toEqual({ok:false,reason:'bad_state'});
        exile.add(`${passport}|${grid}`);
        expect(await store.polisReview({...approve,typeBApproval:{sponsor,lifetime:()=>20161}})).toEqual({ok:false,reason:'bad_state'});
        exile.clear();
        expect(await store.polisReview({...approve,typeBApproval:{sponsor,lifetime:()=>20161}})).toMatchObject({ok:true});
        expect(ceremony.approved_registration_id).toBe(requestId);
        expect(ceremony.approval_lifetime_tick).toBe(20161);
        expect(regs.get(requestId)?.status).toBe('approved');
        expect(residences.has(`${grid}|${nousDid}`)).toBe(true);
        expect(await store.approvedBrainKeys(grid,nousDid)).toBeUndefined();
        expect(await store.approvedSponsor(grid,nousDid)).toBeNull();
        // A simulated durable registry transition supplies the source of the read gate;
        // changing any of its recorded scope fields must still hold Civic-DID issuance.
        ceremony.status='issued';
        ceremony.approved_registration_id='foreign';
        expect(await store.approvedBrainKeys(grid,nousDid)).toBeUndefined();
        ceremony.approved_registration_id=requestId;
        ceremony.grid_name='other';
        expect(await store.approvedBrainKeys(grid,nousDid)).toBeUndefined();
        ceremony.grid_name=grid;
        ceremony.type_b_did='did:noesis:nous:other';
        expect(await store.approvedBrainKeys(grid,nousDid)).toBeUndefined();
        ceremony.type_b_did=nousDid;
        expect(await store.approvedBrainKeys(grid,nousDid)).toEqual({x:'key_x',pqKid:'pq_key'});
        expect(await store.approvedSponsor(grid,nousDid)).toBeNull();
        // Generated variations of the same durable approval must not authorize a
        // different Grid, ceremony, existence DID, state or approved request.
        await fc.assert(fc.asyncProperty(fc.record({grid:fc.boolean(),ceremony:fc.boolean(),did:fc.boolean(),issued:fc.boolean(),approval:fc.boolean()}),async variant=>{
            ceremony.grid_name=variant.grid?grid:'other';
            ceremony.request_id=variant.ceremony?ceremonyId:'c'.repeat(32);
            ceremony.type_b_did=variant.did?nousDid:'did:noesis:nous:other';
            ceremony.status=variant.issued?'issued':'comment_window';
            ceremony.approved_registration_id=variant.approval?requestId:null;
            const allowed=variant.grid&&variant.ceremony&&variant.did&&variant.issued&&variant.approval;
            expect(await store.approvedBrainKeys(grid,nousDid)).toEqual(allowed?{x:'key_x',pqKid:'pq_key'}:undefined);
            expect(await store.approvedSponsor(grid,nousDid)).toBeNull();
        }),{seed:SEED,numRuns:PURE_RUNS});
    });

    it('P-REGFLOW-03 (real Fastify reviewer route): self-review is refused with 403 self_review_forbidden while distinct Tier-5 reviewer succeeds', async () => {
        const prevFlag = process.env.GRID_PORTAL_MANAGER_ENABLED;
        process.env.GRID_PORTAL_MANAGER_ENABLED = 'true';
        try {
            const { pool, regs, residences, humanFlags } = makeInMemoryRegPool();
            const audit = new AuditChain();
            const store = new NousRegistrationStore(pool, audit);

            const app = Fastify();
            await app.register(cookie);
            let activeReviewer = 'did:noesis:human:op1';
            let callTick = 10;
            app.addHook('preHandler', async (req) => {
                (req as unknown as { didContext: { operatorDid: string; operatorTier: number } }).didContext = {
                    operatorDid: activeReviewer,
                    operatorTier: 5,
                };
            });

            const activeCitizens = new Set<string>(['did:noesis:human:op1', 'did:noesis:human:op2']);
            const services = {
                gridName: 'genesis',
                pool,
                audit,
                currentTick: () => callTick,
                civicDidStore: {
                    getByExistenceDid: async (_grid: string, did: string) =>
                        activeCitizens.has(did) ? { status: 'active' } : null,
                },
            } as unknown as GridServices;

            registerPortalNousRegistrationRoutes(app, services);
            await app.ready();

            await fc.assert(
                fc.asyncProperty(
                    fc.constantFrom('did:noesis:human:op1', 'did:noesis:human:op2'),
                    fc.constantFrom('did:noesis:human:op1', 'did:noesis:human:op2'),
                    fc.boolean(),
                    fc.stringMatching(/^[a-z0-9]{6,12}$/),
                    async (sponsorDid, reviewerDid, pass, slug) => {
                        regs.clear();
                        residences.clear();
                        activeCitizens.clear();
                        activeCitizens.add('did:noesis:human:op1');
                        activeCitizens.add('did:noesis:human:op2');
                        humanFlags.set(sponsorDid, { frozen: 0, banned: 0 });
                        callTick += 1;
                        const nousDid = `did:noesis:nous:${slug}`;
                        const { requestId } = await store.request({
                            type: 'A',
                            registrantDid: sponsorDid,
                            nousDid,
                            targetGrid: 'genesis',
                            tick: callTick,
                            brainKeyX: 'x_key_test',
                        });
                        const auditBefore = audit.length;
                        activeReviewer = reviewerDid;

                        const res = await app.inject({
                            method: 'POST',
                            url: `/api/v1/portal-reviewer/nous-registrations/${requestId}/prescreen`,
                            payload: { pass, reason: 'prescreen_sybil' },
                        });

                        const afterRow = await store.get(requestId);
                        if (reviewerDid === sponsorDid) {
                            expect(res.statusCode).toBe(403);
                            expect(res.json()).toEqual({ error: 'self_review_forbidden' });
                            expect(afterRow?.status).toBe('requested');
                            expect(audit.length).toBe(auditBefore);
                        } else {
                            expect(res.statusCode).toBe(201);
                            if (pass) {
                                expect(afterRow?.status).toBe('approved');
                                activeCitizens.add(nousDid);
                            } else {
                                expect(afterRow?.status).toBe('rejected');
                            }
                        }
                    },
                ),
                { seed: SEED, numRuns: 1_000 },
            );

            await app.close();
        } finally {
            if (prevFlag === undefined) delete process.env.GRID_PORTAL_MANAGER_ENABLED;
            else process.env.GRID_PORTAL_MANAGER_ENABLED = prevFlag;
        }
    });
});
