/**
 * The Nous registration review queue (/system/portal-manager/nous-registrations), as pure
 * functions (audit 2026-12-10, C1; P-REGQUEUE-01, P-REGQUEUE-02).
 *
 * The page opens on the filings that wait for the pre-screen, pages the list, and can open on one
 * filing (`?request=<id>`, the link a "Nous registration filed" notification carries): that filing's
 * tab and page are chosen so it is on screen. A rejection is sent only with a reason the reviewer
 * picked; there is no default reason.
 */
import type { RegistrationStatus } from '@/lib/api/nous-registration';

export type QueueFilter = 'waiting' | 'polis' | 'approved' | 'rejected' | 'all';

export const QUEUE_FILTERS: readonly QueueFilter[] = ['waiting', 'polis', 'approved', 'rejected', 'all'];
export const QUEUE_PAGE_SIZE = 25;

/** The pre-screen rejection reasons the Grid accepts (its closed set). */
export const REJECT_REASON_CODES = ['prescreen_operator_invalid', 'prescreen_sybil', 'prescreen_oath_invalid', 'other'] as const;
export type RejectReason = (typeof REJECT_REASON_CODES)[number];

const BUCKET: Record<RegistrationStatus, Exclude<QueueFilter, 'all'>> = {
    requested: 'waiting',
    polis_pending: 'polis',
    approved: 'approved',
    rejected: 'rejected',
};

export function bucketOf(status: RegistrationStatus): Exclude<QueueFilter, 'all'> {
    return BUCKET[status];
}

export function matches(filter: QueueFilter, status: RegistrationStatus): boolean {
    return filter === 'all' || BUCKET[status] === filter;
}

export interface QueueRow { request_id: string; status: RegistrationStatus }

export interface QueueRequest {
    filter: QueueFilter;
    offset: number;
    /** A request id to bring on screen (from `?request=`), or null. */
    focus: string | null;
    limit?: number;
}

export interface QueueView<R> {
    filter: QueueFilter;
    offset: number;
    total: number;
    rows: R[];
}

/** How many rows each tab holds. */
export function countByFilter(rows: readonly QueueRow[]): Record<QueueFilter, number> {
    const out: Record<QueueFilter, number> = { waiting: 0, polis: 0, approved: 0, rejected: 0, all: rows.length };
    for (const r of rows) out[BUCKET[r.status]] += 1;
    return out;
}

/**
 * The rows on screen. With a focus that is in the list, the tab is the focused filing's (unless the
 * asked tab already holds it) and the page is the one it is on; otherwise the asked tab and page,
 * the page pulled back inside the list. Rows keep the Grid's order.
 */
export function viewQueue<R extends QueueRow>(rows: readonly R[], req: QueueRequest): QueueView<R> {
    const limit = Math.max(1, Math.floor(req.limit ?? QUEUE_PAGE_SIZE));
    const focused = req.focus ? rows.find((r) => r.request_id === req.focus) : undefined;
    const filter = focused && !matches(req.filter, focused.status) ? BUCKET[focused.status] : req.filter;
    const inTab = rows.filter((r) => matches(filter, r.status));
    const total = inTab.length;
    let offset: number;
    if (focused) {
        offset = Math.floor(inTab.indexOf(focused) / limit) * limit;
    } else {
        const lastPage = total === 0 ? 0 : Math.floor((total - 1) / limit) * limit;
        const asked = Math.max(0, Math.floor(Number.isFinite(req.offset) ? req.offset : 0));
        offset = Math.min(Math.floor(asked / limit) * limit, lastPage);
    }
    return { filter, offset, total, rows: inTab.slice(offset, offset + limit) };
}

/** What a reject confirm sends: nothing until the reviewer has picked one of the Grid's reasons. */
export function rejectReasonToSend(picked: string | null | undefined): RejectReason | null {
    return (REJECT_REASON_CODES as readonly string[]).includes(picked ?? '') ? (picked as RejectReason) : null;
}
