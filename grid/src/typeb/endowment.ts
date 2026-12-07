/**
 * Endowing a Type B moves the Grid's own wei out of the civic treasury: no internal mint
 * (D-MONEY-01). The pure decision behind TypeBTreasuryStore.endow, kept apart so the Lean model
 * (verification/lean/Verification/Endowment.lean) can be read next to it line by line.
 *
 *   P-ENDOW-01  civic treasury + Type B treasuries hold the same total after as before,
 *               refused or not.
 *   P-ENDOW-02  an endowment the civic treasury cannot cover is refused and changes nothing.
 *   P-ENDOW-03  an accepted endowment moves exactly the amount, and the Type B is active after.
 */
import type { TreasuryStatus } from './donation.js';

export type EndowmentPlan =
    | { ok: false; reason: 'insufficient_treasury_wei' }
    | { ok: true; civicAfter: bigint; typeBAfter: bigint; status: TreasuryStatus };

/** typeBBalance is 0 when the Type B has no treasury row yet (endow creates it). */
export function planEndowment(p: { civicBalance: bigint; typeBBalance: bigint; amount: bigint }): EndowmentPlan {
    if (p.amount <= 0n) throw new Error('invalid_amount');
    if (p.civicBalance < p.amount) return { ok: false, reason: 'insufficient_treasury_wei' };
    return { ok: true, civicAfter: p.civicBalance - p.amount, typeBAfter: p.typeBBalance + p.amount, status: 'active' };
}
