'use client';

/**
 * PortalSidebar — the rail (redesign 2026-12-09, D-SITE-04).
 *
 * Six destinations from lib/portal-nav.ts: Home · My Nous · Grids · Wallet · Community · Inbox.
 * Desktop: beside the page, icons only under 1200 px. Mobile: the "More" sheet (the bottom tab
 * bar carries the main items), with Help, Nous for Mac and the account links. Signed out on a
 * public page there is no rail on desktop (class rail-guest); the sheet shows the public links.
 * No placeholders and no phase tags: a page that is not ready is not in the menu.
 */

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useHumanAuthStore } from '@/lib/stores/human-auth-store';
import { ACCOUNT_MENU, DESTINATIONS, FOOTER_LINKS, PUBLIC_TOP_LINKS, activeDestination, type NavLink } from '@/lib/portal-nav';

function RailLink({ href, label, icon, active }: { href: string; label: string; icon?: string; active: boolean }) {
    return (
        <Link
            href={href}
            aria-current={active ? 'page' : undefined}
            title={label}
            className="rail-link"
            style={{
                display: 'flex', alignItems: 'center', gap: 12, padding: '9px 12px', borderRadius: 10,
                fontSize: 14, fontWeight: active ? 600 : 500, textDecoration: 'none', minHeight: 40,
                color: active ? 'var(--terracotta)' : 'var(--muted)',
                background: active ? 'color-mix(in srgb, var(--terracotta) 12%, transparent)' : 'transparent',
                boxShadow: active ? 'inset 2px 0 0 var(--terracotta)' : 'none',
            }}
        >
            {icon && <span aria-hidden style={{ width: 20, textAlign: 'center', fontSize: 16 }}>{icon}</span>}
            <span className="rail-label">{label}</span>
        </Link>
    );
}

function SmallLinks({ links, pathname }: { links: NavLink[]; pathname: string }) {
    return (
        <>
            {links.map((l) => (
                <RailLink key={l.href} href={l.href} label={l.label} active={pathname === l.href} />
            ))}
        </>
    );
}

export function PortalSidebar({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
    const pathname = usePathname() ?? '/portal';
    const { currentUser } = useHumanAuthStore();
    const active = activeDestination(pathname);

    return (
        <>
            {isOpen && (
                <div
                    onClick={onClose}
                    style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 49 }}
                    aria-hidden="true"
                />
            )}
            <aside
                aria-label="Portal"
                className={`portal-sidebar${isOpen ? ' sidebar-open' : ''}${currentUser ? '' : ' rail-guest'}`}
                style={{
                    width: 232, flexShrink: 0, display: 'flex', flexDirection: 'column',
                    background: 'var(--navy)', borderRight: '1px solid var(--rule)', overflow: 'hidden',
                }}
            >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 12px 6px' }}>
                    <span className="rail-extra" style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--muted)' }}>
                        {currentUser ? 'Portal' : 'Noēsis'}
                    </span>
                    <button
                        onClick={onClose}
                        className="md:hidden"
                        aria-label="Close navigation"
                        style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--muted)', fontSize: 20, lineHeight: 1, padding: 4, minHeight: 32, minWidth: 32 }}
                    >
                        ×
                    </button>
                </div>

                <nav style={{ flex: 1, overflowY: 'auto', padding: '4px 10px', display: 'flex', flexDirection: 'column', gap: 2 }}>
                    {currentUser ? (
                        DESTINATIONS.map((d) => (
                            <RailLink key={d.key} href={d.href} label={d.label} icon={d.icon} active={active?.key === d.key} />
                        ))
                    ) : (
                        <>
                            <RailLink href="/portal/auth" label="Sign in" active={pathname === '/portal/auth'} />
                            <SmallLinks links={PUBLIC_TOP_LINKS} pathname={pathname} />
                        </>
                    )}

                    {currentUser && (
                        <div className="rail-extra" style={{ marginTop: 18, paddingTop: 12, borderTop: '1px solid var(--rule)', display: 'flex', flexDirection: 'column', gap: 2 }}>
                            <span style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--muted)', padding: '0 12px 4px' }}>Quick</span>
                            <RailLink href="/portal/download" label="⬇ Nous for Mac" active={pathname === '/portal/download'} />
                            <RailLink href="/portal/help" label="? Help" active={pathname.startsWith('/portal/help')} />
                            <div className="flex md:hidden" style={{ flexDirection: 'column', gap: 2 }}>
                                <SmallLinks links={ACCOUNT_MENU} pathname={pathname} />
                            </div>
                        </div>
                    )}
                </nav>

                <div className="rail-extra flex md:hidden" style={{ borderTop: '1px solid var(--rule)', padding: '10px 10px 14px', flexWrap: 'wrap', gap: '4px 12px' }}>
                    {FOOTER_LINKS.filter((l) => l.href !== '/portal/help' && l.href !== '/portal/download').map((l) => (
                        <Link key={l.href} href={l.href} style={{ fontSize: 12, color: 'var(--muted)', textDecoration: 'none' }}>{l.label}</Link>
                    ))}
                </div>
            </aside>
        </>
    );
}
