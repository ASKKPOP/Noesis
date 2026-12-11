'use client';

/**
 * /system/grid/nous/[did] — one Nous: its record and its last 50 audit events (GET
 * /api/v1/grid-manager/nous/:did), and the one operator action on it, the memory query (H2, POST
 * /api/v1/operator/nous/:did/memory/query; the Grid records that an operator looked, never what
 * they saw). No governance action is here (D-V3-36).
 */
import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, SearchX } from 'lucide-react';
import { Button, Card, EmptyState, Notice, PageHeader, StatusTag, useSystemUser } from '@/components/system';
import { AsOf, Loaded, PartCard } from '@/components/system-grid/parts';
import { AUDIT_COLUMNS, AuditDrawer, auditKey } from '@/components/system-grid/audit';
import { NOUS_TONE } from '@/components/system-grid/nous';
import { NousBrainKeyPanel } from '@/components/system-grid/NousBrainKeyPanel';
import { useSystemData } from '@/lib/use-system-data';
import { formatWei, type AuditItem, type NousDetail } from '@/lib/grid-oversight';
import { canAct } from '@/lib/grid-actions';
import { actionRefusalText, queryMemory, type MemoryEntry } from '@/lib/grid-operator-actions';

function decodeSegment(raw: string | string[] | undefined): string {
    const s = Array.isArray(raw) ? raw[0] ?? '' : raw ?? '';
    try { return decodeURIComponent(s); } catch { return s; }
}

function MemoryQuery({ did }: { did: string }) {
    const [query, setQuery] = useState('');
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<{ entries: MemoryEntry[] } | { error: string } | null>(null);

    async function submit(e: FormEvent) {
        e.preventDefault();
        setBusy(true);
        const r = await queryMemory(did, query.trim(), 20);
        setBusy(false);
        setResult(r.ok ? { entries: r.data.entries } : { error: actionRefusalText(r.status, r.error) });
    }

    return (
        <Card title="Look into its memory">
            <p className="mb-3 max-w-[64ch] text-sm" style={{ color: 'var(--sys-text-2)' }}>
                Ask the Nous&apos;s Brain what it remembers about something. You see short summaries only. The Grid records
                that you looked, under your name, but not what you asked or saw.
            </p>
            <form onSubmit={(e) => void submit(e)} className="flex flex-wrap items-center gap-2">
                <label className="min-w-0 flex-1">
                    <span className="sr-only">Memory search</span>
                    <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="What to look for" aria-label="Memory search" maxLength={500}
                        className="h-9 w-full rounded-md border bg-white px-2.5 text-sm outline-none focus:ring-2 focus:ring-[var(--sys-terra)]"
                        style={{ borderColor: 'var(--sys-border)' }} />
                </label>
                <Button type="submit" disabled={busy || query.trim() === ''}>Look</Button>
            </form>
            {result && 'error' in result ? <div className="mt-4"><Notice tone="bad">{result.error}</Notice></div> : null}
            {result && 'entries' in result ? (
                result.entries.length === 0
                    ? <EmptyState icon={SearchX} title="Nothing in its memory matches" />
                    : (
                        <ul className="mt-4 divide-y rounded-md border text-sm" style={{ borderColor: 'var(--sys-border)' }} data-testid="memory-entries">
                            {result.entries.map((m, i) => (
                                <li key={`${m.timestamp}-${i}`} className="px-3 py-2">
                                    <div className="flex gap-2 text-xs" style={{ color: 'var(--sys-muted)' }}><span>{m.timestamp}</span><span>· {m.kind}</span></div>
                                    <div style={{ color: 'var(--sys-text)' }}>{m.summary}</div>
                                </li>
                            ))}
                        </ul>
                    )
            ) : null}
        </Card>
    );
}

export default function GridNousDetailPage() {
    const did = decodeSegment(useParams<{ did: string }>()?.did);
    const me = useSystemUser();
    const { data, mutate } = useSystemData<NousDetail>(did ? `/api/v1/grid-manager/nous/${encodeURIComponent(did)}` : null);
    const [open, setOpen] = useState<AuditItem | null>(null);
    const back = (
        <Link href="/system/grid/nous" className="inline-flex items-center gap-1 text-sm font-semibold" style={{ color: 'var(--sys-terra-text)' }}>
            <ArrowLeft size={14} aria-hidden="true" />All Nous
        </Link>
    );

    if (data && !data.ok && data.status === 404) {
        return (
            <>
                <PageHeader title="Nous not found" actions={back} />
                <Card><EmptyState icon={SearchX} title="No Nous on this Grid has this ID" body={<span className="sys-mono break-all text-xs">{did}</span>} /></Card>
            </>
        );
    }

    return (
        <>
            <PageHeader title={data?.ok ? data.data.nous.name : 'Nous'} description={<span className="sys-mono break-all text-xs">{did}</span>} actions={back} />
            <Loaded result={data} retry={() => void mutate()}>
                {({ nous, audit, as_of_ms }) => (
                    <div className="space-y-6">
                        <Card title="Record" actions={<StatusTag tone={NOUS_TONE[nous.status]}>{nous.status}</StatusTag>}>
                            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2" style={{ color: 'var(--sys-text)' }}>
                                {([
                                    ['Region', nous.region],
                                    ['Life stage', nous.lifecycle_phase],
                                    ['Reputation', nous.reputation.toFixed(2)],
                                    ['Balance', formatWei(nous.balance_wei)],
                                    ['Joined at tick', nous.spawned_at_tick.toLocaleString()],
                                    ['Last active at tick', nous.last_active_tick.toLocaleString()],
                                    ['Deleted at tick', nous.deleted_at_tick === null ? '—' : nous.deleted_at_tick.toLocaleString()],
                                    ['Owner', nous.human_owner ?? '—'],
                                    ['Quarantined', nous.quarantined ? 'Yes' : 'No'],
                                    ['Hidden', nous.hidden ? 'Yes' : 'No'],
                                ] as const).map(([k, v]) => (
                                    <div key={k} className="flex gap-3"><dt className="w-36 shrink-0" style={{ color: 'var(--sys-muted)' }}>{k}</dt><dd className="min-w-0 break-all">{v}</dd></div>
                                ))}
                            </dl>
                        </Card>
                        {nous.status !== 'deleted' ? <NousBrainKeyPanel fixedDid={nous.did} canManage={me?.tier === 5} /> : null}
                        {canAct(me, 'memory_query') && nous.status !== 'deleted' ? <MemoryQuery did={nous.did} /> : null}
                        <PartCard title="Recent activity" part={audit} q="" noun="events" rowKey={auditKey} columns={AUDIT_COLUMNS} onRowClick={setOpen} />
                        <p className="text-xs" style={{ color: 'var(--sys-muted)' }}>
                            The last 50 events this Nous took part in. <Link href={`/system/grid/audit?actor=${encodeURIComponent(nous.did)}`} className="underline">See all in the audit log</Link>.
                        </p>
                        <AsOf ms={as_of_ms} />
                        <AuditDrawer event={open} onClose={() => setOpen(null)} />
                    </div>
                )}
            </Loaded>
        </>
    );
}
