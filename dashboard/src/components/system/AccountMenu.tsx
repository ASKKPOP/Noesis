'use client';

/** The avatar menu: who is signed in, Profile, Settings, Notification settings, Sign out. */
import { useState, type FocusEvent, type KeyboardEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Bell, LogOut, Settings, User, type LucideIcon } from 'lucide-react';
import type { Whoami } from '@/lib/system-api';

/** "ana.lee@x" → "AL", "root@x" → "RO", no email → "OP". */
export function initialsOf(email: string | null | undefined): string {
    const local = (email ?? '').split('@')[0].replace(/[^A-Za-z0-9._-]/g, '');
    const parts = local.split(/[._-]+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    if (local.length > 0) return local.slice(0, 2).toUpperCase();
    return 'OP';
}

function Item({ icon: Icon, label, onClick, danger }: { icon: LucideIcon; label: string; onClick: () => void; danger?: boolean }) {
    return (
        <button type="button" role="menuitem" onClick={onClick}
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-zinc-50"
            style={{ color: danger ? 'var(--sys-danger)' : '#27272A' }}>
            <Icon size={14} aria-hidden="true" /><span>{label}</span>
        </button>
    );
}

export function AccountMenu({ me, onSignOut }: { me: Whoami | null; onSignOut: () => void }) {
    const [open, setOpen] = useState(false);
    const router = useRouter();

    // Closes on Esc, and when focus leaves the menu (a click anywhere else moves it).
    const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => { if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); } };
    const onBlur = (e: FocusEvent<HTMLDivElement>) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false); };

    const go = (href: string) => () => { setOpen(false); router.push(href); };

    return (
        <div className="relative" onKeyDown={onKeyDown} onBlur={onBlur}>
            <button type="button" onClick={() => setOpen((v) => !v)} aria-label="Account menu" aria-haspopup="menu" aria-expanded={open}
                className="flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold text-white"
                style={{ background: 'var(--sys-terra)' }}>
                {initialsOf(me?.email)}
            </button>
            {open ? (
                <div role="menu" aria-label="Account" onMouseDown={(e) => e.preventDefault()} className="absolute right-0 z-50 mt-2 w-56 overflow-hidden rounded-md border bg-white shadow-lg" style={{ borderColor: 'var(--sys-border)' }}>
                    <div className="border-b px-3 py-2" style={{ borderColor: 'var(--sys-border)' }}>
                        <div className="truncate text-sm font-medium" style={{ color: 'var(--sys-text)' }}>{me?.email ?? 'System user'}</div>
                        <div className="text-[11px]" style={{ color: 'var(--sys-muted)' }}>
                            {me ? `H${me.tier}${me.super_user ? ' · super user' : ''}` : ''}
                        </div>
                    </div>
                    <Item icon={User} label="Profile" onClick={go('/system/settings/profile')} />
                    <Item icon={Settings} label="Settings" onClick={go('/system/settings')} />
                    <Item icon={Bell} label="Notification settings" onClick={go('/system/settings/notifications')} />
                    <div className="border-t" style={{ borderColor: 'var(--sys-border)' }}>
                        <Item icon={LogOut} label="Sign out" onClick={() => { setOpen(false); onSignOut(); }} danger />
                    </div>
                </div>
            ) : null}
        </div>
    );
}
