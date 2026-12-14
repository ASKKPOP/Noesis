/**
 * P-MARKET-01, P-MARKET-02, P-MARKET-03, P-MARKET-04 (2026-12-13)
 *
 * Class A (money / escrow / cross-grid isolation) property-based & regression
 * test suite exercising the real `MarketplaceStore` and real Fastify
 * `registerMarketRoutes` (`grid/src/api/routes/market.ts`).
 *
 * Properties verified:
 * - P-MARKET-01: Minimum price floor (MIN_LISTING_PRICE_WEI = 50n) enforced on
 *   bids (store + HTTP route) and acceptBid; every settled trade at >= 2% IRS
 *   fee rate has irsFee >= 1n and sellerPayout + irsFee === amountWei, so
 *   post-commit appendIrsTaxCollected never crashes.
 * - P-MARKET-02: Dispute party AuthZ & cross-grid isolation — HTTP route scopes
 *   escrow lookup by grid_name (returning 404 escrow_not_found across Grids,
 *   never leaking 403 not_party), and MarketplaceStore.dispute() enforces
 *   complainant in {buyer, seller} inside its FOR UPDATE transaction.
 * - P-MARKET-03: Expired listings (expires_at_tick <= placedAtTick) refuse bids
 *   with listing_expired (HTTP 409) and seller self-bids are refused with
 *   self_bid_not_allowed (HTTP 403) without writing any bid row.
 * - P-MARKET-04: Atomic single-settlement, concurrent confirm-settlement /
 *   settle safety (409 escrow_already_settled / escrow_not_held on race or
 *   repeat, no double credit or duplicate audit events), and strict per-Grid
 *   wei conservation across arbitrary action sequences.
 *
 * Replay/resize with FC_SEED / FC_RUNS.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { MarketplaceStore, MIN_LISTING_PRICE_WEI } from '../../src/marketplace/marketplace-store.js';
import { registerMarketRoutes } from '../../src/api/routes/market.js';
import { AuditChain } from '../../src/audit/chain.js';
import type { GridServices } from '../../src/api/server.js';
import type { DIDContext } from '../../src/api/preHandlers/types.js';
import type { BusinessDidStore } from '../../src/civic-registry/business-did-store.js';
import '../../src/api/preHandlers/types.js';

const SEED = Number(process.env.FC_SEED ?? Date.now() % 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 1_000);
console.log(`[marketplace.property] seed=${SEED} runs=${RUNS}`);

// ── In-memory transactional SQL pool for MarketplaceStore + market routes ────

interface ListingRec {
    listing_id: string;
    grid_name: string;
    seller_civic_did: string;
    seller_business_did: string;
    title: string;
    description: string;
    price_wei: bigint;
    category: string;
    status: 'active' | 'accepted' | 'settled' | 'expired' | 'cancelled';
    created_at_tick: number;
    expires_at_tick: number;
}

interface BidRec {
    bid_id: string;
    listing_id: string;
    grid_name: string;
    bidder_civic_did: string;
    offer_price_wei: bigint;
    bid_message: string | null;
    status: 'pending' | 'accepted' | 'rejected';
    placed_at_tick: number;
}

interface EscrowRec {
    escrow_id: string;
    listing_id: string;
    bid_id: string;
    grid_name: string;
    buyer_civic_did: string;
    seller_civic_did: string;
    amount_wei: bigint;
    escrow_status: 'held' | 'frozen' | 'settled' | 'refunded';
    buyer_confirmed: 0 | 1;
    seller_confirmed: 0 | 1;
    accepted_at_tick: number;
    settled_at_tick: number | null;
}

interface DisputeRec {
    dispute_id: string;
    listing_id: string;
    grid_name: string;
    complainant_civic_did_hash: string;
    dispute_status: string;
    created_at_tick: number;
}

interface InvestigationRec {
    investigation_id: string;
    grid_name: string;
    source_type: string;
    source_ref: string;
    status: string;
    opened_at_tick: number;
}

interface DbSnapshot {
    accounts: Map<string, bigint>;
    treasury: Map<string, bigint>;
    config: Map<string, string>;
    listings: Map<string, ListingRec>;
    bids: Map<string, BidRec>;
    escrows: Map<string, EscrowRec>;
    disputes: Map<string, DisputeRec>;
    investigations: Map<string, InvestigationRec>;
}

function cloneSnapshot(s: DbSnapshot): DbSnapshot {
    return {
        accounts: new Map(s.accounts),
        treasury: new Map(s.treasury),
        config: new Map(s.config),
        listings: new Map([...s.listings.entries()].map(([k, v]) => [k, { ...v }])),
        bids: new Map([...s.bids.entries()].map(([k, v]) => [k, { ...v }])),
        escrows: new Map([...s.escrows.entries()].map(([k, v]) => [k, { ...v }])),
        disputes: new Map([...s.disputes.entries()].map(([k, v]) => [k, { ...v }])),
        investigations: new Map([...s.investigations.entries()].map(([k, v]) => [k, { ...v }])),
    };
}

function acctKey(gridName: string, civicDid: string): string {
    return `${gridName}\0${civicDid}`;
}

function cfgKey(gridName: string, key: string): string {
    return `${gridName}\0${key}`;
}

interface MarketMemoryDb {
    pool: Pool;
    state: DbSnapshot;
    seedAccount(gridName: string, civicDid: string, balanceWei: bigint): void;
    setConfig(gridName: string, key: string, value: string): void;
    balanceOf(gridName: string, civicDid: string): bigint;
    treasuryOf(gridName: string): bigint;
    heldWeiOf(gridName: string): bigint;
    totalSupplyOf(gridName: string): bigint;
    reset(): void;
}

function makeMarketMemoryDb(): MarketMemoryDb {
    let state: DbSnapshot = {
        accounts: new Map(),
        treasury: new Map(),
        config: new Map(),
        listings: new Map(),
        bids: new Map(),
        escrows: new Map(),
        disputes: new Map(),
        investigations: new Map(),
    };

    const runSql = (sql: string, params: readonly unknown[] = []): [RowDataPacket[] | ResultSetHeader, unknown] => {
        const norm = sql.replace(/\s+/g, ' ').trim();

        // ── grid_config ──
        if (/^SELECT config_value FROM grid_config WHERE grid_name = \? AND config_key = \?/i.test(norm)) {
            const val = state.config.get(cfgKey(String(params[0]), String(params[1])));
            return [val !== undefined ? ([{ config_value: val }] as RowDataPacket[]) : ([] as RowDataPacket[]), {}];
        }

        // ── nous_accounts (debitAccountOnConn / creditAccountOnConn) ──
        if (/SELECT balance_wei FROM nous_accounts WHERE grid_name = \? AND civic_did = \?/i.test(norm)) {
            const k = acctKey(String(params[0]), String(params[1]));
            const bal = state.accounts.get(k);
            return [bal !== undefined ? ([{ balance_wei: bal.toString() }] as RowDataPacket[]) : ([] as RowDataPacket[]), {}];
        }
        if (/^UPDATE nous_accounts SET balance_wei = balance_wei - \?/i.test(norm)) {
            const delta = BigInt(String(params[0]));
            const k = acctKey(String(params[2]), String(params[3]));
            const cur = state.accounts.get(k) ?? 0n;
            if (cur < delta) {
                return [{ affectedRows: 0 } as ResultSetHeader, {}];
            }
            state.accounts.set(k, cur - delta);
            return [{ affectedRows: 1 } as ResultSetHeader, {}];
        }
        if (/^INSERT INTO nous_accounts/i.test(norm)) {
            const gridName = String(params[0]);
            const civicDid = String(params[1]);
            const delta = BigInt(String(params[2]));
            const k = acctKey(gridName, civicDid);
            state.accounts.set(k, (state.accounts.get(k) ?? 0n) + delta);
            return [{ affectedRows: 1 } as ResultSetHeader, {}];
        }

        // ── civic_treasury ──
        if (/^INSERT INTO civic_treasury/i.test(norm)) {
            const gridName = String(params[0]);
            const delta = BigInt(String(params[1]));
            state.treasury.set(gridName, (state.treasury.get(gridName) ?? 0n) + delta);
            return [{ affectedRows: 1 } as ResultSetHeader, {}];
        }
        if (/^SELECT balance_wei FROM civic_treasury WHERE grid_name = \?/i.test(norm)) {
            const bal = state.treasury.get(String(params[0]));
            return [bal !== undefined ? ([{ balance_wei: bal.toString() }] as RowDataPacket[]) : ([] as RowDataPacket[]), {}];
        }

        // ── marketplace_listings ──
        if (/^INSERT INTO marketplace_listings/i.test(norm)) {
            const rec: ListingRec = {
                listing_id: String(params[0]),
                grid_name: String(params[1]),
                seller_civic_did: String(params[2]),
                seller_business_did: String(params[3]),
                title: String(params[4]),
                description: String(params[5]),
                price_wei: BigInt(String(params[6])),
                category: String(params[7]),
                status: 'active',
                created_at_tick: Number(params[8]),
                expires_at_tick: Number(params[9]),
            };
            state.listings.set(rec.listing_id, rec);
            return [{ affectedRows: 1 } as ResultSetHeader, {}];
        }
        if (/^SELECT \* FROM marketplace_listings WHERE listing_id = \? AND grid_name = \?/i.test(norm)) {
            const l = state.listings.get(String(params[0]));
            if (l && l.grid_name === String(params[1])) {
                return [[{ ...l, price_wei: l.price_wei.toString() } as unknown as RowDataPacket], {}];
            }
            return [[] as RowDataPacket[], {}];
        }
        if (/^SELECT status, expires_at_tick, seller_civic_did FROM marketplace_listings WHERE listing_id = \? AND grid_name = \?/i.test(norm)) {
            const l = state.listings.get(String(params[0]));
            if (l && l.grid_name === String(params[1])) {
                return [[{
                    status: l.status,
                    expires_at_tick: l.expires_at_tick,
                    seller_civic_did: l.seller_civic_did,
                } as unknown as RowDataPacket], {}];
            }
            return [[] as RowDataPacket[], {}];
        }
        if (/^UPDATE marketplace_listings SET status='(accepted|settled)' WHERE listing_id=\? AND grid_name=\?/i.test(norm)) {
            const match = norm.match(/SET status='(accepted|settled)'/i);
            const nextStatus = (match?.[1] ?? 'accepted') as 'accepted' | 'settled';
            const l = state.listings.get(String(params[0]));
            if (l && l.grid_name === String(params[1])) {
                l.status = nextStatus;
                return [{ affectedRows: 1 } as ResultSetHeader, {}];
            }
            return [{ affectedRows: 0 } as ResultSetHeader, {}];
        }

        // ── marketplace_bids ──
        if (/^INSERT INTO marketplace_bids/i.test(norm)) {
            const bidId = String(params[0]);
            const bidderCivicDid = String(params[1]);
            const offerPriceWei = BigInt(String(params[2]));
            const bidMessage = params[3] === null ? null : String(params[3]);
            const placedAtTick = Number(params[4]);
            const listingId = String(params[5]);
            const gridName = String(params[6]);
            const tickGuard = Number(params[7]);
            const sellerGuard = String(params[8]);
            const l = state.listings.get(listingId);
            if (
                l &&
                l.grid_name === gridName &&
                l.status === 'active' &&
                l.expires_at_tick > tickGuard &&
                l.seller_civic_did !== sellerGuard
            ) {
                state.bids.set(bidId, {
                    bid_id: bidId,
                    listing_id: listingId,
                    grid_name: gridName,
                    bidder_civic_did: bidderCivicDid,
                    offer_price_wei: offerPriceWei,
                    bid_message: bidMessage,
                    status: 'pending',
                    placed_at_tick: placedAtTick,
                });
                return [{ affectedRows: 1 } as ResultSetHeader, {}];
            }
            return [{ affectedRows: 0 } as ResultSetHeader, {}];
        }
        if (/FROM marketplace_bids b JOIN marketplace_listings l/i.test(norm)) {
            const bidId = String(params[0]);
            const listingId = String(params[1]);
            const gridName = String(params[2]);
            const b = state.bids.get(bidId);
            const l = state.listings.get(listingId);
            if (b && l && b.listing_id === listingId && b.grid_name === gridName && l.grid_name === b.grid_name) {
                return [[{
                    ...b,
                    offer_price_wei: b.offer_price_wei.toString(),
                    listing_seller: l.seller_civic_did,
                    listing_status: l.status,
                    listing_expires_at_tick: l.expires_at_tick,
                } as unknown as RowDataPacket], {}];
            }
            return [[] as RowDataPacket[], {}];
        }
        if (/^UPDATE marketplace_bids SET status='accepted' WHERE bid_id=\?/i.test(norm)) {
            const b = state.bids.get(String(params[0]));
            if (b) {
                b.status = 'accepted';
                return [{ affectedRows: 1 } as ResultSetHeader, {}];
            }
            return [{ affectedRows: 0 } as ResultSetHeader, {}];
        }

        // ── marketplace_escrow ──
        if (/^INSERT INTO marketplace_escrow/i.test(norm)) {
            const rec: EscrowRec = {
                escrow_id: String(params[0]),
                listing_id: String(params[1]),
                bid_id: String(params[2]),
                grid_name: String(params[3]),
                buyer_civic_did: String(params[4]),
                seller_civic_did: String(params[5]),
                amount_wei: BigInt(String(params[6])),
                escrow_status: 'held',
                buyer_confirmed: 0,
                seller_confirmed: 0,
                accepted_at_tick: Number(params[7]),
                settled_at_tick: null,
            };
            state.escrows.set(rec.escrow_id, rec);
            return [{ affectedRows: 1 } as ResultSetHeader, {}];
        }
        if (/^SELECT buyer_civic_did, seller_civic_did FROM marketplace_escrow WHERE listing_id = \? AND grid_name = \? AND escrow_status = 'held'/i.test(norm)) {
            const listingId = String(params[0]);
            const gridName = String(params[1]);
            const found = [...state.escrows.values()].find(
                (e) => e.listing_id === listingId && e.grid_name === gridName && e.escrow_status === 'held',
            );
            return [found ? ([{ buyer_civic_did: found.buyer_civic_did, seller_civic_did: found.seller_civic_did }] as RowDataPacket[]) : ([] as RowDataPacket[]), {}];
        }
        if (/^SELECT \* FROM marketplace_escrow WHERE grid_name = \? AND listing_id = \? FOR UPDATE/i.test(norm)) {
            const gridName = String(params[0]);
            const listingId = String(params[1]);
            const found = [...state.escrows.values()].find(
                (e) => e.grid_name === gridName && e.listing_id === listingId,
            );
            return [found ? ([{ ...found, amount_wei: found.amount_wei.toString() } as unknown as RowDataPacket]) : ([] as RowDataPacket[]), {}];
        }
        if (/^SELECT e\.\*, l\.seller_business_did FROM marketplace_escrow e JOIN marketplace_listings l/i.test(norm)) {
            const gridName = String(params[0]);
            const listingId = String(params[1]);
            const found = [...state.escrows.values()].find(
                (e) => e.grid_name === gridName && e.listing_id === listingId,
            );
            const l = found ? state.listings.get(found.listing_id) : undefined;
            if (found && l && l.grid_name === found.grid_name) {
                return [[{
                    ...found,
                    amount_wei: found.amount_wei.toString(),
                    seller_business_did: l.seller_business_did,
                } as unknown as RowDataPacket], {}];
            }
            return [[] as RowDataPacket[], {}];
        }
        if (/^SELECT escrow_id, buyer_civic_did, seller_civic_did, escrow_status FROM marketplace_escrow WHERE grid_name = \? AND listing_id = \? FOR UPDATE/i.test(norm)) {
            const gridName = String(params[0]);
            const listingId = String(params[1]);
            const found = [...state.escrows.values()].find(
                (e) => e.grid_name === gridName && e.listing_id === listingId,
            );
            return [found ? ([{
                escrow_id: found.escrow_id,
                buyer_civic_did: found.buyer_civic_did,
                seller_civic_did: found.seller_civic_did,
                escrow_status: found.escrow_status,
            } as unknown as RowDataPacket]) : ([] as RowDataPacket[]), {}];
        }
        if (/^UPDATE marketplace_escrow SET (buyer_confirmed|seller_confirmed) = 1 WHERE escrow_id = \?/i.test(norm)) {
            const isBuyer = /buyer_confirmed/i.test(norm);
            const e = state.escrows.get(String(params[0]));
            if (e) {
                if (isBuyer) e.buyer_confirmed = 1;
                else e.seller_confirmed = 1;
                return [{ affectedRows: 1 } as ResultSetHeader, {}];
            }
            return [{ affectedRows: 0 } as ResultSetHeader, {}];
        }
        if (/^UPDATE marketplace_escrow SET escrow_status='settled', settled_at_tick=\? WHERE escrow_id=\?/i.test(norm)) {
            const e = state.escrows.get(String(params[1]));
            if (e) {
                e.escrow_status = 'settled';
                e.settled_at_tick = Number(params[0]);
                return [{ affectedRows: 1 } as ResultSetHeader, {}];
            }
            return [{ affectedRows: 0 } as ResultSetHeader, {}];
        }
        if (/^UPDATE marketplace_escrow SET escrow_status='frozen' WHERE escrow_id=\?/i.test(norm)) {
            const e = state.escrows.get(String(params[0]));
            if (e) {
                e.escrow_status = 'frozen';
                return [{ affectedRows: 1 } as ResultSetHeader, {}];
            }
            return [{ affectedRows: 0 } as ResultSetHeader, {}];
        }

        // ── marketplace_disputes & police_investigations ──
        if (/^INSERT INTO marketplace_disputes/i.test(norm)) {
            const rec: DisputeRec = {
                dispute_id: String(params[0]),
                listing_id: String(params[1]),
                grid_name: String(params[2]),
                complainant_civic_did_hash: String(params[3]),
                dispute_status: 'pending_police',
                created_at_tick: Number(params[4]),
            };
            state.disputes.set(rec.dispute_id, rec);
            return [{ affectedRows: 1 } as ResultSetHeader, {}];
        }
        if (/^INSERT INTO police_investigations/i.test(norm)) {
            const rec: InvestigationRec = {
                investigation_id: String(params[0]),
                grid_name: String(params[1]),
                source_type: 'marketplace_dispute',
                source_ref: String(params[2]),
                status: 'pending',
                opened_at_tick: Number(params[3]),
            };
            state.investigations.set(rec.investigation_id, rec);
            return [{ affectedRows: 1 } as ResultSetHeader, {}];
        }

        throw new Error(`Unhandled SQL in MarketMemoryDb: ${norm}`);
    };

    const pool = {
        query: async (sql: string, params?: unknown[]) => runSql(sql, params),
        getConnection: async (): Promise<PoolConnection> => {
            let txSnapshot: DbSnapshot | null = null;
            const conn = {
                beginTransaction: async () => {
                    txSnapshot = cloneSnapshot(state);
                },
                commit: async () => {
                    txSnapshot = null;
                },
                rollback: async () => {
                    if (txSnapshot) {
                        state = txSnapshot;
                        txSnapshot = null;
                    }
                },
                release: () => { /* no-op */ },
                query: async (sql: string, params?: unknown[]) => runSql(sql, params),
            };
            return conn as unknown as PoolConnection;
        },
    } as unknown as Pool;

    return {
        pool,
        get state() { return state; },
        seedAccount(gridName, civicDid, balanceWei) {
            state.accounts.set(acctKey(gridName, civicDid), balanceWei);
        },
        setConfig(gridName, key, value) {
            state.config.set(cfgKey(gridName, key), value);
        },
        balanceOf(gridName, civicDid) {
            return state.accounts.get(acctKey(gridName, civicDid)) ?? 0n;
        },
        treasuryOf(gridName) {
            return state.treasury.get(gridName) ?? 0n;
        },
        heldWeiOf(gridName) {
            let sum = 0n;
            for (const e of state.escrows.values()) {
                if (e.grid_name === gridName && (e.escrow_status === 'held' || e.escrow_status === 'frozen')) {
                    sum += e.amount_wei;
                }
            }
            return sum;
        },
        totalSupplyOf(gridName) {
            let sum = this.treasuryOf(gridName) + this.heldWeiOf(gridName);
            const prefix = `${gridName}\0`;
            for (const [k, bal] of state.accounts.entries()) {
                if (k.startsWith(prefix)) sum += bal;
            }
            return sum;
        },
        reset() {
            state = {
                accounts: new Map(),
                treasury: new Map(),
                config: new Map(),
                listings: new Map(),
                bids: new Map(),
                escrows: new Map(),
                disputes: new Map(),
                investigations: new Map(),
            };
        },
    };
}

async function makeMarketApp(opts: {
    db: MarketMemoryDb;
    gridName: string;
    getTick: () => number;
    getCaller: () => DIDContext | null;
    audit?: AuditChain;
}): Promise<{ app: FastifyInstance; audit: AuditChain }> {
    const audit = opts.audit ?? new AuditChain();
    const bizStore = {
        listByCivicDid: async (_grid: string, civicDid: string) => [
            { businessDid: `did:business:${civicDid.split(':').pop() ?? 'seller'}`, status: 'active' },
        ],
    } as unknown as BusinessDidStore;
    const app = Fastify({ logger: false });
    app.addHook('onRequest', async (req) => {
        req.didContext = opts.getCaller();
    });
    await registerMarketRoutes(app, {
        audit,
        gridName: opts.gridName,
        currentTick: opts.getTick,
        pool: opts.db.pool,
        businessDidStore: bizStore,
    } as GridServices);
    await app.ready();
    return { app, audit };
}

// ── Property tests (P-MARKET-01..04) ─────────────────────────────────────────

const GRIDS = ['genesis', 'other'] as const;
const ACTORS = [
    'did:civic:noesis:alice',
    'did:civic:noesis:bob',
    'did:civic:noesis:charlie',
] as const;

describe('P-MARKET-01 — MIN_LISTING_PRICE_WEI (50n) floor on bids & positive IRS fee conservation', () => {
    it(`rejects every bid in 1..49 wei and settles every >= 50n bid with irsFee >= 1n (${RUNS} cases)`, async () => {
        const db = makeMarketMemoryDb();
        const store = new MarketplaceStore(db.pool);

        await fc.assert(
            fc.asyncProperty(
                fc.bigInt({ min: 1n, max: 49n }),
                fc.bigInt({ min: 50n, max: 100_000_000_000_000_000_000n }),
                fc.constantFrom(0.02, 0.025, 0.03),
                async (lowOffer, validOffer, rate) => {
                    db.reset();
                    db.seedAccount('genesis', ACTORS[1], validOffer + 100n);
                    const listingId = await store.createListing({
                        gridName: 'genesis',
                        sellerCivicDid: ACTORS[0],
                        sellerBusinessDid: 'did:business:alice',
                        title: 'Item',
                        description: 'Desc',
                        priceWei: validOffer,
                        category: 'goods',
                        createdAtTick: 1,
                        expiresAtTick: 100,
                    });

                    // Below-floor bid must throw price_too_low and write zero bids
                    await expect(store.placeBid({
                        listingId,
                        gridName: 'genesis',
                        bidderCivicDid: ACTORS[1],
                        offerPriceWei: lowOffer,
                        placedAtTick: 2,
                    })).rejects.toThrow('price_too_low');
                    expect(db.state.bids.size).toBe(0);

                    // Valid bid >= 50n succeeds, settles with irsFee >= 1n, and conserves wei
                    const bidId = await store.placeBid({
                        listingId,
                        gridName: 'genesis',
                        bidderCivicDid: ACTORS[1],
                        offerPriceWei: validOffer,
                        placedAtTick: 2,
                    });
                    await store.acceptBid({
                        listingId,
                        bidId,
                        gridName: 'genesis',
                        sellerCivicDid: ACTORS[0],
                        currentTick: 3,
                    });
                    await store.confirmSettlement({
                        gridName: 'genesis',
                        listingId,
                        civicDid: ACTORS[1],
                        party: 'buyer',
                    });
                    await store.confirmSettlement({
                        gridName: 'genesis',
                        listingId,
                        civicDid: ACTORS[0],
                        party: 'seller',
                    });
                    const settled = await store.settle({
                        gridName: 'genesis',
                        listingId,
                        irsFeeRate: rate,
                        currentTick: 4,
                    });
                    expect(settled.irsFee).toBeGreaterThanOrEqual(1n);
                    expect(settled.sellerPayout + settled.irsFee).toBe(validOffer);
                    expect(db.totalSupplyOf('genesis')).toBe(validOffer + 100n);
                },
            ),
            { seed: SEED, numRuns: RUNS, endOnFailure: true },
        );
    });
});

describe('P-MARKET-02 — Dispute party AuthZ & cross-grid isolation', () => {
    it(`cross-grid dispute returns 404 (no leak) and non-party dispute is rejected at store + route (${RUNS} cases)`, async () => {
        const db = makeMarketMemoryDb();
        const store = new MarketplaceStore(db.pool);
        let caller: DIDContext | null = null;
        let tick = 10;
        const { app: appGenesis } = await makeMarketApp({
            db,
            gridName: 'genesis',
            getTick: () => tick,
            getCaller: () => caller,
        });
        const { app: appOther } = await makeMarketApp({
            db,
            gridName: 'other',
            getTick: () => tick,
            getCaller: () => caller,
        });

        try {
            await fc.assert(
                fc.asyncProperty(
                    fc.constantFrom(0, 1),
                    fc.integer({ min: 0, max: 2 }),
                    fc.integer({ min: 0, max: 2 }),
                    fc.bigInt({ min: MIN_LISTING_PRICE_WEI, max: 5_000n }),
                    async (gridIdx, sellerIdx, complainantIdx, price) => {
                        db.reset();
                        const ownerGrid = GRIDS[gridIdx];
                        const wrongGrid = GRIDS[1 - gridIdx];
                        const seller = ACTORS[sellerIdx]!;
                        const buyer = ACTORS[(sellerIdx + 1) % 3]!;
                        const outsider = ACTORS[(sellerIdx + 2) % 3]!;
                        const complainant = ACTORS[complainantIdx]!;
                        tick = 10;

                        db.seedAccount(ownerGrid, buyer, price);
                        const listingId = await store.createListing({
                            gridName: ownerGrid,
                            sellerCivicDid: seller,
                            sellerBusinessDid: 'did:business:s',
                            title: 'Item',
                            description: 'Desc',
                            priceWei: price,
                            category: 'goods',
                            createdAtTick: 1,
                            expiresAtTick: 100,
                        });
                        const bidId = await store.placeBid({
                            listingId,
                            gridName: ownerGrid,
                            bidderCivicDid: buyer,
                            offerPriceWei: price,
                            placedAtTick: 2,
                        });
                        await store.acceptBid({
                            listingId,
                            bidId,
                            gridName: ownerGrid,
                            sellerCivicDid: seller,
                            currentTick: 3,
                        });

                        // 1. Cross-grid HTTP dispute must return 404 escrow_not_found (never 403 not_party)
                        const wrongApp = wrongGrid === 'genesis' ? appGenesis : appOther;
                        caller = { did: complainant, tier: 'civic_member' };
                        const crossRes = await wrongApp.inject({
                            method: 'POST',
                            url: `/api/v1/market/listing/${listingId}/dispute`,
                        });
                        expect(crossRes.statusCode).toBe(404);
                        expect(crossRes.json()).toEqual({ error: 'escrow_not_found' });
                        expect(db.state.disputes.size).toBe(0);

                        // 2. Direct store.dispute() by outsider must throw not_party and leave escrow held
                        await expect(store.dispute({
                            gridName: ownerGrid,
                            listingId,
                            complainantCivicDid: outsider,
                            currentTick: 5,
                        })).rejects.toThrow('not_party');
                        expect(db.state.disputes.size).toBe(0);
                        const escrowAfterOutsider = [...db.state.escrows.values()][0];
                        expect(escrowAfterOutsider?.escrow_status).toBe('held');

                        // 3. Same-grid HTTP dispute by complainant: 200 iff buyer or seller, else 403
                        const ownApp = ownerGrid === 'genesis' ? appGenesis : appOther;
                        caller = { did: complainant, tier: 'civic_member' };
                        const ownRes = await ownApp.inject({
                            method: 'POST',
                            url: `/api/v1/market/listing/${listingId}/dispute`,
                        });
                        if (complainant === buyer || complainant === seller) {
                            expect(ownRes.statusCode).toBe(200);
                            expect(db.state.disputes.size).toBe(1);
                            expect([...db.state.escrows.values()][0]?.escrow_status).toBe('frozen');
                        } else {
                            expect(ownRes.statusCode).toBe(403);
                            expect(ownRes.json()).toEqual({ error: 'not_party' });
                            expect(db.state.disputes.size).toBe(0);
                            expect([...db.state.escrows.values()][0]?.escrow_status).toBe('held');
                        }
                    },
                ),
                { seed: SEED, numRuns: RUNS, endOnFailure: true },
            );
        } finally {
            await appGenesis.close();
            await appOther.close();
        }
    });
});

describe('P-MARKET-03 — Expired listing bids & seller self-bidding refused', () => {
    it(`rejects expired listings (listing_expired) and seller self-bids (self_bid_not_allowed) (${RUNS} cases)`, async () => {
        const db = makeMarketMemoryDb();
        const store = new MarketplaceStore(db.pool);

        await fc.assert(
            fc.asyncProperty(
                fc.integer({ min: 2, max: 50 }),
                fc.integer({ min: 1, max: 80 }),
                fc.integer({ min: 0, max: 2 }),
                fc.integer({ min: 0, max: 2 }),
                fc.bigInt({ min: MIN_LISTING_PRICE_WEI, max: 10_000n }),
                async (expiresAtTick, bidTick, sellerIdx, bidderIdx, offer) => {
                    db.reset();
                    const seller = ACTORS[sellerIdx]!;
                    const bidder = ACTORS[bidderIdx]!;
                    const listingId = await store.createListing({
                        gridName: 'genesis',
                        sellerCivicDid: seller,
                        sellerBusinessDid: 'did:business:s',
                        title: 'Item',
                        description: 'Desc',
                        priceWei: offer,
                        category: 'goods',
                        createdAtTick: 1,
                        expiresAtTick,
                    });

                    if (bidTick >= expiresAtTick) {
                        await expect(store.placeBid({
                            listingId,
                            gridName: 'genesis',
                            bidderCivicDid: bidder,
                            offerPriceWei: offer,
                            placedAtTick: bidTick,
                        })).rejects.toThrow('listing_expired');
                        expect(db.state.bids.size).toBe(0);
                    } else if (bidder === seller) {
                        await expect(store.placeBid({
                            listingId,
                            gridName: 'genesis',
                            bidderCivicDid: bidder,
                            offerPriceWei: offer,
                            placedAtTick: bidTick,
                        })).rejects.toThrow('self_bid_not_allowed');
                        expect(db.state.bids.size).toBe(0);
                    } else {
                        const bidId = await store.placeBid({
                            listingId,
                            gridName: 'genesis',
                            bidderCivicDid: bidder,
                            offerPriceWei: offer,
                            placedAtTick: bidTick,
                        });
                        expect(db.state.bids.has(bidId)).toBe(true);
                    }
                },
            ),
            { seed: SEED, numRuns: RUNS, endOnFailure: true },
        );
    });
});

describe('P-MARKET-04 — Stateful marketplace sequences: single-settlement & wei conservation', () => {
    const actionArb = fc.oneof(
        fc.record({ k: fc.constant('tick' as const), delta: fc.integer({ min: 1, max: 5 }) }),
        fc.record({
            k: fc.constant('bid' as const),
            gridIdx: fc.constantFrom(0, 1),
            bidderIdx: fc.integer({ min: 0, max: 2 }),
            offer: fc.bigInt({ min: 1n, max: 400n }),
        }),
        fc.record({
            k: fc.constant('accept' as const),
            gridIdx: fc.constantFrom(0, 1),
            callerIdx: fc.integer({ min: 0, max: 2 }),
            bidPick: fc.nat({ max: 20 }),
        }),
        fc.record({
            k: fc.constant('confirm' as const),
            gridIdx: fc.constantFrom(0, 1),
            callerIdx: fc.integer({ min: 0, max: 2 }),
            party: fc.constantFrom('buyer' as const, 'seller' as const),
        }),
        fc.record({
            k: fc.constant('settle' as const),
            gridIdx: fc.constantFrom(0, 1),
            rate: fc.constantFrom(0.02, 0.03),
        }),
        fc.record({
            k: fc.constant('dispute' as const),
            gridIdx: fc.constantFrom(0, 1),
            callerIdx: fc.integer({ min: 0, max: 2 }),
        }),
    );

    it(`conserves wei per Grid and settles each escrow at most once (${RUNS} sequences)`, async () => {
        const db = makeMarketMemoryDb();
        const store = new MarketplaceStore(db.pool);

        await fc.assert(
            fc.asyncProperty(
                fc.array(actionArb, { minLength: 1, maxLength: 25 }),
                async (actions) => {
                    db.reset();
                    const initialPerBuyer = 500n;
                    for (const g of GRIDS) {
                        db.seedAccount(g, ACTORS[1], initialPerBuyer);
                        db.seedAccount(g, ACTORS[2], initialPerBuyer);
                    }
                    const expectedSupply = 2n * initialPerBuyer;

                    let tick = 1;
                    const expiresAtTick = 12;
                    const listingId = await store.createListing({
                        gridName: 'genesis',
                        sellerCivicDid: ACTORS[0],
                        sellerBusinessDid: 'did:business:alice',
                        title: 'Widget',
                        description: 'Desc',
                        priceWei: 100n,
                        category: 'goods',
                        createdAtTick: tick,
                        expiresAtTick,
                    });

                    const bidIds: string[] = [];
                    let settleCommits = 0;

                    for (const a of actions) {
                        switch (a.k) {
                            case 'tick': {
                                tick += a.delta;
                                break;
                            }
                            case 'bid': {
                                try {
                                    const bidId = await store.placeBid({
                                        listingId,
                                        gridName: GRIDS[a.gridIdx],
                                        bidderCivicDid: ACTORS[a.bidderIdx]!,
                                        offerPriceWei: a.offer,
                                        placedAtTick: tick,
                                    });
                                    bidIds.push(bidId);
                                } catch {
                                    // Expected rejections checked by invariants below
                                }
                                break;
                            }
                            case 'accept': {
                                if (bidIds.length === 0) break;
                                const bidId = bidIds[a.bidPick % bidIds.length]!;
                                try {
                                    await store.acceptBid({
                                        listingId,
                                        bidId,
                                        gridName: GRIDS[a.gridIdx],
                                        sellerCivicDid: ACTORS[a.callerIdx]!,
                                        currentTick: tick,
                                    });
                                } catch {
                                    // Expected rejections
                                }
                                break;
                            }
                            case 'confirm': {
                                try {
                                    await store.confirmSettlement({
                                        gridName: GRIDS[a.gridIdx],
                                        listingId,
                                        civicDid: ACTORS[a.callerIdx]!,
                                        party: a.party,
                                    });
                                } catch {
                                    // Expected rejections
                                }
                                break;
                            }
                            case 'settle': {
                                try {
                                    const res = await store.settle({
                                        gridName: GRIDS[a.gridIdx],
                                        listingId,
                                        irsFeeRate: a.rate,
                                        currentTick: tick,
                                    });
                                    settleCommits += 1;
                                    expect(res.irsFee).toBeGreaterThanOrEqual(1n);
                                    expect(res.sellerPayout + res.irsFee).toBe(res.priceWei);
                                } catch {
                                    // Expected rejections
                                }
                                break;
                            }
                            case 'dispute': {
                                try {
                                    await store.dispute({
                                        gridName: GRIDS[a.gridIdx],
                                        listingId,
                                        complainantCivicDid: ACTORS[a.callerIdx]!,
                                        currentTick: tick,
                                    });
                                } catch {
                                    // Expected rejections
                                }
                                break;
                            }
                        }

                        // Check all 4 invariants after EVERY step:
                        // P-MARKET-01 & P-MARKET-03 on all persisted bids
                        for (const b of db.state.bids.values()) {
                            expect(b.offer_price_wei).toBeGreaterThanOrEqual(MIN_LISTING_PRICE_WEI);
                            expect(b.grid_name).toBe('genesis');
                            expect(b.bidder_civic_did).not.toBe(ACTORS[0]);
                            expect(b.placed_at_tick).toBeLessThan(expiresAtTick);
                        }
                        // P-MARKET-02 on all persisted disputes
                        for (const d of db.state.disputes.values()) {
                            expect(d.grid_name).toBe('genesis');
                        }
                        // P-MARKET-04: single settlement + exact per-Grid wei conservation
                        expect(settleCommits).toBeLessThanOrEqual(1);
                        for (const g of GRIDS) {
                            expect(db.totalSupplyOf(g)).toBe(expectedSupply);
                        }
                    }
                },
            ),
            { seed: SEED, numRuns: RUNS, endOnFailure: true },
        );
    });
});

// ── Explicit HTTP Route Regression Tests for all 3 fixed bugs ────────────────

describe('Marketplace HTTP route regressions (Bugs 1, 2, 3)', () => {
    it('Bug 1 (P-MARKET-01): POST /bid rejects 1..49 wei with 400 price_too_low and never crashes appendIrsTaxCollected', async () => {
        const db = makeMarketMemoryDb();
        let caller: DIDContext | null = { did: ACTORS[0], tier: 'civic_member' };
        let tick = 10;
        const { app, audit } = await makeMarketApp({
            db,
            gridName: 'genesis',
            getTick: () => tick,
            getCaller: () => caller,
        });
        try {
            const createRes = await app.inject({
                method: 'POST',
                url: '/api/v1/market/listing/create',
                payload: { title: 'Item', description: 'Desc', price_wei: 100, category: 'goods', expires_in_ticks: 50 },
            });
            expect(createRes.statusCode).toBe(201);
            const { listing_id: listingId } = createRes.json<{ listing_id: string }>();

            caller = { did: ACTORS[1], tier: 'civic_member' };
            const lowBid = await app.inject({
                method: 'POST',
                url: `/api/v1/market/listing/${listingId}/bid`,
                payload: { offer_price_wei: 49 },
            });
            expect(lowBid.statusCode).toBe(400);
            expect(lowBid.json()).toEqual({ error: 'price_too_low', minimum_price_wei: 50 });
            expect(db.state.bids.size).toBe(0);
            expect(audit.all().filter((e) => e.eventType === 'market.bid_placed')).toHaveLength(0);
        } finally {
            await app.close();
        }
    });

    it('Bug 2 (P-MARKET-02): POST /dispute scopes escrow by grid_name (404 cross-grid) and store rejects non-party', async () => {
        const db = makeMarketMemoryDb();
        db.seedAccount('genesis', ACTORS[1], 200n);
        const store = new MarketplaceStore(db.pool);
        const listingId = await store.createListing({
            gridName: 'genesis',
            sellerCivicDid: ACTORS[0],
            sellerBusinessDid: 'did:business:alice',
            title: 'Item',
            description: 'Desc',
            priceWei: 100n,
            category: 'goods',
            createdAtTick: 1,
            expiresAtTick: 50,
        });
        const bidId = await store.placeBid({
            listingId,
            gridName: 'genesis',
            bidderCivicDid: ACTORS[1],
            offerPriceWei: 100n,
            placedAtTick: 2,
        });
        await store.acceptBid({
            listingId,
            bidId,
            gridName: 'genesis',
            sellerCivicDid: ACTORS[0],
            currentTick: 3,
        });

        let caller: DIDContext | null = { did: ACTORS[2], tier: 'civic_member' };
        const { app: otherApp } = await makeMarketApp({
            db,
            gridName: 'other',
            getTick: () => 5,
            getCaller: () => caller,
        });
        try {
            // Cross-grid caller must get 404 (not 403 not_party leak!)
            const res = await otherApp.inject({
                method: 'POST',
                url: `/api/v1/market/listing/${listingId}/dispute`,
            });
            expect(res.statusCode).toBe(404);
            expect(res.json()).toEqual({ error: 'escrow_not_found' });

            // Direct store call by non-party must throw not_party
            await expect(store.dispute({
                gridName: 'genesis',
                listingId,
                complainantCivicDid: ACTORS[2],
                currentTick: 5,
            })).rejects.toThrow('not_party');
        } finally {
            await otherApp.close();
        }
    });

    it('Bug 3 (P-MARKET-03 & P-MARKET-04): rejects expired & self-bids, and guards concurrent confirm-settlement cleanly', async () => {
        const db = makeMarketMemoryDb();
        db.seedAccount('genesis', ACTORS[1], 500n);
        db.setConfig('genesis', 'irs_fee_rate', '0.02');
        let caller: DIDContext | null = { did: ACTORS[0], tier: 'civic_member' };
        let tick = 10;
        const { app, audit } = await makeMarketApp({
            db,
            gridName: 'genesis',
            getTick: () => tick,
            getCaller: () => caller,
        });

        try {
            // Create listing expiring at tick 20
            const createRes = await app.inject({
                method: 'POST',
                url: '/api/v1/market/listing/create',
                payload: { title: 'Item', description: 'Desc', price_wei: 100, category: 'goods', expires_in_ticks: 10 },
            });
            const { listing_id: listingId } = createRes.json<{ listing_id: string }>();

            // Seller self-bid -> 403 self_bid_not_allowed
            caller = { did: ACTORS[0], tier: 'civic_member' };
            const selfBid = await app.inject({
                method: 'POST',
                url: `/api/v1/market/listing/${listingId}/bid`,
                payload: { offer_price_wei: 100 },
            });
            expect(selfBid.statusCode).toBe(403);
            expect(selfBid.json()).toEqual({ error: 'self_bid_not_allowed' });

            // Expired listing -> 409 listing_expired
            tick = 20;
            caller = { did: ACTORS[1], tier: 'civic_member' };
            const expBid = await app.inject({
                method: 'POST',
                url: `/api/v1/market/listing/${listingId}/bid`,
                payload: { offer_price_wei: 100 },
            });
            expect(expBid.statusCode).toBe(409);
            expect(expBid.json()).toEqual({ error: 'listing_expired' });

            // Valid bid at tick 15, accept, buyer confirms, then concurrent/repeat seller confirm-settlement
            tick = 15;
            const okBid = await app.inject({
                method: 'POST',
                url: `/api/v1/market/listing/${listingId}/bid`,
                payload: { offer_price_wei: 100 },
            });
            expect(okBid.statusCode).toBe(201);
            const { bid_id: bidId } = okBid.json<{ bid_id: string }>();

            caller = { did: ACTORS[0], tier: 'civic_member' };
            const accRes = await app.inject({
                method: 'POST',
                url: `/api/v1/market/listing/${listingId}/accept`,
                payload: { bid_id: bidId },
            });
            expect(accRes.statusCode).toBe(200);

            caller = { did: ACTORS[1], tier: 'civic_member' };
            const c1 = await app.inject({
                method: 'POST',
                url: `/api/v1/market/listing/${listingId}/confirm-settlement`,
                payload: { party: 'buyer' },
            });
            expect(c1.statusCode).toBe(200);
            expect(c1.json()).toEqual({ settled: false, both_confirmed: false });

            // Concurrent seller confirm-settlement calls: exactly one 200 settled, one 409 escrow_already_settled
            caller = { did: ACTORS[0], tier: 'civic_member' };
            const [r1, r2] = await Promise.all([
                app.inject({
                    method: 'POST',
                    url: `/api/v1/market/listing/${listingId}/confirm-settlement`,
                    payload: { party: 'seller' },
                }),
                app.inject({
                    method: 'POST',
                    url: `/api/v1/market/listing/${listingId}/confirm-settlement`,
                    payload: { party: 'seller' },
                }),
            ]);
            const codes = [r1.statusCode, r2.statusCode].sort();
            expect(codes).toEqual([200, 409]);
            const conflict = r1.statusCode === 409 ? r1 : r2;
            expect(conflict.json()).toEqual({ error: 'escrow_already_settled' });

            // Single payout & single audit pair — wei conserved!
            expect(db.balanceOf('genesis', ACTORS[0])).toBe(98n);
            expect(db.balanceOf('genesis', ACTORS[1])).toBe(400n);
            expect(db.treasuryOf('genesis')).toBe(2n);
            expect(db.totalSupplyOf('genesis')).toBe(500n);
            expect(audit.all().filter((e) => e.eventType === 'market.settled')).toHaveLength(1);
            expect(audit.all().filter((e) => e.eventType === 'irs.tax_collected')).toHaveLength(1);
        } finally {
            await app.close();
        }
    });
});
