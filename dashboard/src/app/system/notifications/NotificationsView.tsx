'use client';

/**
 * Notifications (/system/notifications): the latest 200 for this system user, all or unread only.
 * Opening one marks it read and goes to its page; "Mark all read" clears the bell. Muted kinds
 * (Settings → Preferences) are left out by the Grid. Every change refreshes the bell too.
 */
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSWRConfig } from 'swr';
import { Button, Card, EmptyState, PageHeader, StatusTag, toast } from '@/components/system';
import { useSystemData } from '@/lib/use-system-data';
import { formatDateTime } from '@/lib/system-format';
import {
    markAllNotificationsRead, markNotificationRead, notificationKindLabel, NOTIFICATIONS_POLL_MS,
    type NotificationsResponse, type OperatorNotification,
} from '@/lib/system-notifications';

export const NOTIFICATIONS_PAGE_LIMIT = 200;
type Filter = 'all' | 'unread';

export default function NotificationsView() {
    const [filter, setFilter] = useState<Filter>('all');
    const router = useRouter();
    const { mutate: mutateAll } = useSWRConfig();
    const path = `/api/v1/operator/notifications?limit=${NOTIFICATIONS_PAGE_LIMIT}${filter === 'unread' ? '&unread=1' : ''}`;
    const { data } = useSystemData<NotificationsResponse>(path, NOTIFICATIONS_POLL_MS);
    const list = data?.ok ? data.data : null;

    const refreshAll = () => mutateAll((key) => typeof key === 'string' && key.startsWith('/api/v1/operator/notifications'));

    async function markRead(n: OperatorNotification) {
        const r = await markNotificationRead(n.id);
        if (!r.ok) toast.error('Could not mark it read. Try again.');
        await refreshAll();
    }

    async function open(n: OperatorNotification) {
        if (!n.read) await markRead(n);
        if (!n.link) return;
        if (/^https?:\/\//.test(n.link)) window.open(n.link, '_blank', 'noopener');
        else router.push(n.link);
    }

    async function markAll() {
        const r = await markAllNotificationsRead();
        if (r.ok) toast.success(r.data.marked === 1 ? '1 notification marked read' : `${r.data.marked} notifications marked read`);
        else toast.error('Could not mark them read. Try again.');
        await refreshAll();
    }

    const filterButton = (f: Filter, label: string) => (
        <button type="button" onClick={() => setFilter(f)} aria-pressed={filter === f}
            className="rounded-full border px-3 py-1 text-xs font-semibold"
            style={filter === f
                ? { background: 'var(--sys-terra-tint)', borderColor: 'var(--sys-terra)', color: 'var(--sys-terra-text)' }
                : { background: '#FFFFFF', borderColor: 'var(--sys-border)', color: 'var(--sys-text-2)' }}>
            {label}
        </button>
    );

    return (
        <>
            <PageHeader title="Notifications"
                description={<>What the Grid told the system users, newest first. Choose which kinds you see in <Link href="/system/settings/preferences" className="underline">Settings</Link>.</>}
                actions={<Button variant="secondary" size="sm" disabled={!list || list.unread_count === 0} onClick={() => void markAll()}>Mark all read</Button>} />
            <div className="mb-4 flex flex-wrap items-center gap-2" role="group" aria-label="Show">
                {filterButton('all', 'All')}
                {filterButton('unread', list ? `Unread (${list.unread_count})` : 'Unread')}
            </div>
            <Card flush>
                {data === undefined ? (
                    <p className="px-4 py-10 text-center text-sm" style={{ color: 'var(--sys-muted)' }}>Loading…</p>
                ) : list === null ? (
                    <EmptyState title="Notifications are not available right now" body="The Grid did not answer. Try again in a moment." />
                ) : list.items.length === 0 ? (
                    <EmptyState title={filter === 'unread' ? 'Nothing unread' : 'No notifications yet'} body="New registrations, inspections, support tickets and Grid starts show here." />
                ) : (
                    <ul className="divide-y" style={{ borderColor: 'var(--sys-border)' }} aria-label="Notifications">
                        {list.items.map((n) => (
                            <li key={n.id} data-unread={n.read ? undefined : 'true'} className="flex items-start gap-3 px-4 py-3"
                                style={{ background: n.read ? 'transparent' : 'var(--sys-unread)' }}>
                                <span aria-hidden="true" className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: n.read ? 'var(--sys-border)' : 'var(--sys-terra)' }} />
                                <button type="button" onClick={() => void open(n)} className="min-w-0 flex-1 text-left">
                                    <span className="flex flex-wrap items-center gap-2 text-[11px] uppercase tracking-wider" style={{ color: 'var(--sys-muted)' }}>
                                        {notificationKindLabel(n.kind)}
                                        {n.read ? null : <StatusTag tone="accent">Unread</StatusTag>}
                                    </span>
                                    <span className="mt-0.5 block text-sm font-medium" style={{ color: 'var(--sys-text)' }}>{n.title}</span>
                                    {n.body ? <span className="mt-0.5 block text-sm" style={{ color: 'var(--sys-text-2)', overflowWrap: 'anywhere' }}>{n.body}</span> : null}
                                    <span className="mt-1 block text-[11px]" style={{ color: 'var(--sys-muted)' }}>
                                        {formatDateTime(n.created_at_ms)}{n.link ? ' · opens its page' : ''}
                                    </span>
                                </button>
                                {n.read ? null : (
                                    <Button variant="ghost" size="sm" onClick={() => void markRead(n)} aria-label={`Mark read: ${n.title}`}>Mark read</Button>
                                )}
                            </li>
                        ))}
                    </ul>
                )}
            </Card>
            {list && list.items.length >= NOTIFICATIONS_PAGE_LIMIT ? (
                <p className="mt-3 text-sm" style={{ color: 'var(--sys-muted)' }}>Showing the latest {NOTIFICATIONS_PAGE_LIMIT}.</p>
            ) : null}
        </>
    );
}
