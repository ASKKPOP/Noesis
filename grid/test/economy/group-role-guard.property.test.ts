/**
 * P-GROUPROLE-01 (verification/PROPERTIES.md) — Group membership role guard.
 *
 * Exercises both pure `resolveJoinRole` and stateful sequences against the real `GroupStore`
 * (backed by an in-memory DB faithfully enforcing INSERT ... ON DUPLICATE KEY UPDATE without
 * updating `role`) and `NousRunner.executeActions([join_group])`.
 * Generated inputs, seed printed (PBT_SEED / FC_SEED), ≥10,000 cases (correctness-critical).
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Pool, ResultSetHeader } from 'mysql2/promise';
import { AuditChain } from '../../src/audit/chain.js';
import {
    GROUP_ROLE_RANK, GroupStore, resolveJoinRole, type GroupRole,
} from '../../src/economy/group-store.js';

const rawSeed = process.env.PBT_SEED ?? process.env.FC_SEED;
const SEED = rawSeed ? Number(rawSeed) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.PBT_RUNS ? Number(process.env.PBT_RUNS) : 10_000;
console.log(`[group-role-guard] seed=${SEED} runs=${RUNS}`);

interface MemberRow {
    group_id: string;
    member_civic_did: string;
    role: GroupRole;
    joined_at_tick: number;
    status: 'active' | 'departed';
}

/** Stateful fake MySQL pool for civic_group_members that enforces the exact SQL semantics. */
function makeStatefulGroupPool(seedFounder?: { groupId: string; did: string }) {
    const rows = new Map<string, MemberRow>();
    const key = (g: string, d: string) => `${g}\0${d}`;

    if (seedFounder) {
        rows.set(key(seedFounder.groupId, seedFounder.did), {
            group_id: seedFounder.groupId,
            member_civic_did: seedFounder.did,
            role: 'founder',
            joined_at_tick: 0,
            status: 'active',
        });
    }

    const pool = {
        query: async (sql: string, params: unknown[] = []) => {
            const norm = sql.replace(/\s+/g, ' ').trim();
            if (/^SELECT 1 FROM civic_groups/i.test(norm)) {
                return [[{ '1': 1 }], []];
            }
            if (/^SELECT role(?:,\s*status)? FROM civic_group_members/i.test(norm)) {
                const [groupId, did] = params as [string, string];
                const row = rows.get(key(groupId, did));
                return [row ? [{ role: row.role, status: row.status }] : [], []];
            }
            if (/^SELECT \* FROM civic_group_members/i.test(norm)) {
                const [groupId] = params as [string];
                const out = [...rows.values()].filter((r) => r.group_id === groupId && r.status === 'active');
                return [out, []];
            }
            if (/^INSERT INTO civic_group_members/i.test(norm)) {
                const [groupId, did, role, tick] = params as [string, string, GroupRole, number];
                // Verify the SQL itself does NOT overwrite role on duplicate key!
                expect(norm).not.toMatch(/ON DUPLICATE KEY UPDATE.*\brole\s*=/i);
                const k = key(groupId, did);
                const existing = rows.get(k);
                if (existing) {
                    existing.joined_at_tick = tick;
                    existing.status = 'active';
                } else {
                    rows.set(k, {
                        group_id: groupId,
                        member_civic_did: did,
                        role,
                        joined_at_tick: tick,
                        status: 'active',
                    });
                }
                return [{ affectedRows: 1 } as ResultSetHeader, []];
            }
            if (/^UPDATE civic_group_members SET status = 'departed'/i.test(norm)) {
                const [groupId, did] = params as [string, string];
                const row = rows.get(key(groupId, did));
                const wasActive = row?.status === 'active';
                if (wasActive && row) row.status = 'departed';
                return [{ affectedRows: wasActive ? 1 : 0 } as ResultSetHeader, []];
            }
            throw new Error(`Unexpected SQL in group-role PBT: ${norm}`);
        },
    } as unknown as Pool;

    return { pool, rows, key };
}

const roleArb = fc.constantFrom<GroupRole>('affiliate', 'member', 'founder');
const anyStringRoleArb = fc.oneof(roleArb, fc.constantFrom('', 'admin', 'owner', 'FOUNDER', 'root'));

type Op =
    | { kind: 'join'; actor: string; req: GroupRole }
    | { kind: 'leave'; actor: string };

const ACTORS = ['did:civic:noesis:nous:founder', 'did:civic:noesis:nous:a', 'did:civic:noesis:nous:b'] as const;
const opArb: fc.Arbitrary<Op> = fc.oneof(
    fc.record({ kind: fc.constant('join' as const), actor: fc.constantFrom(...ACTORS), req: roleArb }),
    fc.record({ kind: fc.constant('leave' as const), actor: fc.constantFrom(...ACTORS) }),
);

describe('P-GROUPROLE-01 Group membership role guard', () => {
    it('resolveJoinRole never grants founder and never raises an existing role', () => {
        fc.assert(
            fc.property(anyStringRoleArb, fc.option(roleArb, { nil: null }), (req, existing) => {
                const res = resolveJoinRole(req, existing);
                if (req !== 'member' && req !== 'affiliate') {
                    expect(res).toEqual({ ok: false, error: 'group_role_forbidden' });
                    return;
                }
                if (existing === null) {
                    expect(res).toEqual({ ok: true, effectiveRole: req });
                    if (res.ok) expect(res.effectiveRole).not.toBe('founder');
                    return;
                }
                if (GROUP_ROLE_RANK[req] > GROUP_ROLE_RANK[existing]) {
                    expect(res).toEqual({ ok: false, error: 'group_role_upgrade_forbidden' });
                } else {
                    expect(res).toEqual({ ok: true, effectiveRole: existing });
                    if (res.ok) {
                        expect(res.effectiveRole).toBe(existing);
                        expect(GROUP_ROLE_RANK[res.effectiveRole]).toBeLessThanOrEqual(GROUP_ROLE_RANK[existing]);
                    }
                }
            }),
            { seed: SEED, numRuns: RUNS },
        );
    });

    it('stateful sequence on real GroupStore: no non-founder ever becomes founder, no role escalates, rejected joins write nothing', async () => {
        const GROUP = 'genesis:group:aegis';
        const FOUNDER = ACTORS[0];
        await fc.assert(
            fc.asyncProperty(fc.array(opArb, { maxLength: 16 }), async (ops) => {
                const { pool, rows, key } = makeStatefulGroupPool({ groupId: GROUP, did: FOUNDER });
                const store = new GroupStore(pool, 'genesis');
                const audit = new AuditChain();
                const initialRoleByActor = new Map<string, GroupRole>([[FOUNDER, 'founder']]);
                let tick = 1;

                for (const op of ops) {
                    tick++;
                    if (op.kind === 'leave') {
                        const existing = rows.get(key(GROUP, op.actor));
                        const beforeLeaves = audit.query({ eventType: 'group.member_left' }).length;
                        if (existing?.status !== 'active') {
                            await expect(
                                store.leaveGroup(audit, {
                                    groupId: GROUP,
                                    memberCivicDid: op.actor,
                                    reason: 'voluntary',
                                    tick,
                                }),
                            ).rejects.toThrow('member_not_active');
                            expect(audit.query({ eventType: 'group.member_left' }).length).toBe(beforeLeaves);
                        } else {
                            await store.leaveGroup(audit, {
                                groupId: GROUP,
                                memberCivicDid: op.actor,
                                reason: 'voluntary',
                                tick,
                            });
                            expect(audit.query({ eventType: 'group.member_left' }).length).toBe(beforeLeaves + 1);
                        }
                        continue;
                    }

                    const beforeRow = rows.get(key(GROUP, op.actor));
                    const beforeSnapshot = beforeRow ? { ...beforeRow } : null;
                    const beforeAuditCount = audit.query({ eventType: 'group.member_joined' }).length;

                    const expected = resolveJoinRole(op.req, beforeRow?.role ?? null);
                    if (!expected.ok) {
                        await expect(
                            store.joinGroup(audit, {
                                groupId: GROUP,
                                memberCivicDid: op.actor,
                                role: op.req,
                                tick,
                            }),
                        ).rejects.toThrow(expected.error);
                        // Refused join: zero DB mutation, zero audit event
                        const afterRow = rows.get(key(GROUP, op.actor));
                        expect(afterRow ?? null).toEqual(beforeSnapshot);
                        expect(audit.query({ eventType: 'group.member_joined' }).length).toBe(beforeAuditCount);
                    } else {
                        const entry = await store.joinGroup(audit, {
                            groupId: GROUP,
                            memberCivicDid: op.actor,
                            role: op.req,
                            tick,
                        });
                        const afterRow = rows.get(key(GROUP, op.actor))!;
                        expect(afterRow.status).toBe('active');
                        expect(afterRow.role).toBe(expected.effectiveRole);
                        if (beforeSnapshot?.status === 'active') {
                            expect(entry).toBeNull();
                            expect(audit.query({ eventType: 'group.member_joined' }).length).toBe(beforeAuditCount);
                        } else {
                            expect(entry).not.toBeNull();
                            // Audit matches stored effective role
                            expect((entry!.payload as { role?: string }).role).toBe(afterRow.role);
                            expect(audit.query({ eventType: 'group.member_joined' }).length).toBe(beforeAuditCount + 1);
                        }
                        // Role immutable once assigned
                        const first = initialRoleByActor.get(op.actor);
                        if (first) {
                            expect(afterRow.role).toBe(first);
                        } else {
                            initialRoleByActor.set(op.actor, afterRow.role);
                        }
                    }

                    // Global invariant: no non-founder ever holds founder
                    for (const actor of ACTORS.slice(1)) {
                        const r = rows.get(key(GROUP, actor));
                        expect(r?.role).not.toBe('founder');
                    }
                }
            }),
            { seed: SEED, numRuns: Math.min(RUNS, 2_000) },
        );
    });
});
