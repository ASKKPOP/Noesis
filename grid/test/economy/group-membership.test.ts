/**
 * Groups & Holdings · Phase 63 — GroupStore membership ops (MOCK Pool).
 *
 * join → civic_group_members row + one group.member_joined (member DID HASHED).
 * leave → status='departed' + one group.member_left. listMembers maps rows.
 */
import { describe, it, expect, vi } from 'vitest';
import { createHash } from 'node:crypto';
import type { Pool, ResultSetHeader } from 'mysql2/promise';
import { GroupStore } from '../../src/economy/group-store.js';
import { AuditChain } from '../../src/audit/chain.js';

const sha256Hex = (s: string) => createHash('sha256').update(s).digest('hex');
const DID = 'did:civic:noesis:nous:alice';
const GROUP = 'genesis:group:aegis';

function makeMockPool(opts: { affectedRows?: number; selectRows?: unknown[] } = {}): Pool {
    const affectedRows = opts.affectedRows ?? 1;
    const selectRows = opts.selectRows ?? [];
    const query = vi.fn().mockImplementation((sql: string) => {
        if (/^\s*select/i.test(sql)) return Promise.resolve([selectRows, []]);
        return Promise.resolve([{ affectedRows } as ResultSetHeader, []]);
    });
    return { query } as unknown as Pool;
}

describe('GroupStore.joinGroup', () => {
    it('inserts a member and emits group.member_joined with the HASHED DID as actor', async () => {
        const pool = makeMockPool();
        const audit = new AuditChain();
        const store = new GroupStore(pool, 'genesis');

        await store.joinGroup(audit, { groupId: GROUP, memberCivicDid: DID, role: 'member', tick: 5 });

        const joined = audit.query({ eventType: 'group.member_joined' });
        expect(joined).toHaveLength(1);
        expect(joined[0].actorDid).toBe(sha256Hex(DID));
        // raw DID must NOT appear anywhere in the payload
        expect(JSON.stringify(joined[0].payload)).not.toContain(DID);
    });

    it('rejects self-declaring founder with zero DB writes and zero audit events (P-GROUPROLE-01)', async () => {
        const pool = makeMockPool();
        const audit = new AuditChain();
        const store = new GroupStore(pool, 'genesis');

        await expect(
            store.joinGroup(audit, { groupId: GROUP, memberCivicDid: DID, role: 'founder', tick: 6 }),
        ).rejects.toThrow('group_role_forbidden');

        expect(pool.query).not.toHaveBeenCalled();
        expect(audit.query({ eventType: 'group.member_joined' })).toHaveLength(0);
    });

    it('rejects role upgrade on re-join (affiliate → member) with zero writes and zero audit events', async () => {
        const pool = makeMockPool({ selectRows: [{ role: 'affiliate' }] });
        const audit = new AuditChain();
        const store = new GroupStore(pool, 'genesis');

        await expect(
            store.joinGroup(audit, { groupId: GROUP, memberCivicDid: DID, role: 'member', tick: 7 }),
        ).rejects.toThrow('group_role_upgrade_forbidden');

        expect(audit.query({ eventType: 'group.member_joined' })).toHaveLength(0);
    });

    it('preserves an existing founder role on re-join when requested role is member/affiliate', async () => {
        const pool = makeMockPool({ selectRows: [{ role: 'founder' }] });
        const audit = new AuditChain();
        const store = new GroupStore(pool, 'genesis');

        const entry = await store.joinGroup(audit, { groupId: GROUP, memberCivicDid: DID, role: 'member', tick: 8 });

        expect((entry.payload as { role?: string }).role).toBe('founder');
    });
});

describe('GroupStore.leaveGroup', () => {
    it('marks the member departed and emits group.member_left', async () => {
        const pool = makeMockPool();
        const audit = new AuditChain();
        const store = new GroupStore(pool, 'genesis');

        await store.leaveGroup(audit, { groupId: GROUP, memberCivicDid: DID, reason: 'voluntary', tick: 9 });

        const left = audit.query({ eventType: 'group.member_left' });
        expect(left).toHaveLength(1);
        expect(left[0].actorDid).toBe(sha256Hex(DID));
    });
});

describe('GroupStore.listMembers', () => {
    it('maps active member rows', async () => {
        const pool = makeMockPool({
            selectRows: [
                { group_id: GROUP, member_civic_did: DID, role: 'founder', joined_at_tick: 5, status: 'active' },
            ],
        });
        const store = new GroupStore(pool, 'genesis');

        const members = await store.listMembers(GROUP);

        expect(members).toHaveLength(1);
        expect(members[0].role).toBe('founder');
        expect(members[0].memberCivicDid).toBe(DID);
    });
});
