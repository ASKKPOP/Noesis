'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { PortalSidebar } from './PortalSidebar';
import { PortalHeader } from './PortalHeader';
import { useHumanAuthStore } from '@/lib/stores/human-auth-store';
import { useEmbeddedPortal } from '@/lib/portal-embedded';
import { usePortalMode } from '@/lib/portal-mode';
import { DESTINATIONS, FOOTER_LINKS, activeDestination, activeTab, tabsFor } from '@/lib/portal-nav';

/** Second level: tabs inside the page for the current destination (never a second sidebar). */
function SectionTabs({ pathname }: { pathname: string }) {
    const tabs = tabsFor(pathname);
    if (tabs.length === 0) return null;
    const current = activeTab(pathname, tabs);
    return (
        <nav aria-label="Section" style={{ display: 'flex', gap: 4, overflowX: 'auto', padding: '0 24px', borderBottom: '1px solid var(--rule)', background: 'var(--vellum)' }}>
            {tabs.map((t) => {
                const on = current?.href === t.href;
                return (
                    <Link
                        key={t.href}
                        href={t.href}
                        aria-current={on ? 'page' : undefined}
                        className="portal-tab"
                        style={{
                            padding: '12px 12px 10px', fontSize: 14, whiteSpace: 'nowrap', textDecoration: 'none',
                            fontWeight: on ? 600 : 500, color: on ? 'var(--ink)' : 'var(--muted)',
                            borderBottom: `2px solid ${on ? 'var(--terracotta)' : 'transparent'}`,
                        }}
                    >
                        {t.label}
                    </Link>
                );
            })}
        </nav>
    );
}

function PortalFooter() {
    return (
        <footer style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 18px', padding: '22px 24px 28px', borderTop: '1px solid var(--rule)', marginTop: 40, fontSize: 13 }}>
            {FOOTER_LINKS.map((l) => (
                <a key={l.href} href={l.href} style={{ color: 'var(--muted)', textDecoration: 'none' }}>{l.label}</a>
            ))}
            <span style={{ marginLeft: 'auto', color: 'var(--muted)' }}>Noēsis · Genesis</span>
        </footer>
    );
}

/** Mobile: bottom tab bar with Home · Grids · Wallet · Inbox; the rest is in "More". */
function MobileTabs({ pathname, onMore }: { pathname: string; onMore: () => void }) {
    const active = activeDestination(pathname);
    const cell: React.CSSProperties = { flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, padding: '8px 0', fontSize: 11, textDecoration: 'none', background: 'transparent', border: 'none' };
    return (
        <nav aria-label="Main" className="portal-mobile-tabs" style={{ position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 40, background: 'var(--navy)', borderTop: '1px solid var(--rule)' }}>
            {DESTINATIONS.filter((d) => d.mobileTab).map((d) => {
                const on = active?.key === d.key;
                return (
                    <Link key={d.key} href={d.href} aria-current={on ? 'page' : undefined} style={{ ...cell, color: on ? 'var(--terracotta)' : 'var(--muted)' }}>
                        <span aria-hidden style={{ fontSize: 17 }}>{d.icon}</span>{d.label}
                    </Link>
                );
            })}
            <button type="button" onClick={onMore} style={{ ...cell, color: 'var(--muted)', cursor: 'pointer', fontFamily: 'var(--sans-portal)' }}>
                <span aria-hidden style={{ fontSize: 17 }}>⋯</span>More
            </button>
        </nav>
    );
}

/** Full portal shell — top bar, rail, section tabs, content, footer (redesign 2026-12-09).
 *  On /portal/auth the shell is bypassed so the auth page renders full-screen.
 *  Inside the Nous Mac app (D-EMBED-01) only the content is drawn: the app has its own left menu. */
export function PortalShell({ children }: { children: ReactNode }) {
    const pathname = usePathname() ?? '/portal';
    const router = useRouter();
    const { currentUser } = useHumanAuthStore();
    const [menuOpenAtPath, setMenuOpenAtPath] = useState<string | null>(null);
    // Close the rail sheet automatically whenever the route changes (Pitfall 6 — derived during render)
    const menuOpen = menuOpenAtPath === pathname;
    const embedded = useEmbeddedPortal();
    const [mode] = usePortalMode();

    // Auth and onboard pages are full-screen — no rail or top bar.
    if (pathname === '/portal/auth' || pathname === '/portal/onboard') {
        return <>{children}</>;
    }

    // Redirect first-time users to onboarding before any portal page.
    // Only fires when: user is authenticated AND not onboarded AND not already on the onboard page.
    if (currentUser !== null && currentUser.onboarded === false && pathname !== '/portal/onboard') {
        // Use router.replace (not push) — onboarding is required, not voluntary
        router.replace('/portal/onboard');
        return null; // render nothing while redirect is in flight
    }

    // Embedded in the Nous app: the page's content alone, no rail, top bar or footer.
    if (embedded) {
        return (
            <div className="portal-theme portal-embedded h-screen overflow-y-auto" style={{ background: 'var(--vellum)' }}>
                {children}
            </div>
        );
    }

    return (
        <div className="portal-theme flex h-screen flex-col overflow-hidden" data-portal-mode={mode} style={{ background: 'var(--vellum)' }}>
            <PortalHeader onMenuOpen={() => setMenuOpenAtPath(pathname)} />
            <div className="flex flex-1 overflow-hidden" style={{ minHeight: 0 }}>
                <PortalSidebar isOpen={menuOpen} onClose={() => setMenuOpenAtPath(null)} />
                <main className="portal-main flex-1 overflow-y-auto" style={{ background: 'var(--vellum)', minWidth: 0 }}>
                    <SectionTabs pathname={pathname} />
                    {children}
                    <PortalFooter />
                </main>
            </div>
            {currentUser && <MobileTabs pathname={pathname} onMore={() => setMenuOpenAtPath(pathname)} />}
        </div>
    );
}
