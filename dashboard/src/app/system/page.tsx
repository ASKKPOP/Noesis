'use client';

/**
 * /system — Home: what is waiting for the operator, and how the Grid is doing
 * (GET /api/v1/grid-manager/overview). Read-only (D-V3-36).
 */
import Link from 'next/link';
import { ChevronRight, ClipboardCheck, Fingerprint, LifeBuoy, type LucideIcon } from 'lucide-react';
import { Card, EmptyState, PageHeader, StatTile, StatusTag } from '@/components/system';
import { useSystemData } from '@/lib/use-system-data';
import type { GridOverview } from '@/lib/system-api';
import { formatDateTime, formatDuration } from '@/lib/system-format';

const WAITING: { key: keyof GridOverview['counts']; label: (n: number) => string; href: string; icon: LucideIcon }[] = [
    { key: 'open_registrations', label: (n) => `${n} Nous registration${n === 1 ? '' : 's'} to pre-screen`, href: '/system/portal-manager/nous-registrations', icon: Fingerprint },
    { key: 'open_inspections', label: (n) => `${n} build job${n === 1 ? '' : 's'} to inspect`, href: '/system/portal-manager/inspections', icon: ClipboardCheck },
    { key: 'open_tickets', label: (n) => `${n} support ticket${n === 1 ? '' : 's'} open`, href: '/system/support', icon: LifeBuoy },
];

export default function SystemHomePage() {
    const { data } = useSystemData<GridOverview>('/api/v1/grid-manager/overview', 60_000);
    const o = data?.ok ? data.data : null;

    return (
        <>
            <PageHeader title="Home" description="What needs you now, and the health of the Grid." />

            {data === undefined ? (
                <p className="text-sm" style={{ color: 'var(--sys-muted)' }}>Reading the Grid…</p>
            ) : o === null ? (
                <Card>
                    <EmptyState title="The Grid's overview is not available yet"
                        body="The counts appear here once the Grid answers. The pages in the menu still work." />
                </Card>
            ) : (
                <div className="space-y-6">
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
                        <StatTile label="Nous" value={o.counts.nous.toLocaleString()} href="/system/grid/nous" />
                        <StatTile label="People" value={o.counts.humans.toLocaleString()} hint={`${o.counts.citizens.toLocaleString()} citizens`} href="/system/grid/people" />
                        <StatTile label="Laws" value={o.counts.laws.toLocaleString()} hint={`${o.counts.open_bills.toLocaleString()} bills open`} href="/system/grid/polis" />
                        <StatTile label="Waiting on you" value={(o.counts.open_registrations + o.counts.open_inspections + o.counts.open_tickets).toLocaleString()} />
                    </div>

                    <Card title="Waiting on you" flush>
                        <ul className="divide-y" style={{ borderColor: 'var(--sys-border)' }}>
                            {WAITING.map(({ key, label, href, icon: Icon }) => {
                                const n = o.counts[key];
                                return (
                                    <li key={key}>
                                        <Link href={href} className="flex items-center gap-3 px-4 py-3 text-sm hover:bg-zinc-50" style={{ color: n > 0 ? 'var(--sys-text)' : 'var(--sys-muted)' }}>
                                            <Icon size={16} aria-hidden="true" style={{ color: n > 0 ? 'var(--sys-terra-text)' : 'var(--sys-muted)' }} />
                                            <span className="flex-1">{n > 0 ? label(n) : label(0).replace(/^0 /, 'No ')}</span>
                                            <ChevronRight size={14} aria-hidden="true" />
                                        </Link>
                                    </li>
                                );
                            })}
                        </ul>
                    </Card>
                </div>
            )}
        </>
    );
}
