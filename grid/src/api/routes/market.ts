/**
 * Phase 44 MKT-01..06 — Civic Marketplace routes.
 *
 * Replaces Phase 36 stub market-listings.ts. Ships 8 marketplace routes + 1 police stub.
 * All audit emissions happen AFTER DB transactions commit (Pitfall 4 — RESEARCH.md).
 *
 * D-44-02 invariants enforced at this layer:
 *  - create route rejects price_wei < 50 with 400 price_too_low (mirrors store guard for explicit error).
 *  - confirm-settlement validates grid_config.irs_fee_rate ∈ [0.01, 0.03] (D-44-02 spec range).
 *
 * Routes registered:
 *  1. GET  /api/v1/market/listings                         public
 *  2. POST /api/v1/market/listing/create                   business_did_required
 *  3. GET  /api/v1/market/listing/:id                      public
 *  4. POST /api/v1/market/listing/:id/bid                  civic_did_required
 *  5. POST /api/v1/market/listing/:id/accept               civic_did_required
 *  6. POST /api/v1/market/listing/:id/reject               civic_did_required
 *  7. POST /api/v1/market/listing/:id/confirm-settlement   civic_did_required
 *  8. POST /api/v1/market/listing/:id/dispute              civic_did_required
 *  9. POST /api/v1/police/investigate                      civic_did_required (D-44-05 stub)
 *
 * P-LIFETICK-02 (Wave-J2): every tick written or compared here (created/expires/placed/accepted/
 * settled/disputed) is the Grid's lifetime tick (`services.lifetimeTick`), so a restart (clock
 * back to 0) never revives an expired listing. P-MKTACCEPT-01: accepting a bid on an expired
 * listing is refused with 409 listing_expired before any buyer debit.
 */
import type { FastifyInstance } from 'fastify';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise'; // used for pool.query<RowDataPacket[]> calls
import type { GridServices } from '../server.js';
import { createHash } from 'node:crypto';
import { appendMarketListingCreated } from '../../audit/append-market-listing-created.js';
import { appendMarketBidPlaced } from '../../audit/append-market-bid-placed.js';
import { appendMarketSettled } from '../../audit/append-market-settled.js';
import { appendMarketDisputed } from '../../audit/append-market-disputed.js';
import { appendIrsTaxCollected } from '../../audit/append-irs-tax-collected.js';
import { appendTreasuryStructureRevenue } from '../../audit/append-treasury-structure-revenue.js';
import { MarketDeclarationStore, marketCommand, marketId, type MarketAction } from '../../marketplace/configured-declarations.js';
import { MarketplaceStore, MIN_LISTING_PRICE_WEI } from '../../marketplace/marketplace-store.js';
import { parseGridConfigNumber } from '../../util/grid-config-value.js';
import { NousAccountStore } from '../../economy/nous-account-store.js';
import { structureRevenueDue, getZoneTaxBps } from '../../civic/founding-law.js';
import { CIVIC_DID_RE } from '../../util/id-patterns.js';
import { PoliceStore, DisputeNotPendingError } from '../../police/police-store.js';
import { requireOfficer, policeConfiguredWrite } from './police.js';
import { lifetimeTickFn } from '../../util/lifetime-tick.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CATEGORY_RE = /^[a-z0-9_-]{1,63}$/i;

/** D-44-02 spec range for IRS fee rate. Out-of-bounds → 500 invalid_irs_fee_rate. */
const IRS_FEE_RATE_MIN = 0.01;
const IRS_FEE_RATE_MAX = 0.03;

/** Maximum expiry: 90 days at 2 ticks/second */
const MAX_EXPIRY_TICKS = 90 * 24 * 60 * 60 * 2;

function sha256Hex(input: string): string {
    return createHash('sha256').update(input).digest('hex');
}

function extractCivicDid(req: { didContext?: { did?: string; tier?: string } | null }): string | null {
    const ctx = req.didContext;
    if (!ctx) return null;
    const did = ctx.did;
    if (typeof did !== 'string' || !CIVIC_DID_RE.test(did)) return null;
    if (ctx.tier !== 'civic_member') return null;
    return did;
}

export async function registerMarketRoutes(
    app: FastifyInstance,
    services: GridServices,
): Promise<void> {

    const configuredStore = () => services.pool && new MarketDeclarationStore(services.pool,(seller, amount)=>{
        const id=services.shops?.getByOwner(seller)?.parcel_id;
        const parcel=id&&services.parcels?.registry.get(id);
        if(!parcel||!id)return null;
        const bps=getZoneTaxBps(parcel.zoneId);
        if(!Number.isSafeInteger(bps)||bps<0)throw new Error('invalid_zone_tax');
        return {parcel_id:id,bps,wei:BigInt(amount)*BigInt(bps)/10000n};
    });
    app.get<{Querystring:{market_cas?:unknown;listing_id?:unknown;receipt_operation_key?:unknown}}>('/api/v1/market/settlement/mine',async(req,reply)=>{
        const did=extractCivicDid(req),store=configuredStore(),tick=services.lifetimeTick;
        if(!did)return reply.code(403).send({error:'market_party_required'});
        if(!store||!tick)return reply.code(503).send({error:'market_unavailable'});
        const {market_cas,listing_id,receipt_operation_key}=req.query;
        if(market_cas!=='1'||(listing_id!==undefined&&!marketId(listing_id))||(receipt_operation_key!==undefined&&!marketId(receipt_operation_key))||(listing_id!==undefined&&receipt_operation_key!==undefined))return reply.code(400).send({error:'invalid_market_version'});
        reply.header('cache-control','private, no-store');
        if(receipt_operation_key!==undefined){const receipt=await store.receipt(services.gridName,did,receipt_operation_key);return receipt?reply.send({receipt}):reply.code(404).send({error:'market_receipt_not_found'});}
        const now=tick(),sales=await store.scope(services.gridName,did,now,listing_id);
        return sales?reply.send({market_cas_version:1,civic_did:did,lifetime_tick:now,sales,count:sales.length}):reply.code(403).send({error:'market_party_required'});
    });
    async function configuredWrite(req:import('fastify').FastifyRequest<{Params:{id:string}}>,reply:import('fastify').FastifyReply,action:MarketAction){
        const did=extractCivicDid(req),store=configuredStore(),tick=services.lifetimeTick,audit=services.audit;
        const command=marketCommand(req.body,action);
        if(!did)return reply.code(403).send({error:'market_party_required'});
        if(!store||!tick||!audit)return reply.code(503).send({error:'market_unavailable'});
        if(!command)return reply.code(400).send({error:'invalid_market_version'});
        const result=await store.apply(services.gridName,did,req.params.id,command,action,tick);
        if(!result)return reply.code(409).send({error:'market_declaration_refused'});
        const r=result.receipt;
        if(r.status==='disputed'&&r.dispute_id)appendMarketDisputed(audit,{complainant_civic_did_hash:sha256Hex(did),dispute_id:r.dispute_id,listing_id:r.listing_id,tick:r.applied_lifetime_tick});
        if(r.status==='settled'){
            appendMarketSettled(audit,{buyer_civic_did_hash:sha256Hex(result.buyer),irs_fee_wei:Number(r.irs_fee_wei),listing_id:r.listing_id,price_wei:result.amount,seller_business_did_hash:sha256Hex(result.sellerBusiness),tick:r.applied_lifetime_tick});
            if(r.irs_fee_wei!=='0')appendIrsTaxCollected(audit,{amount_wei:Number(r.irs_fee_wei),listing_id:r.listing_id,payer_civic_did_hash:sha256Hex(result.buyer),tick:r.applied_lifetime_tick,total_treasury_after:Number(result.treasuryAfter)});
            if(result.zone)appendTreasuryStructureRevenue(audit,{amount_wei:Number(result.zone.wei),parcel_id:result.zone.parcel_id,tick:r.applied_lifetime_tick,zone_tax_bps:result.zone.bps});
        }
        return reply.header('cache-control','private, no-store').code(201).send({receipt:r});
    }

    // ── GET /api/v1/market/listings (public — replaces Phase 36 stub) ──────────
    app.get<{ Querystring: { category?: string; max_price?: string; limit?: string; offset?: string } }>(
        '/api/v1/market/listings', async (req, reply) => {
        const pool = services.pool;
        if (!pool) return reply.code(503).send({ error: 'db_unavailable' });
        const tickFn = lifetimeTickFn(services);
        if (!tickFn) return reply.code(503).send({ error: 'clock_unavailable' });
        const store = new MarketplaceStore(pool);
        const currentTick = tickFn();
        const { category, max_price, limit: limitStr, offset: offsetStr } = req.query;
        const limit = Math.min(50, Math.max(1, parseInt(limitStr ?? '20', 10) || 20));
        const offset = Math.max(0, parseInt(offsetStr ?? '0', 10) || 0);
        let maxPriceWei: bigint | undefined;
        if (max_price) {
            try { maxPriceWei = BigInt(max_price); } catch { /* ignore invalid */ }
        }
        const listings = await store.browseListings({
            gridName: services.gridName,
            category,
            maxPriceWei,
            currentTick,
            limit,
            offset,
        });
        return reply.code(200).send({ listings });
    });

    // ── POST /api/v1/market/listing/create (business_did_required) ─────────────
    // D-44-02: rejects price_wei < 50 with 400 price_too_low.
    app.post<{ Body: { title?: unknown; description?: unknown; price_wei?: unknown; category?: unknown; expires_in_ticks?: unknown } }>(
        '/api/v1/market/listing/create', async (req, reply) => {
        const pool = services.pool;
        const tickFn = lifetimeTickFn(services);
        const audit = services.audit;
        const bizStore = services.businessDidStore;
        if (!pool || !tickFn || !audit || !bizStore) {
            return reply.code(503).send({ error: 'service_unavailable' });
        }

        const civicDid = extractCivicDid(req);
        if (!civicDid) return reply.code(401).send({ error: 'unauthorized' });

        const businesses = await bizStore.listByCivicDid(services.gridName, civicDid);
        const activeBusiness = businesses.find(b => b.status === 'active');
        if (!activeBusiness) return reply.code(403).send({ error: 'business_did_required' });

        const body = req.body ?? {};
        const { title, description, price_wei, category, expires_in_ticks } = body;

        if (typeof title !== 'string' || title.length === 0 || title.length > 255) {
            return reply.code(400).send({ error: 'invalid_title' });
        }
        if (typeof description !== 'string' || description.length === 0 || description.length > 8192) {
            return reply.code(400).send({ error: 'invalid_description' });
        }
        if (typeof category !== 'string' || !CATEGORY_RE.test(category)) {
            return reply.code(400).send({ error: 'invalid_category' });
        }
        let priceWei: bigint;
        try { priceWei = BigInt(price_wei as string | number); } catch {
            return reply.code(400).send({ error: 'invalid_price' });
        }
        if (priceWei <= 0n) {
            return reply.code(400).send({ error: 'invalid_price' });
        }
        // D-44-02 minimum-price guard at HTTP layer (store enforces too — defense in depth).
        if (priceWei < MIN_LISTING_PRICE_WEI) {
            return reply.code(400).send({
                error: 'price_too_low',
                minimum_price_wei: Number(MIN_LISTING_PRICE_WEI),
            });
        }
        if (!Number.isInteger(expires_in_ticks) || (expires_in_ticks as number) <= 0 || (expires_in_ticks as number) > MAX_EXPIRY_TICKS) {
            return reply.code(400).send({ error: 'invalid_expiry' });
        }

        const currentTick = tickFn();
        const store = new MarketplaceStore(pool);
        let listingId: string;
        try {
            listingId = await store.createListing({
                gridName: services.gridName,
                sellerCivicDid: civicDid,
                sellerBusinessDid: activeBusiness.businessDid,
                title,
                description,
                priceWei,
                category,
                createdAtTick: currentTick,
                expiresAtTick: currentTick + (expires_in_ticks as number),
            });
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'unknown';
            if (msg === 'price_too_low') {
                return reply.code(400).send({
                    error: 'price_too_low',
                    minimum_price_wei: Number(MIN_LISTING_PRICE_WEI),
                });
            }
            req.log.error({ err: msg }, 'create_listing_unhandled');
            return reply.code(500).send({ error: 'internal' });
        }
        // Emit AFTER DB write (Pitfall 4).
        appendMarketListingCreated(audit, {
            category,
            listing_id: listingId,
            price_wei: Number(priceWei),
            seller_business_did_hash: sha256Hex(activeBusiness.businessDid),
            tick: currentTick,
        });
        return reply.code(201).send({ listing_id: listingId });
    });

    // ── GET /api/v1/market/listing/:id (public) ────────────────────────────────
    app.get<{ Params: { id: string } }>(
        '/api/v1/market/listing/:id', async (req, reply) => {
        const pool = services.pool;
        if (!pool) return reply.code(503).send({ error: 'db_unavailable' });
        if (!UUID_RE.test(req.params.id)) return reply.code(400).send({ error: 'invalid_listing_id' });
        const store = new MarketplaceStore(pool);
        const listing = await store.getListing(services.gridName, req.params.id);
        if (!listing) return reply.code(404).send({ error: 'listing_not_found' });
        return reply.code(200).send({ listing });
    });

    // ── POST /api/v1/market/listing/:id/bid (civic_did_required) ──────────────
    app.post<{ Params: { id: string }; Body: { offer_price_wei?: unknown; bid_message?: unknown } }>(
        '/api/v1/market/listing/:id/bid', async (req, reply) => {
        const pool = services.pool;
        const tickFn = lifetimeTickFn(services);
        const audit = services.audit;
        if (!pool || !tickFn || !audit) return reply.code(503).send({ error: 'service_unavailable' });

        const civicDid = extractCivicDid(req);
        if (!civicDid) return reply.code(401).send({ error: 'unauthorized' });
        if (!UUID_RE.test(req.params.id)) return reply.code(400).send({ error: 'invalid_listing_id' });

        const body = req.body ?? {};
        let offerPriceWei: bigint;
        try { offerPriceWei = BigInt(body.offer_price_wei as string | number); } catch {
            return reply.code(400).send({ error: 'invalid_offer_price' });
        }
        if (offerPriceWei <= 0n) return reply.code(400).send({ error: 'invalid_offer_price' });
        if (offerPriceWei < MIN_LISTING_PRICE_WEI) {
            return reply.code(400).send({
                error: 'price_too_low',
                minimum_price_wei: Number(MIN_LISTING_PRICE_WEI),
            });
        }
        const bidMessage = typeof body.bid_message === 'string' ? body.bid_message.slice(0, 512) : undefined;

        const currentTick = tickFn();
        const store = new MarketplaceStore(pool);
        let bidId: string;
        try {
            bidId = await store.placeBid({
                listingId: req.params.id,
                gridName: services.gridName,
                bidderCivicDid: civicDid,
                offerPriceWei,
                bidMessage,
                placedAtTick: currentTick,
            });
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'unknown';
            if (msg === 'price_too_low') {
                return reply.code(400).send({
                    error: 'price_too_low',
                    minimum_price_wei: Number(MIN_LISTING_PRICE_WEI),
                });
            }
            if (msg === 'self_bid_not_allowed') return reply.code(403).send({ error: 'self_bid_not_allowed' });
            if (msg === 'listing_not_found') return reply.code(404).send({ error: 'listing_not_found' });
            if (msg === 'listing_expired') return reply.code(409).send({ error: 'listing_expired' });
            if (msg === 'listing_not_active') return reply.code(409).send({ error: 'listing_not_active' });
            req.log.error({ err: msg }, 'place_bid_unhandled');
            return reply.code(500).send({ error: 'internal' });
        }
        // Emit AFTER DB write.
        appendMarketBidPlaced(audit, {
            bidder_civic_did_hash: sha256Hex(civicDid),
            listing_id: req.params.id,
            offer_price_wei: Number(offerPriceWei),
            tick: currentTick,
        });
        return reply.code(201).send({ bid_id: bidId });
    });

    // ── POST /api/v1/market/listing/:id/accept (civic_did_required) ────────────
    app.post<{ Params: { id: string }; Body: { bid_id?: unknown } }>(
        '/api/v1/market/listing/:id/accept', async (req, reply) => {
        const pool = services.pool;
        const tickFn = lifetimeTickFn(services);
        if (!pool || !tickFn) return reply.code(503).send({ error: 'service_unavailable' });

        const civicDid = extractCivicDid(req);
        if (!civicDid) return reply.code(401).send({ error: 'unauthorized' });
        if (!UUID_RE.test(req.params.id)) return reply.code(400).send({ error: 'invalid_listing_id' });

        const bidId = req.body?.bid_id;
        if (typeof bidId !== 'string' || !UUID_RE.test(bidId)) {
            return reply.code(400).send({ error: 'invalid_bid_id' });
        }

        const currentTick = tickFn();
        const store = new MarketplaceStore(pool);
        try {
            const result = await store.acceptBid({
                listingId: req.params.id,
                bidId,
                gridName: services.gridName,
                sellerCivicDid: civicDid,
                currentTick,
            });
            return reply.code(200).send({ escrow_id: result.escrowId });
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'unknown';
            if (msg === 'price_too_low') {
                return reply.code(400).send({
                    error: 'price_too_low',
                    minimum_price_wei: Number(MIN_LISTING_PRICE_WEI),
                });
            }
            if (msg === 'insufficient_wei') return reply.code(402).send({ error: 'insufficient_wei' });
            if (msg === 'not_seller') return reply.code(403).send({ error: 'not_seller' });
            if (msg === 'self_bid_not_allowed') return reply.code(403).send({ error: 'self_bid_not_allowed' });
            if (msg === 'bid_not_found') return reply.code(404).send({ error: 'bid_not_found' });
            if (msg === 'buyer_not_found') return reply.code(404).send({ error: 'buyer_not_found' });
            if (msg === 'bid_not_pending') return reply.code(409).send({ error: 'bid_not_pending' });
            if (msg === 'listing_not_active') return reply.code(409).send({ error: 'listing_not_active' });
            if (msg === 'listing_expired') return reply.code(409).send({ error: 'listing_expired' });
            req.log.error({ err: msg }, 'accept_bid_unhandled');
            return reply.code(500).send({ error: 'internal' });
        }
    });

    // ── POST /api/v1/market/listing/:id/reject (civic_did_required) ────────────
    app.post<{ Params: { id: string }; Body: { bid_id?: unknown } }>(
        '/api/v1/market/listing/:id/reject', async (req, reply) => {
        const pool = services.pool;
        if (!pool) return reply.code(503).send({ error: 'db_unavailable' });

        const civicDid = extractCivicDid(req);
        if (!civicDid) return reply.code(401).send({ error: 'unauthorized' });
        if (!UUID_RE.test(req.params.id)) return reply.code(400).send({ error: 'invalid_listing_id' });

        const bidId = req.body?.bid_id;
        if (typeof bidId !== 'string' || !UUID_RE.test(bidId)) {
            return reply.code(400).send({ error: 'invalid_bid_id' });
        }

        // Verify caller is the listing seller before rejecting
        const [listingRows] = await pool.query<RowDataPacket[]>(
            `SELECT seller_civic_did FROM marketplace_listings WHERE listing_id = ? AND grid_name = ? AND status = 'active'`,
            [req.params.id, services.gridName],
        );
        if (!listingRows[0]) return reply.code(404).send({ error: 'listing_not_found' });
        if (listingRows[0].seller_civic_did !== civicDid) {
            return reply.code(403).send({ error: 'not_seller' });
        }

        const [result] = await pool.query<ResultSetHeader>(
            `UPDATE marketplace_bids SET status='rejected'
             WHERE bid_id = ? AND listing_id = ? AND grid_name = ? AND status = 'pending'`,
            [bidId, req.params.id, services.gridName],
        );
        if (result.affectedRows === 0) {
            return reply.code(409).send({ error: 'bid_not_pending' });
        }
        return reply.code(200).send({ rejected: true });
    });

    // ── POST /api/v1/market/listing/:id/confirm-settlement (civic_did_required) ─
    // D-44-02: validate grid_config.irs_fee_rate ∈ [0.01, 0.03].
    app.post<{ Params: { id: string }; Body: { party?: unknown } }>(
        '/api/v1/market/listing/:id/confirm-settlement', async (req, reply) => {
        if(req.body&&typeof req.body==='object'&&['market_cas_version','operation_key','expected_sale_sha256','declaration'].some(k=>Object.hasOwn(req.body as object,k)))return configuredWrite(req,reply,'market_confirm_settlement');
        const pool = services.pool;
        const tickFn = lifetimeTickFn(services);
        const audit = services.audit;
        if (!pool || !tickFn || !audit) return reply.code(503).send({ error: 'service_unavailable' });

        const civicDid = extractCivicDid(req);
        if (!civicDid) return reply.code(401).send({ error: 'unauthorized' });
        if (!UUID_RE.test(req.params.id)) return reply.code(400).send({ error: 'invalid_listing_id' });

        const party = req.body?.party;
        if (party !== 'buyer' && party !== 'seller') {
            return reply.code(400).send({ error: 'invalid_party' });
        }

        const store = new MarketplaceStore(pool);
        let bothConfirmed: boolean;
        try {
            ({ bothConfirmed } = await store.confirmSettlement({
                gridName: services.gridName,
                listingId: req.params.id,
                civicDid,
                party: party as 'buyer' | 'seller',
            }));
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'unknown';
            if (msg === 'not_party') return reply.code(403).send({ error: 'not_party' });
            if (msg === 'escrow_not_found') return reply.code(404).send({ error: 'escrow_not_found' });
            if (msg === 'escrow_already_settled') return reply.code(409).send({ error: 'escrow_already_settled' });
            if (msg === 'escrow_not_held') return reply.code(409).send({ error: 'escrow_not_held' });
            req.log.error({ err: msg }, 'confirm_settlement_error');
            return reply.code(500).send({ error: 'internal' });
        }

        if (!bothConfirmed) return reply.code(200).send({ settled: false, both_confirmed: false });

        // Both confirmed — read irs_fee_rate OUTSIDE the settle transaction (Pitfall 1).
        // D-44-02 spec range: irs_fee_rate ∈ [0.01, 0.03]. P-GRIDCFG-01 unwraps JSON-quoted strings.
        const rawRate = await store.getConfigValue(services.gridName, 'irs_fee_rate');
        const irsFeeRate = rawRate !== null ? parseGridConfigNumber(rawRate) : 0.02;
        if (irsFeeRate === null || !Number.isFinite(irsFeeRate)) {
            req.log.error({ rawRate }, 'invalid_irs_fee_rate_not_finite');
            return reply.code(500).send({ error: 'invalid_irs_fee_rate' });
        }
        if (irsFeeRate < IRS_FEE_RATE_MIN || irsFeeRate > IRS_FEE_RATE_MAX) {
            req.log.error({
                rawRate, irsFeeRate, min: IRS_FEE_RATE_MIN, max: IRS_FEE_RATE_MAX,
            }, 'invalid_irs_fee_rate_out_of_range');
            return reply.code(500).send({
                error: 'invalid_irs_fee_rate',
                expected_range_inclusive: [IRS_FEE_RATE_MIN, IRS_FEE_RATE_MAX],
            });
        }

        const currentTick = tickFn();
        let settleResult: {
            sellerPayout: bigint;
            irsFee: bigint;
            sellerCivicDid: string;
            buyerCivicDid: string;
            sellerBusinessDid: string;
            priceWei: bigint;
            totalTreasuryAfter: bigint;
        };
        try {
            settleResult = await store.settle({
                gridName: services.gridName,
                listingId: req.params.id,
                irsFeeRate,
                currentTick,
            });
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'unknown';
            if (msg === 'escrow_not_found') return reply.code(404).send({ error: 'escrow_not_found' });
            if (msg === 'escrow_already_settled') return reply.code(409).send({ error: 'escrow_already_settled' });
            if (msg === 'escrow_not_held') return reply.code(409).send({ error: 'escrow_not_held' });
            if (msg === 'not_both_confirmed') return reply.code(409).send({ error: 'not_both_confirmed' });
            req.log.error({ err: msg }, 'settle_unhandled');
            return reply.code(500).send({ error: 'internal' });
        }

        // Emit market.settled THEN irs.tax_collected (D-44-03 order preserved).
        appendMarketSettled(audit, {
            buyer_civic_did_hash: sha256Hex(settleResult.buyerCivicDid),
            irs_fee_wei: Number(settleResult.irsFee),
            listing_id: req.params.id,
            price_wei: Number(settleResult.priceWei),
            seller_business_did_hash: sha256Hex(settleResult.sellerBusinessDid),
            tick: currentTick,
        });
        // D-44-02 invariant: min-price guard ensures irsFee >= 1n always.
        // Emit appendIrsTaxCollected unconditionally — amount_wei guard requires positive integer.
        appendIrsTaxCollected(audit, {
            amount_wei: Number(settleResult.irsFee),
            listing_id: req.params.id,
            payer_civic_did_hash: sha256Hex(settleResult.buyerCivicDid),
            tick: currentTick,
            total_treasury_after: Number(settleResult.totalTreasuryAfter),
        });
        // ── Phase 60 HOUSE-3 (D-60-04 / R-60-06): structure-revenue zone-tax skim ──
        // ADDITIVE — runs AFTER the existing trade settlement above, never altering it. If
        // the seller's shop is bound to a parcel, skim the per-zone tax to the treasury
        // (streaming, collected at settlement, never filed). Fully guarded: when the civic
        // services aren't wired or the shop is unbound, this is a no-op and the legacy
        // settlement behavior is unchanged.
        const accountStore = new NousAccountStore(pool);
        const shop = services.shops?.getByOwner(settleResult.sellerCivicDid);
        const parcelId = shop?.parcel_id;
        if (parcelId && services.parcels && services.registry) {
            const parcel = services.parcels.registry.get(parcelId);
            if (parcel) {
                const saleAmount = Number(settleResult.priceWei);
                const skim = structureRevenueDue(parcel, saleAmount);
                if (skim > 0) {
                    // Skim the per-zone structure tax to civic_treasury (Ledger A, Phase 62.6-01).
                    // chargeToTreasury debits the seller → credits civic_treasury in its OWN transaction,
                    // AFTER the settle above already committed. It throws insufficient_balance, so wrap it:
                    // a skim failure must NEVER 500 the committed settle. The seller was just credited
                    // sellerPayout on the same account so funds normally exist; a skim > payout edge is
                    // logged and swallowed.
                    try {
                        await accountStore.chargeToTreasury({
                            gridName: services.gridName,
                            civicDid: settleResult.sellerCivicDid,
                            amountWei: BigInt(skim),
                            currentTick,
                        });
                        // ── Phase 60 Wave 4 EMIT POINT (treasury.structure_revenue #98) ─────
                        // Sole-producer append (allowlist 95→99). actorDid = parcel_id (mirrors
                        // #83 — NO buyer/seller DID on chain; identity already audited via the
                        // market.settled trade above). Only the skimmed tax + the per-zone bps.
                        // Emitted ONLY after a successful charge so an emit always implies money moved (#98).
                        appendTreasuryStructureRevenue(audit, {
                            amount_wei: skim,
                            parcel_id: parcelId,
                            tick: currentTick,
                            zone_tax_bps: getZoneTaxBps(parcel.zoneId),
                        });
                    } catch (e) {
                        // Skim failure must never 500 the committed settle. Log and swallow.
                        req.log?.warn?.({ err: e instanceof Error ? e.message : String(e), parcel_id: parcelId }, 'skim_charge_failed');
                    }
                }
            }
        }

        return reply.code(200).send({
            settled: true,
            seller_payout_bios: settleResult.sellerPayout.toString(),
            irs_fee_wei: settleResult.irsFee.toString(),
        });
    });

    // ── POST /api/v1/market/listing/:id/dispute (civic_did_required) ───────────
    // D-44-04: DB transaction happens BEFORE audit event emission.
    // T-44-04-03: only buyer or seller of escrow may dispute.
    app.post<{ Params: { id: string } }>(
        '/api/v1/market/listing/:id/dispute', async (req, reply) => {
        if(req.body&&typeof req.body==='object'&&['market_cas_version','operation_key','expected_sale_sha256','declaration'].some(k=>Object.hasOwn(req.body as object,k)))return configuredWrite(req,reply,'market_dispute');
        const pool = services.pool;
        const tickFn = lifetimeTickFn(services);
        const audit = services.audit;
        if (!pool || !tickFn || !audit) return reply.code(503).send({ error: 'service_unavailable' });

        const civicDid = extractCivicDid(req);
        if (!civicDid) return reply.code(401).send({ error: 'unauthorized' });
        if (!UUID_RE.test(req.params.id)) return reply.code(400).send({ error: 'invalid_listing_id' });

        // T-44-04-03: verify caller is buyer or seller of this Grid's held escrow BEFORE dispute()
        const [escrowRows] = await pool.query<RowDataPacket[]>(
            `SELECT buyer_civic_did, seller_civic_did FROM marketplace_escrow
             WHERE listing_id = ? AND grid_name = ? AND escrow_status = 'held'`,
            [req.params.id, services.gridName],
        );
        if (!escrowRows[0]) return reply.code(404).send({ error: 'escrow_not_found' });
        const escrow = escrowRows[0];
        if (escrow.buyer_civic_did !== civicDid && escrow.seller_civic_did !== civicDid) {
            return reply.code(403).send({ error: 'not_party' });
        }

        const currentTick = tickFn();
        const store = new MarketplaceStore(pool);
        let disputeId: string;
        let investigationId: string;
        let buyerCivicDid: string;
        try {
            ({ disputeId, buyerCivicDid, investigationId } = await store.dispute({
                gridName: services.gridName,
                listingId: req.params.id,
                complainantCivicDid: civicDid,
                currentTick,
            }));
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'unknown';
            if (msg === 'not_party') return reply.code(403).send({ error: 'not_party' });
            if (msg === 'escrow_not_found') return reply.code(404).send({ error: 'escrow_not_found' });
            if (msg === 'escrow_not_disputable') return reply.code(409).send({ error: 'escrow_not_disputable' });
            req.log.error({ err: msg }, 'dispute_unhandled');
            return reply.code(500).send({ error: 'internal' });
        }

        // Emit market.disputed AFTER DB writes (Pitfall 4).
        appendMarketDisputed(audit, {
            complainant_civic_did_hash: sha256Hex(civicDid),
            dispute_id: disputeId,
            listing_id: req.params.id,
            tick: currentTick,
        });
        return reply.code(200).send({ dispute_id: disputeId, investigation_id: investigationId });
    });

    // ── POST /api/v1/police/investigate (civic_did_required; an ACTIVE officer only — D-POL-01) ─
    // A Police officer opens an investigation into a marketplace dispute of this Grid that is
    // still pending_police. The investigation is 'open' (a charge may cite it) and
    // police.investigation_opened is emitted (PoliceStore.openInvestigation).
    app.post<{ Body: { source_type?: unknown; source_ref?: unknown; police_cas_version?: unknown } }>(
        '/api/v1/police/investigate', async (req, reply) => {
        if (req.body && typeof req.body === 'object' && 'police_cas_version' in req.body) {
            const {source_type,source_ref,...cas} = req.body;
            if (source_type !== 'marketplace_dispute' || typeof source_ref !== 'string') return reply.code(400).send({error:'invalid_source'});
            return policeConfiguredWrite(req,reply,services,'police_investigate_dispute',source_ref,cas);
        }

        const pool = services.pool;
        const audit = services.audit;
        const tickFn = lifetimeTickFn(services);
        if (!pool || !audit || !tickFn) return reply.code(503).send({ error: 'service_unavailable' });

        const store = new PoliceStore(pool, audit);
        if (!(await requireOfficer(req, reply, store, services.gridName))) return reply;

        const body = req.body ?? {};
        const { source_type, source_ref } = body;
        if (source_type !== 'marketplace_dispute') {
            return reply.code(400).send({ error: 'invalid_source' });
        }
        if (typeof source_ref !== 'string' || !UUID_RE.test(source_ref)) {
            return reply.code(400).send({ error: 'invalid_source' });
        }
        const dispute = await store.getDispute(services.gridName, source_ref);
        if (!dispute) return reply.code(404).send({ error: 'unknown_dispute' });
        if (dispute.dispute_status !== 'pending_police') {
            return reply.code(409).send({ error: 'dispute_not_pending', status: dispute.dispute_status });
        }
        try {
            const investigationId = await store.openInvestigation({ gridName: services.gridName, disputeId: source_ref, tick: tickFn() });
            return reply.code(201).send({ investigation_id: investigationId });
        } catch (err) {
            if (err instanceof DisputeNotPendingError) return reply.code(409).send({ error:'dispute_not_pending' });
            throw err;
        }
    });
}
