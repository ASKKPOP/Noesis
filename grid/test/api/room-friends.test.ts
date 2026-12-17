import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { registerRoomFriendsRoute } from '../../src/api/routes/room-friends.js';
import type { GridServices } from '../../src/api/server.js';
import { foundingStructureOf } from '../../src/civic/founding-law.js';
import { ParcelRegistry } from '../../src/civic/parcel-registry.js';
import type { FriendState } from '../../src/civic-presence/room-friends.js';

const sophia = 'did:civic:noesis:sophia';
const hermes = 'did:civic:noesis:hermes';
const outsider = 'did:civic:noesis:outsider';
const frozen = 'did:civic:noesis:frozen';

type Row = {
    id: string;
    lower_did: string;
    upper_did: string;
    offered_by_lower: number;
    state: FriendState;
    version: number;
    expires_at_ms: number | null;
    receipt_hash: string | null;
    greeting_id?: string;
    greeting_receipt_hash?: string;
    greeting_by_lower?: number;
    greeting_ack?: number;
};

function fixture() {
    const registry = new ParcelRegistry('genesis');
    const [base] = registry.seedZone({ zoneId: 'business', count: 1, priceWei: 900, ring: 2 });
    registry.upsert({ ...base!, structure: foundingStructureOf(base!.id) });
    const leases = new Map([sophia, hermes].map(civic_did => [civic_did, {
        civic_did, receipt_id: civic_did + '-private-arrival', lease_epoch: 1, expires_at_ms: Date.now() + 60_000,
        sharing_active: 1, avatar: 2,
    }]));
    const rows: Row[] = [];
    const active = (did: string) => did !== frozen;

    // Test the HTTP handler and real room admission. The fixture emulates mysql2 row shapes and CAS,
    // and serializes transactions to stand in for getSharedPilotRoom's ordered database locks.
    let waiting = Promise.resolve();
    const execute = async (sql: string, values: unknown[]) => {
        if (sql.includes('FROM civic_did_registry')) {
            const did = String(values[1]);
            return [[{ civic_did: did, status: 'active', frozen: active(did) ? 0 : 1, existence_did: 'did:noesis:nous:fixture' }]];
        }
        if (sql.includes('FROM pilot_room_visits')) {
            const lease = leases.get(String(values[1]));
            return [lease ? [{ ...lease }] : []];
        }
        if (sql.startsWith('SELECT')) {
            const byId = /AND id = \?/.test(sql);
            if (sql.includes('FOR UPDATE') && byId) return [rows.filter(row => row.id === values[1])];
            const listing = sql.includes('LEFT JOIN pilot_room_visits');
            const caller = values[listing ? 3 : byId ? 2 : 1];
            const visible = rows.filter(row => (!byId || row.id === values[1])
                && (row.lower_did === caller || row.upper_did === caller));
            function currentReceipt(did: string) {
                const visit = leases.get(did);
                if (visit?.sharing_active && visit.expires_at_ms > Date.now()) return visit.receipt_id;
            }
            return [visible.map(row => ({
                ...row,
                current_lower_receipt: currentReceipt(row.lower_did),
                current_upper_receipt: currentReceipt(row.upper_did),
            }))];
        }
        if (sql.startsWith('INSERT')) {
            const [, id, low, high, direction, hash, , expiresAt] = values;
            if (rows.some(row => row.lower_did === low && row.upper_did === high)) {
                expect(sql).toContain('ON DUPLICATE KEY UPDATE id = id');
                return [{ affectedRows: 0 }];
            }
            rows.push({
                id: String(id), lower_did: String(low), upper_did: String(high),
                offered_by_lower: Number(direction), state: 'offered', version: 1,
                expires_at_ms: Number(expiresAt), receipt_hash: String(hash),
            });
            return [{ affectedRows: 1 }];
        }
        if (sql.includes('SET greeting_id =')) {
            const [id, hash, fromLower, , friendId] = values;
            Object.assign(rows.find(row => row.id === friendId)!, {
                greeting_id: id, greeting_receipt_hash: hash, greeting_by_lower: Number(fromLower), greeting_ack: 0,
            });
            return [{ affectedRows: 1 }];
        }
        if (sql.includes('SET greeting_ack =')) {
            rows.find(row => row.id === values[1])!.greeting_ack = 1;
            return [{ affectedRows: 1 }];
        }
        if (sql.startsWith('UPDATE')) {
            const [state, , , id, version] = values;
            const row = rows.find(item => item.id === id && item.version === version);
            if (!row) return [{ affectedRows: 0 }];
            Object.assign(row, {
                state, version: row.version + 1, expires_at_ms: null, receipt_hash: null,
            });
            return [{ affectedRows: 1 }];
        }
        throw new Error(`Unrecognized SQL: ${sql}`);
    };
    const services = {
        gridName: 'genesis',
        parcels: { registry },
        civicDidStore: { get: async (_grid: string, did: string) => ({
            status: 'active', frozen: !active(did), existenceDid: 'did:noesis:nous:fixture',
        }) },
        pool: {
            execute,
            getConnection: async () => {
                const previous = waiting;
                let unlock = () => {};
                waiting = new Promise<void>(resolve => { unlock = resolve; });
                await previous;
                return { execute, beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: unlock };
            },
        },
    } as unknown as GridServices;
    const app = Fastify();
    app.addHook('onRequest', async req => {
        const did = req.headers['x-test-id'];
        if (typeof did === 'string') req.didContext = { did, tier: 'civic_member' };
    });
    registerRoomFriendsRoute(app, services);
    return {
        app, leases, rows,
        post: (did: string, payload: object) => app.inject({
            method: 'POST', url: '/api/v1/civic/room-friends', headers: did ? { 'x-test-id': did } : {}, payload,
        }),
    };
}

describe('P-ROOMSOCIAL-01/02 room friends HTTP', () => {
    it('requires two current assents, exchanges private cards and removes them outside the room', async () => {
        const { app, post, leases, rows } = fixture();
        try {
            expect((await post('', { action: 'list' })).statusCode).toBe(401);
            expect((await post(frozen, { action: 'list' })).statusCode).toBe(403);
            expect((await post(sophia, { action: 'offer', peer: hermes, card: { email: 'personal' } })).statusCode).toBe(400);
            expect((await post(sophia, { action: 'offer', peer: sophia })).statusCode).toBe(400);
            expect((await post(sophia, { action: 'offer', peer: outsider })).statusCode).toBe(409);
            const offer = await post(sophia, { action: 'offer', peer: hermes });
            expect(offer.statusCode, offer.body).toBe(200);
            expect(offer.headers['cache-control']).toBe('no-store');
            const [{ id, version }] = offer.json().friendships;
            expect(offer.json().friendships).toEqual([{ id, version: 1, peer: hermes, direction: 'sent', state: 'offered' }]);
            expect((await post(hermes, { action: 'list' })).json().friendships)
                .toEqual([{ id, version: 1, peer: sophia, direction: 'received', state: 'offered' }]);
            expect((await post(outsider, { action: 'list' })).json()).toEqual({ friendships: [] });
            expect((await post(outsider, { action: 'accept', id, version })).statusCode).toBe(404);
            expect((await post(sophia, { action: 'accept', id, version })).statusCode).toBe(409);
            leases.get(hermes)!.sharing_active = 0;
            expect((await post(hermes, { action: 'accept', id, version })).statusCode).toBe(409);
            leases.get(hermes)!.sharing_active = 1;
            const receipts = { ...leases.get(hermes)! };
            leases.get(hermes)!.receipt_id = 'different-visit';
            expect((await post(hermes, { action: 'accept', id, version })).statusCode).toBe(409);
            leases.set(hermes, receipts);
            const responses = await Promise.all([
                post(hermes, { action: 'accept', id, version }), post(hermes, { action: 'accept', id, version }),
            ]);
            expect(responses.map(r => r.statusCode).sort()).toEqual([200, 409]);
            expect(rows[0]).toMatchObject({ expires_at_ms: null, receipt_hash: null });
            leases.clear();
            for (const [viewer, peer, direction] of [[sophia, hermes, 'sent'], [hermes, sophia, 'received']]) {
                expect((await post(viewer!, { action: 'list' })).json().friendships).toEqual([{
                    id, version: 2, peer, direction, state: 'friends', contact: { civic_did: peer, grid: 'genesis' },
                }]);
            }
            expect((await post(sophia, { action: 'remove', id, version })).statusCode).toBe(409);
            expect((await post(sophia, { action: 'remove', id, version: 2 })).statusCode).toBe(200);
            expect((await post(hermes, { action: 'list' })).json().friendships)
                .toEqual([{ id, version: 3, peer: sophia, direction: 'received', state: 'removed' }]);
        } finally {
            await app.close();
        }
    });

    it('keeps one canonical pair and refuses to reopen declined or expired offers', async () => {
        const { app, post, rows } = fixture();
        try {
            const results = await Promise.all([
                post(sophia, { action: 'offer', peer: hermes }),
                post(hermes, { action: 'offer', peer: sophia }),
            ]);
            expect(results.map(r => r.statusCode)).toEqual([200, 200]);
            expect(rows).toHaveLength(1);
            const [fromSophia] = (await post(sophia, { action: 'list' })).json().friendships;
            const [fromHermes] = (await post(hermes, { action: 'list' })).json().friendships;
            expect(fromHermes.id).toBe(fromSophia.id);
            expect([fromHermes.direction, fromSophia.direction].sort()).toEqual(['received', 'sent']);
            expect(fromSophia.contact).toBeUndefined();
            const recipient = fromSophia.direction === 'received' ? sophia : hermes;
            const proposer = recipient === sophia ? hermes : sophia;
            const { id, version } = fromSophia;
            expect((await post(proposer, { action: 'decline', id, version })).statusCode).toBe(409);
            expect((await post(recipient, { action: 'decline', id, version })).json().friendships[0].state).toBe('declined');
            const late = (await post(proposer, { action: 'offer', peer: recipient })).json().friendships[0];
            expect(late).toEqual({ id, version: 2, peer: recipient, direction: 'sent', state: 'declined' });
            expect((await post(recipient, { action: 'accept', id, version })).statusCode).toBe(409);
        } finally {
            await app.close();
        }

        const expired = fixture();
        try {
            const [{ id, version }] = (await expired.post(sophia, { action: 'offer', peer: hermes })).json().friendships;
            expired.rows[0]!.expires_at_ms = 0;
            const retry = await expired.post(hermes, { action: 'offer', peer: sophia });
            expect(retry.json().friendships).toEqual([{ id, version, peer: sophia, direction: 'received', state: 'expired' }]);
            expect((await expired.post(hermes, { action: 'accept', id, version })).statusCode).toBe(409);
        } finally {
            await expired.app.close();
        }
    });
});

it('P-ROOMSOCIAL-10 exchanges an internal greeting and requires its addressed peer on the same visit', async () => {
    const { app, post, leases } = fixture();
    try {
        const [{ id }] = (await post(sophia, { action: 'offer', peer: hermes })).json().friendships;
        expect((await post(sophia, { action: 'greet', id, version: 1 })).statusCode).toBe(409);
        expect((await post(hermes, { action: 'accept', id, version: 1 })).statusCode).toBe(200);
        const greet = { action: 'greet', id, version: 2 };
        const messages = await Promise.all([post(sophia, greet), post(hermes, greet)]);
        for (const message of messages) expect(message.statusCode, message.body).toBe(200);
        const outgoing = messages[0]!.json().friendships[0].greeting;
        const incoming = messages[1]!.json().friendships[0].greeting;
        expect(outgoing).toMatchObject({ direction: 'sent', state: 'offered' });
        expect(incoming).toEqual({ ...outgoing, direction: 'received' });
        const ack = { action: 'ack_greeting', id, version: 2, greeting_id: outgoing.id };
        expect((await post(outsider, ack)).statusCode).toBe(404);
        expect((await post(sophia, ack)).statusCode).toBe(409);
        expect((await post(hermes, ack)).json().friendships[0].greeting.state).toBe('acknowledged');
        expect((await post(hermes, ack)).statusCode).toBe(200);
        // P-REFSHARE-01
        const share = { ...ack, action: 'exchange_reference', entry_id: 'genesis-battery-sources-2026-12-13' };
        expect((await post(sophia, { ...share, text: 'private' })).statusCode).toBe(400);
        expect((await post(sophia, { ...share, entry_id: 'other' })).statusCode).toBe(400);
        expect((await post(outsider, share)).statusCode).toBe(404);
        for (const caller of [sophia, sophia]) {
            expect((await post(caller, share)).json()).toEqual({ state: 'waiting' });
        }
        for (const caller of [hermes, sophia]) {
            expect((await post(caller, share)).json()).toEqual({
                state: 'exchanged', greeting_id: outgoing.id, entry_id: share.entry_id,
            });
        }
        const visit = leases.get(hermes)!;
        visit.receipt_id = 'next-room-receipt';
        expect((await post(sophia, share)).statusCode).toBe(409);
        expect((await post(sophia, { action: 'list' })).json().friendships[0].greeting).toBeUndefined();
        expect((await post(hermes, ack)).statusCode).toBe(409);
        const next = (await post(hermes, greet)).json().friendships[0].greeting;
        expect(next).toMatchObject({ direction: 'sent', state: 'offered' });
        expect(next.id).not.toBe(outgoing.id);
    } finally {
        await app.close();
    }
});
