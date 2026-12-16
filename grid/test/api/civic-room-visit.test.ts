import Fastify from 'fastify';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'mysql2/promise';
import { registerCivicRoomVisitRoute } from '../../src/api/routes/civic-room-visit.js';
import type { GridServices } from '../../src/api/server.js';
import { foundingStructureOf } from '../../src/civic/founding-law.js';
import { ParcelRegistry, type Parcel } from '../../src/civic/parcel-registry.js';

type Row = Record<string, unknown>;
const alice = 'did:civic:noesis:alice';
const bob = 'did:civic:noesis:bob';
const charlie = 'did:civic:noesis:charlie';

function testRoom() {
    const registry = new ParcelRegistry('genesis');
    const [base] = registry.seedZone({ zoneId: 'business', count: 1, priceWei: 900, ring: 2 });
    const parcel = base!;
    const open: Parcel = { ...parcel, structure: foundingStructureOf(parcel.id) };
    registry.upsert(open);
    const ids: Record<string, Row> = Object.fromEntries([alice, bob, charlie].map((civic_did, index) => [
        civic_did, { civic_did, existence_did: `did:noesis:nous:peer${index}`, status: 'active', frozen: 0 },
    ]));
    ids['did:civic:noesis:human:person'] = {
        civic_did: 'did:civic:noesis:human:person', existence_did: 'did:noesis:human:person', status: 'active', frozen: 0,
    };
    const leases = new Map<string, Row>();
    const receipts = new Map<string, Row>();
    const whenPresent = (row: Row | undefined) => [row ? [row] : []];
    // Emulate the mysql2 return shapes. This test runs HTTP, registry admission, and
    // the real transition code. MySQL lock and migration behavior are separate.
    const pool = { getConnection: async () => ({
        beginTransaction: async () => {},
        commit: async () => {},
        rollback: async () => {},
        release: () => {},
        execute: async (sql: string, args: unknown[]) => {
            const [, did, key] = args.map(String);
            if (sql.includes('FROM civic_did_registry')) return whenPresent(ids[did!]);
            if (sql.includes('FROM pilot_room_visits WHERE')) return whenPresent(leases.get(did!));
            if (sql.includes('FROM pilot_room_receipts WHERE')) return whenPresent(receipts.get(`${did}:${key}`));
            if (sql.includes('INSERT INTO pilot_room_visits')) {
                const [, civic_did, receipt_id, lease_epoch, expires_at_ms, sharing_active, avatar] = args;
                leases.set(did!, { civic_did, receipt_id, lease_epoch, expires_at_ms, sharing_active, avatar });
                return [[]];
            }
            if (sql.includes('INSERT INTO pilot_room_receipts')) {
                receipts.set(`${did}:${key}`, { receipt_id: args[3], lease_epoch: args[4] });
                return [[]];
            }
            if (sql.includes('JOIN civic_did_registry')) return [[...leases.values()].filter(row => {
                const id = ids[String(row.civic_did)];
                return id?.status === 'active' && !id.frozen && row.civic_did !== did
                    && Number(row.expires_at_ms) > Number(args[2]);
            }).map(row => ({ ...row, existence_did: ids[String(row.civic_did)]?.existence_did }))];
            throw new Error(`Unexpected SQL: ${sql}`);
        },
    }) } as unknown as Pool;
    const app = Fastify();
    app.addHook('onRequest', async req => {
        const did = req.headers['x-test-id'];
        if (typeof did === 'string') req.didContext = { did, tier: 'civic_member' };
    });
    registerCivicRoomVisitRoute(app, { gridName: 'genesis', pool, parcels: { registry } } as GridServices);
    return {
        app, open, registry, ids,
        post: (did: string, payload: object) => app.inject({
            method: 'POST', url: '/api/v1/civic/room-visit', headers: did ? { 'x-test-id': did } : {}, payload,
        }),
    };
}

function enter(key: string, share = true) {
    return { action: 'enter', room: 'B-01-d1', action_key: key, share_avatar: share, avatar: 3 };
}

describe('P-ROOMSOCIAL-04/05 signed pilot room', () => {
    beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
    afterEach(() => vi.useRealTimers());

    it('requires canonical admission and limits disclosure to current opted-in peers', async () => {
        const { app, post, open, registry, ids } = testRoom();
        try {
            expect((await post('', enter('one'))).statusCode).toBe(401);
            expect((await post('did:civic:noesis:human:person', enter('one'))).statusCode).toBe(403);
            expect((await post(alice, { ...enter('one'), room: 'B-02-d1' })).statusCode).toBe(400);
            registry.upsert({ ...open, structure: null });
            expect((await post(alice, enter('one'))).statusCode).toBe(403);
            registry.upsert(open);
            expect((await post(alice, enter('one'))).json().visitors).toEqual([]);
            expect((await post(bob, enter('two'))).json().visitors).toEqual([{ civic_did: alice, avatar: 3 }]);
            expect((await post(alice, { action: 'status' })).json().visitors).toEqual([{ civic_did: bob, avatar: 3 }]);
            expect((await post(charlie, enter('three', false))).json())
                .toMatchObject({ anonymous_peers: 2, visitors: [] });
            expect((await post(alice, { action: 'status' })).json())
                .toMatchObject({ anonymous_peers: 1, visitors: [{ civic_did: bob, avatar: 3 }] });
            const hidden = (await post(bob, { action: 'sharing', lease_epoch: 1, share_avatar: false, avatar: 5 })).json();
            expect(hidden.visit.sharing_active).toBe(false);
            expect(hidden).toMatchObject({ anonymous_peers: 2, visitors: [] });
            expect((await post(alice, { action: 'status' })).json())
                .toMatchObject({ anonymous_peers: 2, visitors: [] });
            expect((await post(bob, { action: 'sharing', lease_epoch: 1, share_avatar: true, avatar: 5 })).statusCode).toBe(200);
            ids[bob]!.frozen = 1;
            expect((await post(alice, { action: 'status' })).json())
                .toMatchObject({ anonymous_peers: 1, visitors: [] });
            expect((await post(bob, { action: 'status' })).statusCode).toBe(403);
        } finally {
            await app.close();
        }
    });

    it('recovers the same receipt, rejects stale epochs and does not resurrect occupancy on replay', async () => {
        const { app, post } = testRoom();
        try {
            const first = (await post(alice, enter('one'))).json();
            expect(first.visit.lease_epoch).toBe(1);
            expect((await post(alice, enter('uncommitted'))).statusCode).toBe(409);
            expect((await post(alice, { action: 'status', action_key: 'uncommitted' })).json().action_receipt).toBeUndefined();
            expect((await post(alice, { action: 'status', action_key: 'one' })).json().action_receipt).toEqual(first.action_receipt);
            vi.advanceTimersByTime(20_000);
            const renewed = (await post(alice, { action: 'renew', lease_epoch: 1 })).json();
            expect(renewed.visit.expires_at_ms).toBe(first.visit.expires_at_ms + 20_000);
            expect((await post(alice, { action: 'leave', lease_epoch: 1 })).json().visit).toBeNull();
            const replay = (await post(alice, enter('one'))).json();
            expect(replay.visit).toBeNull();
            expect(replay.action_receipt).toEqual(first.action_receipt);
            const reentry = (await post(alice, enter('new'))).json();
            expect(reentry.visit.lease_epoch).toBe(2);
            expect((await post(alice, { action: 'renew', lease_epoch: 1 })).statusCode).toBe(409);
            vi.advanceTimersByTime(60_000);
            expect((await post(alice, { action: 'status', action_key: 'new' })).json())
                .toEqual({ visit: null, visitors: [], anonymous_peers: 0, action_receipt: reentry.action_receipt });
            expect((await post(alice, { action: 'renew', lease_epoch: 2 })).statusCode).toBe(409);
        } finally {
            await app.close();
        }
    });
});
