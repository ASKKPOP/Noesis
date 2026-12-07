'use client';

/** How the Grid pages show audit events: a table row each, and the full event in a side drawer. */
import { SideDrawer, type DataColumn } from '@/components/system';
import { formatDateTime } from '@/lib/system-format';
import type { AuditItem } from '@/lib/grid-oversight';

export const auditKey = (e: AuditItem) => `${e.id ?? 'x'}:${e.created_at_ms}:${e.event_type}`;

export const AUDIT_COLUMNS: DataColumn<AuditItem>[] = [
    { key: 'id', header: '#', align: 'right', width: '5rem', render: (e) => (e.id === null ? '—' : e.id.toLocaleString()), sortValue: (e) => e.id },
    { key: 'time', header: 'When', render: (e) => formatDateTime(e.created_at_ms), sortValue: (e) => e.created_at_ms },
    { key: 'type', header: 'Event', mono: true, render: (e) => e.event_type, sortValue: (e) => e.event_type },
    { key: 'actor', header: 'Actor', mono: true, render: (e) => e.actor_did },
    { key: 'target', header: 'Target', mono: true, render: (e) => e.target_did ?? '—' },
];

export function AuditDrawer({ event, onClose }: { event: AuditItem | null; onClose: () => void }) {
    return (
        <SideDrawer open={event !== null} onClose={onClose} title={event ? event.event_type : 'Event'} width={560}>
            {event ? (
                <div className="space-y-4 px-5 py-4 text-sm">
                    <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-2" style={{ color: 'var(--sys-text)' }}>
                        <dt style={{ color: 'var(--sys-muted)' }}>Entry</dt><dd>{event.id ?? '—'}</dd>
                        <dt style={{ color: 'var(--sys-muted)' }}>When</dt><dd>{formatDateTime(event.created_at_ms)}</dd>
                        <dt style={{ color: 'var(--sys-muted)' }}>Tick</dt><dd>{event.tick ?? '—'}</dd>
                        <dt style={{ color: 'var(--sys-muted)' }}>Actor</dt><dd className="sys-mono break-all text-xs">{event.actor_did}</dd>
                        <dt style={{ color: 'var(--sys-muted)' }}>Target</dt><dd className="sys-mono break-all text-xs">{event.target_did ?? '—'}</dd>
                    </dl>
                    <div>
                        <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--sys-muted)' }}>Payload</h3>
                        <pre className="sys-mono overflow-x-auto whitespace-pre-wrap break-all rounded-md border bg-zinc-50 p-3 text-xs" style={{ borderColor: 'var(--sys-border)' }}
                            data-testid="audit-payload">{JSON.stringify(event.payload, null, 2)}</pre>
                    </div>
                </div>
            ) : null}
        </SideDrawer>
    );
}
