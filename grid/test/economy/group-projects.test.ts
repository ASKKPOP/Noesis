/**
 * Groups & Holdings · Phase 69 — GroupStore research-project ops (MOCK Pool).
 *
 * startProject → civic_group_projects row + group.project_started.
 * completeProject → status=completed + produced blueprint hash + group.project_completed.
 * listProjects maps rows. Money-free; treasury deferred to the on-chain rails.
 */
import { describe, it, expect, vi } from 'vitest';
import type { Pool, ResultSetHeader } from 'mysql2/promise';
import { GroupStore } from '../../src/economy/group-store.js';
import { AuditChain } from '../../src/audit/chain.js';

const GROUP = 'genesis:group:aegis';
const PROJECT = '0b2e7a14-9c1d-4f6e-8a3b-5d7c9e1f2a4b';
const HEX64 = 'a'.repeat(64);

function makeMockPool(opts: { selectRows?: unknown[] } = {}): Pool {
    const selectRows = opts.selectRows ?? [];
    const query = vi.fn().mockImplementation((sql: string) => {
        if (/^\s*select/i.test(sql)) return Promise.resolve([selectRows, []]);
        return Promise.resolve([{ affectedRows: 1 } as ResultSetHeader, []]);
    });
    return { query } as unknown as Pool;
}

describe('GroupStore.startProject', () => {
    it('records a project and emits group.project_started (no title on chain)', async () => {
        const audit = new AuditChain();
        const store = new GroupStore(makeMockPool(), 'genesis');

        await store.startProject(audit, { groupId: GROUP, projectId: PROJECT, title: 'Railgun R&D', tick: 30 });

        const started = audit.query({ eventType: 'group.project_started' });
        expect(started).toHaveLength(1);
        expect(started[0].actorDid).toBe(GROUP);
        expect(JSON.stringify(started[0].payload)).not.toContain('Railgun');
    });
});

describe('GroupStore.completeProject', () => {
    it('completes a project and emits group.project_completed with the blueprint hash', async () => {
        const audit = new AuditChain();
        const pool = makeMockPool();
        const store = new GroupStore(pool, 'genesis');

        await store.completeProject(audit, { groupId: GROUP, projectId: PROJECT, blueprintHash: HEX64, tick: 80 });

        const done = audit.query({ eventType: 'group.project_completed' });
        expect(done).toHaveLength(1);
        expect((done[0].payload as { blueprint_hash: string }).blueprint_hash).toBe(HEX64);
        const [sql, params] = (pool.query as ReturnType<typeof vi.fn>).mock.calls[0] as [string, unknown[]];
        expect(sql).toContain('grid_name = ?');
        expect(sql).toContain("status = 'active'");
        expect(params).toEqual([HEX64, 80, PROJECT, GROUP, 'genesis']);
    });

    it('rejects double-complete, cross-grid, or missing project when affectedRows is 0 (P-GROUP-01)', async () => {
        const audit = new AuditChain();
        const query = vi.fn().mockResolvedValue([{ affectedRows: 0 } as ResultSetHeader, []]);
        const store = new GroupStore({ query } as unknown as Pool, 'genesis');

        await expect(
            store.completeProject(audit, { groupId: GROUP, projectId: PROJECT, blueprintHash: HEX64, tick: 80 }),
        ).rejects.toThrow('project_not_active');
        expect(audit.query({ eventType: 'group.project_completed' })).toHaveLength(0);
    });
});

describe('GroupStore.listProjects', () => {
    it('maps project rows and scopes query by grid_name (P-GROUP-01)', async () => {
        const pool = makeMockPool({
            selectRows: [
                { project_id: PROJECT, group_id: GROUP, title: 'Railgun R&D', status: 'completed', produced_blueprint_hash: HEX64, started_at_tick: 30, completed_at_tick: 80 },
            ],
        });
        const store = new GroupStore(pool, 'genesis');

        const projects = await store.listProjects(GROUP);

        expect(projects).toHaveLength(1);
        expect(projects[0].projectId).toBe(PROJECT);
        expect(projects[0].status).toBe('completed');
        expect(projects[0].producedBlueprintHash).toBe(HEX64);
        const [sql, params] = (pool.query as ReturnType<typeof vi.fn>).mock.calls[0] as [string, unknown[]];
        expect(sql).toContain('grid_name = ?');
        expect(params).toEqual([GROUP, 'genesis']);
    });
});

describe('GroupStore cross-grid & double-complete isolation (P-GROUP-01)', () => {
    interface StoredProject {
        project_id: string;
        group_id: string;
        grid_name: string;
        title: string;
        status: 'active' | 'completed' | 'abandoned';
        produced_blueprint_hash: string | null;
        started_at_tick: number;
        completed_at_tick: number | null;
    }

    function makeSharedProjectsPool(): { pool: Pool; rows: StoredProject[] } {
        const rows: StoredProject[] = [];
        const query = vi.fn().mockImplementation((sql: string, params: unknown[] = []) => {
            if (/^\s*INSERT\s+INTO\s+civic_group_projects/i.test(sql)) {
                rows.push({
                    project_id: String(params[0]),
                    group_id: String(params[1]),
                    grid_name: String(params[2]),
                    title: String(params[3]),
                    status: 'active',
                    produced_blueprint_hash: null,
                    started_at_tick: Number(params[4]),
                    completed_at_tick: null,
                });
                return Promise.resolve([{ affectedRows: 1 } as ResultSetHeader, []]);
            }
            if (/^\s*UPDATE\s+civic_group_projects/i.test(sql)) {
                const [hash, tick, projectId, groupId, gridName] = params;
                const match = rows.find(
                    (r) => r.project_id === projectId
                        && r.group_id === groupId
                        && r.grid_name === gridName
                        && r.status === 'active',
                );
                if (!match) return Promise.resolve([{ affectedRows: 0 } as ResultSetHeader, []]);
                match.status = 'completed';
                match.produced_blueprint_hash = String(hash);
                match.completed_at_tick = Number(tick);
                return Promise.resolve([{ affectedRows: 1 } as ResultSetHeader, []]);
            }
            if (/^\s*SELECT\s+\*\s+FROM\s+civic_group_projects/i.test(sql)) {
                const [groupId, gridName] = params;
                const found = rows
                    .filter((r) => r.group_id === groupId && r.grid_name === gridName)
                    .sort((a, b) => a.started_at_tick - b.started_at_tick);
                return Promise.resolve([found, []]);
            }
            return Promise.resolve([[], []]);
        });
        return { pool: { query } as unknown as Pool, rows };
    }

    it('prevents cross-grid listProjects leakage and cross-grid or double completeProject', async () => {
        const { pool } = makeSharedProjectsPool();
        const audit = new AuditChain();
        const genesisStore = new GroupStore(pool, 'genesis');
        const marsStore = new GroupStore(pool, 'mars');

        await genesisStore.startProject(audit, { groupId: GROUP, projectId: PROJECT, title: 'Genesis R&D', tick: 10 });

        // Mars cannot see Genesis's project
        expect(await marsStore.listProjects(GROUP)).toHaveLength(0);
        expect(await genesisStore.listProjects(GROUP)).toHaveLength(1);

        // Mars cannot complete Genesis's project
        await expect(
            marsStore.completeProject(audit, { groupId: GROUP, projectId: PROJECT, blueprintHash: HEX64, tick: 20 }),
        ).rejects.toThrow('project_not_active');
        expect(audit.query({ eventType: 'group.project_completed' })).toHaveLength(0);

        // Genesis completes once -> succeeds
        await genesisStore.completeProject(audit, { groupId: GROUP, projectId: PROJECT, blueprintHash: HEX64, tick: 30 });
        expect(audit.query({ eventType: 'group.project_completed' })).toHaveLength(1);

        // Second complete on Genesis -> rejected, no duplicate audit, original hash/tick preserved
        const HEX64_B = 'b'.repeat(64);
        await expect(
            genesisStore.completeProject(audit, { groupId: GROUP, projectId: PROJECT, blueprintHash: HEX64_B, tick: 40 }),
        ).rejects.toThrow('project_not_active');
        expect(audit.query({ eventType: 'group.project_completed' })).toHaveLength(1);
        const [proj] = await genesisStore.listProjects(GROUP);
        expect(proj?.producedBlueprintHash).toBe(HEX64);
        expect(proj?.completedAtTick).toBe(30);
    });
});
