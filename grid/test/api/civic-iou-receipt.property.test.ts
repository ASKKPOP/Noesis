import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { ParcelStore } from '../../src/civic/parcel-store.js';
import type { IouEntry } from '../../src/civic/credit-ledger.js';
import { makeLedgerDb } from '../helpers/ledger-sqlite.js';

const SEED = Number(process.env.PBT_SEED ?? 1729);
const RUNS = Number(process.env.PBT_RUNS ?? 1000);
console.log(`[P-IOURECEIPT-01/02] seed=${SEED} runs=${RUNS}`);
const A = 'did:civic:noesis:alice';
const B = 'did:civic:noesis:bob';
const C = 'did:civic:noesis:carol';
const GRID = 'receipt-test';
const id = 'iou:1';
const db = makeLedgerDb();
const store = new ParcelStore(db.pool, GRID);

function entry(amount: number): IouEntry {
    return { iou_id: id, debtor_civic_did: A, creditor_civic_did: B,
        amount_wei: amount, reason_ref: 'private synthetic reason', created_tick: 1, settled_tick: null };
}
function seedBalance(did: string, amount: number) {
    db.db.prepare('INSERT INTO nous_accounts (grid_name,civic_did,balance_wei) VALUES (?,?,?)').run(GRID,did,amount);
}
function balance(did: string): bigint {
    const value = db.db.prepare('SELECT balance_wei FROM nous_accounts WHERE grid_name=? AND civic_did=?').get(GRID,did) as {balance_wei: bigint};
    return value.balance_wei;
}

// P-IOURECEIPT-01/02: actual store, actual transactional SQL over the ledger database.
describe('immutable own direct IOU receipt', () => {
    it('keeps minimized unauthorized and stale paid-row regressions', async () => {
        db.reset();
        await store.persistIou(entry(1));
        seedBalance(A,2); seedBalance(B,0);
        await store.payIou({iouId:id,debtorDid:A,creditorDid:B,amountWei:1n,tick:1});
        expect(await store.iouPaymentReceipt(id,C)).toBeNull();
        await store.persistIou({...entry(1),settled_tick:null});
        expect(await store.iouPaymentReceipt(id,A)).toEqual({iou_id:id,counterparty_civic_did:B,amount_wei:'1',paid_tick:1});
        expect(db.db.prepare('SELECT settled_tick FROM civic_credit_ledger WHERE grid_name=? AND iou_id=?').get(GRID,id)).toEqual({settled_tick:1n});
        await expect(store.payIou({iouId:id,debtorDid:A,creditorDid:B,amountWei:1n,tick:2})).rejects.toThrow('iou_not_payable');
        expect(balance(A)).toBe(1n); expect(balance(B)).toBe(1n);
    });
    it('P-IOURECEIPT-01 exact private receipt only follows committed direct payment', async () => {
        await fc.assert(fc.asyncProperty(fc.integer({min:1,max:100_000}),fc.integer({min:1,max:100000}),
            fc.constantFrom('pay','fault','legacy','netted','open'), async (amount,tick,scenario) => {
                db.reset();
                await store.persistIou(entry(amount));
                await new ParcelStore(db.pool,'other-grid').persistIou({...entry(amount),debtor_civic_did:C});
                seedBalance(A,amount);seedBalance(B,0);
                if (scenario==='pay' || scenario==='fault') {
                    if (scenario==='fault') db.failNext('commit');
                    const payment=store.payIou({iouId:id,debtorDid:A,creditorDid:B,amountWei:BigInt(amount),tick});
                    if (scenario==='fault') await expect(payment).rejects.toThrow('injected_fault');
                    else await payment;
                } else if (scenario==='legacy') {
                    db.db.prepare('UPDATE civic_credit_ledger SET paid_tick=?, settled_tick=? WHERE grid_name=? AND iou_id=?').run(tick,tick,GRID,id);
                } else if (scenario==='netted') {
                    await store.persistIou({...entry(0),settled_tick:tick});
                }
                const expected=scenario==='pay'?{iou_id:id,counterparty_civic_did:B,amount_wei:String(amount),paid_tick:tick}:null;
                expect(await store.iouPaymentReceipt(id,A)).toEqual(expected);
                expect(await store.iouPaymentReceipt(id,B)).toBeNull();
                expect(await store.iouPaymentReceipt(id,C)).toBeNull();
                expect(await new ParcelStore(db.pool,'other-grid').iouPaymentReceipt(id,A)).toBeNull();
                expect(await store.iouPaymentReceipt('iou:99',A)).toBeNull();
                expect(balance(A)).toBe(BigInt(scenario==='pay'?0:amount));
                expect(balance(B)).toBe(BigInt(scenario==='pay'?amount:0));
            }),{seed:SEED,numRuns:RUNS});
    },120000);

    it('P-IOURECEIPT-02 stale mirrors and retries cannot replace an immutable paid receipt or debit twice', async () => {
        await fc.assert(fc.asyncProperty(fc.integer({min:1,max:100000}),fc.integer({min:1,max:100000}),
            fc.integer({min:1,max:100000}),async(amount,stale,tick)=>{
                db.reset();await store.persistIou(entry(amount));
                // Enough for a second attempt: rejection must originate in immutable paid state.
                seedBalance(A,amount+stale);seedBalance(B,0);
                await store.payIou({iouId:id,debtorDid:A,creditorDid:B,amountWei:BigInt(amount),tick});
                await store.persistIou({...entry(stale),settled_tick:null});
                await store.persistIouSettle(id,tick+1);
                await expect(store.payIou({iouId:id,debtorDid:A,creditorDid:B,amountWei:BigInt(stale),tick:tick+1})).rejects.toThrow('iou_not_payable');
                const after=new ParcelStore(db.pool,GRID);
                expect(await after.iouPaymentReceipt(id,A)).toEqual({iou_id:id,counterparty_civic_did:B,amount_wei:String(amount),paid_tick:tick});
                expect(balance(A)).toBe(BigInt(stale));expect(balance(B)).toBe(BigInt(amount));
                expect(db.db.prepare('SELECT amount_wei, settled_tick, paid_amount_wei, paid_tick FROM civic_credit_ledger WHERE grid_name=? AND iou_id=?').get(GRID,id)).toEqual({
                    amount_wei: BigInt(amount), settled_tick: BigInt(tick), paid_amount_wei: BigInt(amount), paid_tick: BigInt(tick),
                });
            }),{seed:SEED+1,numRuns:RUNS});
    },120000);
});
