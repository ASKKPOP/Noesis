'use client';

/**
 * /system/grid/audit — the Grid's audit chain, newest first, filtered by event type, actor and time
 * (GET /api/v1/grid-manager/audit; the route filters on its indexes and refuses a filter it does
 * not read, so no free-text search is sent). The one action here is the replay export (H5, POST
 * /api/v1/operator/replay/export), itself recorded on the chain.
 */
import { Suspense, useState, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import { Download } from 'lucide-react';
import { Button, Card, Modal, PageHeader, toast, useSystemUser } from '@/components/system';
import { AsOf, Loaded, PartCard } from '@/components/system-grid/parts';
import { AUDIT_COLUMNS, AuditDrawer, auditKey } from '@/components/system-grid/audit';
import { useSystemData } from '@/lib/use-system-data';
import { oversightPath, type AuditItem, type ListResponse } from '@/lib/grid-oversight';
import { canAct } from '@/lib/grid-actions';
import { actionRefusalText, exportReplay } from '@/lib/grid-operator-actions';

interface Filters { type: string; actor: string; from: string; to: string }

/** A datetime-local value (the reader's zone) as epoch ms; empty or unreadable → no bound. */
function toMs(v: string): number | null {
    if (!v) return null;
    const ms = new Date(v).getTime();
    return Number.isFinite(ms) ? ms : null;
}

const field = 'h-9 w-full rounded-md border bg-white px-2.5 text-sm outline-none focus:ring-2 focus:ring-[var(--sys-terra)]';

function FilterForm({ initial, onApply }: { initial: Filters; onApply: (f: Filters) => void }) {
    const [f, setF] = useState(initial);
    const set = (k: keyof Filters) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
    function submit(e: FormEvent) { e.preventDefault(); onApply({ ...f, type: f.type.trim(), actor: f.actor.trim() }); }
    const label = 'mb-1 block text-xs font-semibold';
    return (
        <form onSubmit={submit} className="mb-4 grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-5" aria-label="Filter the audit log">
            <label><span className={label} style={{ color: 'var(--sys-text-2)' }}>Event type</span>
                <input value={f.type} onChange={set('type')} placeholder="e.g. operator.paused" className={field} style={{ borderColor: 'var(--sys-border)' }} maxLength={63} /></label>
            <label><span className={label} style={{ color: 'var(--sys-text-2)' }}>Actor</span>
                <input value={f.actor} onChange={set('actor')} placeholder="did:noesis:…" className={field} style={{ borderColor: 'var(--sys-border)' }} maxLength={255} /></label>
            <label><span className={label} style={{ color: 'var(--sys-text-2)' }}>From</span>
                <input type="datetime-local" value={f.from} onChange={set('from')} className={field} style={{ borderColor: 'var(--sys-border)' }} /></label>
            <label><span className={label} style={{ color: 'var(--sys-text-2)' }}>To</span>
                <input type="datetime-local" value={f.to} onChange={set('to')} className={field} style={{ borderColor: 'var(--sys-border)' }} /></label>
            <div className="flex gap-2">
                <Button type="submit">Apply</Button>
                <Button variant="secondary" onClick={() => { const none = { type: '', actor: '', from: '', to: '' }; setF(none); onApply(none); }}>Clear</Button>
            </div>
        </form>
    );
}

function ReplayExport() {
    const [start, setStart] = useState('');
    const [end, setEnd] = useState('');
    const [asking, setAsking] = useState(false);
    const [busy, setBusy] = useState(false);
    const s = /^\d+$/.test(start) ? Number(start) : null;
    const e = /^\d+$/.test(end) ? Number(end) : null;
    const ready = s !== null && e !== null && e >= s;

    async function confirm() {
        if (s === null || e === null) return;
        setBusy(true);
        const r = await exportReplay(s, e);
        setBusy(false);
        setAsking(false);
        if (!r.ok) { toast.error(actionRefusalText(r.status, r.error)); return; }
        const url = URL.createObjectURL(r.data.blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = r.data.filename;
        a.click();
        URL.revokeObjectURL(url);
        toast.success(`Exported entries ${s} to ${e}.`);
    }

    const box = 'h-9 w-32 rounded-md border bg-white px-2.5 text-sm outline-none focus:ring-2 focus:ring-[var(--sys-terra)]';
    return (
        <Card title="Export a replay">
            <p className="mb-3 max-w-[64ch] text-sm" style={{ color: 'var(--sys-text-2)' }}>
                Download a slice of the audit chain, from one entry number to another, with the Grid&apos;s state at both ends, as a
                tarball anyone can replay. The export is recorded on the chain under your name.
            </p>
            <div className="flex flex-wrap items-end gap-3">
                <label className="text-xs font-semibold" style={{ color: 'var(--sys-text-2)' }}>From entry
                    <input inputMode="numeric" value={start} onChange={(ev) => setStart(ev.target.value.trim())} className={`${box} mt-1 block`} style={{ borderColor: 'var(--sys-border)' }} /></label>
                <label className="text-xs font-semibold" style={{ color: 'var(--sys-text-2)' }}>To entry
                    <input inputMode="numeric" value={end} onChange={(ev) => setEnd(ev.target.value.trim())} className={`${box} mt-1 block`} style={{ borderColor: 'var(--sys-border)' }} /></label>
                <Button variant="secondary" disabled={!ready} onClick={() => setAsking(true)}><Download size={14} aria-hidden="true" />Export</Button>
            </div>
            <Modal open={asking} onClose={() => setAsking(false)} title="Export this replay?"
                footer={<>
                    <Button variant="secondary" onClick={() => setAsking(false)}>Cancel</Button>
                    <Button disabled={busy} onClick={() => void confirm()}>Export</Button>
                </>}>
                Audit entries {start} to {end} and the Grid&apos;s state at both ends will download to this computer. The export is recorded on the
                audit chain under your name.
            </Modal>
        </Card>
    );
}

function AuditLog() {
    const params = useSearchParams();
    const me = useSystemUser();
    const [filters, setFilters] = useState<Filters>(() => ({ type: params?.get('type') ?? '', actor: params?.get('actor') ?? '', from: '', to: '' }));
    const [offset, setOffset] = useState(0);
    const [open, setOpen] = useState<AuditItem | null>(null);
    const path = oversightPath('audit', { offset, type: filters.type, actor: filters.actor, from_ms: toMs(filters.from), to_ms: toMs(filters.to) });
    const { data, mutate } = useSystemData<ListResponse<AuditItem>>(path);
    const filtered = Boolean(filters.type || filters.actor || filters.from || filters.to);

    return (
        <>
            <FilterForm initial={filters} onApply={(f) => { setFilters(f); setOffset(0); }} />
            <div className="space-y-6">
                <Loaded result={data} retry={() => void mutate()}>
                    {(d) => (
                        <>
                            <PartCard title="Events" part={d} q="" filtered={filtered} noun="events" rowKey={auditKey}
                                columns={AUDIT_COLUMNS} onRowClick={setOpen} paging={{ offset, onChange: setOffset }} />
                            <AsOf ms={d.as_of_ms} />
                        </>
                    )}
                </Loaded>
                {canAct(me, 'replay_export') ? <ReplayExport /> : null}
            </div>
            <AuditDrawer event={open} onClose={() => setOpen(null)} />
        </>
    );
}

export default function GridAuditPage() {
    return (
        <>
            <PageHeader title="Audit log" description="Everything recorded on the Grid's audit chain, newest first. Open an event to read all of it." />
            <Suspense fallback={<p className="text-sm" style={{ color: 'var(--sys-muted)' }}>Reading the Grid…</p>}>
                <AuditLog />
            </Suspense>
        </>
    );
}
