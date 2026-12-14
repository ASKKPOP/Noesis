'use client';

/**
 * /system — Home: what is waiting for the operator, and how the Grid is doing
 * (GET /api/v1/grid-manager/overview). Read-only (D-V3-36).
 */
import { useSyncExternalStore } from 'react';
import Link from 'next/link';
import { ChevronRight, ClipboardCheck, Fingerprint, LifeBuoy, type LucideIcon } from 'lucide-react';
import { Card, PageHeader, StatTile, StatusTag } from '@/components/system';
import { useSystemData } from '@/lib/use-system-data';
import type { GenesisDuty, GridOverview } from '@/lib/system-api';
import { formatDateTime, formatDuration } from '@/lib/system-format';

const WAITING: { key: keyof GridOverview['counts']; label: string; href: string; icon: LucideIcon }[] = [
    { key: 'open_registrations', label: 'Nous registrations', href: '/system/portal-manager/nous-registrations', icon: Fingerprint },
    { key: 'open_inspections', label: 'Important inspections', href: '/system/portal-manager/inspections', icon: ClipboardCheck },
    { key: 'open_tickets', label: 'Support inbox', href: '/system/support', icon: LifeBuoy },
];

const ROLES = { Sophia: 'Health assessment', Hermes: 'Coordination', Themis: 'Independent review' };
const PRIORITY = {
    registrations: 'Registrations', inspections: 'Inspections', support: 'Support',
    clock: 'Grid clock', idle: 'Idle', hold: 'Undecided',
};
const CHECK_TTL_MS = 180_000;

// The clock only needs to tick when a cached check expires, even if the Grid stops answering.
function useNextExpiry(reports: GenesisDuty[], asOf: number, started: number) {
    const deadlines = reports.flatMap(r => r?.checked_at_ms != null && Number.isSafeInteger(r.checked_at_ms) && r.checked_at_ms <= asOf
        ? [r.checked_at_ms + CHECK_TTL_MS] : []);
    // Both absolute timestamps are from the Grid. Use only elapsed time from the browser.
    const gridTime = () => {
        const elapsed = Date.now() - started;
        return elapsed < 0 ? Infinity : asOf + elapsed;
    };
    const next = () => {
        const now = gridTime();
        return Math.min(...deadlines.filter(t => t > now));
    };
    return useSyncExternalStore(notify => {
        const deadline = next();
        if (!Number.isFinite(deadline)) return () => {};
        const timer = setInterval(notify, Math.max(1, deadline - gridTime()));
        return () => clearInterval(timer);
    }, next, () => Infinity);
}

function GenesisTriage({ reports, asOf, started }: { reports: GenesisDuty[]; asOf: number; started: number }) {
    const next = useNextExpiry(reports, asOf, started);
    const rows = Object.entries(ROLES).map(([name, role]) => {
        const matches = reports.filter(r => r?.name === name);
        const report = matches.length === 1 ? matches[0] : undefined;
        const checked = report?.checked_at_ms;
        const focus = report?.focus;
        if (checked === null && focus === null && report?.active === false) {
            return { name, role, status: 'No check received' };
        }
        if (typeof report?.active !== 'boolean' || checked == null || !Number.isSafeInteger(checked) || checked < 0
            || checked > asOf || typeof focus !== 'string' || !Object.hasOwn(PRIORITY, focus)) {
            return { name, role, status: 'Unknown' };
        }
        const status = checked + CHECK_TTL_MS < next ? 'Stale'
            : focus === 'hold' ? 'On hold' : report.active ? 'Active' : 'Inactive';
        return { name, role, status, checked, priority: PRIORITY[focus] };
    });
    const active = rows.filter(r => r.status === 'Active').length;
    const summary = active ? `${active} of 3 active`
        : rows.some(r => r.status === 'Unknown') ? 'Status unavailable' : 'No active agents';

    return (
        <Card title="Genesis triage" actions={<StatusTag tone={active ? 'good' : 'neutral'}>{summary}</StatusTag>} flush>
            <ul className="divide-y text-sm" style={{ borderColor: 'var(--sys-border)' }}>
                {rows.map(({ name, role, status, checked, priority }) => (
                    <li key={name} className="px-4 py-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <span><strong>{name}</strong> · {role}</span>
                            <StatusTag tone={status === 'Active' ? 'good' : 'neutral'}>{status}</StatusTag>
                        </div>
                        {checked != null && <p className="mt-1 text-xs" style={{ color: 'var(--sys-text-2)' }}>
                            Last check {formatDateTime(checked)} · Priority {priority}
                        </p>}
                    </li>
                ))}
            </ul>
        </Card>
    );
}

export default function SystemHomePage() {
    const { data } = useSystemData<GridOverview>('/api/v1/grid-manager/overview', 60_000);
    const o = data?.ok ? data.data : null;
    const counts = o?.counts;
    const started = data?.ok ? data.overviewStartedMs : undefined;
    const reports = Array.isArray(o?.genesis_duty) && o.genesis_duty.length <= 3 && Number.isSafeInteger(o.as_of_ms)
        ? o.genesis_duty : null;
    const ready = o?.grid && counts && typeof o.grid.name === 'string' && typeof o.grid.paused === 'boolean'
        && [o.grid.tick, o.grid.epoch, o.grid.uptime_s].every(Number.isFinite)
        && Object.values(counts).every(n => n == null || Number.isSafeInteger(n));
    const queues = WAITING.map(item => {
        const count = counts?.[item.key];
        return { ...item, count: count != null && Number.isSafeInteger(count) && count >= 0 ? count : null };
    });
    const total = queues.reduce<number | null>((sum, { count }) => sum == null || count == null ? null : sum + count, 0);

    return (
        <>
            <PageHeader title="Home" description="Manage queues directly at any time. Critical actions still require an authorized human." />
            <div className="space-y-6">
                <div className={reports ? 'grid items-start gap-4 lg:grid-cols-2' : ''}>
                    <Card title="Waiting on you" flush>
                        <ul className="divide-y" style={{ borderColor: 'var(--sys-border)' }}>
                            {queues.map(({ key, label, href, icon: Icon, count }) => (
                                <li key={key}>
                                    <Link href={href} className="flex items-center gap-3 px-4 py-3 text-sm hover:bg-zinc-50" style={{ color: 'var(--sys-text)' }}>
                                        <Icon size={16} aria-hidden="true" style={{ color: 'var(--sys-terra-text)' }} />
                                        <span className="flex-1">{label}</span>
                                        <span style={{ color: 'var(--sys-text-2)' }}>{count == null ? 'Count unavailable' : `${count.toLocaleString()} open`}</span>
                                        <ChevronRight size={14} aria-hidden="true" />
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    </Card>
                    {o && reports && <GenesisTriage reports={reports} asOf={o.as_of_ms} started={started ?? Infinity} />}
                </div>
                {!ready ? (
                    <p className="text-sm" style={{ color: 'var(--sys-muted)' }}>{data === undefined ? 'Reading the Grid…' : 'Grid overview unavailable.'}</p>
                ) : (
                    <>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" data-testid="grid-health" style={{ color: 'var(--sys-text-2)' }}>
                            <span className="font-semibold capitalize" style={{ color: 'var(--sys-text)' }}>{o.grid.name}</span>
                            <StatusTag tone={o.grid.paused ? 'warn' : 'good'}>{o.grid.paused ? 'Clock paused' : 'Running'}</StatusTag>
                            <span>up {formatDuration(o.grid.uptime_s)}</span>
                            <span>·</span>
                            <span>tick {o.grid.tick.toLocaleString()} · epoch {o.grid.epoch.toLocaleString()}</span>
                            <span>·</span>
                            <span>as of {formatDateTime(o.as_of_ms)}</span>
                        </div>
                        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                            <StatTile label="Nous" value={counts.nous ?? '—'} href="/system/grid/nous" />
                            <StatTile label="People" value={counts.humans ?? '—'} hint={counts.citizens == null ? null : `${counts.citizens.toLocaleString()} citizens`} href="/system/grid/people" />
                            <StatTile label="Laws" value={counts.laws ?? '—'} hint={counts.open_bills == null ? null : `${counts.open_bills.toLocaleString()} bills open`} href="/system/grid/polis" />
                            <StatTile label="Waiting on you" value={total ?? '—'} />
                        </div>
                    </>
                )}
            </div>
        </>
    );
}
