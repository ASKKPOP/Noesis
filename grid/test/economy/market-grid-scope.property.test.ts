/**
 * P-SUPPLY-04 (2026-12-08): every Grid keeps its own total. Two Grids share one database (as they
 * would on one server); a marketplace confirm, settle or dispute told a Grid other than the
 * escrow's finds nothing, is refused (escrow_not_found) and changes no row; told its own Grid, it
 * runs as before. After every step each Grid holds exactly the wei issued into it.
 *
 * P-SUPPLY-05 (2026-12-08): a listing is reached only under its own Grid's name. A bid told
 * another Grid is refused (listing_not_found) and writes no row; a read told another Grid finds
 * nothing; a bid row that names a Grid other than its listing's (one written before the fix) is
 * never accepted (bid_not_found) and changes no row.
 *
 * P-SUPPLY-06 (2026-12-09): a bid is written only while its listing is active. A bid told the
 * listing's own Grid on a listing already accepted or settled is refused (listing_not_active)
 * and writes no row.
 *
 * Real MarketplaceStore and EndowmentStore, real SQL, over one in-memory SQLite database
 * (grid/test/helpers/ledger-sqlite.ts). The TLA+ model is verification/tla/MarketGridScope.tla,
 * the Lean theorems verification/lean/Verification/TotalSupply.lean (`wrong_grid_changes_nothing`,
 * `settle_scoped_keeps_each_grid`).
 *
 * FC_SEED / FC_RUNS replay or resize a run.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { makeLedgerDb } from '../helpers/ledger-sqlite.js';
import { readTotalSupply } from '../../src/economy/total-supply.js';
import { EndowmentStore } from '../../src/economy/endowment-store.js';
import { MarketplaceStore } from '../../src/marketplace/marketplace-store.js';

const SEED = Number(process.env.FC_SEED ?? Date.now() % 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 10_000);
console.log(`[market-grid-scope.property] seed=${SEED} runs=${RUNS}`);

const GRIDS = ['genesis', 'other'] as const;
const NOUS = ['did:civic:noesis:n0', 'did:civic:noesis:n1', 'did:civic:noesis:n2'];

const grid = fc.nat({ max: GRIDS.length - 1 });
const who = fc.nat({ max: NOUS.length - 1 });
const pick = fc.nat({ max: 1_000 });
const W = <T>(weight: number, arbitrary: fc.Arbitrary<T>) => ({ weight, arbitrary });
const action = fc.oneof(
    W(3, fc.record({ k: fc.constant('endow' as const), g: grid, who, amount: fc.bigInt({ min: 1n, max: 3_000n }) })),
    W(3, fc.record({ k: fc.constant('listing' as const), g: grid, seller: who, bidder: who, offer: fc.bigInt({ min: 50n, max: 2_000n }) })),
    W(3, fc.record({ k: fc.constant('accept' as const), i: pick })),
    W(3, fc.record({ k: fc.constant('confirm' as const), i: pick, caller: grid, party: fc.constantFrom('buyer' as const, 'seller' as const) })),
    W(3, fc.record({ k: fc.constant('settle' as const), i: pick, caller: grid, confirmFirst: fc.boolean(), rate: fc.constantFrom(0, 0.02, 0.5, 1) })),
    W(2, fc.record({ k: fc.constant('dispute' as const), i: pick, caller: grid })),
    W(3, fc.record({ k: fc.constant('bid' as const), i: pick, caller: grid, bidder: who, offer: fc.bigInt({ min: 50n, max: 2_000n }) })),
    W(2, fc.record({ k: fc.constant('view' as const), i: pick, caller: grid })),
    W(2, fc.record({ k: fc.constant('legacyAccept' as const), i: pick, bidder: who, offer: fc.bigInt({ min: 1n, max: 2_000n }) })),
);
type Action = typeof action extends fc.Arbitrary<infer A> ? A : never;

const ldb = makeLedgerDb();
const pool = ldb.pool;

function rows(): string {
    const q = (sql: string) => ldb.db.prepare(sql).all();
    return JSON.stringify([
        q('SELECT * FROM nous_accounts ORDER BY 1, 2'), q('SELECT * FROM civic_treasury ORDER BY 1'),
        q('SELECT * FROM marketplace_escrow ORDER BY 1'), q('SELECT * FROM marketplace_listings ORDER BY 1'),
        q('SELECT * FROM marketplace_bids ORDER BY 1'), q('SELECT * FROM marketplace_disputes ORDER BY listing_id'),
    ], (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
}

interface Listing { id: string; bidId: string; g: string; seller: string; bidder: string }
const at = <T>(xs: readonly T[], i: number): T | undefined => (xs.length === 0 ? undefined : xs[i % xs.length]);
const stats = { wrong: 0, rightOk: 0, inactiveBid: 0, live: { confirm: 0, settle: 0, dispute: 0, bid: 0, view: 0, legacyAccept: 0 } };

/** True when the listing is open and the buyer can pay: the old code would have accepted the bid. */
function acceptable(listingId: string, g: string, bidder: string, offer: bigint): boolean {
    const l = ldb.db.prepare('SELECT status FROM marketplace_listings WHERE listing_id = ?').get(listingId) as { status: string } | undefined;
    const b = ldb.db.prepare('SELECT balance_wei AS w FROM nous_accounts WHERE grid_name = ? AND civic_did = ?').get(g, bidder) as { w: bigint } | undefined;
    return l?.status === 'active' && (b?.w ?? 0n) >= offer;
}

/** The escrow a call told its own Grid would act on: held (and, for settle, confirmed by both). */
function live(listingId: string, settle: boolean): boolean {
    const e = ldb.db.prepare("SELECT buyer_confirmed AS b, seller_confirmed AS s FROM marketplace_escrow WHERE listing_id = ? AND escrow_status = 'held'").get(listingId) as { b: bigint; s: bigint } | undefined;
    return e !== undefined && (!settle || (e.b === 1n && e.s === 1n));
}

async function runCase(steps: Action[]): Promise<void> {
    ldb.reset();
    const issued = new Map<string, bigint>(GRIDS.map((g) => [g, 0n]));
    const listings: Listing[] = [];
    const market = new MarketplaceStore(pool);
    let tick = 1;
    for (const a of steps) {
        tick += 1;
        let before = rows();
        let threw: unknown = null;
        let wrongGrid = false;
        let wrongErr: string | null = 'escrow_not_found';
        let skipped = false;
        let wasLive = false;
        let inactive = false;
        try {
            switch (a.k) {
                case 'endow': {
                    await new EndowmentStore(pool).endow({ gridName: GRIDS[a.g], civicDid: NOUS[a.who]!, amountWei: a.amount, currentTick: tick });
                    issued.set(GRIDS[a.g], issued.get(GRIDS[a.g])! + a.amount);
                    break;
                }
                case 'listing': {
                    const g = GRIDS[a.g];
                    const id = await market.createListing({ gridName: g, sellerCivicDid: NOUS[a.seller]!, sellerBusinessDid: `did:noesis:biz:${a.seller}`, title: 't', description: 'd', priceWei: a.offer, category: 'goods', createdAtTick: tick, expiresAtTick: tick + 100 });
                    const bidId = await market.placeBid({ listingId: id, gridName: g, bidderCivicDid: NOUS[a.bidder]!, offerPriceWei: a.offer, placedAtTick: tick });
                    listings.push({ id, bidId, g, seller: NOUS[a.seller]!, bidder: NOUS[a.bidder]! });
                    break;
                }
                case 'accept': {
                    const l = at(listings, a.i);
                    if (!l) { skipped = true; break; }
                    await market.acceptBid({ listingId: l.id, bidId: l.bidId, gridName: l.g, sellerCivicDid: l.seller, currentTick: tick });
                    break;
                }
                case 'confirm': {
                    const l = at(listings, a.i);
                    if (!l) { skipped = true; break; }
                    wrongGrid = GRIDS[a.caller] !== l.g;
                    wasLive = live(l.id, false);
                    await market.confirmSettlement({ gridName: GRIDS[a.caller], listingId: l.id, civicDid: a.party === 'buyer' ? l.bidder : l.seller, party: a.party });
                    break;
                }
                case 'settle': {
                    const l = at(listings, a.i);
                    if (!l) { skipped = true; break; }
                    if (a.confirmFirst) {
                        // Both parties confirm in the escrow's own Grid (this is not the step under test).
                        try {
                            await market.confirmSettlement({ gridName: l.g, listingId: l.id, civicDid: l.bidder, party: 'buyer' });
                            await market.confirmSettlement({ gridName: l.g, listingId: l.id, civicDid: l.seller, party: 'seller' });
                        } catch { /* no held escrow yet: the settle below is then refused too */ }
                    }
                    const mid = rows();
                    wrongGrid = GRIDS[a.caller] !== l.g;
                    wasLive = live(l.id, true);
                    try {
                        await market.settle({ gridName: GRIDS[a.caller], listingId: l.id, irsFeeRate: a.rate, currentTick: tick });
                    } catch (e) {
                        if (wrongGrid) expect(rows()).toBe(mid);
                        throw e;
                    }
                    break;
                }
                case 'dispute': {
                    const l = at(listings, a.i);
                    if (!l) { skipped = true; break; }
                    wrongGrid = GRIDS[a.caller] !== l.g;
                    wasLive = live(l.id, false);
                    await market.dispute({ gridName: GRIDS[a.caller], listingId: l.id, complainantCivicDid: l.bidder, currentTick: tick });
                    break;
                }
                case 'bid': {
                    const l = at(listings, a.i);
                    if (!l) { skipped = true; break; }
                    const bidderDid = NOUS[a.bidder] === l.seller ? NOUS[(a.bidder + 1) % NOUS.length]! : NOUS[a.bidder]!;
                    wrongGrid = GRIDS[a.caller] !== l.g;
                    wrongErr = 'listing_not_found';
                    wasLive = true; // the old code wrote any bid
                    const st = ldb.db.prepare('SELECT status FROM marketplace_listings WHERE listing_id = ?').get(l.id) as { status: string };
                    inactive = !wrongGrid && st.status !== 'active';
                    const bidId = await market.placeBid({ listingId: l.id, gridName: GRIDS[a.caller], bidderCivicDid: bidderDid, offerPriceWei: a.offer, placedAtTick: tick });
                    expect(wrongGrid).toBe(false);
                    expect(inactive).toBe(false);
                    const row = ldb.db.prepare('SELECT grid_name, status FROM marketplace_bids WHERE bid_id = ?').get(bidId) as { grid_name: string; status: string };
                    expect(row).toEqual({ grid_name: l.g, status: 'pending' });
                    listings.push({ ...l, bidId, bidder: bidderDid });
                    break;
                }
                case 'view': {
                    const l = at(listings, a.i);
                    if (!l) { skipped = true; break; }
                    wrongGrid = GRIDS[a.caller] !== l.g;
                    wrongErr = null;
                    wasLive = true;
                    const got = await market.getListing(GRIDS[a.caller], l.id);
                    if (wrongGrid) expect(got).toBeNull();
                    else expect(got?.listing_id).toBe(l.id);
                    break;
                }
                case 'legacyAccept': {
                    const l = at(listings, a.i);
                    if (!l) { skipped = true; break; }
                    // A bid row naming the other Grid, as the old placeBid could write it.
                    const other = GRIDS.find((g) => g !== l.g)!;
                    const bidId = `legacy-${tick}`;
                    ldb.db.prepare("INSERT INTO marketplace_bids (bid_id, listing_id, grid_name, bidder_civic_did, offer_price_wei, status, placed_at_tick) VALUES (?, ?, ?, ?, ?, 'pending', ?)")
                        .run(bidId, l.id, other, NOUS[a.bidder]!, a.offer, tick);
                    before = rows();
                    wrongGrid = true;
                    wrongErr = 'bid_not_found';
                    wasLive = acceptable(l.id, other, NOUS[a.bidder]!, a.offer);
                    await market.acceptBid({ listingId: l.id, bidId, gridName: other, sellerCivicDid: l.seller, currentTick: tick });
                    break;
                }
            }
        } catch (e) {
            threw = e;
        }
        if (wrongGrid) {
            stats.wrong += 1;
            // Told another Grid: refused as not found (a read finds nothing), and nothing changed.
            expect(threw instanceof Error ? threw.message : threw).toBe(wrongErr);
            if (a.k !== 'settle' || !(a as { confirmFirst: boolean }).confirmFirst) expect(rows()).toBe(before);
            if (wasLive && a.k !== 'endow' && a.k !== 'listing' && a.k !== 'accept') stats.live[a.k] += 1;
        } else if (inactive) {
            // P-SUPPLY-06: the listing is no longer active: refused, and nothing changed.
            stats.inactiveBid += 1;
            expect(threw instanceof Error ? threw.message : threw).toBe('listing_not_active');
            expect(rows()).toBe(before);
        } else if (threw && a.k === 'bid') {
            throw threw; // a bid told its own Grid on an active listing always goes through
        } else if (!threw && !skipped && a.k !== 'endow' && a.k !== 'listing') {
            stats.rightOk += 1;
        }
        // Each Grid holds exactly what was issued into it.
        for (const g of GRIDS) {
            const s = await readTotalSupply(pool, g);
            expect(s.held.total).toBe(issued.get(g));
            expect(s.gap).toBe(0n);
        }
    }
}

describe('P-SUPPLY-04, P-SUPPLY-05, P-SUPPLY-06 — a marketplace call under another Grid\'s name changes nothing', () => {
    it(`two Grids in one database, any order (${RUNS} sequences)`, async () => {
        await fc.assert(fc.asyncProperty(fc.array(action, { minLength: 1, maxLength: 40, size: 'max' }), runCase), { seed: SEED, numRuns: RUNS, endOnFailure: true });
        console.log(`[market-grid-scope.property] wrong-grid calls=${stats.wrong}, on a live escrow: ${JSON.stringify(stats.live)}; right-grid calls that went through=${stats.rightOk}; bids on a listing no longer active=${stats.inactiveBid}`);
        // Every kind of call was made under the wrong Grid on an escrow it would have acted on.
        if (RUNS >= 1_000) for (const n of [...Object.values(stats.live), stats.inactiveBid]) expect(n).toBeGreaterThan(0);
    }, 3_600_000);
});
