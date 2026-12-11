'use client';

/**
 * The Inspections view for /system/portal-manager/inspections — the Portal administrator inspects IMPORTANT build jobs
 * (D-MONEY-12: energy or safety parts, government halls, a budget above a Polis-law value).
 * The administrator decides; the Portal signs the verdict with its own server-held key. Pass or
 * fail, the Nous's working time is paid (its debts first); a fail fires it from build jobs.
 * Audit C2 (P-INSPNOTE-01): a pass may go without a note, a fail needs one; each row links to its
 * contract (Works) and to the Nous holding it.
 */
import { useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { Button, Card, EmptyState, Notice, PageHeader, StatusTag } from '@/components/system';
import { inspectionsStore, type InspectionsState } from '@/lib/stores/inspections-store';
import { canSendVerdict, inspectionRefusalText, type ImportantJob } from '@/lib/api/inspections';

const REASON: Record<string, string> = {
    energy_safety: 'Energy or safety part',
    government_hall: 'Government hall',
    budget: 'Budget above the Polis law value',
};
const LOADING: InspectionsState = { load: { state: 'loading' }, busy: null, notice: null };

/** The view; the route's page renders it with the app's store (tests pass their own). */
export default function InspectionsView({ store = inspectionsStore }: { store?: typeof inspectionsStore }) {
    const s = useSyncExternalStore(store.subscribe, store.getSnapshot, () => LOADING);
    const [notes, setNotes] = useState<Record<string, string>>({});

    function row(job: ImportantJob) {
        const note = notes[job.contract_id] ?? '';
        const busy = s.busy === job.contract_id;
        return (
            <li key={job.contract_id} data-testid={`inspect-${job.contract_id}`} className="flex flex-col gap-2 px-4 py-3.5">
                <div className="flex flex-wrap items-baseline gap-3">
                    <strong className="text-[15px]" style={{ color: 'var(--sys-text)' }}>{job.structure_name ?? job.title}</strong>
                    <span className="sys-mono text-xs" style={{ color: 'var(--sys-muted)' }}>{job.parcel_id ?? '—'}</span>
                    <StatusTag tone="accent">{REASON[job.important_reason ?? ''] ?? 'Important'}</StatusTag>
                    <span className="sys-mono text-xs" style={{ color: 'var(--sys-muted)' }}>cap {job.budget_wei} wei</span>
                </div>
                <p className="m-0 text-sm" style={{ color: 'var(--sys-text-2)' }}>{job.spec}</p>
                <div className="flex flex-wrap gap-3 text-xs">
                    <Link href={`/system/grid/works?q=${encodeURIComponent(job.contract_id)}`} className="underline-offset-2 hover:underline" style={{ color: 'var(--sys-terra-text)' }}>
                        Contract <span className="sys-mono">{job.contract_id.slice(0, 8)}</span>
                    </Link>
                    {job.winner_did && (
                        <Link href={`/system/grid/nous/${encodeURIComponent(job.winner_did)}`} className="underline-offset-2 hover:underline" style={{ color: 'var(--sys-terra-text)' }}>
                            Nous <span className="sys-mono">{job.winner_did}</span>
                        </Link>
                    )}
                </div>
                <label className="text-xs font-medium" style={{ color: 'var(--sys-text-2)' }}>
                    Note (what you checked; needed for a fail)
                    <textarea aria-label="Inspection note" value={note} maxLength={500} rows={2}
                        onChange={(e) => setNotes({ ...notes, [job.contract_id]: e.target.value })}
                        className="mt-1 block w-full rounded-md border px-2.5 py-1.5 text-sm" style={{ borderColor: 'var(--sys-border)', color: 'var(--sys-text)' }} />
                </label>
                <div className="flex gap-2.5">
                    <Button disabled={busy || !canSendVerdict('pass', note)} onClick={() => void store.decide(job, 'pass', note)}>Pass</Button>
                    <Button variant="danger" disabled={busy || !canSendVerdict('fail', note)} onClick={() => void store.decide(job, 'fail', note)}>Fail</Button>
                </div>
            </li>
        );
    }

    return (
        <>
            <PageHeader title="Inspections"
                description="Energy or safety parts, government halls, and jobs above the Polis budget value wait for you. You decide; the Portal signs your verdict with its own key. Pass or fail, the Nous's working time is paid, its debts first; a fail takes it off build jobs." />
            {s.notice && <Notice tone={s.notice.tone === 'bad' ? 'bad' : 'good'}>{s.notice.text}</Notice>}
            {s.load.state === 'loading' && <p className="text-sm" style={{ color: 'var(--sys-muted)' }}>Reading the queue…</p>}
            {s.load.state === 'refused' && <Notice tone="bad">{inspectionRefusalText(s.load.code)}</Notice>}
            {s.load.state === 'ready' && s.load.jobs.length === 0 && <Card><EmptyState title="No important job is waiting for inspection." /></Card>}
            {s.load.state === 'ready' && s.load.jobs.length > 0 && (
                <Card flush><ul className="divide-y" style={{ borderColor: 'var(--sys-border)' }}>{s.load.jobs.map(row)}</ul></Card>
            )}
        </>
    );
}
