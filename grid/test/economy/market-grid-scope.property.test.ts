/**
 * P-SUPPLY-04 (2026-12-08): every Grid keeps its own total. Two Grids share one database (as they
 * would on one server); a marketplace confirm, settle or dispute told a Grid other than the
 * escrow's finds nothing, is refused (escrow_not_found) and changes no row; told its own Grid, it
 * runs as before. After every step each Grid holds exactly the wei issued into it.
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
    W(3, fc.record({ k: fc.constant('listing' as const), g: grid, seller: who, bidder: who, offer: fc.bigInt({ min: 1n, max: 2_000n }) })),
    W(3, fc.record({ k: fc.constant('accept' as const), i: pick })),
    W(3, fc.record({ k: fc.constant('confirm' as const), i: pick, caller: grid, party: fc.constantFrom('buyer' as const, 'seller' as const) })),
    W(3, fc.record({ k: fc.constant('settle' as const), i: pick, caller: grid, confirmFirst: fc.boolean(), rate: fc.constantFrom(0, 0.02, 0.5, 1) })),
    W(2, fc.record({ k: fc.constant('dispute' as const), i: pick, caller: grid })),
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
const stats = { wrong: 0, rightOk: 0, live: { confirm: 0, settle: 0, dispute: 0 } };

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
        const before = rows();
        let threw: unknown = null;
        let wrongGrid = false;
        let skipped = false;
        let wasLive = false;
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
            }
        } catch (e) {
            threw = e;
        }
        if (wrongGrid) {
            stats.wrong += 1;
            // Told another Grid: refused as not found, and nothing changed.
            expect(threw instanceof Error ? threw.message : threw).toBe('escrow_not_found');
            if (a.k !== 'settle' || !(a as { confirmFirst: boolean }).confirmFirst) expect(rows()).toBe(before);
            if (wasLive && (a.k === 'confirm' || a.k === 'settle' || a.k === 'dispute')) stats.live[a.k] += 1;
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

describe('P-SUPPLY-04 — a marketplace call under another Grid\'s name changes nothing', () => {
    it(`two Grids in one database, any order (${RUNS} sequences)`, async () => {
        await fc.assert(fc.asyncProperty(fc.array(action, { minLength: 1, maxLength: 40, size: 'max' }), runCase), { seed: SEED, numRuns: RUNS, endOnFailure: true });
        console.log(`[market-grid-scope.property] wrong-grid calls=${stats.wrong}, on a live escrow: ${JSON.stringify(stats.live)}; right-grid calls that went through=${stats.rightOk}`);
        // Every kind of call was made under the wrong Grid on an escrow it would have acted on.
        if (RUNS >= 1_000) for (const n of Object.values(stats.live)) expect(n).toBeGreaterThan(0);
    }, 3_600_000);
});
