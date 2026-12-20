/**
 * The whole-Grid total supply (D-MONEY-01, 2026-12-08). Each flow has its own conservation test;
 * this one runs them all together against one ledger.
 *
 *   P-SUPPLY-01  after every step, the wei held in the Grid (every Nous account, the civic treasury,
 *                every Type B treasury, every marketplace escrow held or frozen, every labor escrow
 *                funded) equals the wei ever issued (the founding grant plus every endowment).
 *   P-SUPPLY-02  only the founding grant and an endowment add wei, each exactly its amount; every
 *                other flow nets to 0; a refused or failed transaction changes no holder; no holder
 *                goes below 0.
 *   P-SUPPLY-03  a dispute (and the settlement timeout's auto-dispute) freezes the escrow and moves
 *                nothing: its amount stays held.
 *
 * Real stores, real SQL, real transactions, over one in-memory SQLite database
 * (grid/test/helpers/ledger-sqlite.ts), with a fault injected at a random statement or at the
 * commit of about one transaction in three. Each case is a generated sequence of the flows below
 * (the TLA+ actions of verification/tla/TotalSupply.tla); "held" and "issued" are read with
 * grid/src/economy/total-supply.ts and "issued" is also counted independently from what the
 * sources returned.
 *
 * Not driven here (see the PR): the HTTP routes and the upkeep scanner (they call the stores below
 * and add no money write of their own); amounts that need more than 64 bits (SQLite integers; the
 * per-flow tests cover large amounts against a bigint fake) — so the per-account endowment cap of
 * 10^19 wei is never reached; concurrent transactions (the per-flow TLA+ specs model them).
 *
 * FC_SEED / FC_RUNS replay or resize a run.
 */
import { describe, it, expect, afterAll } from 'vitest';
import fc from 'fast-check';
import { randomUUID } from 'node:crypto';
import { makeLedgerDb, type Fault, type LedgerDb } from '../helpers/ledger-sqlite.js';
import { readTotalSupply } from '../../src/economy/total-supply.js';
import { NousAccountStore } from '../../src/economy/nous-account-store.js';
import { TreasuryWeiStore } from '../../src/economy/treasury-wei-store.js';
import { EndowmentStore, MODEL_ENDOWMENT_CAP_WEI } from '../../src/economy/endowment-store.js';
import { ProcurementStore } from '../../src/economy/procurement-store.js';
import { LaborEscrowStore } from '../../src/economy/labor-escrow-store.js';
import { CivicDueStore } from '../../src/economy/civic-due-store.js';
import { IrsStore } from '../../src/irs/irs-store.js';
import { MarketplaceStore } from '../../src/marketplace/marketplace-store.js';
import { ParcelStore } from '../../src/civic/parcel-store.js';
import { TypeBTreasuryStore } from '../../src/typeb/type-b-treasury-store.js';
import { AuditChain } from '../../src/audit/chain.js';
import { GENESIS_BASE } from '../../src/civic/founding-law.js';
import { sendTestDesign } from '../helpers/procurement-db.js';

const SEED = Number(process.env.FC_SEED ?? Date.now() % 2 ** 31);
const RUNS = Number(process.env.FC_RUNS ?? 10_000);
console.log(`[total-supply.property] seed=${SEED} runs=${RUNS}`);

const G = 'genesis';
const NOUS = ['did:civic:noesis:n0', 'did:civic:noesis:n1', 'did:civic:noesis:n2'];
const TYPEB = ['did:noesis:typeb:t0', 'did:noesis:typeb:t1'];
const BUILD_PARCELS = [`${G}:business:9`, `${G}:business:10`];
const FOUND_PARCELS = [`${G}:${GENESIS_BASE.zoneId}:2`, `${G}:${GENESIS_BASE.zoneId}:3`, `${G}:${GENESIS_BASE.zoneId}:4`];
/** CAP-size endowments are capped per run so every total stays inside SQLite's 64-bit integers. */
const MAX_CAP_ENDOWMENTS = 4;

// ── Generators ────────────────────────────────────────────────────────────────

const who = fc.nat({ max: NOUS.length - 1 });
const pick = fc.nat({ max: 1_000 });
/** Wei that may be refused: 0, -1, 1, small, around the balances a run builds up. */
const wei = fc.oneof(
    { weight: 1, arbitrary: fc.constantFrom(0n, -1n, 1n, 2n) },
    { weight: 6, arbitrary: fc.bigInt({ min: 1n, max: 2_000n }) },
    { weight: 1, arbitrary: fc.bigInt({ min: 2_001n, max: 1_000_000n }) },
);
const fault: fc.Arbitrary<Fault> = fc.oneof(
    { weight: 4, arbitrary: fc.constant(null) },
    { weight: 2, arbitrary: fc.integer({ min: 1, max: 8 }).map((at) => ({ at })) },
    { weight: 1, arbitrary: fc.constant('commit' as const) },
);

const W = <T>(weight: number, arbitrary: fc.Arbitrary<T>) => ({ weight, arbitrary });
const action = fc.oneof(
    W(5, fc.record({ k: fc.constant('endow' as const), who, amount: fc.oneof(wei, fc.constantFrom(MODEL_ENDOWMENT_CAP_WEI, MODEL_ENDOWMENT_CAP_WEI + 1n)) })),
    W(2, fc.record({ k: fc.constant('foundBase' as const), jobs: fc.array(fc.record({ wage: fc.bigInt({ min: 0n, max: 500n }), rate: fc.option(fc.bigInt({ min: 1n, max: 60n }), { nil: undefined }) }), { minLength: 0, maxLength: 3 }) })),
    W(2, fc.record({ k: fc.constant('transfer' as const), from: who, to: who, amount: wei })),
    W(2, fc.record({ k: fc.constant('charge' as const), who, amount: wei })),
    W(1, fc.record({ k: fc.constant('refund' as const), who, amount: wei })),
    W(2, fc.record({ k: fc.constant('disburse' as const), who: fc.nat({ max: NOUS.length }), amount: wei })),
    W(1, fc.record({ k: fc.constant('curatorPay' as const), curators: fc.uniqueArray(who, { maxLength: 3 }), rate: wei })),
    W(1, fc.record({ k: fc.constant('assessDue' as const), who, amount: wei, credit: fc.bigInt({ min: 1n, max: 5n }) })),
    W(1, fc.record({ k: fc.constant('payDueWei' as const), i: pick })),
    W(1, fc.record({ k: fc.constant('payDueCredit' as const), i: pick })),
    // A listing and a first bid on it (two plain inserts; no money moves until accept).
    W(2, fc.record({ k: fc.constant('listing' as const), seller: who, price: fc.bigInt({ min: 40n, max: 3_000n }), bidder: who, offer: fc.bigInt({ min: 0n, max: 3_000n }) })),
    W(1, fc.record({ k: fc.constant('marketBid' as const), i: pick, bidder: who, offer: fc.bigInt({ min: 0n, max: 3_000n }) })),
    W(3, fc.record({ k: fc.constant('acceptBid' as const), i: pick, wrongSeller: fc.boolean() })),
    W(1, fc.record({ k: fc.constant('confirm' as const), i: pick, party: fc.constantFrom('buyer' as const, 'seller' as const) })),
    // settle, after both parties confirm (confirmation writes no holder) when `confirmFirst`.
    W(3, fc.record({ k: fc.constant('settle' as const), i: pick, confirmFirst: fc.boolean(), rate: fc.constantFrom(0, 0.01, 0.02, 0.03, 0.5, 1, 1.5) })),
    W(2, fc.record({ k: fc.constant('dispute' as const), i: pick })),
    W(2, fc.record({ k: fc.constant('laborFund' as const), payer: who, worker: who, amount: wei, fee: fc.bigInt({ min: -1n, max: 300n }) })),
    W(1, fc.record({ k: fc.constant('laborRelease' as const), i: pick })),
    W(1, fc.record({ k: fc.constant('laborReclaim' as const), i: pick })),
    W(1, fc.record({ k: fc.constant('notice' as const), budget: wei })),
    W(2, fc.record({ k: fc.constant('rfpBid' as const), i: pick, bidder: who, price: fc.oneof(W(1, fc.constantFrom(0n, -1n)), W(3, fc.bigInt({ min: 1n, max: 2_500n }))) })),
    W(2, fc.record({ k: fc.constant('award' as const), i: pick })),
    W(2, fc.record({ k: fc.constant('settleContract' as const), i: pick })),
    W(1, fc.record({ k: fc.constant('buildNotice' as const), parcel: fc.nat({ max: BUILD_PARCELS.length - 1 }), budget: wei, rate: fc.option(fc.bigInt({ min: 1n, max: 60n }), { nil: undefined }) })),
    W(3, fc.record({ k: fc.constant('take' as const), i: pick, taker: who })),
    // The taker sends its hall design and says it is built (neither writes a holder).
    W(3, fc.record({ k: fc.constant('built' as const), i: pick, workedS: fc.integer({ min: 0, max: 40_000 }) })),
    W(3, fc.record({ k: fc.constant('inspect' as const), i: pick, verdict: fc.constantFrom('pass' as const, 'fail' as const, 'return' as const), signedBy: fc.oneof(W(4, fc.constant('crew' as const)), W(1, fc.constant('portal' as const))) })),
    W(1, fc.record({ k: fc.constant('iou' as const), debtor: who, creditor: who, amount: fc.bigInt({ min: 1n, max: 800n }) })),
    W(1, fc.record({ k: fc.constant('payIou' as const), i: pick })),
    W(1, fc.record({ k: fc.constant('cowork' as const), host: who, worker: who, amount: fc.bigInt({ min: 1n, max: 800n }), paid: fc.boolean() })),
    W(2, fc.record({ k: fc.constant('typeBEndow' as const), t: fc.nat({ max: TYPEB.length - 1 }), amount: wei })),
    W(1, fc.record({ k: fc.constant('donate' as const), t: fc.nat({ max: TYPEB.length - 1 }), donor: who, amount: wei })),
    W(1, fc.record({ k: fc.constant('stipend' as const), t: fc.nat({ max: TYPEB.length - 1 }), amount: wei })),
    W(2, fc.record({ k: fc.constant('typeBEarn' as const), t: fc.nat({ max: TYPEB.length - 1 }), payer: who, gross: wei })),
);
type Action = typeof action extends fc.Arbitrary<infer A> ? A : never;
const step = fc.record({ a: action, fault });
const sequence = fc.array(step, { minLength: 1, maxLength: 60, size: 'max' });

// ── The world one case runs in ────────────────────────────────────────────────

const ldb = makeLedgerDb();
const pool = ldb.pool;

interface World {
    tick: number;
    issued: bigint;
    capEndowments: number;
    dues: string[];
    listings: { id: string; seller: string }[];
    marketBids: { listingId: string; bidId: string; seller: string; bidder: string }[];
    labor: string[];
    notices: string[];
    rfpBids: { noticeId: string; bidId: string }[];
    contracts: { id: string; winner: string }[];
    rfpContracts: string[];
    buildNotices: string[];
    ious: { id: string; debtor: string; creditor: string; amount: bigint }[];
}

function freshWorld(): World {
    return { tick: 1, issued: 0n, capEndowments: 0, dues: [], listings: [], marketBids: [], labor: [], notices: [], rfpBids: [], contracts: [], rfpContracts: [], buildNotices: [], ious: [] };
}
const at = <T>(xs: readonly T[], i: number): T | undefined => (xs.length === 0 ? undefined : xs[i % xs.length]);

/** Every holder row, keyed, for "a refused transaction changes nothing". `blindStatusOf` hides the
 *  status of one listing's escrow (a dispute's one allowed change). */
function holderRows(blindStatusOf?: string): string {
    const q = (sql: string) => ldb.db.prepare(sql).all() as Record<string, unknown>[];
    return JSON.stringify([
        q('SELECT grid_name, civic_did, balance_wei FROM nous_accounts ORDER BY 1, 2'),
        q('SELECT grid_name, balance_wei FROM civic_treasury ORDER BY 1'),
        q('SELECT grid_name, type_b_did, bios_balance FROM type_b_treasury ORDER BY 1, 2'),
        ldb.db.prepare("SELECT escrow_id, amount_wei, CASE WHEN listing_id = ? THEN '*' ELSE escrow_status END AS s FROM marketplace_escrow ORDER BY 1").all(blindStatusOf ?? ''),
        q('SELECT escrow_id, amount_wei, status FROM labor_escrow ORDER BY 1'),
    ], (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
}

function lowestHolder(): bigint {
    const r = ldb.db.prepare(`SELECT MIN(v) AS m FROM (
        SELECT balance_wei AS v FROM nous_accounts UNION ALL SELECT balance_wei FROM civic_treasury
        UNION ALL SELECT bios_balance FROM type_b_treasury UNION ALL SELECT amount_wei FROM marketplace_escrow
        UNION ALL SELECT amount_wei FROM labor_escrow)`).get() as { m: bigint | null };
    return r.m ?? 0n;
}

const stats = new Map<string, { ok: number; refused: number; faulted: number; skipped: number }>();
function count(k: string, outcome: 'ok' | 'refused' | 'faulted' | 'skipped'): void {
    const s = stats.get(k) ?? { ok: 0, refused: 0, faulted: 0, skipped: 0 };
    s[outcome] += 1;
    stats.set(k, s);
}

/** Nothing to act on yet (no listing, no contract, ...): the step does nothing. */
const SKIP = Symbol('skip');

/** Flows that run more than one transaction: a failure part-way may leave earlier ones committed. */
const MULTI_TXN = new Set(['curatorPay']);

/**
 * Run one action on the real stores. Returns the wei it issued (only endow and foundBase can).
 * Throws what the store throws.
 */
async function apply(w: World, a: Action): Promise<bigint | typeof SKIP> {
    const t = w.tick;
    const nowS = 1_000_000 + t * 60;
    const accounts = new NousAccountStore(pool);
    const proc = new ProcurementStore(pool);
    const market = new MarketplaceStore(pool);
    const labor = new LaborEscrowStore(pool);
    const typeB = new TypeBTreasuryStore(pool, new AuditChain());
    switch (a.k) {
        case 'endow': {
            let amount = a.amount;
            if (amount === MODEL_ENDOWMENT_CAP_WEI) {
                if (w.capEndowments >= MAX_CAP_ENDOWMENTS) amount = 7n; else w.capEndowments += 1;
            }
            await new EndowmentStore(pool).endow({ gridName: G, civicDid: NOUS[a.who]!, amountWei: amount, currentTick: t });
            return amount;
        }
        case 'foundBase': {
            const jobs = a.jobs.map((j, i) => ({
                noticeId: randomUUID(), parcelId: FOUND_PARCELS[i]!, structureName: `Base hall ${i + 1}`,
                title: `Build base hall ${i + 1}`, spec: 'founding base', wageWei: j.wage, rateWeiPerHour: j.rate,
            }));
            const founded = await proc.foundBase({ gridName: G, lawRef: GENESIS_BASE.lawRef, deadlineTick: t + 1_000, currentTick: t, jobs });
            if (!founded) return 0n;
            w.buildNotices.push(...jobs.map((j) => j.noticeId));
            return jobs.reduce((s, j) => s + j.wageWei, 0n);
        }
        case 'transfer':
            await accounts.transfer({ gridName: G, fromDid: NOUS[a.from]!, toDid: NOUS[a.to]!, amountWei: a.amount, currentTick: t });
            return 0n;
        case 'charge':
            await accounts.chargeToTreasury({ gridName: G, civicDid: NOUS[a.who]!, amountWei: a.amount, currentTick: t });
            return 0n;
        case 'refund':
            await accounts.refundFromTreasury({ gridName: G, civicDid: NOUS[a.who]!, amountWei: a.amount, currentTick: t });
            return 0n;
        case 'disburse':
            await new IrsStore(pool).disburse({ gridName: G, recipientCivicDid: NOUS[a.who] ?? 'not-a-civic-did', amountWei: a.amount, legislationRef: 'law:test', currentTick: t });
            return 0n;
        case 'curatorPay': {
            // grid/src/api/routes/library.ts: one disbursement per curator, in order, stop at the first error.
            const irs = new IrsStore(pool);
            for (const c of a.curators) {
                await irs.disburse({ gridName: G, recipientCivicDid: NOUS[c]!, amountWei: a.rate, legislationRef: `curator-pay:${NOUS[c]}`, currentTick: t });
            }
            return 0n;
        }
        case 'assessDue': {
            const dueId = randomUUID();
            await new CivicDueStore(pool).assess({ gridName: G, dueId, civicDid: NOUS[a.who]!, period: `p${t}`, amountWei: a.amount, amountCredit: a.credit, dueTick: t + 10, currentTick: t });
            w.dues.push(dueId);
            return 0n;
        }
        case 'payDueWei':
            await new CivicDueStore(pool).payWithWei({ gridName: G, dueId: at(w.dues, a.i) ?? randomUUID(), currentTick: t });
            return 0n;
        case 'payDueCredit':
            await new CivicDueStore(pool).payWithCredit({ gridName: G, dueId: at(w.dues, a.i) ?? randomUUID(), currentTick: t });
            return 0n;
        case 'listing': {
            const seller = NOUS[a.seller]!;
            const id = await market.createListing({ gridName: G, sellerCivicDid: seller, sellerBusinessDid: `did:noesis:biz:${a.seller}`, title: 't', description: 'd', priceWei: a.price, category: 'goods', createdAtTick: t, expiresAtTick: t + 100 });
            w.listings.push({ id, seller });
            const bidId = await market.placeBid({ listingId: id, gridName: G, bidderCivicDid: NOUS[a.bidder]!, offerPriceWei: a.offer, placedAtTick: t });
            w.marketBids.push({ listingId: id, bidId, seller, bidder: NOUS[a.bidder]! });
            return 0n;
        }
        case 'marketBid': {
            const l = at(w.listings, a.i);
            if (!l) return SKIP;
            const bidId = await market.placeBid({ listingId: l.id, gridName: G, bidderCivicDid: NOUS[a.bidder]!, offerPriceWei: a.offer, placedAtTick: t });
            w.marketBids.push({ listingId: l.id, bidId, seller: l.seller, bidder: NOUS[a.bidder]! });
            return 0n;
        }
        case 'acceptBid': {
            const b = at(w.marketBids, a.i);
            if (!b) return SKIP;
            const seller = a.wrongSeller ? (b.seller === NOUS[0] ? NOUS[1]! : NOUS[0]!) : b.seller;
            await market.acceptBid({ listingId: b.listingId, bidId: b.bidId, gridName: G, sellerCivicDid: seller, currentTick: t });
            return 0n;
        }
        case 'confirm': {
            const l = at(w.listings, a.i);
            if (!l) return SKIP;
            const row = ldb.db.prepare('SELECT buyer_civic_did, seller_civic_did FROM marketplace_escrow WHERE listing_id = ?').get(l.id) as { buyer_civic_did: string; seller_civic_did: string } | undefined;
            const did = a.party === 'buyer' ? row?.buyer_civic_did ?? NOUS[0]! : l.seller;
            await market.confirmSettlement({ gridName: G, listingId: l.id, civicDid: did, party: a.party });
            return 0n;
        }
        case 'settle': {
            const l = at(w.listings, a.i);
            if (!l) return SKIP;
            if (a.confirmFirst) {
                const row = ldb.db.prepare("SELECT buyer_civic_did FROM marketplace_escrow WHERE listing_id = ? AND escrow_status = 'held'").get(l.id) as { buyer_civic_did: string } | undefined;
                if (row) {
                    await market.confirmSettlement({ gridName: G, listingId: l.id, civicDid: row.buyer_civic_did, party: 'buyer' });
                    await market.confirmSettlement({ gridName: G, listingId: l.id, civicDid: l.seller, party: 'seller' });
                }
            }
            await market.settle({ gridName: G, listingId: l.id, irsFeeRate: a.rate, currentTick: t });
            return 0n;
        }
        case 'dispute': {
            const l = at(w.listings, a.i);
            if (!l) return SKIP;
            await market.dispute({ gridName: G, listingId: l.id, complainantCivicDid: NOUS[0]!, currentTick: t });
            return 0n;
        }
        case 'laborFund': {
            const id = randomUUID();
            await labor.fund({ gridName: G, escrowId: id, payerDid: NOUS[a.payer]!, workerDid: NOUS[a.worker]!, amountWei: a.amount, feeWei: a.fee, ref: 'job', currentTick: t });
            w.labor.push(id);
            return 0n;
        }
        case 'laborRelease':
            await labor.release({ gridName: G, escrowId: at(w.labor, a.i) ?? randomUUID(), attestationRef: 'att', currentTick: t });
            return 0n;
        case 'laborReclaim':
            await labor.reclaim({ gridName: G, escrowId: at(w.labor, a.i) ?? randomUUID(), currentTick: t });
            return 0n;
        case 'notice': {
            const id = randomUUID();
            await proc.issueNotice({ gridName: G, noticeId: id, polisAuthorizationRef: 'law:rfp', title: 'rfp', spec: 's', budgetWei: a.budget, zone: 'business', functionType: 'workshop', deadlineTick: t + 1_000, currentTick: t });
            w.notices.push(id);
            return 0n;
        }
        case 'rfpBid': {
            const n = at(w.notices, a.i);
            if (!n) return SKIP;
            const bidId = randomUUID();
            await proc.placeBid({ gridName: G, bidId, noticeId: n, bidderDid: NOUS[a.bidder]!, priceWei: a.price, artifactSpec: 'spec', currentTick: t });
            w.rfpBids.push({ noticeId: n, bidId });
            return 0n;
        }
        case 'award': {
            const b = at(w.rfpBids, a.i);
            if (!b) return SKIP;
            const contractId = randomUUID();
            await proc.award({ gridName: G, noticeId: b.noticeId, bidId: b.bidId, contractId, escrowId: randomUUID(), currentTick: t });
            w.rfpContracts.push(contractId);
            return 0n;
        }
        case 'settleContract': {
            const c = at(w.rfpContracts, a.i);
            if (!c) return SKIP;
            await proc.settleContract({ gridName: G, contractId: c, attestationRef: 'att', currentTick: t });
            return 0n;
        }
        case 'buildNotice': {
            const id = randomUUID();
            await proc.issueNotice({ gridName: G, noticeId: id, polisAuthorizationRef: 'law:build', title: 'hall', spec: 's', budgetWei: a.budget, zone: 'business', functionType: 'civic_hall', deadlineTick: t + 1_000, currentTick: t, parcelId: BUILD_PARCELS[a.parcel]!, rateWeiPerHour: a.rate });
            w.buildNotices.push(id);
            return 0n;
        }
        case 'take': {
            const n = at(w.buildNotices, a.i);
            if (!n) return SKIP;
            const contractId = randomUUID();
            await proc.takeAtBudget({ gridName: G, noticeId: n, takerDid: NOUS[a.taker]!, bidId: randomUUID(), contractId, escrowId: randomUUID(), currentTick: t, nowS });
            w.contracts.push({ id: contractId, winner: NOUS[a.taker]! });
            return 0n;
        }
        case 'built': {
            const c = at(w.contracts, a.i);
            if (!c) return SKIP;
            await sendTestDesign(proc, { gridName: G, contractId: c.id, holderDid: c.winner, currentTick: t, nowS });
            await proc.markBuilt({ gridName: G, contractId: c.id, builderDid: c.winner, currentTick: t, nowS: nowS + a.workedS });
            return 0n;
        }
        case 'inspect': {
            const c = at(w.contracts, a.i);
            if (!c) return SKIP;
            await proc.inspect({ gridName: G, contractId: c.id, verdict: a.verdict, note: 'n', currentTick: t, verdictTimestampS: nowS + 50_000, signedBy: a.signedBy });
            return 0n;
        }
        case 'iou': {
            const id = `iou:${w.ious.length + 1}`;
            await new ParcelStore(pool, G).persistIou({ iou_id: id, creditor_civic_did: NOUS[a.creditor]!, debtor_civic_did: NOUS[a.debtor]!, amount_wei: Number(a.amount), reason_ref: 'r', created_tick: t, settled_tick: null });
            w.ious.push({ id, debtor: NOUS[a.debtor]!, creditor: NOUS[a.creditor]!, amount: a.amount });
            return 0n;
        }
        case 'payIou': {
            const d = at(w.ious, a.i);
            if (!d) return SKIP;
            // The debt as it stands now (an inspection may have paid part of it).
            const row = ldb.db.prepare('SELECT amount_wei FROM civic_credit_ledger WHERE grid_name = ? AND iou_id = ?').get(G, d.id) as { amount_wei: bigint };
            await new ParcelStore(pool, G).payIou({ iouId: d.id, debtorDid: d.debtor, creditorDid: d.creditor, amountWei: row.amount_wei, tick: t });
            return 0n;
        }
        case 'cowork': {
            // A claimed task (the claim itself moves no money), then the real settlement.
            const id = randomUUID();
            ldb.db.prepare(`INSERT INTO civic_cowork_agreements (agreement_id, grid_name, parcel_id, host_civic_did, worker_civic_did, scope_ref, settlement_amount_wei, term_ticks, status, created_tick)
                VALUES (?, ?, 'p', ?, ?, 's', ?, 10, 'claimed', ?)`).run(id, G, NOUS[a.host]!, NOUS[a.worker]!, a.amount, t);
            await new ParcelStore(pool, G).settleCowork(a.paid
                ? { agreementId: id, tick: t, pay: { fromDid: NOUS[a.host]!, toDid: NOUS[a.worker]!, amountWei: a.amount } }
                : { agreementId: id, tick: t, ious: [{ iou_id: `cowork:${id}`, creditor_civic_did: NOUS[a.worker]!, debtor_civic_did: NOUS[a.host]!, amount_wei: Number(a.amount), reason_ref: id, created_tick: t, settled_tick: null }] });
            return 0n;
        }
        case 'typeBEndow':
            await typeB.endow({ gridName: G, typeBDid: TYPEB[a.t]!, amountWei: a.amount, tick: t });
            return 0n;
        case 'donate':
            await typeB.donate({ gridName: G, donorDid: NOUS[a.donor]!, typeBDid: TYPEB[a.t]!, amountWei: a.amount, tick: t });
            return 0n;
        case 'stipend':
            await typeB.payStipend({ gridName: G, typeBDid: TYPEB[a.t]!, stipendWei: a.amount, tick: t });
            return 0n;
        case 'typeBEarn':
            await typeB.applyTypeBEarning({ gridName: G, payerDid: NOUS[a.payer]!, typeBDid: TYPEB[a.t]!, grossWei: a.gross, tick: t });
            return 0n;
    }
}

function disputeCases(listingId: string): { dispute_id: string; investigation_id: string | null }[] {
    return ldb.db.prepare(`SELECT d.dispute_id, i.investigation_id FROM marketplace_disputes d
        LEFT JOIN police_investigations i ON i.grid_name=d.grid_name AND i.source_ref=d.dispute_id
          AND i.source_type='marketplace_dispute' WHERE d.listing_id=? ORDER BY d.dispute_id`).all(listingId) as
        { dispute_id: string; investigation_id: string | null }[];
}

async function runCase(steps: { a: Action; fault: Fault }[]): Promise<void> {
    ldb.reset();
    const w = freshWorld();
    for (const { a, fault: f } of steps) {
        const before = holderRows();
        const disputed = a.k === 'dispute' ? at(w.listings, a.i)?.id : undefined;
        const beforeBlind = disputed ? holderRows(disputed) : '';
        const beforeCases = disputed ? disputeCases(disputed) : [];
        ldb.failNext(f);
        let issuedNow = 0n;
        let threw = false;
        let skipped = false;
        try {
            const r = await apply(w, a);
            if (r === SKIP) skipped = true; else issuedNow = r;
        } catch (e) {
            threw = true;
            if (e instanceof Error && /nested_transaction/.test(e.message)) throw e;
        }
        const faulted = ldb.faultFired();
        ldb.failNext(null);
        count(a.k, faulted ? 'faulted' : threw ? 'refused' : skipped ? 'skipped' : 'ok');
        if (!threw) w.issued += issuedNow;
        w.tick += 1;

        // Every transaction ended (committed or rolled back).
        expect(ldb.db.inTransaction).toBe(false);
        // P-SUPPLY-01: held = issued, both as the database records it and as the sources returned it.
        const s = await readTotalSupply(pool, G);
        expect(s.held.total).toBe(w.issued);
        expect(s.issued.total).toBe(w.issued);
        expect(s.gap).toBe(0n);
        // P-SUPPLY-02: a refused or failed transaction changes no holder; nothing goes below 0.
        if (threw && !MULTI_TXN.has(a.k)) expect(holderRows()).toBe(before);
        if (!['endow', 'foundBase'].includes(a.k)) expect(issuedNow).toBe(0n);
        expect(lowestHolder() >= 0n).toBe(true);
        // P-SUPPLY-03: a dispute freezes; the frozen escrow keeps its amount and stays held.
        if (disputed !== undefined && threw) expect(disputeCases(disputed)).toEqual(beforeCases);
        if (disputed !== undefined && !threw) {
            const cases = disputeCases(disputed);
            expect(cases).toHaveLength(beforeCases.length + 1);
            expect(cases.every(row => row.investigation_id !== null)).toBe(true);
            const e = ldb.db.prepare('SELECT escrow_status FROM marketplace_escrow WHERE listing_id = ?').get(disputed) as { escrow_status: string };
            expect(e.escrow_status).toBe('frozen');
            expect(holderRows(disputed)).toBe(beforeBlind);
        }
    }
}

describe('P-SUPPLY-01..03 — the whole Grid holds exactly the wei issued into it', () => {
    afterAll(() => {
        const rows = [...stats].sort(([a], [b]) => a.localeCompare(b)).map(([k, s]) => `${k}=${s.ok}/${s.refused}/${s.faulted}/${s.skipped}`);
        console.log(`[total-supply.property] ok/refused/faulted/skipped per flow: ${rows.join(' ')}`);
    });

    it(`every flow, in any order, refused or failing part-way (${RUNS} sequences)`, async () => {
        await fc.assert(fc.asyncProperty(sequence, runCase), { seed: SEED, numRuns: RUNS, endOnFailure: true });
        // Every flow committed somewhere in the run, so none is covered by refusals only.
        // payDueCredit is left out: it writes no wei, and it needs a 0-wei contract settled before a
        // due is assessed, which random sequences seldom reach (its refusals are still exercised).
        const flows = ['endow', 'foundBase', 'transfer', 'charge', 'refund', 'disburse', 'curatorPay', 'payDueWei',
            'acceptBid', 'confirm', 'settle', 'dispute', 'laborFund', 'laborRelease', 'laborReclaim', 'award', 'settleContract',
            'take', 'built', 'inspect', 'payIou', 'cowork', 'typeBEndow', 'donate', 'stipend', 'typeBEarn'];
        if (RUNS >= 1_000) for (const k of flows) expect(stats.get(k)?.ok ?? 0, `${k} never committed`).toBeGreaterThan(0);
    }, 3_600_000);
});

/**
 * The paths PR 474 left out of P-SUPPLY-01, closed: the Type B earning is paid by a named Nous,
 * the one-sided account and treasury rails are gone, and a marketplace confirm, settle or dispute
 * finds its escrow only in the Grid it is told.
 */
describe('the paths once left out of P-SUPPLY-01', () => {
    async function funded(): Promise<LedgerDb> {
        const l = makeLedgerDb();
        await new ProcurementStore(l.pool).foundBase({ gridName: G, lawRef: GENESIS_BASE.lawRef, deadlineTick: 100, currentTick: 1, jobs: [
            { noticeId: randomUUID(), parcelId: FOUND_PARCELS[0]!, structureName: 'h', title: 'h', spec: 's', wageWei: 500n },
        ] });
        await new EndowmentStore(l.pool).endow({ gridName: G, civicDid: NOUS[0]!, amountWei: 300n, currentTick: 1 });
        const s = await readTotalSupply(l.pool, G);
        expect([s.held.total, s.issued.total, s.gap]).toEqual([800n, 800n, 0n]);
        return l;
    }
    const bal = (l: LedgerDb, sql: string, ...args: unknown[]) => (l.db.prepare(sql).get(...args) as { v: bigint }).v;

    // grid/src/typeb/type-b-treasury-store.ts applyTypeBEarning: the payer pays the gross, 70% to the
    // Type B treasury, the 30% IRS cut to the civic treasury, in one transaction.
    it('TypeBTreasuryStore.applyTypeBEarning takes the gross from the payer and conserves wei', async () => {
        const l = await funded();
        const typeB = new TypeBTreasuryStore(l.pool, new AuditChain());
        await typeB.endow({ gridName: G, typeBDid: TYPEB[0]!, amountWei: 100n, tick: 2 });
        const r = await typeB.applyTypeBEarning({ gridName: G, payerDid: NOUS[0]!, typeBDid: TYPEB[0]!, grossWei: 200n, tick: 3 });
        expect(r).toEqual({ typeBShare: 140n, irsShare: 60n });
        expect(bal(l, 'SELECT balance_wei AS v FROM nous_accounts WHERE grid_name = ? AND civic_did = ?', G, NOUS[0]!)).toBe(100n);
        expect(bal(l, 'SELECT bios_balance AS v FROM type_b_treasury WHERE grid_name = ? AND type_b_did = ?', G, TYPEB[0]!)).toBe(240n);
        expect(bal(l, 'SELECT balance_wei AS v FROM civic_treasury WHERE grid_name = ?', G)).toBe(460n);
        expect((await readTotalSupply(l.pool, G)).gap).toBe(0n);
        // A payer who cannot cover the gross is refused and nothing moves.
        const before = holderRowsOf(l);
        await expect(typeB.applyTypeBEarning({ gridName: G, payerDid: NOUS[1]!, typeBDid: TYPEB[0]!, grossWei: 10n, tick: 4 })).rejects.toThrow('insufficient_balance');
        expect(holderRowsOf(l)).toBe(before);
    });

    // nous-account-store.ts credit / debit and treasury-wei-store.ts creditWei / debitWei were
    // one-sided rails with no source or destination and no caller; they are deleted.
    it('NousAccountStore and TreasuryWeiStore have no one-sided credit or debit', () => {
        const names = [...Object.getOwnPropertyNames(NousAccountStore.prototype), ...Object.getOwnPropertyNames(TreasuryWeiStore.prototype)];
        for (const gone of ['credit', 'debit', 'creditWei', 'debitWei']) expect(names).not.toContain(gone);
    });

    // marketplace-store.ts confirmSettlement / settle / dispute find the escrow by Grid and listing:
    // told another Grid's name, each is refused and changes nothing.
    it('MarketplaceStore confirm, settle and dispute under another Grid\'s name are refused and change nothing', async () => {
        const l = await funded();
        const market = new MarketplaceStore(l.pool);
        const listingId = await market.createListing({ gridName: G, sellerCivicDid: NOUS[1]!, sellerBusinessDid: 'did:noesis:biz:1', title: 't', description: 'd', priceWei: 100n, category: 'goods', createdAtTick: 1, expiresAtTick: 50 });
        const bidId = await market.placeBid({ listingId, gridName: G, bidderCivicDid: NOUS[0]!, offerPriceWei: 100n, placedAtTick: 1 });
        await market.acceptBid({ listingId, bidId, gridName: G, sellerCivicDid: NOUS[1]!, currentTick: 2 });
        const wrong = 'other';
        let before = escrowRowsOf(l);
        await expect(market.confirmSettlement({ gridName: wrong, listingId, civicDid: NOUS[0]!, party: 'buyer' })).rejects.toThrow('escrow_not_found');
        expect(escrowRowsOf(l)).toBe(before);
        await market.confirmSettlement({ gridName: G, listingId, civicDid: NOUS[0]!, party: 'buyer' });
        await market.confirmSettlement({ gridName: G, listingId, civicDid: NOUS[1]!, party: 'seller' });
        before = escrowRowsOf(l);
        await expect(market.settle({ gridName: wrong, listingId, irsFeeRate: 0.02, currentTick: 3 })).rejects.toThrow('escrow_not_found');
        await expect(market.dispute({ gridName: wrong, listingId, complainantCivicDid: NOUS[0]!, currentTick: 3 })).rejects.toThrow('escrow_not_found');
        expect(escrowRowsOf(l)).toBe(before);
        const [a, b] = [await readTotalSupply(l.pool, G), await readTotalSupply(l.pool, wrong)];
        expect([a.gap, b.gap, b.held.total]).toEqual([0n, 0n, 0n]);
        // Under its own Grid the settle goes through.
        await market.settle({ gridName: G, listingId, irsFeeRate: 0.02, currentTick: 4 });
        expect((await readTotalSupply(l.pool, G)).gap).toBe(0n);
    });

    function holderRowsOf(l: LedgerDb): string {
        const q = (sql: string) => l.db.prepare(sql).all();
        return JSON.stringify([q('SELECT * FROM nous_accounts ORDER BY 1, 2'), q('SELECT * FROM civic_treasury ORDER BY 1'), q('SELECT * FROM type_b_treasury ORDER BY 1, 2')],
            (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
    }
    function escrowRowsOf(l: LedgerDb): string {
        const q = (sql: string) => l.db.prepare(sql).all();
        return JSON.stringify([holderRowsOf(l), q('SELECT * FROM marketplace_escrow ORDER BY 1'), q('SELECT * FROM marketplace_listings ORDER BY 1'), q('SELECT * FROM marketplace_disputes ORDER BY 1'), q('SELECT * FROM police_investigations ORDER BY 1')],
            (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
    }
});
