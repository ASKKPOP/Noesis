'use client';

/**
 * The left menu (lib/system-nav.ts): 200px, a 64px icon rail when collapsed, a 256px drawer below
 * md. Count badges come from the Grid's overview counts and stay hidden when it cannot be read.
 */
import Link from 'next/link';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { SYSTEM_NAV, activeHref, systemNavHrefs, type SystemBadge } from '@/lib/system-nav';
import { SYSTEM_ICONS } from './system-icons';

export interface SidebarProps {
    pathname: string;
    /** Icon rail only (desktop). */
    collapsed: boolean;
    counts?: Partial<Record<SystemBadge, number | null>>;
    onToggle?: () => void;
    /** Called when an entry is followed (the mobile drawer closes). */
    onNavigate?: () => void;
}

const SIDE = { borderColor: 'var(--sys-sidebar-hover)' };

export function Sidebar({ pathname, collapsed, counts, onToggle, onNavigate }: SidebarProps) {
    const lit = activeHref(pathname, systemNavHrefs());
    const row = collapsed ? 'justify-center px-0' : 'justify-start px-4';

    return (
        <>
            <div className={`flex items-center gap-2 border-b py-4 ${row}`} style={SIDE}>
                <div className="h-7 w-7 shrink-0 rounded-md" style={{ background: 'var(--sys-terra)' }} />
                {collapsed ? null : (
                    <div>
                        <div className="text-sm font-bold leading-tight text-white">Noēsis</div>
                        <div className="text-xs" style={{ color: 'var(--sys-sidebar-section)' }}>System</div>
                    </div>
                )}
            </div>

            <nav aria-label="Administration" className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden py-3">
                {SYSTEM_NAV.map(({ section, items }, i) => (
                    <div key={section}>
                        {collapsed ? (
                            i > 0 ? <div aria-hidden="true" className="mx-3 my-2 border-t" style={SIDE} /> : null
                        ) : (
                            <div className="px-4 pb-1 pt-4 text-xs font-semibold tracking-widest" style={{ color: 'var(--sys-sidebar-section)' }}>{section}</div>
                        )}
                        {items.map(({ label, href, icon, badge }) => {
                            const active = href === lit;
                            const Icon = SYSTEM_ICONS[icon];
                            const count = badge ? counts?.[badge] ?? 0 : 0;
                            return (
                                <Link key={href} href={href} aria-current={active ? 'page' : undefined} title={collapsed ? label : undefined}
                                    onClick={onNavigate}
                                    className={`relative flex items-center gap-2 py-2 text-sm transition-colors ${row} ${active ? '' : 'hover:bg-[#2A2826]'}`}
                                    style={active ? { background: 'var(--sys-terra)', color: '#FFFFFF' } : { color: 'var(--sys-sidebar-text)' }}>
                                    <Icon size={15} className="shrink-0" aria-hidden="true" />
                                    <span className={collapsed ? 'sr-only' : 'flex-1'}>{label}</span>
                                    {count > 0 ? (
                                        <span data-testid={`badge-${badge}`} aria-label={`${count} waiting`}
                                            className={`min-w-[18px] rounded-full px-1.5 py-0.5 text-center text-[10px] font-semibold leading-none ${collapsed ? 'absolute right-2 top-0.5' : ''}`}
                                            style={active ? { background: 'rgba(255,255,255,0.25)', color: '#FFFFFF' } : { background: 'var(--sys-terra)', color: '#FFFFFF' }}>
                                            {count > 99 ? '99+' : count}
                                        </span>
                                    ) : null}
                                </Link>
                            );
                        })}
                    </div>
                ))}
            </nav>

            {onToggle ? (
                <div className={`shrink-0 border-t py-3 ${collapsed ? 'px-2' : 'px-3'}`} style={SIDE}>
                    <button type="button" onClick={onToggle} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!collapsed}
                        title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                        className={`flex w-full items-center gap-2 rounded py-1 text-xs transition-colors hover:bg-[#2A2826] ${collapsed ? 'justify-center' : 'px-1'}`}
                        style={{ color: 'var(--sys-sidebar-section)' }}>
                        {collapsed ? <PanelLeftOpen size={14} aria-hidden="true" /> : <PanelLeftClose size={14} aria-hidden="true" />}
                        {collapsed ? null : <span>Collapse</span>}
                    </button>
                </div>
            ) : null}
        </>
    );
}
