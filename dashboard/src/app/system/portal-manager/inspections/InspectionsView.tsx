'use client';

/**
 * The Inspections view for /system/portal-manager/inspections — the Portal administrator inspects IMPORTANT build jobs
 * (D-MONEY-12: energy or safety parts, government halls, a budget above a Polis-law value).
 * The administrator decides; the Portal signs the verdict with its own server-held key. Pass or
 * fail, the Nous's working time is paid (its debts first); a fail fires it from build jobs.
 */
import { useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { inspectionsStore, type InspectionsState } from '@/lib/stores/inspections-store';
import { inspectionRefusalText, type ImportantJob } from '@/lib/api/inspections';

const mono = 'var(--mono-portal)';
const sans = 'var(--sans-portal)';
const REASON: Record<string, string> = {
    energy_safety: 'Energy or safety part',
    government_hall: 'Government hall',
    budget: 'Budget above the Polis law value',
};
const button: React.CSSProperties = { fontFamily: sans, fontSize: 13, fontWeight: 600, borderRadius: 6, padding: '6px 14px', cursor: 'pointer', minHeight: 32 };
const LOADING: InspectionsState = { load: { state: 'loading' }, busy: null, notice: null };

/** The view; the route's page renders it with the app's store (tests pass their own). */
export default function InspectionsView({ store = inspectionsStore }: { store?: typeof inspectionsStore }) {
    const s = useSyncExternalStore(store.subscribe, store.getSnapshot, () => LOADING);
    const [notes, setNotes] = useState<Record<string, string>>({});

    function row(job: ImportantJob) {
        const note = notes[job.contract_id] ?? '';
        const busy = s.busy === job.contract_id;
        return (
            <div key={job.contract_id} data-testid={`inspect-${job.contract_id}`} style={{ padding: '14px 20px', borderBottom: '1px solid var(--rule)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'baseline' }}>
                    <strong style={{ fontFamily: sans, fontSize: 15, color: 'var(--ink)' }}>{job.structure_name ?? job.title}</strong>
                    <span style={{ fontFamily: mono, fontSize: 12, color: 'var(--muted)' }}>{job.parcel_id ?? '—'}</span>
                    <span style={{ fontFamily: sans, fontSize: 12, color: 'var(--bronze)' }}>{REASON[job.important_reason ?? ''] ?? 'Important'}</span>
                    <span style={{ fontFamily: mono, fontSize: 12, color: 'var(--muted)' }}>cap {job.budget_wei} wei</span>
                </div>
                <p style={{ fontFamily: sans, fontSize: 13, color: 'var(--muted)', margin: 0 }}>{job.spec}</p>
                <label style={{ fontFamily: sans, fontSize: 12, color: 'var(--muted)' }}>
                    Note (what you checked)
                    <textarea aria-label="Inspection note" value={note} maxLength={500} rows={2}
                        onChange={(e) => setNotes({ ...notes, [job.contract_id]: e.target.value })}
                        style={{ display: 'block', width: '100%', marginTop: 4, fontFamily: sans, fontSize: 13 }} />
                </label>
                <div style={{ display: 'flex', gap: 10 }}>
                    <button type="button" disabled={busy || note.trim() === ''} onClick={() => void store.decide(job, 'pass', note)}
                        style={{ ...button, border: '1px solid var(--bronze)', background: 'var(--bronze)', color: '#fff' }}>Pass</button>
                    <button type="button" disabled={busy || note.trim() === ''} onClick={() => void store.decide(job, 'fail', note)}
                        style={{ ...button, border: '1px solid var(--terracotta)', background: 'transparent', color: 'var(--terracotta)' }}>Fail</button>
                </div>
            </div>
        );
    }

    return (
        <div style={{ padding: '36px 40px', maxWidth: 860 }}>
            <div style={{ fontFamily: mono, fontSize: 9, fontWeight: 600, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--muted)', marginBottom: 8 }}>Portal Manager · Inspector</div>
            <h1 style={{ fontFamily: 'var(--serif)', fontSize: 32, fontWeight: 600, color: 'var(--ink)', margin: '0 0 6px' }}>Important build jobs</h1>
            <p style={{ fontFamily: sans, fontSize: 13, color: 'var(--muted)', margin: '0 0 28px', maxWidth: '64ch', lineHeight: 1.55 }}>
                Energy or safety parts, government halls, and jobs above the Polis budget value wait for you. You decide; the Portal
                signs your verdict with its own key. Pass or fail, the Nous&apos;s working time is paid, its debts first; a fail
                fires it from build jobs. <Link href="/system/portal-manager" style={{ color: 'var(--bronze)' }}>Back to Portal Manager</Link>
            </p>
            {s.notice && (
                <p role={s.notice.tone === 'bad' ? 'alert' : 'status'} style={{ fontFamily: sans, fontSize: 13, margin: '0 0 20px', padding: '10px 14px', borderRadius: 6, border: '1px solid var(--rule)', color: 'var(--ink)' }}>{s.notice.text}</p>
            )}
            {s.load.state === 'loading' && <p style={{ fontFamily: sans, fontSize: 13, color: 'var(--muted)' }}>Reading the queue…</p>}
            {s.load.state === 'refused' && <p role="alert" style={{ fontFamily: sans, fontSize: 14, color: 'var(--terracotta)' }}>{inspectionRefusalText(s.load.code)}</p>}
            {s.load.state === 'ready' && s.load.jobs.length === 0 && <p style={{ fontFamily: sans, fontSize: 13, color: 'var(--muted)' }}>No important job is waiting for inspection.</p>}
            {s.load.state === 'ready' && s.load.jobs.length > 0 && (
                <div style={{ background: 'var(--parchment)', border: '1px solid var(--rule)', borderRadius: 6 }}>{s.load.jobs.map(row)}</div>
            )}
        </div>
    );
}
