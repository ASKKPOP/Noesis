/**
 * P-TYPEBREG-01..06 — Phase 37b Type B Naturalization Ceremonies & Anti-Sybil
 * Sponsorship Bond Lifecycle (D-V3-25, D-V3-28, D-V3-33).
 *
 * Class A (correctness-critical Civic-DID issuance & bond escrow):
 *   - P-TYPEBREG-01: Deliberate latency (CHARTER_REVIEW_TICKS = 20,160;
 *                    SPONSOR_COMMENT_TICKS = 20,160; REFUND_ELIGIBLE_TICKS = 1,051,200).
 *   - P-TYPEBREG-02: Quarterly charter rate limit (CHARTER_QUARTER_LIMIT = 5
 *                    within CHARTER_QUARTER_TICKS = 259,200).
 *   - P-TYPEBREG-03: Nonlinear anti-sybil bond floor (D-V3-25):
 *                    requiredBond(n) = 1000 * (n + 1)^2.
 *   - P-TYPEBREG-04: At-most-once, mutually exclusive bond disposition
 *                    (refundBond vs slashBond, zeroing bond_amount on success).
 *   - P-TYPEBREG-05: Ceremony isolation (alpha vs beta) & v3.0 Polis-gamma
 *                    403 forbidden_in_v3.0 hard gate (D-V3-28).
 *   - P-TYPEBREG-06: Audit emission iff state transition commits, with SHA-256
 *                    hashed DIDs only (no plaintext DIDs in audit payloads).
 *
 * Exercises the REAL:
 *   - TypeBRegistryStore (grid/src/typeb/type-b-registry-store.ts)
 *   - requiredBond, prospectiveTypeBDid, constants (grid/src/typeb/registry-types.ts)
 *   - registerRegistryTypeBRoutes (grid/src/api/routes/registry-type-b.ts)
 *   - AuditChain (grid/src/audit/chain.ts)
 *
 * Replay/resize with FC_SEED / FC_RUNS / FC_SEQ_RUNS / FC_ROUTE_RUNS.
 */
import { createHash } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import Fastify from 'fastify';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { AuditChain } from '../../src/audit/chain.js';
import {
    TypeBRegistryStore,
    type RegistryRequestRow,
} from '../../src/typeb/type-b-registry-store.js';
import {
    CHARTER_QUARTER_LIMIT,
    CHARTER_QUARTER_TICKS,
    CHARTER_REVIEW_TICKS,
    REFUND_ELIGIBLE_TICKS,
    SPONSOR_BOND_BASE,
    SPONSOR_COMMENT_TICKS,
    prospectiveTypeBDid,
    requiredBond,
} from '../../src/typeb/registry-types.js';
import { registerRegistryTypeBRoutes } from '../../src/api/routes/registry-type-b.js';
import type { GridServices } from '../../src/api/server.js';
import type { DIDContext } from '../../src/api/preHandlers/types.js';
import { makeAccountsPool } from '../helpers/accounts-pool.js';

const SEED = Number(process.env.FC_SEED ?? 20261213);
const PURE_RUNS = Number(process.env.FC_RUNS ?? 2_000);
const SEQ_RUNS = Number(process.env.FC_SEQ_RUNS ?? 1_250);
const ROUTE_RUNS = Number(process.env.FC_ROUTE_RUNS ?? 1_000);

console.log(
    `[P-TYPEBREG-01..06] seed=${SEED} pureRuns=${PURE_RUNS} seqRuns=${SEQ_RUNS} routeRuns=${ROUTE_RUNS}`,
);

const GRID = 'genesis';
const HEX64_RE = /^[0-9a-f]{64}$/;
const sha256Hex = (s: string): string => createHash('sha256').update(s).digest('hex');

interface StoredRegistryRow extends RegistryRequestRow {
    grid_name: string;
    purpose: string;
}

/** Faithful in-memory SQL interpreter for the type_b_registry table (with FOR UPDATE tx support). */
function makeInMemoryRegistryPool() {
    let rows = new Map<string, StoredRegistryRow>();
    const keyOf = (gridName: string, reqId: string): string => `${gridName}:${reqId}`;
    const cloneRows = (src: Map<string, StoredRegistryRow>): Map<string, StoredRegistryRow> => {
        const copy = new Map<string, StoredRegistryRow>();
        for (const [k, v] of src.entries()) copy.set(k, { ...v });
        return copy;
    };

    const query = async (sql: string, params: unknown[] = []): Promise<[unknown, unknown]> => {
        const norm = sql.replace(/\s+/g, ' ').trim();

        if (norm.startsWith('SELECT request_id, ceremony, status, type_b_did, sponsor_did, eligible_tick, bond_amount, filed_tick FROM type_b_registry WHERE grid_name = ? AND request_id = ? LIMIT 1')) {
            const [gridName, reqId] = params as [string, string];
            const found = rows.get(keyOf(gridName, reqId));
            return [found ? [{ ...found }] : [], {}];
        }

        if (norm.startsWith("SELECT COUNT(*) AS n FROM type_b_registry WHERE grid_name = ? AND ceremony = 'alpha' AND filed_tick >= ?")) {
            const [gridName, minTick] = params as [string, number];
            let n = 0;
            for (const r of rows.values()) {
                if (r.grid_name === gridName && r.ceremony === 'alpha' && r.filed_tick >= minTick) n++;
            }
            return [[{ n }], {}];
        }

        if (norm.startsWith("SELECT COUNT(*) AS n FROM type_b_registry WHERE grid_name = ? AND status = 'issued'")) {
            const [gridName] = params as [string];
            let n = 0;
            for (const r of rows.values()) {
                if (r.grid_name === gridName && r.status === 'issued') n++;
            }
            return [[{ n }], {}];
        }

        if (norm.startsWith('INSERT INTO type_b_registry (grid_name, request_id, ceremony, status, type_b_did, sponsor_did, purpose, filed_tick, eligible_tick)')) {
            const [gridName, reqId, typeBDid, sponsorDid, purpose, filedTick, eligibleTick] = params as [
                string, string, string, string, string, number, number,
            ];
            const isGamma = norm.includes("'gamma'");
            const k = keyOf(gridName, reqId);
            if (rows.has(k)) throw new Error('ER_DUP_ENTRY');
            rows.set(k, {
                grid_name: gridName,
                request_id: reqId,
                ceremony: isGamma ? 'gamma' : 'alpha',
                status: isGamma ? 'issued' : 'pending_review',
                type_b_did: typeBDid,
                sponsor_did: sponsorDid,
                purpose,
                bond_amount: 0,
                filed_tick: filedTick,
                eligible_tick: eligibleTick,
            });
            return [{ affectedRows: 1 }, {}];
        }

        if (norm.startsWith('INSERT INTO type_b_registry (grid_name, request_id, ceremony, status, type_b_did, sponsor_did, purpose, bond_amount, filed_tick, eligible_tick)')) {
            const [gridName, reqId, typeBDid, sponsorDid, purpose, bondAmount, filedTick, eligibleTick] = params as [
                string, string, string, string, string, number, number, number,
            ];
            const k = keyOf(gridName, reqId);
            if (rows.has(k)) throw new Error('ER_DUP_ENTRY');
            rows.set(k, {
                grid_name: gridName,
                request_id: reqId,
                ceremony: 'beta',
                status: 'comment_window',
                type_b_did: typeBDid,
                sponsor_did: sponsorDid,
                purpose,
                bond_amount: bondAmount,
                filed_tick: filedTick,
                eligible_tick: eligibleTick,
            });
            return [{ affectedRows: 1 }, {}];
        }

        if (norm.startsWith("UPDATE type_b_registry SET status = 'issued' WHERE grid_name = ? AND request_id = ?")) {
            const [gridName, reqId] = params as [string, string];
            const existing = rows.get(keyOf(gridName, reqId));
            const wantCeremony = norm.includes("ceremony = 'alpha'")
                ? 'alpha'
                : norm.includes("ceremony = 'beta'")
                    ? 'beta'
                    : null;
            const wantStatus = norm.includes("status = 'pending_review'")
                ? 'pending_review'
                : norm.includes("status = 'comment_window'")
                    ? 'comment_window'
                    : null;
            if (
                existing
                && (wantCeremony === null || existing.ceremony === wantCeremony)
                && (wantStatus === null || existing.status === wantStatus)
            ) {
                existing.status = 'issued';
                return [{ affectedRows: 1 }, {}];
            }
            return [{ affectedRows: 0 }, {}];
        }

        if (norm.startsWith('UPDATE type_b_registry SET bond_amount = 0 WHERE grid_name = ? AND request_id = ?')) {
            const [gridName, reqId] = params as [string, string];
            const existing = rows.get(keyOf(gridName, reqId));
            const wantBeta = norm.includes("ceremony = 'beta'");
            const wantIssued = norm.includes("status = 'issued'");
            const wantPosBond = norm.includes('bond_amount > 0');
            if (
                existing
                && (!wantBeta || existing.ceremony === 'beta')
                && (!wantIssued || existing.status === 'issued')
                && (!wantPosBond || existing.bond_amount > 0)
            ) {
                existing.bond_amount = 0;
                return [{ affectedRows: 1 }, {}];
            }
            return [{ affectedRows: 0 }, {}];
        }

        throw new Error(`Unexpected SQL in TypeBRegistry in-memory pool: ${norm}`);
    };

    const getConnection = async () => {
        let txSnapshot: Map<string, StoredRegistryRow> | null = null;
        return {
            query,
            beginTransaction: async () => {
                txSnapshot = cloneRows(rows);
            },
            commit: async () => {
                txSnapshot = null;
            },
            rollback: async () => {
                if (txSnapshot !== null) {
                    rows = txSnapshot;
                    txSnapshot = null;
                }
            },
            release: () => {
                txSnapshot = null;
            },
        };
    };

    const snapshot = (): string =>
        JSON.stringify([...rows.entries()].sort(([a], [b]) => a.localeCompare(b)));

    return {
        pool: { query, getConnection } as unknown as Pool,
        rows,
        getRow: (reqId: string): StoredRegistryRow | undefined => {
            const found = rows.get(keyOf(GRID, reqId));
            return found ? { ...found } : undefined;
        },
        snapshot,
    };
}

function assertHashedAuditPayload(
    payload: Record<string, unknown>,
    sponsorDid: string,
    typeBDid: string,
    expectedTick: number,
    expectedBond?: number,
): void {
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain(sponsorDid);
    expect(serialized).not.toContain(typeBDid);
    expect(serialized).not.toContain('did:civic:');
    expect(serialized).not.toContain('did:noesis:');
    expect(payload.sponsor_did_hash).toBe(sha256Hex(sponsorDid));
    expect(payload.type_b_did_hash).toBe(sha256Hex(typeBDid));
    expect(HEX64_RE.test(String(payload.sponsor_did_hash))).toBe(true);
    expect(HEX64_RE.test(String(payload.type_b_did_hash))).toBe(true);
    expect(payload.tick).toBe(expectedTick);
    if (expectedBond !== undefined) {
        expect(payload.bond_amount).toBe(expectedBond);
    }
}

describe('P-TYPEBREG-03: requiredBond & prospectiveTypeBDid (pure)', () => {
    it('requiredBond(n) = 1000 * (n + 1)^2, >= 1000, strictly increasing', () => {
        fc.assert(
            fc.property(fc.integer({ min: 0, max: 10_000 }), (n) => {
                const floor = requiredBond(n);
                expect(floor).toBe(SPONSOR_BOND_BASE * (n + 1) * (n + 1));
                expect(floor).toBeGreaterThanOrEqual(SPONSOR_BOND_BASE);
                expect(requiredBond(n + 1)).toBeGreaterThan(floor);
            }),
            { seed: SEED, numRuns: PURE_RUNS },
        );
    });

    it('prospectiveTypeBDid is deterministic and formatted as did:noesis:nous:typeb:<16-hex>', () => {
        fc.assert(
            fc.property(
                fc.constantFrom('did:civic:noesis:alice', 'did:civic:noesis:bob', 'did:civic:noesis:carol'),
                fc.string({ minLength: 1, maxLength: 40 }),
                fc.integer({ min: 0, max: 5_000_000 }),
                (sponsor, purpose, tick) => {
                    const d1 = prospectiveTypeBDid(sponsor, purpose, tick);
                    const d2 = prospectiveTypeBDid(sponsor, purpose, tick);
                    expect(d1).toBe(d2);
                    expect(d1).toMatch(/^did:noesis:nous:typeb:[0-9a-f]{16}$/);
                },
            ),
            { seed: SEED, numRuns: PURE_RUNS },
        );
    });
});

type Action =
    | { kind: 'advance'; delta: number }
    | { kind: 'file_charter'; sponsorIdx: number }
    | { kind: 'approve_charter'; targetIdx: number }
    | { kind: 'post_bond'; sponsorIdx: number; deltaFromFloor: number }
    | { kind: 'finalize_sponsor'; targetIdx: number }
    | { kind: 'refund_bond'; targetIdx: number; meetsMinimums: boolean }
    | { kind: 'slash_bond'; targetIdx: number };

const SPONSORS = [
    'did:civic:noesis:sponsor1',
    'did:civic:noesis:sponsor2',
    'did:civic:noesis:sponsor3',
] as const;

const actionArb: fc.Arbitrary<Action> = fc.oneof(
    {
        weight: 3,
        arbitrary: fc.record({
            kind: fc.constant('advance' as const),
            delta: fc.constantFrom(
                1,
                100,
                CHARTER_REVIEW_TICKS - 1,
                CHARTER_REVIEW_TICKS,
                CHARTER_QUARTER_TICKS + 1,
                REFUND_ELIGIBLE_TICKS - 1,
                REFUND_ELIGIBLE_TICKS,
            ),
        }),
    },
    {
        weight: 4,
        arbitrary: fc.record({
            kind: fc.constant('file_charter' as const),
            sponsorIdx: fc.integer({ min: 0, max: SPONSORS.length - 1 }),
        }),
    },
    {
        weight: 3,
        arbitrary: fc.record({
            kind: fc.constant('approve_charter' as const),
            targetIdx: fc.integer({ min: 0, max: 10 }),
        }),
    },
    {
        weight: 4,
        arbitrary: fc.record({
            kind: fc.constant('post_bond' as const),
            sponsorIdx: fc.integer({ min: 0, max: SPONSORS.length - 1 }),
            deltaFromFloor: fc.constantFrom(-1000, -1, 0, 1, 500),
        }),
    },
    {
        weight: 4,
        arbitrary: fc.record({
            kind: fc.constant('finalize_sponsor' as const),
            targetIdx: fc.integer({ min: 0, max: 5 }),
        }),
    },
    {
        weight: 4,
        arbitrary: fc.record({
            kind: fc.constant('refund_bond' as const),
            targetIdx: fc.integer({ min: 0, max: 5 }),
            meetsMinimums: fc.boolean(),
        }),
    },
    {
        weight: 4,
        arbitrary: fc.record({
            kind: fc.constant('slash_bond' as const),
            targetIdx: fc.integer({ min: 0, max: 5 }),
        }),
    },
);

describe('P-TYPEBREG-01..06: TypeBRegistryStore stateful lifecycle + AuditChain', () => {
    it('preserves latency, quarterly cap, bond floor, at-most-once disposition, ceremony isolation, and hashed audit', async () => {
        const cov = {
            charterOk: 0,
            charterRateLimited: 0,
            approveOk: 0,
            approveTooEarly: 0,
            approveWrongCeremony: 0,
            bondOk: 0,
            bondInsufficient: 0,
            finalizeOk: 0,
            finalizeTooEarly: 0,
            finalizeWrongCeremony: 0,
            refundOk: 0,
            refundTooEarly: 0,
            refundMinUnmet: 0,
            refundAlreadyDisposed: 0,
            refundWrongCeremony: 0,
            slashOk: 0,
            slashAlreadyDisposed: 0,
            slashWrongCeremony: 0,
        };

        await fc.assert(
            fc.asyncProperty(
                fc.array(actionArb, { minLength: 10, maxLength: 28 }),
                async (actions) => {
                    const db = makeInMemoryRegistryPool();
                    const audit = new AuditChain();
                    const store = new TypeBRegistryStore(db.pool, audit);

                    let tick = 10;
                    let purposeSeq = 0;
                    const createdIds: string[] = [];
                    const disposition = new Map<string, 'none' | 'refunded' | 'slashed'>();
                    const postedBond = new Map<string, number>();

                    for (const act of actions) {
                        const auditBefore = audit.length;
                        const snapBefore = db.snapshot();

                        if (act.kind === 'advance') {
                            tick += act.delta;
                            continue;
                        }

                        if (act.kind === 'file_charter') {
                            const sponsorDid = SPONSORS[act.sponsorIdx]!;
                            const purpose = `charter-${++purposeSeq}`;
                            const inQuarterBefore = await store.alphaThisQuarter(GRID, tick);
                            const res = await store.fileCharter({
                                gridName: GRID,
                                sponsorDid,
                                purpose,
                                tick,
                            });
                            // P-TYPEBREG-06: fileCharter never emits an audit event.
                            expect(audit.length).toBe(auditBefore);
                            if (inQuarterBefore >= CHARTER_QUARTER_LIMIT) {
                                // P-TYPEBREG-02
                                cov.charterRateLimited++;
                                expect(res).toBeNull();
                                expect(db.snapshot()).toBe(snapBefore);
                            } else {
                                cov.charterOk++;
                                expect(res).not.toBeNull();
                                expect(res!.eligibleTick).toBe(tick + CHARTER_REVIEW_TICKS);
                                createdIds.push(res!.requestId);
                                disposition.set(res!.requestId, 'none');
                                const row = db.getRow(res!.requestId);
                                expect(row?.ceremony).toBe('alpha');
                                expect(row?.status).toBe('pending_review');
                                expect(await store.alphaThisQuarter(GRID, tick)).toBeLessThanOrEqual(
                                    CHARTER_QUARTER_LIMIT,
                                );
                            }
                            continue;
                        }

                        if (act.kind === 'post_bond') {
                            const sponsorDid = SPONSORS[act.sponsorIdx]!;
                            const purpose = `sponsor-${++purposeSeq}`;
                            const activeCount = await store.activeTypeBCount(GRID);
                            const floor = requiredBond(activeCount);
                            const bondAmount = Math.max(0, floor + act.deltaFromFloor);
                            const res = await store.postSponsorBond({
                                gridName: GRID,
                                sponsorDid,
                                purpose,
                                bondAmount,
                                activeTypeBCount: activeCount,
                                tick,
                            });
                            if (bondAmount < floor) {
                                // P-TYPEBREG-03 & P-TYPEBREG-06
                                cov.bondInsufficient++;
                                expect(res).toBeNull();
                                expect(db.snapshot()).toBe(snapBefore);
                                expect(audit.length).toBe(auditBefore);
                            } else {
                                cov.bondOk++;
                                expect(res).not.toBeNull();
                                expect(res!.eligibleTick).toBe(tick + SPONSOR_COMMENT_TICKS);
                                createdIds.push(res!.requestId);
                                disposition.set(res!.requestId, 'none');
                                postedBond.set(res!.requestId, bondAmount);
                                const row = db.getRow(res!.requestId);
                                expect(row?.ceremony).toBe('beta');
                                expect(row?.status).toBe('comment_window');
                                expect(row?.bond_amount).toBe(bondAmount);
                                // P-TYPEBREG-06
                                expect(audit.length).toBe(auditBefore + 1);
                                const ev = audit.query({ eventType: 'registry.sponsorship_bond_posted' }).at(-1)!;
                                assertHashedAuditPayload(
                                    ev.payload as Record<string, unknown>,
                                    sponsorDid,
                                    res!.typeBDid,
                                    tick,
                                    bondAmount,
                                );
                            }
                            continue;
                        }

                        const reqId =
                            createdIds.length > 0
                                ? createdIds[act.targetIdx % createdIds.length]!
                                : 'nonexistent-req';
                        const before = db.getRow(reqId);

                        if (act.kind === 'approve_charter') {
                            const res = await store.approveCharter({ gridName: GRID, requestId: reqId, tick });
                            if (!before || before.ceremony !== 'alpha') {
                                if (before?.ceremony === 'beta') cov.approveWrongCeremony++;
                                expect(res).toEqual({ ok: false, reason: 'not_found' });
                                expect(db.snapshot()).toBe(snapBefore);
                                expect(audit.length).toBe(auditBefore);
                            } else if (before.status !== 'pending_review') {
                                expect(res).toEqual({ ok: false, reason: 'bad_state' });
                                expect(db.snapshot()).toBe(snapBefore);
                                expect(audit.length).toBe(auditBefore);
                            } else if (tick < before.eligible_tick) {
                                // P-TYPEBREG-01
                                cov.approveTooEarly++;
                                expect(res).toEqual({ ok: false, reason: 'too_early' });
                                expect(db.snapshot()).toBe(snapBefore);
                                expect(audit.length).toBe(auditBefore);
                            } else {
                                cov.approveOk++;
                                expect(res).toEqual({ ok: true, typeBDid: before.type_b_did });
                                expect(db.getRow(reqId)?.status).toBe('issued');
                                expect(audit.length).toBe(auditBefore + 1);
                                const ev = audit.query({ eventType: 'registry.type_b_chartered' }).at(-1)!;
                                assertHashedAuditPayload(
                                    ev.payload as Record<string, unknown>,
                                    before.sponsor_did,
                                    before.type_b_did,
                                    tick,
                                );
                            }
                            continue;
                        }

                        if (act.kind === 'finalize_sponsor') {
                            const res = await store.finalizeSponsorship({ gridName: GRID, requestId: reqId, tick });
                            if (!before || before.ceremony !== 'beta') {
                                if (before?.ceremony === 'alpha') cov.finalizeWrongCeremony++;
                                expect(res).toEqual({ ok: false, reason: 'not_found' });
                                expect(db.snapshot()).toBe(snapBefore);
                                expect(audit.length).toBe(auditBefore);
                            } else if (before.status !== 'comment_window') {
                                expect(res).toEqual({ ok: false, reason: 'bad_state' });
                                expect(db.snapshot()).toBe(snapBefore);
                                expect(audit.length).toBe(auditBefore);
                            } else if (tick < before.eligible_tick) {
                                // P-TYPEBREG-01
                                cov.finalizeTooEarly++;
                                expect(res).toEqual({ ok: false, reason: 'too_early' });
                                expect(db.snapshot()).toBe(snapBefore);
                                expect(audit.length).toBe(auditBefore);
                            } else {
                                cov.finalizeOk++;
                                expect(res).toEqual({ ok: true, typeBDid: before.type_b_did });
                                expect(db.getRow(reqId)?.status).toBe('issued');
                                expect(audit.length).toBe(auditBefore + 1);
                                const ev = audit.query({ eventType: 'registry.type_b_sponsored' }).at(-1)!;
                                assertHashedAuditPayload(
                                    ev.payload as Record<string, unknown>,
                                    before.sponsor_did,
                                    before.type_b_did,
                                    tick,
                                );
                            }
                            continue;
                        }

                        if (act.kind === 'refund_bond') {
                            const res = await store.refundBond({
                                gridName: GRID,
                                requestId: reqId,
                                meetsMinimums: act.meetsMinimums,
                                tick,
                            });
                            if (!before || before.ceremony !== 'beta') {
                                if (before?.ceremony === 'alpha') cov.refundWrongCeremony++;
                                expect(res).toEqual({ ok: false, reason: 'not_found' });
                                expect(db.snapshot()).toBe(snapBefore);
                                expect(audit.length).toBe(auditBefore);
                            } else if (before.status !== 'issued' || before.bond_amount <= 0) {
                                if (before.status === 'issued' && before.bond_amount === 0) {
                                    cov.refundAlreadyDisposed++;
                                }
                                expect(res).toEqual({ ok: false, reason: 'bad_state' });
                                expect(db.snapshot()).toBe(snapBefore);
                                expect(audit.length).toBe(auditBefore);
                            } else if (tick < before.filed_tick + REFUND_ELIGIBLE_TICKS) {
                                cov.refundTooEarly++;
                                expect(res).toEqual({ ok: false, reason: 'too_early' });
                                expect(db.snapshot()).toBe(snapBefore);
                                expect(audit.length).toBe(auditBefore);
                            } else if (!act.meetsMinimums) {
                                cov.refundMinUnmet++;
                                expect(res).toEqual({ ok: false, reason: 'minimums_unmet' });
                                expect(db.snapshot()).toBe(snapBefore);
                                expect(audit.length).toBe(auditBefore);
                            } else {
                                cov.refundOk++;
                                expect(disposition.get(reqId)).toBe('none');
                                expect(res).toEqual({
                                    ok: true,
                                    amount: postedBond.get(reqId),
                                    sponsorDid: before.sponsor_did,
                                });
                                expect(db.getRow(reqId)?.bond_amount).toBe(0);
                                disposition.set(reqId, 'refunded');
                                expect(audit.length).toBe(auditBefore + 1);
                                const ev = audit.query({ eventType: 'registry.sponsorship_bond_refunded' }).at(-1)!;
                                assertHashedAuditPayload(
                                    ev.payload as Record<string, unknown>,
                                    before.sponsor_did,
                                    before.type_b_did,
                                    tick,
                                    postedBond.get(reqId),
                                );
                            }
                            continue;
                        }

                        if (act.kind === 'slash_bond') {
                            const res = await store.slashBond({ gridName: GRID, requestId: reqId, tick });
                            if (!before || before.ceremony !== 'beta') {
                                if (before?.ceremony === 'alpha') cov.slashWrongCeremony++;
                                expect(res).toEqual({ ok: false, reason: 'not_found' });
                                expect(db.snapshot()).toBe(snapBefore);
                                expect(audit.length).toBe(auditBefore);
                            } else if (before.status !== 'issued' || before.bond_amount <= 0) {
                                if (before.status === 'issued' && before.bond_amount === 0) {
                                    cov.slashAlreadyDisposed++;
                                }
                                expect(res).toEqual({ ok: false, reason: 'bad_state' });
                                expect(db.snapshot()).toBe(snapBefore);
                                expect(audit.length).toBe(auditBefore);
                            } else {
                                cov.slashOk++;
                                expect(disposition.get(reqId)).toBe('none');
                                expect(res).toEqual({ ok: true, amount: postedBond.get(reqId) });
                                expect(db.getRow(reqId)?.bond_amount).toBe(0);
                                disposition.set(reqId, 'slashed');
                                expect(audit.length).toBe(auditBefore + 1);
                                const ev = audit.query({ eventType: 'registry.sponsorship_bond_slashed' }).at(-1)!;
                                assertHashedAuditPayload(
                                    ev.payload as Record<string, unknown>,
                                    before.sponsor_did,
                                    before.type_b_did,
                                    tick,
                                    postedBond.get(reqId),
                                );
                            }
                        }
                    }
                },
            ),
            { seed: SEED, numRuns: SEQ_RUNS },
        );

        console.log(`[P-TYPEBREG-01..06] coverage ${JSON.stringify(cov)}`);
        for (const [k, v] of Object.entries(cov)) {
            expect(v, `coverage counter ${k} must be > 0`).toBeGreaterThan(0);
        }
    }, 120_000);
});

describe('P-TYPEBREG-05: Fastify routes v3.0 Polis-gamma hard gate & auth boundaries', () => {
    it('POST /api/v1/registry/type-b/spawn always returns 403 forbidden_in_v3.0 for authenticated callers (401 unauth), zero audit', async () => {
        const audit = new AuditChain();
        let currentCtx: DIDContext | undefined = undefined;
        const accts = makeAccountsPool({ otherQuery: () => [[] as RowDataPacket[], {}] });
        const services = {
            gridName: GRID,
            currentTick: () => 50_000,
            pool: accts.pool,
            audit,
        } as unknown as GridServices;
        const app = Fastify({ logger: false });
        app.addHook('onRequest', async (req) => {
            req.didContext = currentCtx;
        });
        registerRegistryTypeBRoutes(app, services);

        try {
            await fc.assert(
                fc.asyncProperty(
                    fc.constantFrom<'unauth' | 'civic' | 'gov'>('unauth', 'civic', 'gov'),
                    fc.string({ minLength: 0, maxLength: 60 }),
                    async (role, purpose) => {
                        currentCtx =
                            role === 'unauth'
                                ? undefined
                                : role === 'civic'
                                    ? { did: 'did:civic:noesis:caller', tier: 'civic_member' }
                                    : { did: 'did:gov:noesis:panel', tier: 'government' };
                        const auditBefore = audit.length;
                        const res = await app.inject({
                            method: 'POST',
                            url: '/api/v1/registry/type-b/spawn',
                            payload: { purpose },
                        });
                        if (role === 'unauth') {
                            expect(res.statusCode).toBe(401);
                            expect(res.json().error).toBe('civic_did_required');
                        } else {
                            expect(res.statusCode).toBe(403);
                            expect(res.json().error).toBe('forbidden_in_v3.0');
                        }
                        expect(audit.length).toBe(auditBefore);
                    },
                ),
                { seed: SEED, numRuns: ROUTE_RUNS },
            );
        } finally {
            await app.close();
        }
    }, 60_000);
});
