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

/**
 * What a build job pays at the crew's verdict (owner 2026-12-09, "pay per hall"): a hall that
 * passes earns the job's whole wage (its cap), however fast it was designed; a fail still pays the
 * working time, as above. Pure; P-DEBTWORK-08.
 */
export function buildJobPay(p: { passed: boolean; rateWeiPerHour: bigint | null; capWei: bigint; takenAtS: number | null; builtAtS: number | null }): bigint {
    if (p.capWei <= 0n) return 0n;
    return p.passed ? p.capWei : workingTimePay(p);
}
