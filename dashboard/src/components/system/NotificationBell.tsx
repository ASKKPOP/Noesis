'use client';

/** The bell: unread count, a 420px drawer of the latest notifications, mark one or all read. Polls every 30 s. */
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Bell } from 'lucide-react';
import { HeaderIconButton } from './HeaderIconButton';
import { SideDrawer } from './SideDrawer';
import {
    markAllNotificationsRead, markNotificationRead, notificationKindLabel, useNotifications,
    type OperatorNotification,
} from '@/lib/system-notifications';
import { formatDateTime } from '@/lib/system-format';

export function NotificationBell() {
    const [open, setOpen] = useState(false);
    const router = useRouter();
    const { data, mutate } = useNotifications(20);
    const list = data?.ok ? data.data : null;
    const unread = list?.unread_count ?? 0;

    async function openRow(n: OperatorNotification) {
        if (!n.read) { await markNotificationRead(n.id); void mutate(); }
        if (!n.link) return;
        setOpen(false);
        if (/^https?:\/\//.test(n.link)) window.open(n.link, '_blank', 'noopener');
        else router.push(n.link);
    }

    async function markAll() {
        await markAllNotificationsRead();
        void mutate();
    }

    return (
        <>
            <HeaderIconButton icon={Bell} label="Notifications" active={open} badge={unread} onClick={() => setOpen((v) => !v)} />
            <SideDrawer open={open} onClose={() => setOpen(false)} title="Notifications" width={420}
                footer={
                    <div className="flex items-center justify-between gap-3 text-xs" style={{ color: 'var(--sys-muted)' }}>
                        <span>{unread} unread · refreshes every 30 s</span>
                        <span className="flex items-center gap-3">
                            <Link href="/system/notifications" onClick={() => setOpen(false)} className="font-medium hover:underline" style={{ color: 'var(--sys-terra-text)' }}>All notifications</Link>
                            <button type="button" onClick={() => void markAll()} disabled={unread === 0}
                                className="font-medium hover:underline disabled:opacity-50" style={{ color: 'var(--sys-terra-text)' }}>
                                Mark all read
                            </button>
                        </span>
                    </div>
                }>
                {data === undefined ? (
                    <p className="px-5 py-10 text-center text-sm" style={{ color: 'var(--sys-muted)' }}>Loading…</p>
                ) : list === null ? (
                    <p className="px-5 py-10 text-center text-sm" style={{ color: 'var(--sys-muted)' }}>Notifications are not available right now.</p>
                ) : list.items.length === 0 ? (
                    <p className="px-5 py-10 text-center text-sm" style={{ color: 'var(--sys-muted)' }}>All caught up.</p>
                ) : (
                    <ul className="divide-y" style={{ borderColor: 'var(--sys-border)' }}>
                        {list.items.map((n) => (
                            <li key={n.id}>
                                <button type="button" onClick={() => void openRow(n)} data-unread={n.read ? undefined : 'true'}
                                    className="flex w-full items-start gap-3 px-5 py-3 text-left hover:bg-zinc-50"
                                    style={{ background: n.read ? 'transparent' : 'var(--sys-unread)' }}>
                                    <span aria-hidden="true" className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                                        style={{ background: n.read ? 'var(--sys-border)' : 'var(--sys-terra)' }} />
                                    <span className="min-w-0 flex-1">
                                        <span className="block text-[11px] uppercase tracking-wider" style={{ color: 'var(--sys-muted)' }}>{notificationKindLabel(n.kind)}</span>
                                        <span className="block truncate text-sm font-medium" style={{ color: 'var(--sys-text)' }}>{n.title}</span>
                                        {n.body ? <span className="mt-0.5 line-clamp-2 block text-xs" style={{ color: 'var(--sys-text-2)' }}>{n.body}</span> : null}
                                        <span className="mt-1 block text-[11px]" style={{ color: 'var(--sys-muted)' }}>{formatDateTime(n.created_at_ms)}</span>
                                    </span>
                                </button>
                            </li>
                        ))}
                    </ul>
                )}
            </SideDrawer>
        </>
    );
}
