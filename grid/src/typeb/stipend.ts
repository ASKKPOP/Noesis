/**
 * A Type B's daily compute stipend is paid to the Grid's civic treasury: no wei is destroyed
 * (D-MONEY-01; operator decision 2026-12-04, D-MONEY-13). The pure decision behind
 * TypeBTreasuryStore.payStipend, kept apart so the Lean model
 * (verification/lean/Verification/Stipend.lean) can be read next to it line by line.
 *
 *   P-STIPEND-01  Type B treasury + civic treasury hold the same total after as before.
 *   P-STIPEND-02  the amount moved is the stipend, or the whole balance when it holds less;
 *                 no treasury ever goes below 0.
 *   P-STIPEND-03  a treasury left at 0 is dormant; otherwise it is low-power exactly when the
 *                 balance left is under LOW_POWER_THRESHOLD_MONTHS × stipend × 30, else active.
 *                 Low-power is entered (and announced) only when crossing from active.
 *                 Never bios.death (D-V3-25).
 */
import { LOW_POWER_THRESHOLD_MONTHS } from './types.js';
import type { TreasuryStatus } from './donation.js';

export interface StipendPlan {
    /** Wei taken from the Type B and given to the civic treasury. */
    moved: bigint;
    typeBAfter: bigint;
    status: TreasuryStatus;
    /** The treasury is left at 0 (treasury.dormancy_entered). */
    dormant: boolean;
    /** Crossed from active into low-power (treasury.low_power_entered). */
    enteredLowPower: boolean;
}

export function planStipend(p: { typeBBalance: bigint; status: TreasuryStatus; stipend: bigint }): StipendPlan {
    if (p.stipend <= 0n) throw new Error('invalid_amount');
    const moved = p.typeBBalance < p.stipend ? p.typeBBalance : p.stipend;
    const typeBAfter = p.typeBBalance - moved;
    if (typeBAfter <= 0n) return { moved, typeBAfter: 0n, status: 'dormant', dormant: true, enteredLowPower: false };
    // monthly burn ≈ daily stipend × 30; low-power when runway dips under the threshold.
    const lowPower = typeBAfter < BigInt(LOW_POWER_THRESHOLD_MONTHS) * p.stipend * 30n;
    return {
        moved, typeBAfter, status: lowPower ? 'low_power' : 'active', dormant: false,
        enteredLowPower: lowPower && p.status === 'active',
    };
}
