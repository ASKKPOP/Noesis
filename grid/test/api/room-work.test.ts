import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { registerRoomWorkRoute } from '../../src/api/routes/room-work.js';
import type { GridServices } from '../../src/api/server.js';
import type { RoomWorkState } from '../../src/civic-presence/room-work.js';

const confirmedRoom = vi.hoisted(() => vi.fn());
vi.mock('../../src/civic-presence/room-visit.js', () => ({ getSharedPilotRoom: confirmedRoom }));

const proposer = 'did:civic:noesis:sophia';
const peer = 'did:civic:noesis:hermes';
const outsider = 'did:civic:noesis:third';
const URL = '/api/v1/civic/room-work';

type Row = {
    id: string;
    proposer_did: string;
    peer_did: string;
    proposer_receipt_id: string;
    peer_receipt_id: string;
    expires_at_ms: number;
    scope_hash: string;
    version: number;
    state: RoomWorkState;
};

function registerFixture() {
    const rows: Row[] = [];
    const conn = {
        beginTransaction: async () => {},
        commit: async () => {},
        rollback: async () => {},
        release: () => {},
        query: async (sql: string, values: unknown[]) => {
            if (sql.startsWith('INSERT')) {
                const [, id, from, to, firstReceipt, secondReceipt, scope, , expires] =
                    values as [string, string, string, string, string, string, string, number, number];
                if (!rows.some(r => r.proposer_did === from && r.peer_did === to)) {
                    rows.push({
                        id, proposer_did: from, peer_did: to, proposer_receipt_id: firstReceipt,
                        peer_receipt_id: secondReceipt, scope_hash: scope, expires_at_ms: expires,
                        state: 'offered', version: 1,
                    });
                }
                return [{ affectedRows: 1 }];
            }
            const [state, , id, version] = values;
            const row = rows.find(r => r.id === id && r.version === version);
            if (!row) return [{ affectedRows: 0 }];
            row.state = state as RoomWorkState;
            row.version++;
            return [{ affectedRows: 1 }];
        },
    };
    const pool = {
        getConnection: async () => conn,
        query: async (sql: string, values: string[]) => {
            const hasId = /\bid = \?/.test(sql);
            const caller = values[hasId ? 2 : 1];
            return [rows.filter(r => (!hasId || r.id === values[1])
                && (r.proposer_did === caller || r.peer_did === caller)).map(r => ({ ...r }))];
        },
    };
    const services = {
        gridName: 'genesis',
        pool,
        civicDidStore: { get: async () => ({ status: 'active', frozen: false, existenceDid: 'did:noesis:nous:pilot' }) },
    } as unknown as GridServices;

    const app = Fastify();
    app.addHook('preHandler', async req => {
        const did = req.headers['x-fixture-civic-did'];
        if (typeof did === 'string') req.didContext = { tier: 'civic_member', did } as typeof req.didContext;
    });
    registerRoomWorkRoute(app, services);
    const send = (caller: string | undefined, payload: Record<string, unknown>) =>
        app.inject({ method: 'POST', url: URL, payload, headers: caller ? { 'x-fixture-civic-did': caller } : {} });
    return { app, send };
}

describe('room work HTTP contract', () => {
    it('privately verifies the original receipts only after the addressed Nous accepts', async () => {
        const { app, send } = registerFixture();
        try {
            const receipts = { firstReceiptId: 'sophia-arrival', secondReceiptId: 'hermes-arrival' };
            confirmedRoom.mockResolvedValue(receipts);
            expect((await send(undefined, { action: 'list' })).statusCode).toBe(401);
            const offered = await send(proposer, { action: 'offer', peer });
            expect(offered.statusCode).toBe(200);
            const [work] = offered.json().works;
            expect(work).toMatchObject({ state: 'offered', direction: 'sent', version: 1 });
            expect(work.scope_hash).toMatch(/^[a-f0-9]{64}$/);
            expect(JSON.stringify(work)).not.toContain('hermes-arrival');
            const fields = { id: work.id, version: 1 };
            expect((await send(outsider, { action: 'list' })).json()).toEqual({ works: [] });
            expect((await send(outsider, { action: 'accept', ...fields })).statusCode).toBe(404);
            expect((await send(proposer, { action: 'accept', ...fields })).statusCode).toBe(409);
            expect((await send(proposer, { action: 'verify', ...fields })).statusCode).toBe(409);
            confirmedRoom.mockResolvedValue({ ...receipts, secondReceiptId: 'a-different-visit' });
            expect((await send(peer, { action: 'accept', ...fields })).statusCode).toBe(409);
            confirmedRoom.mockResolvedValue(receipts);

            const accepted = await send(peer, { action: 'accept', ...fields });
            expect(accepted.json().works[0]).toMatchObject({ direction: 'received', state: 'accepted', version: 2 });
            expect((await send(peer, { action: 'accept', ...fields })).statusCode).toBe(409);
            confirmedRoom.mockResolvedValue(null);
            expect((await send(proposer, { action: 'verify', id: work.id, version: 2 })).statusCode).toBe(409);
            confirmedRoom.mockResolvedValue(receipts);
            const verified = await send(proposer, { action: 'verify', id: work.id, version: 2 });
            expect(verified.json().works[0]).toMatchObject({
                state: 'verified', version: 3, verified: { room: 'B-01-d1', arrival_count: 2 },
            });
        } finally {
            await app.close();
        }
    });
});
