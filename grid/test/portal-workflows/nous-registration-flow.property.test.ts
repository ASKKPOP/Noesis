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

interface StoredRegRow extends NousRegListRow {
    brain_key_x: string | null;
    brain_pq_kid: string | null;
}

/** Faithful in-memory SQL interpreter for nous_registrations + residence_assignments + human_users. */
function makeInMemoryRegPool() {
    const regs = new Map<string, StoredRegRow>();
    const residences = new Map<string, { grid_name: string; civic_did: string; residence_id: string; assigned_tick: number }>();
    const humanFlags = new Map<string, { frozen: 0 | 1; banned: 0 | 1 }>();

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

        if (norm.startsWith('SELECT brain_key_x, brain_pq_kid FROM nous_registrations')) {
            const [grid, nousDid] = params as [string, string];
            const found = [...regs.values()].find(
                (r) => r.target_grid === grid && r.nous_did === nousDid && r.status === 'approved',
            );
            return [found ? [{ brain_key_x: found.brain_key_x, brain_pq_kid: found.brain_pq_kid }] : [], {}];
        }

        if (norm.startsWith('SELECT registrant_did FROM nous_registrations')) {
            const [grid, nousDid] = params as [string, string];
            const found = [...regs.values()].find(
                (r) =>
                    r.target_grid === grid &&
                    r.nous_did === nousDid &&
                    r.status === 'approved' &&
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
