'use client';

/**
 * SystemShell — the administration site's frame (system.<domain>, D-SITE-01): a warm dark left
 * menu, a slim top bar and a warm off-white page, after the eKlotho EMR (DESIGN.md: terra cotta
 * #D97757, sidebar #1E1C1A, page #FAF9F5, DM Sans). Below md the menu is a drawer.
 *
 * The pages inside keep their own markup; `.system-theme` (globals.css) gives their tokens
 * (--ink, --muted, --rule, --parchment, --bronze, --terracotta…) the EMR's light values.
 */

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { SYSTEM_NAV, activeHref, appHrefs, systemPageTitle, type SystemIcon } from '@/lib/system-nav';

const GRID = process.env.NEXT_PUBLIC_GRID_ORIGIN ?? 'http://localhost:8080';
const COLLAPSE_KEY = 'noesis.system.sidebar.collapsed';

/** The Collapse choice lives in localStorage; read it as an external store (server render: open). */
const collapseListeners = new Set<() => void>();
const collapseStore = {
    subscribe(fn: () => void) { collapseListeners.add(fn); return () => { collapseListeners.delete(fn); }; },
    get: () => window.localStorage.getItem(COLLAPSE_KEY) === '1',
    set(v: boolean) { window.localStorage.setItem(COLLAPSE_KEY, v ? '1' : '0'); collapseListeners.forEach((f) => f()); },
};

const ICON_PATHS: Record<SystemIcon | 'menu' | 'close' | 'out' | 'fold' | 'unfold', string> = {
    overview: 'M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z',
    registrations: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM16 11l2 2 4-4',
    inspections: 'M9 11l3 3 8-8M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11',
    keys: 'M21 2l-2 2M15.5 7.5l3 3L22 7l-3-3M15.5 7.5L19 4M11.39 11.61a5.5 5.5 0 1 1-7.78 7.78 5.5 5.5 0 0 1 7.78-7.78zM11.39 11.61 15.5 7.5',
    users: 'M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
    console: 'M4 17l6-6-6-6M12 19h8',
    menu: 'M3 6h18M3 12h18M3 18h18',
    close: 'M18 6 6 18M6 6l12 12',
    out: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
    fold: 'M3 3h18v18H3zM9 3v18M16 15l-3-3 3-3',
    unfold: 'M3 3h18v18H3zM9 3v18M14 9l3 3-3 3',
};

function Icon({ name, size = 15 }: { name: keyof typeof ICON_PATHS; size?: number }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
            <path d={ICON_PATHS[name]} />
        </svg>
    );
}

function Menu({ wide, onToggle, onNavigate, collapsed }: { wide: boolean; onToggle?: () => void; onNavigate?: () => void; collapsed: boolean }) {
    const pathname = usePathname() ?? '';
    const lit = activeHref(pathname, appHrefs('dashboard'));
    const narrow = !wide && collapsed;
    const row = narrow ? 'justify-center px-0' : 'justify-start px-4';

    async function signOut() {
        try { await fetch(`${GRID}/api/v1/portal/auth/logout`, { method: 'POST', credentials: 'include' }); } catch { /* go to sign-in anyway */ }
        window.location.href = '/portal/auth?next=/system/portal-manager';
    }

    return (
        <>
            <div className={`flex items-center gap-2 border-b py-4 ${row}`} style={{ borderColor: 'var(--sys-sidebar-hover)' }}>
                <div className="h-7 w-7 shrink-0 rounded-md" style={{ background: 'var(--sys-terra)' }} />
                {narrow ? null : (
                    <div>
                        <div className="text-sm font-bold leading-tight text-white">Noēsis</div>
                        <div className="text-xs" style={{ color: 'var(--sys-sidebar-section)' }}>System</div>
                    </div>
                )}
            </div>

            <nav aria-label="Administration" className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden py-3">
                {SYSTEM_NAV.map(({ section, items }, i) => (
                    <div key={section}>
                        {narrow ? (
                            i > 0 ? <div aria-hidden="true" className="mx-3 my-2 border-t" style={{ borderColor: 'var(--sys-sidebar-hover)' }} /> : null
                        ) : (
                            <div className="px-4 pb-1 pt-4 text-xs font-semibold tracking-widest" style={{ color: 'var(--sys-sidebar-section)' }}>
                                {section}
                            </div>
                        )}
                        {items.map(({ label, href, icon, app }) => {
                            const active = href === lit;
                            const cls = `flex items-center gap-2 py-2 text-sm transition-colors ${row} ${active ? '' : 'hover:bg-[#2A2826]'}`;
                            const style = active ? { background: 'var(--sys-terra)', color: '#FFFFFF' } : { color: 'var(--sys-sidebar-text)' };
                            const inner = (
                                <>
                                    <Icon name={icon} />
                                    <span className={narrow ? 'sr-only' : 'flex-1'}>{label}</span>
                                </>
                            );
                            return app === 'steward' ? (
                                <a key={href} href={href} title={narrow ? label : undefined} className={cls} style={style} onClick={onNavigate}>{inner}</a>
                            ) : (
                                <Link key={href} href={href} aria-current={active ? 'page' : undefined}
                                    title={narrow ? label : undefined} className={cls} style={style} onClick={onNavigate}>{inner}</Link>
                            );
                        })}
                    </div>
                ))}
            </nav>

            <div className={`shrink-0 space-y-1 border-t py-3 ${narrow ? 'px-2' : 'px-3'}`} style={{ borderColor: 'var(--sys-sidebar-hover)' }}>
                <button type="button" onClick={signOut} title={narrow ? 'Sign out' : undefined}
                    className={`flex w-full items-center gap-2 rounded py-1 text-xs transition-colors hover:bg-[#2A2826] ${narrow ? 'justify-center' : 'px-1'}`}
                    style={{ color: 'var(--sys-sidebar-section)' }}>
                    <Icon name="out" size={14} />
                    {narrow ? <span className="sr-only">Sign out</span> : <span>Sign out</span>}
                </button>
                {onToggle ? (
                    <button type="button" onClick={onToggle}
                        aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!collapsed}
                        title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                        className={`flex w-full items-center gap-2 rounded py-1 text-xs transition-colors hover:bg-[#2A2826] ${collapsed ? 'justify-center' : 'px-1'}`}
                        style={{ color: 'var(--sys-sidebar-section)' }}>
                        <Icon name={collapsed ? 'unfold' : 'fold'} size={14} />
                        {collapsed ? null : <span>Collapse</span>}
                    </button>
                ) : null}
            </div>
        </>
    );
}

export function SystemShell({ children }: { children: ReactNode }) {
    const pathname = usePathname() ?? '';
    const [open, setOpen] = useState(false);
    const collapsed = useSyncExternalStore(collapseStore.subscribe, collapseStore.get, () => false);
    const toggle = () => collapseStore.set(!collapsed);
    const close = () => setOpen(false);

    return (
        <div className="system-theme flex" style={{ minHeight: '100vh' }} data-testid="system-shell">
            <aside data-collapsed={collapsed ? 'true' : 'false'}
                className={`hidden shrink-0 flex-col md:flex ${collapsed ? 'w-16' : 'w-[216px]'}`}
                style={{ background: 'var(--sys-sidebar-bg)', height: '100vh', position: 'sticky', top: 0 }}>
                <Menu wide={false} collapsed={collapsed} onToggle={toggle} />
            </aside>

            {open ? (
                <div className="fixed inset-0 z-40 md:hidden" role="presentation" onClick={close}
                    onKeyDown={(e) => { if (e.key === 'Escape') close(); }}>
                    <div className="absolute inset-0" style={{ background: 'rgba(0,0,0,0.5)' }} />
                    <div role="dialog" aria-modal="true" aria-label="Navigation"
                        className="absolute inset-y-0 left-0 flex w-64 max-w-[85vw] flex-col shadow-xl"
                        style={{ background: 'var(--sys-sidebar-bg)' }} onClick={(e) => e.stopPropagation()}>
                        <button type="button" autoFocus aria-label="Close navigation" onClick={close}
                            className="absolute right-2 top-3 rounded p-1" style={{ color: 'var(--sys-sidebar-text)' }}>
                            <Icon name="close" size={18} />
                        </button>
                        <Menu wide collapsed={false} onNavigate={close} />
                    </div>
                </div>
            ) : null}

            <div className="flex min-w-0 flex-1 flex-col">
                <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b px-4 md:px-6"
                    style={{ background: '#FFFFFF', borderColor: 'var(--rule)' }}>
                    <button type="button" className="rounded p-1 md:hidden" aria-label="Open navigation"
                        onClick={() => setOpen(true)} style={{ color: 'var(--ink)' }}>
                        <Icon name="menu" size={20} />
                    </button>
                    <div className="text-sm" style={{ color: 'var(--muted)' }}>System</div>
                    <div className="text-sm" style={{ color: 'var(--muted)' }}>/</div>
                    <h2 className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>{systemPageTitle(pathname)}</h2>
                </header>
                <main className="flex-1" style={{ background: 'var(--sys-page-bg)' }}>{children}</main>
            </div>
        </div>
    );
}
