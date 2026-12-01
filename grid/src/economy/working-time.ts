/**
 * Working time is paid (operator 2026-12-01: "working time must be pay, but always inspection").
 * A build job has a rate per hour of work and a cap (its budget, held in escrow from the take).
 * The time worked is from taking the job to saying it is built, in real seconds. With no rate
 * (a job posted before rates), the whole budget is the pay. Pure; P-DEBTWORK-08.
 */
export function workingTimePay(p: { rateWeiPerHour: bigint | null; capWei: bigint; takenAtS: number | null; builtAtS: number | null }): bigint {
    if (p.capWei <= 0n) return 0n;
    if (p.rateWeiPerHour === null) return p.capWei;
    if (p.takenAtS === null || p.builtAtS === null) return 0n;
    const secs = BigInt(Math.max(0, Math.floor(p.builtAtS) - Math.floor(p.takenAtS)));
    const earned = (p.rateWeiPerHour * secs) / 3600n;
    return earned < p.capWei ? earned : p.capWei;
}
