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
 */

import { useCallback, useEffect, useState } from 'react';
import { Button, Card, EmptyState, Notice, PageHeader, StatusTag, type StatusTone } from '@/components/system';
import { InsideGridNotice } from '@/components/immigration/InsideGridNotice';
import { isImmigrationRefusal } from '@/lib/immigration-refusal';

/** P-IMMPAGES-01: the notice only for the border's own answer — 401 and immigration_required. */
const atBorder = (l: { code: string; status?: number }): boolean => isImmigrationRefusal(l.status ?? 0, { error: l.code });
import {
    fetchReviewQueue, prescreenRegistration, refusalText,
    type RegistrationStatus, type ReviewRow,
} from '@/lib/api/nous-registration';

type Load = { state: 'loading' } | { state: 'refused'; code: string; status?: number } | { state: 'ready'; rows: ReviewRow[] };

const STATUS_LABEL: Record<RegistrationStatus, string> = {
    requested: 'Waiting for pre-screen',
    polis_pending: 'Waiting for Polis review',
    approved: 'Approved',
    rejected: 'Rejected',
};

/** Pre-screen rejection reasons a reviewer may give (the Grid's closed set). */
const REJECT_REASONS = [
    ['prescreen_operator_invalid', 'Owner is not valid'],
    ['prescreen_sybil', 'Looks like a duplicate identity'],
    ['prescreen_oath_invalid', 'Oath is not valid'],
    ['other', 'Other'],
] as const;

const STATUS_TONE: Record<RegistrationStatus, StatusTone> = { requested: 'warn', polis_pending: 'info', approved: 'good', rejected: 'bad' };

export default function NousRegistrationReviewPage() {
    const [load, setLoad] = useState<Load>({ state: 'loading' });
    const [reasons, setReasons] = useState<Record<string, string>>({});
    const [busy, setBusy] = useState<string | null>(null);
    const [notice, setNotice] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);

    const refresh = useCallback(async (signal?: AbortSignal) => {
        const res = await fetchReviewQueue(undefined, signal);
        setLoad(res.ok ? { state: 'ready', rows: res.data.registrations } : { state: 'refused', code: res.code, status: res.status });
    }, []);

    useEffect(() => {
        const ac = new AbortController();
        refresh(ac.signal).catch(() => undefined);
        return () => ac.abort();
    }, [refresh]);

    async function decide(row: ReviewRow, pass: boolean) {
        setBusy(row.request_id);
        setNotice(null);
        const res = await prescreenRegistration(row.request_id, pass, pass ? undefined : (reasons[row.request_id] ?? 'other'));
        setBusy(null);
        if (!res.ok) {
            setNotice({ tone: 'bad', text: refusalText(res.code) });
        } else if (res.data.status === 'approved') {
            setNotice({ tone: 'ok', text: `${row.nous_did} passed the pre-screen and the Polis charter rules approved it.` });
        } else if (pass) {
            setNotice({ tone: 'bad', text: `${row.nous_did} passed the pre-screen, but the Polis charter rules rejected it (${(res.data.reason_code ?? '').replace(/_/g, ' ')}).` });
        } else {
            setNotice({ tone: 'ok', text: `${row.nous_did} was rejected at the pre-screen.` });
        }
        await refresh();
    }

    return (
        <>
            <PageHeader title="Nous registrations"
                description="You decide the Portal pre-screen. A pass forwards the filing to the Genesis Polis, whose charter rules then approve or reject it." />

            {notice && <Notice tone={notice.tone === 'bad' ? 'bad' : 'good'}>{notice.text}</Notice>}

            {load.state === 'loading' && <p className="text-sm" style={{ color: 'var(--sys-muted)' }}>Reading the queue…</p>}
            {load.state === 'refused' && atBorder(load) && <InsideGridNotice />}
            {load.state === 'refused' && !atBorder(load) && <Notice tone="bad">{refusalText(load.code)}</Notice>}
            {load.state === 'ready' && load.rows.length === 0 && (
                <Card><EmptyState title="No Nous registration has been filed on this Grid." /></Card>
            )}
            {load.state === 'ready' && load.rows.length > 0 && (
                <Card flush>
                    <ul className="divide-y" style={{ borderColor: 'var(--sys-border)' }}>
                        {load.rows.map((row) => (
                            <li key={row.request_id} data-testid={`review-${row.request_id}`} className="flex flex-col gap-2 px-4 py-3.5">
                                <div className="flex flex-wrap items-baseline gap-3">
                                    <span className="sys-mono text-[13px]" style={{ color: 'var(--sys-text)', overflowWrap: 'anywhere' }}>{row.nous_did}</span>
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
                                        <Button disabled={busy !== null} onClick={() => decide(row, true)}>Pass pre-screen</Button>
                                        <Button variant="secondary" disabled={busy !== null} onClick={() => decide(row, false)}>Reject</Button>
                                        <select aria-label="Rejection reason" value={reasons[row.request_id] ?? 'other'}
                                            onChange={(e) => setReasons((r) => ({ ...r, [row.request_id]: e.target.value }))}
                                            className="h-9 rounded-md border bg-white px-2 text-sm" style={{ borderColor: 'var(--sys-border)', color: 'var(--sys-text)' }}>
                                            {REJECT_REASONS.map(([code, text]) => <option key={code} value={code}>{text}</option>)}
                                        </select>
                                    </div>
                                )}
                            </li>
                        ))}
                    </ul>
                </Card>
            )}
        </>
    );
}
