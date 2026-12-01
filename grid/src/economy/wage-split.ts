/**
 * The wage of a finished Grid build job pays the worker's own debts first (operator 2026-12-01:
 * "if a Nous has a pending debt, working for the Grid for pay is paying the debt").
 *
 * Oldest debt first (created tick, then IOU number). Each debt is paid in full while the wage covers
 * it; the first one it cannot cover is paid in part; whatever is left after every debt is paid
 * goes to the worker. Pure: the store applies the result inside one transaction.
 * Properties P-DEBTWORK-02 / 03 / 05 (verification/PROPERTIES.md).
 */

export interface WageDebt {
    readonly iouId: string;
    readonly amountWei: bigint;
    readonly createdTick: number;
}

export interface WageSplit {
    readonly payments: { iouId: string; amountWei: bigint }[];
    readonly toWorkerWei: bigint;
}

/** IOU ids are `iou:<n>`: compare by number (iou:9 before iou:12), any other id as text after. */
export function compareIouIds(a: string, b: string): number {
    const na = /^iou:(\d+)$/.exec(a)?.[1];
    const nb = /^iou:(\d+)$/.exec(b)?.[1];
    if (na !== undefined && nb !== undefined) return Number(na) - Number(nb);
    if (na !== undefined) return -1;
    if (nb !== undefined) return 1;
    return a < b ? -1 : a > b ? 1 : 0;
}

export function splitWage(wageWei: bigint, debts: readonly WageDebt[]): WageSplit {
    if (wageWei < 0n) throw new Error('invalid_wage');
    const order = [...debts].sort((a, b) => a.createdTick - b.createdTick || compareIouIds(a.iouId, b.iouId));
    const payments: { iouId: string; amountWei: bigint }[] = [];
    let left = wageWei;
    for (const d of order) {
        if (left === 0n) break;
        if (d.amountWei <= 0n) continue;
        const pay = d.amountWei < left ? d.amountWei : left;
        payments.push({ iouId: d.iouId, amountWei: pay });
        left -= pay;
    }
    return { payments, toWorkerWei: left };
}
