'use client';

import { usePathname } from 'next/navigation';
import { SYSTEM_NAV, activeHref, appHrefs } from '@/lib/system-nav';

const GRID_ORIGIN = process.env.NEXT_PUBLIC_GRID_ORIGIN ?? 'http://localhost:8080';

function Dot({ color }: { color: string }) {
    return (
        <span
            style={{
                display: 'inline-block',
                width: 6,
                height: 6,
                borderRadius: '50%',
                background: color,
                flexShrink: 0,
            }}
        />
    );
}

function NavSection({ title }: { title: string }) {
    return (
        <div
            style={{
                fontFamily: 'var(--mono)',
                fontSize: 9,
                letterSpacing: '0.16em',
                textTransform: 'uppercase',
                color: '#5a554e',
                padding: '16px 16px 6px',
            }}
        >
            {title}
        </div>
    );
}

/**
 * One entry of the site menu (src/lib/system-nav.ts, shared with the dashboard). Always a plain
 * link: hrefs carry the full path (/console/…, /system/…) and Next's Link would add the basePath again.
 */
function NavItem({ href, label, active }: { href: string; label: string; active: boolean }) {
    return (
        <a href={href} className={`steward-nav-link${active ? ' active' : ''}`} aria-current={active ? 'page' : undefined}>
            <Dot color={active ? '#b8542f' : '#3a3630'} />
            {label}
        </a>
    );
}

/** The whole administration site's menu; this app lights only its own (steward) entries. */
function SiteNav() {
    // usePathname() leaves out the basePath (/console), so put it back before matching.
    const lit = activeHref(`/console${usePathname() ?? ''}`, appHrefs('steward'));
    return (
        <nav aria-label="Administration">
            {SYSTEM_NAV.map(({ section, items }) => (
                <div key={section}>
                    <NavSection title={section} />
                    {items.map(({ label, href }) => <NavItem key={href} href={href} label={label} active={href === lit} />)}
                </div>
            ))}
        </nav>
    );
}

interface StewardShellProps {
    title: string;
    breadcrumb: string;
    children: React.ReactNode;
}

export default function StewardShell({ title, breadcrumb, children }: StewardShellProps) {
    return (
        <div style={{ display: 'flex', minHeight: '100vh' }}>
            {/* Sidebar */}
            <aside className="steward-sidebar">
                {/* Logo */}
                <div style={{ padding: '24px 16px 20px' }}>
                    <div
                        style={{
                            fontFamily: 'var(--serif)',
                            fontSize: 22,
                            fontWeight: 400,
                            color: '#e8e4dc',
                            letterSpacing: '0.02em',
                            lineHeight: 1,
                        }}
                    >
                        Noēsis
                    </div>
                    <div
                        style={{
                            fontFamily: 'var(--mono)',
                            fontSize: 9,
                            letterSpacing: '0.18em',
                            textTransform: 'uppercase',
                            color: '#5a554e',
                            marginTop: 4,
                        }}
                    >
                        System
                    </div>
                </div>

                <div style={{ height: 1, background: 'rgba(255,255,255,0.06)', margin: '0 16px' }} />

                <SiteNav />

                {/* Spacer */}
                <div style={{ flex: 1 }} />

                {/* Version footer */}
                <div
                    style={{
                        padding: '16px',
                        fontFamily: 'var(--mono)',
                        fontSize: 9,
                        color: '#3a3630',
                        letterSpacing: '0.1em',
                    }}
                >
                    v2.5 · Genesis Grid
                </div>
            </aside>

            {/* Main area */}
            <div style={{ marginLeft: 240, flex: 1, display: 'flex', flexDirection: 'column' }}>
                {/* Top header */}
                <header
                    style={{
                        height: 52,
                        background: 'var(--parchment)',
                        borderBottom: '1px solid var(--rule)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '0 32px',
                        position: 'sticky',
                        top: 0,
                        zIndex: 50,
                    }}
                >
                    <span
                        style={{
                            fontFamily: 'var(--mono)',
                            fontSize: 11,
                            letterSpacing: '0.14em',
                            color: 'var(--muted)',
                            textTransform: 'uppercase',
                        }}
                    >
                        {breadcrumb}
                    </span>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        <span
                            style={{
                                fontFamily: 'var(--mono)',
                                fontSize: 11,
                                color: 'var(--muted)',
                                background: 'var(--vellum)',
                                border: '1px solid var(--rule)',
                                borderRadius: 4,
                                padding: '3px 8px',
                            }}
                        >
                            {GRID_ORIGIN}
                        </span>
                        <span className="badge badge-online">
                            <Dot color="#2d7a2d" />
                            Grid Online
                        </span>
                    </div>
                </header>

                {/* Scrollable content */}
                <main style={{ flex: 1, padding: '32px 32px 48px', overflowY: 'auto' }}>
                    <div
                        style={{
                            fontFamily: 'var(--mono)',
                            fontSize: 10,
                            letterSpacing: '0.14em',
                            textTransform: 'uppercase',
                            color: 'var(--muted)',
                            marginBottom: 6,
                        }}
                    >
                        {breadcrumb}
                    </div>
                    <h1
                        style={{
                            fontFamily: 'var(--serif)',
                            fontSize: 34,
                            fontWeight: 400,
                            color: 'var(--ink)',
                            marginBottom: 28,
                            lineHeight: 1.1,
                        }}
                    >
                        {title}
                    </h1>
                    {children}
                </main>

                {/* Footer */}
                <footer
                    style={{
                        borderTop: '1px solid var(--rule)',
                        padding: '12px 32px',
                        fontFamily: 'var(--mono)',
                        fontSize: 10,
                        color: 'var(--muted)',
                        letterSpacing: '0.08em',
                    }}
                >
                    Noēsis · System · Genesis Grid
                </footer>
            </div>
        </div>
    );
}
