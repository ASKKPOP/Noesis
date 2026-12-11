'use client';

/**
 * /system/portal-manager/nous-registrations — the Portal reviewer panel for Nous
 * registrations (Portal Manager, D-V3-36 / D-V3-39).
 *
 * An operator reviewer passes or rejects each filing at the Portal pre-screen.
 * A pass forwards the filing to the Genesis Polis, whose charter rules are then
 * applied automatically — the reviewer never decides for the Polis, and never
 * decides a filing they made themselves. Every
 * decision is recorded on the audit chain by the Grid.
 *
 * Audit 2026-12-10 C1: opens on the filings that wait (tabs per status, paged),
 * opens on one filing from `?request=<id>` (the notification's link), links the
 * Nous ID to its Nous page, asks before a pass, and takes the rejection reason in
 * the reject dialog with no default (P-REGQUEUE-01, P-REGQUEUE-02).
 */

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import useSWR from 'swr';
import { Button, Card, EmptyState, Modal, Notice, PageHeader, Pagination, StatusTag, type StatusTone } from '@/components/system';
import { InsideGridNotice } from '@/components/immigration/InsideGridNotice';
import { isImmigrationRefusal } from '@/lib/immigration-refusal';
import {
    fetchReviewQueue, prescreenRegistration, refusalText,
    type RegistrationStatus, type ReviewRow,
} from '@/lib/api/nous-registration';
import {
    countByFilter, QUEUE_FILTERS, QUEUE_PAGE_SIZE, rejectReasonToSend, viewQueue,
    type QueueFilter, type RejectReason,
} from '@/lib/registration-queue';

/** P-IMMPAGES-01: the notice only for the border's own answer — 401 and immigration_required. */
const atBorder = (l: { code: string; status?: number }): boolean => isImmigrationRefusal(l.status ?? 0, { error: l.code });

const QUEUE_KEY = '/api/v1/portal-reviewer/nous-registrations';

const STATUS_LABEL: Record<RegistrationStatus, string> = {
    requested: 'Waiting for pre-screen',
    polis_pending: 'Waiting for Polis review',
    approved: 'Approved',
    rejected: 'Rejected',
};

const FILTER_LABEL: Record<QueueFilter, string> = {
    waiting: 'Waiting',
    polis: 'With the Polis',
    approved: 'Approved',
    rejected: 'Rejected',
    all: 'All',
};

/** Pre-screen rejection reasons a reviewer may give (the Grid's closed set). */
const REJECT_REASON_TEXT: Record<RejectReason, string> = {
    prescreen_operator_invalid: 'Owner is not valid',
    prescreen_sybil: 'Looks like a duplicate identity',
    prescreen_oath_invalid: 'Oath is not valid',
    other: 'Other',
};

const STATUS_TONE: Record<RegistrationStatus, StatusTone> = { requested: 'warn', polis_pending: 'info', approved: 'good', rejected: 'bad' };

type Pending = { row: ReviewRow; pass: true } | { row: ReviewRow; pass: false; reason: string | null };

export default function NousRegistrationReviewPage() {
    return (
        <Suspense fallback={null}>
            <ReviewQueue />
        </Suspense>
    );
}

function ReviewQueue() {
    const focus = useSearchParams()?.get('request') ?? null;
    const { data, mutate } = useSWR(QUEUE_KEY, () => fetchReviewQueue(), { revalidateOnFocus: false, shouldRetryOnError: false });
    const [filter, setFilter] = useState<QueueFilter>('waiting');
    const [offset, setOffset] = useState(0);
    const [focusUsed, setFocusUsed] = useState(false);
    const [pending, setPending] = useState<Pending | null>(null);
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);

    const rows = data?.ok ? data.data.registrations : [];
    const view = viewQueue(rows, { filter, offset, focus: focusUsed ? null : focus });
    const counts = countByFilter(rows);

    function choose(next: QueueFilter) {
        setFocusUsed(true);
        setFilter(next);
        setOffset(0);
    }

    function page(next: number) {
        setFocusUsed(true);
        setFilter(view.filter);
        setOffset(next);
    }

    async function confirm() {
        if (!pending) return;
        const reason = pending.pass ? undefined : rejectReasonToSend(pending.reason);
        if (!pending.pass && !reason) return;
        const row = pending.row;
        setBusy(true);
        setNotice(null);
        const res = await prescreenRegistration(row.request_id, pending.pass, reason ?? undefined);
        setBusy(false);
        setPending(null);
        if (!res.ok) {
            setNotice({ tone: 'bad', text: refusalText(res.code) });
        } else if (res.data.status === 'approved') {
            setNotice({ tone: 'ok', text: `${row.nous_did} passed the pre-screen and the Polis charter rules approved it.` });
        } else if (pending.pass) {
            setNotice({ tone: 'bad', text: `${row.nous_did} passed the pre-screen, but the Polis charter rules rejected it (${(res.data.reason_code ?? '').replace(/_/g, ' ')}).` });
        } else {
            setNotice({ tone: 'ok', text: `${row.nous_did} was rejected at the pre-screen.` });
        }
        await mutate();
    }

    const refused = data && !data.ok ? { code: data.code, status: data.status } : null;
    const chosenReason = pending && !pending.pass ? rejectReasonToSend(pending.reason) : null;

    return (
        <>
            <PageHeader title="Nous registrations"
                description="You decide the Portal pre-screen. A pass forwards the filing to the Genesis Polis, whose charter rules then approve or reject it." />

            {notice && <Notice tone={notice.tone === 'bad' ? 'bad' : 'good'}>{notice.text}</Notice>}

            {!data && <p className="text-sm" style={{ color: 'var(--sys-muted)' }}>Reading the queue…</p>}
            {refused && atBorder(refused) && <InsideGridNotice />}
            {refused && !atBorder(refused) && <Notice tone="bad">{refusalText(refused.code)}</Notice>}
            {data?.ok && rows.length === 0 && (
                <Card><EmptyState title="No Nous registration has been filed on this Grid." /></Card>
            )}
            {data?.ok && rows.length > 0 && (
                <>
                    <div role="tablist" aria-label="Filter by status" className="mb-3 flex flex-wrap gap-2">
                        {QUEUE_FILTERS.map((f) => (
                            <button key={f} type="button" role="tab" aria-selected={view.filter === f} onClick={() => choose(f)}
                                className="rounded-full border px-3 py-1 text-xs font-semibold"
                                style={view.filter === f
                                    ? { background: 'var(--sys-terra-tint)', borderColor: 'var(--sys-terra)', color: 'var(--sys-terra-text)' }
                                    : { background: '#FFFFFF', borderColor: 'var(--sys-border)', color: 'var(--sys-text-2)' }}>
                                {FILTER_LABEL[f]} ({counts[f]})
                            </button>
                        ))}
                    </div>
                    {view.total === 0 ? (
                        <Card><EmptyState title={view.filter === 'waiting' ? 'Nothing waits for the pre-screen.' : `No filing is ${FILTER_LABEL[view.filter].toLowerCase()}.`} /></Card>
                    ) : (
                        <Card flush>
                            <ul className="divide-y" style={{ borderColor: 'var(--sys-border)' }}>
                                {view.rows.map((row) => (
                                    <li key={row.request_id} data-testid={`review-${row.request_id}`} aria-current={row.request_id === focus ? 'true' : undefined}
                                        className="flex flex-col gap-2 px-4 py-3.5"
                                        style={row.request_id === focus ? { background: 'var(--sys-terra-tint)' } : undefined}>
                                        <div className="flex flex-wrap items-baseline gap-3">
                                            <Link href={`/system/grid/nous/${encodeURIComponent(row.nous_did)}`}
                                                className="sys-mono text-[13px] underline-offset-2 hover:underline" style={{ color: 'var(--sys-text)', overflowWrap: 'anywhere' }}>
                                                {row.nous_did}
                                            </Link>
                                            <span className="ml-auto">
                                                <StatusTag tone={STATUS_TONE[row.status]}>
                                                    {STATUS_LABEL[row.status]}
                                                    {row.status === 'rejected' && row.reason_code ? ` · ${row.reason_code.replace(/_/g, ' ')}` : ''}
                                                </StatusTag>
                                            </span>
                                        </div>
                                        <div className="text-xs" style={{ color: 'var(--sys-text-2)' }}>
                                            Type {row.type} · filed at tick {row.filed_tick.toLocaleString('en-US')} · owner <span className="sys-mono">{row.registrant_did_hash.slice(0, 12)}…</span>
                                            {' · '}{row.registrant_is_operator ? 'owner is a Grid operator' : 'owner is not a Grid operator'}
                                            {row.founding_nous ? ' · founding Nous' : ''}
                                        </div>
                                        {row.status === 'requested' && row.own_filing && (
                                            <p className="m-0 text-sm" style={{ color: 'var(--sys-muted)' }}>
                                                You filed this registration. Another reviewer has to decide it.
                                            </p>
                                        )}
                                        {row.status === 'requested' && !row.own_filing && (
                                            <div className="mt-0.5 flex flex-wrap items-center gap-2.5">
                                                <Button disabled={busy} onClick={() => setPending({ row, pass: true })}>Pass pre-screen</Button>
                                                <Button variant="secondary" disabled={busy} onClick={() => setPending({ row, pass: false, reason: null })}>Reject</Button>
                                            </div>
                                        )}
                                    </li>
                                ))}
                            </ul>
                            <Pagination total={view.total} limit={QUEUE_PAGE_SIZE} offset={view.offset} onChange={page} />
                        </Card>
                    )}
                </>
            )}

            <Modal open={pending !== null} onClose={() => (busy ? undefined : setPending(null))}
                title={pending?.pass ? 'Pass the pre-screen?' : 'Reject this registration?'}
                footer={(
                    <>
                        <Button variant="secondary" disabled={busy} onClick={() => setPending(null)}>Cancel</Button>
                        {pending?.pass
                            ? <Button disabled={busy} onClick={confirm}>Pass pre-screen</Button>
                            : <Button disabled={busy || !chosenReason} onClick={confirm}>Reject</Button>}
                    </>
                )}>
                {pending && (
                    <>
                        <p className="m-0">
                            <span className="sys-mono" style={{ overflowWrap: 'anywhere' }}>{pending.row.nous_did}</span>
                            {pending.pass
                                ? ' goes to the Genesis Polis, whose charter rules then approve or reject it.'
                                : ' is rejected at the pre-screen. Its owner sees the reason.'}
                        </p>
                        {!pending.pass && (
                            <fieldset className="mt-3 flex flex-col gap-2">
                                <legend className="mb-1 font-semibold" style={{ color: 'var(--sys-text)' }}>Rejection reason</legend>
                                {(Object.keys(REJECT_REASON_TEXT) as RejectReason[]).map((code) => (
                                    <label key={code} className="flex items-center gap-2">
                                        <input type="radio" name="reject-reason" value={code} checked={pending.reason === code}
                                            onChange={() => setPending({ row: pending.row, pass: false, reason: code })} />
                                        {REJECT_REASON_TEXT[code]}
                                    </label>
                                ))}
                            </fieldset>
                        )}
                    </>
                )}
            </Modal>
        </>
    );
}
