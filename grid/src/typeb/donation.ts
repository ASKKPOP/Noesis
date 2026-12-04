/**
 * A donation to a Type B treasury moves the donor's own wei: no internal mint (D-MONEY-01).
 *
 * The pure decision behind TypeBTreasuryStore.donate, kept apart so the Lean model
 * (verification/lean/Verification/Donation.lean) can be read next to it line by line.
 *
 *   P-DONATE-01  donor + treasury hold the same total after as before, refused or not.
 *   P-DONATE-02  a donation the donor cannot cover is refused and changes nothing.
 *   P-DONATE-03  an accepted donation moves exactly the amount; the treasury is revived
 *                exactly when it was dormant and now reaches the revival threshold.
 */
import { REVIVAL_THRESHOLD_BIOS } from './types.js';

export type TreasuryStatus = 'active' | 'low_power' | 'dormant';

export type DonationPlan =
    | { ok: false; reason: 'insufficient_balance' }
    | { ok: true; donorAfter: bigint; treasuryAfter: bigint; status: TreasuryStatus; revived: boolean };

export function planDonation(p: { donorBalance: bigint; treasuryBalance: bigint; status: TreasuryStatus; amount: bigint }): DonationPlan {
    if (p.amount <= 0n) throw new Error('invalid_amount');
    if (p.donorBalance < p.amount) return { ok: false, reason: 'insufficient_balance' };
    const treasuryAfter = p.treasuryBalance + p.amount;
    const revived = p.status === 'dormant' && treasuryAfter >= BigInt(REVIVAL_THRESHOLD_BIOS);
    return { ok: true, donorAfter: p.donorBalance - p.amount, treasuryAfter, status: revived ? 'active' : p.status, revived };
}
