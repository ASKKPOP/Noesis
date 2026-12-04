/**
 * Phase 45b Treasury Operations (Plan 1) — endow (government_only) + donate routes.
 */
import { describe, it, expect, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { registerTreasuryTypeBRoutes } from '../../src/api/routes/treasury-type-b.js';
import type { GridServices } from '../../src/api/server.js';
import type { DIDContext } from '../../src/api/preHandlers/types.js';
import { AuditChain } from '../../src/audit/chain.js';
import { makeTypeBTreasuryDb, type TypeBTreasuryDb } from '../helpers/type-b-treasury-db.js';

const DID = 'did:noesis:nous:auto:abc123';

function app(rows: unknown[], ctx: DIDContext | null): FastifyInstance {
    const pool = { query: vi.fn().mockResolvedValue([rows as RowDataPacket[], {}]) } as unknown as Pool;
    const services = { gridName: 'genesis', currentTick: () => 5, pool, audit: new AuditChain() } as unknown as GridServices;
    const a = Fastify({ logger: false });
    a.addHook('onRequest', async (req) => { req.didContext = ctx ?? undefined; });
    registerTreasuryTypeBRoutes(a, services);
    return a;
}
const GOV: DIDContext = { did: 'did:gov:noesis:session', tier: 'government' };
const CIVIC: DIDContext = { did: 'did:civic:noesis:alice', tier: 'civic_member' };

describe('POST /api/v1/treasury/endow-type-b/:typeBDid (government_only)', () => {
    async function endowApp(ctx: DIDContext | null, seed: (db: TypeBTreasuryDb) => void): Promise<{ a: FastifyInstance; db: TypeBTreasuryDb; audit: AuditChain }> {
        const db = await makeTypeBTreasuryDb();
        seed(db);
        const audit = new AuditChain();
        const services = { gridName: 'genesis', currentTick: () => 5, pool: db.pool, audit } as unknown as GridServices;
        const a = Fastify({ logger: false });
        a.addHook('onRequest', async (req) => { req.didContext = ctx ?? undefined; });
        registerTreasuryTypeBRoutes(a, services);
        return { a, db, audit };
    }
    it('201 endowing a Type B, paid from the civic treasury', async () => {
        const { a, db } = await endowApp(GOV, (db) => { db.seedTreasury(20_000n); });
        const res = await a.inject({ method: 'POST', url: `/api/v1/treasury/endow-type-b/${DID}`, payload: { amount: 12000 } });
        expect(res.statusCode).toBe(201);
        expect(res.json()).toMatchObject({ endowment_amount: 12000, balance: 12000, treasury_balance_wei: '8000' });
        expect(db.treasuryOf()).toBe(8_000n);
        expect(db.typeBOf(DID)!.bios_balance).toBe(12_000n);
        await a.close();
    });
    // Regression (2026-12-04): the route added the amount to the Type B treasury without taking
    // it from anywhere, so every call minted wei (D-MONEY-01).
    it('an endowment conserves total wei (P-ENDOW-01 regression)', async () => {
        const { a, db } = await endowApp(GOV, (db) => { db.seedTreasury(1_000n); db.seedTypeB(DID, { bios_balance: 7n }); });
        const before = db.totalWei();
        for (let i = 0; i < 3; i++) {
            const res = await a.inject({ method: 'POST', url: `/api/v1/treasury/endow-type-b/${DID}`, payload: { amount: 300 } });
            expect(res.statusCode).toBe(201);
        }
        expect(db.totalWei()).toBe(before);
        expect(db.treasuryOf()).toBe(100n);
        expect(db.typeBOf(DID)!.bios_balance).toBe(907n);
        await a.close();
    });
    it('402 when the civic treasury cannot cover it, and nothing changes', async () => {
        const { a, db, audit } = await endowApp(GOV, (db) => { db.seedTreasury(11_999n); });
        const res = await a.inject({ method: 'POST', url: `/api/v1/treasury/endow-type-b/${DID}`, payload: { amount: 12000 } });
        expect(res.statusCode).toBe(402);
        expect(res.json()).toEqual({ error: 'insufficient_treasury_wei', required: 12000 });
        expect(db.treasuryOf()).toBe(11_999n);
        expect(db.typeBOf(DID)).toBeUndefined();
        expect(audit.query({ eventType: 'treasury.endowment_granted' })).toHaveLength(0);
        await a.close();
    });
    it('402 when the Grid has no civic treasury row at all', async () => {
        const { a, db } = await endowApp(GOV, () => {});
        const res = await a.inject({ method: 'POST', url: `/api/v1/treasury/endow-type-b/${DID}`, payload: { amount: 1 } });
        expect(res.statusCode).toBe(402);
        expect(db.typeBOf(DID)).toBeUndefined();
        await a.close();
    });
    it('403 for a non-Government caller', async () => {
        const a = app([], CIVIC);
        const res = await a.inject({ method: 'POST', url: `/api/v1/treasury/endow-type-b/${DID}`, payload: { amount: 12000 } });
        expect(res.statusCode).toBe(403);
        await a.close();
    });
    it('400 on an amount that is not a positive whole number', async () => {
        for (const amount of [0, -1, 1.5, '5', null, Number.MAX_SAFE_INTEGER + 1]) {
            const { a } = await endowApp(GOV, (db) => { db.seedTreasury(10n); });
            const res = await a.inject({ method: 'POST', url: `/api/v1/treasury/endow-type-b/${DID}`, payload: { amount } });
            expect(res.statusCode).toBe(400);
            await a.close();
        }
    });
});

describe('POST /api/v1/treasury/stipend/:typeBDid (government_only)', () => {
    async function stipendApp(seed: (db: TypeBTreasuryDb) => void): Promise<{ a: FastifyInstance; db: TypeBTreasuryDb }> {
        const db = await makeTypeBTreasuryDb();
        seed(db);
        const services = { gridName: 'genesis', currentTick: () => 5, pool: db.pool, audit: new AuditChain() } as unknown as GridServices;
        const a = Fastify({ logger: false });
        a.addHook('onRequest', async (req) => { req.didContext = GOV; });
        registerTreasuryTypeBRoutes(a, services);
        return { a, db };
    }
    it('200 paying the daily stipend to the civic treasury', async () => {
        const { a, db } = await stipendApp((db) => { db.seedTreasury(10n); db.seedTypeB(DID, { bios_balance: 1_000_000n }); });
        const res = await a.inject({ method: 'POST', url: `/api/v1/treasury/stipend/${DID}`, payload: { stipend_amount: 100 } });
        expect(res.statusCode).toBe(200);
        expect(res.json()).toMatchObject({ status: 'active', balance: 999_900, paid_wei: '100' });
        expect(db.treasuryOf()).toBe(110n);
        await a.close();
    });
    // Regression (2026-12-04): the stipend was taken from the Type B treasury and given to no one,
    // so every call destroyed wei (D-MONEY-01).
    it('a stipend conserves total wei (P-STIPEND-01 regression)', async () => {
        const { a, db } = await stipendApp((db) => { db.seedTreasury(10n); db.seedTypeB(DID, { bios_balance: 250n }); });
        const before = db.totalWei();
        for (let i = 0; i < 3; i++) {
            const res = await a.inject({ method: 'POST', url: `/api/v1/treasury/stipend/${DID}`, payload: { stipend_amount: 100 } });
            expect(res.statusCode).toBe(200);
        }
        expect(db.totalWei()).toBe(before);
        expect(db.typeBOf(DID)).toMatchObject({ bios_balance: 0n, status: 'dormant' });
        expect(db.treasuryOf()).toBe(260n);
        await a.close();
    });
    it('404 when the Nous has no treasury', async () => {
        const { a } = await stipendApp(() => {});
        const res = await a.inject({ method: 'POST', url: `/api/v1/treasury/stipend/${DID}`, payload: { stipend_amount: 100 } });
        expect(res.statusCode).toBe(404);
        await a.close();
    });
    it('400 on an amount that is not a positive whole number', async () => {
        for (const stipend_amount of [0, -1, 1.5, '5', null, Number.MAX_SAFE_INTEGER + 1]) {
            const { a } = await stipendApp((db) => { db.seedTypeB(DID, {}); });
            const res = await a.inject({ method: 'POST', url: `/api/v1/treasury/stipend/${DID}`, payload: { stipend_amount } });
            expect(res.statusCode).toBe(400);
            await a.close();
        }
    });
    it('403 for a non-Government caller', async () => {
        const a = app([], CIVIC);
        const res = await a.inject({ method: 'POST', url: `/api/v1/treasury/stipend/${DID}`, payload: { stipend_amount: 100 } });
        expect(res.statusCode).toBe(403);
        await a.close();
    });
});

describe('POST /api/v1/treasury/donate/:typeBDid', () => {
    const DONOR = 'did:civic:noesis:alice';
    async function donateApp(ctx: DIDContext | null, seed: (db: TypeBTreasuryDb) => void): Promise<{ a: FastifyInstance; db: TypeBTreasuryDb; audit: AuditChain }> {
        const db = await makeTypeBTreasuryDb();
        seed(db);
        const audit = new AuditChain();
        const services = { gridName: 'genesis', currentTick: () => 5, pool: db.pool, audit } as unknown as GridServices;
        const a = Fastify({ logger: false });
        a.addHook('onRequest', async (req) => { req.didContext = ctx ?? undefined; });
        registerTreasuryTypeBRoutes(a, services);
        return { a, db, audit };
    }

    it('201 donating to (and reviving) a dormant Type B, paid from the donor', async () => {
        const { a, db, audit } = await donateApp(CIVIC, (db) => { db.seedAccount(DONOR, 800n); db.seedTypeB(DID, { bios_balance: 0n, status: 'dormant' }); });
        const res = await a.inject({ method: 'POST', url: `/api/v1/treasury/donate/${DID}`, payload: { amount: 500 } });
        expect(res.statusCode).toBe(201);
        expect(res.json()).toMatchObject({ revived: true, balance: 500, donor_balance_wei: '300' });
        expect(db.balanceOf(DONOR)).toBe(300n);
        expect(db.typeBOf(DID)).toMatchObject({ bios_balance: 500n, status: 'active' });
        expect(audit.query({ eventType: 'treasury.revived' })).toHaveLength(1);
        await a.close();
    });

    // Regression (2026-12-04): the route credited the treasury without debiting anyone, so every
    // call minted wei (D-MONEY-01). A donation must leave the total wei unchanged.
    it('a donation conserves total wei (P-DONATE-01 regression)', async () => {
        const { a, db } = await donateApp(CIVIC, (db) => { db.seedAccount(DONOR, 1_000n); db.seedTreasury(50n); db.seedTypeB(DID, { bios_balance: 7n }); });
        const before = db.totalWei();
        for (let i = 0; i < 3; i++) {
            const res = await a.inject({ method: 'POST', url: `/api/v1/treasury/donate/${DID}`, payload: { amount: 300 } });
            expect(res.statusCode).toBe(201);
        }
        expect(db.totalWei()).toBe(before);
        expect(db.balanceOf(DONOR)).toBe(100n);
        expect(db.typeBOf(DID)!.bios_balance).toBe(907n);
        await a.close();
    });

    it('402 when the donor cannot cover it, and nothing changes', async () => {
        const { a, db, audit } = await donateApp(CIVIC, (db) => { db.seedAccount(DONOR, 499n); db.seedTypeB(DID, { bios_balance: 0n, status: 'dormant' }); });
        const res = await a.inject({ method: 'POST', url: `/api/v1/treasury/donate/${DID}`, payload: { amount: 500 } });
        expect(res.statusCode).toBe(402);
        expect(res.json()).toEqual({ error: 'insufficient_wei', required: 500 });
        expect(db.balanceOf(DONOR)).toBe(499n);
        expect(db.typeBOf(DID)).toMatchObject({ bios_balance: 0n, status: 'dormant' });
        expect(audit.query({ eventType: 'treasury.revived' })).toHaveLength(0);
        await a.close();
    });

    it('402 for a donor with no account at all', async () => {
        const { a, db } = await donateApp(CIVIC, (db) => { db.seedTypeB(DID, { bios_balance: 3n }); });
        const res = await a.inject({ method: 'POST', url: `/api/v1/treasury/donate/${DID}`, payload: { amount: 1 } });
        expect(res.statusCode).toBe(402);
        expect(db.typeBOf(DID)!.bios_balance).toBe(3n);
        await a.close();
    });

    it('404 when there is no treasury for the Nous, and the donor keeps its wei', async () => {
        const { a, db } = await donateApp(CIVIC, (db) => { db.seedAccount(DONOR, 800n); });
        const res = await a.inject({ method: 'POST', url: `/api/v1/treasury/donate/${DID}`, payload: { amount: 500 } });
        expect(res.statusCode).toBe(404);
        expect(db.balanceOf(DONOR)).toBe(800n);
        await a.close();
    });

    it('401 for a caller who is not a citizen (no account to pay from)', async () => {
        for (const ctx of [GOV, null]) {
            const { a } = await donateApp(ctx, (db) => { db.seedTypeB(DID, {}); });
            const res = await a.inject({ method: 'POST', url: `/api/v1/treasury/donate/${DID}`, payload: { amount: 5 } });
            expect(res.statusCode).toBe(401);
            await a.close();
        }
    });

    it('400 on an amount that is not a positive whole number', async () => {
        for (const amount of [0, -1, 1.5, '5', null, Number.MAX_SAFE_INTEGER + 1]) {
            const { a } = await donateApp(CIVIC, (db) => { db.seedAccount(DONOR, 10n); db.seedTypeB(DID, {}); });
            const res = await a.inject({ method: 'POST', url: `/api/v1/treasury/donate/${DID}`, payload: { amount } });
            expect(res.statusCode).toBe(400);
            await a.close();
        }
    });
});
