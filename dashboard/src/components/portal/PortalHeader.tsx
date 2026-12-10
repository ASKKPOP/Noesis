'use client';

/**
 * PortalHeader — the top bar (redesign 2026-12-09, D-SITE-04).
 *
 * Signed in: wordmark · ⌘K search · Help · Inbox · account menu (Profile, Settings, light/dark,
 * Sign out). Signed out: wordmark · Nous for Mac · Wiki · Help · Sign in · Join.
 */

import { useState } from 'react';
import Link from 'next/link';
import { useDisconnect } from 'wagmi';
import { useHumanAuthStore } from '@/lib/stores/human-auth-store';
import { ACCOUNT_MENU, PUBLIC_TOP_LINKS } from '@/lib/portal-nav';
import { usePortalMode } from '@/lib/portal-mode';
import { PortalSearch } from './PortalSearch';
import { setPortalSearchOpen, usePortalSearchOpen } from '@/lib/stores/portal-search-store';

const iconButton: React.CSSProperties = {
    display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 36, minWidth: 36,
    background: 'transparent', border: '1px solid var(--rule)', borderRadius: 10, cursor: 'pointer',
    color: 'var(--muted)', textDecoration: 'none', fontSize: 15,
};

function Wordmark({ href }: { href: string }) {
    // Canonical Noēsis wordmark — identical across every page (matches noesiis.com).
    return (
        <Link href={href} aria-label="Noēsis home" style={{ textDecoration: 'none' }}>
            <span style={{
                fontFamily: '"DM Sans", "Inter Tight", sans-serif', fontSize: 19, fontWeight: 900,
                letterSpacing: '0.16em', lineHeight: 1, color: 'rgba(4,12,20,0.85)',
                WebkitTextStroke: '1.2px #4fd2f2',
                textShadow: '0 0 8px rgba(63,209,255,0.8), 0 0 22px rgba(27,180,230,0.5)',
            }}>
                NOĒSIS
            </span>
        </Link>
    );
}

function AccountMenu() {
    const { currentUser, clearUser } = useHumanAuthStore();
    const { disconnect } = useDisconnect();
    const [open, setOpen] = useState(false);
    const [mode, setMode] = usePortalMode();

    if (!currentUser) return null;
    const initial = (currentUser.email ?? currentUser.did.split(':').pop() ?? '?').slice(0, 1).toUpperCase();

    async function signOut() {
        const gridBase = process.env.NEXT_PUBLIC_GRID_ORIGIN ?? 'http://localhost:8080';
        clearUser();
        disconnect();
        await fetch(`${gridBase}/api/v1/portal/auth/logout`, { method: 'POST', credentials: 'include' });
        window.location.href = '/portal/auth';
    }

    const item: React.CSSProperties = {
        display: 'block', width: '100%', textAlign: 'left', padding: '9px 14px', fontSize: 14, color: 'var(--ink)',
        textDecoration: 'none', background: 'transparent', border: 'none', cursor: 'pointer', fontFamily: 'var(--sans-portal)',
    };

    return (
        <div style={{ position: 'relative' }}>
            <button
                type="button"
                aria-label="Account menu"
                aria-expanded={open}
                onClick={() => setOpen((o) => !o)}
                style={{ ...iconButton, borderRadius: '50%', background: 'var(--terracotta)', color: 'var(--on-accent)', border: 'none', fontWeight: 700 }}
            >
                {initial}
            </button>
            {open && <div aria-hidden onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 69 }} />}
            {open && (
                <div role="menu" style={{ position: 'absolute', right: 0, top: 44, width: 240, background: 'var(--parchment)', border: '1px solid var(--rule)', borderRadius: 12, boxShadow: '0 18px 40px rgba(0,0,0,0.35)', padding: '6px 0', zIndex: 70 }}>
                    <div style={{ padding: '8px 14px 10px', borderBottom: '1px solid var(--rule)', fontSize: 12, color: 'var(--muted)', overflowWrap: 'anywhere' }} title={currentUser.did}>
                        {currentUser.email && <div style={{ color: 'var(--ink)', fontSize: 14, fontWeight: 600 }}>{currentUser.email}</div>}
                        {currentUser.did}
                    </div>
                    {ACCOUNT_MENU.map((l) => (
                        <Link key={l.href} role="menuitem" href={l.href} onClick={() => setOpen(false)} style={item}>{l.label}</Link>
                    ))}
                    <button role="menuitem" type="button" style={item} onClick={() => setMode(mode === 'dark' ? 'light' : 'dark')}>
                        Theme: {mode === 'dark' ? 'Dark (switch to light)' : 'Light (switch to dark)'}
                    </button>
                    <button role="menuitem" type="button" style={{ ...item, borderTop: '1px solid var(--rule)', color: 'var(--muted)' }} onClick={signOut}>
                        Sign out
                    </button>
                </div>
            )}
        </div>
    );
}

export function PortalHeader({ onMenuOpen }: { onMenuOpen: () => void }) {
    const { currentUser } = useHumanAuthStore();
    const searchOpen = usePortalSearchOpen();
    const setSearchOpen = setPortalSearchOpen;

    return (
        <header style={{
            display: 'flex', alignItems: 'center', gap: 14, height: 56, flexShrink: 0,
            background: 'var(--navy)', borderBottom: '1px solid var(--rule)', padding: '0 18px',
        }}>
            <button
                onClick={onMenuOpen}
                className="flex md:hidden"
                aria-label="Open navigation"
                style={{ background: 'transparent', border: 'none', padding: 8, cursor: 'pointer', minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', marginLeft: -8 }}
            >
                <svg width={18} height={18} viewBox="0 0 18 18" fill="none" aria-hidden>
                    <line x1="2" y1="5" x2="16" y2="5" stroke="var(--ink)" strokeWidth="2" strokeLinecap="round" />
                    <line x1="2" y1="9" x2="16" y2="9" stroke="var(--ink)" strokeWidth="2" strokeLinecap="round" />
                    <line x1="2" y1="13" x2="16" y2="13" stroke="var(--ink)" strokeWidth="2" strokeLinecap="round" />
                </svg>
            </button>

            <Wordmark href={currentUser ? '/portal/dashboard' : '/'} />

            {currentUser ? (
                <button
                    type="button"
                    onClick={() => setSearchOpen(true)}
                    className="portal-hide-mobile"
                    style={{
                        flex: 1, maxWidth: 440, marginLeft: 18, display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                        padding: '8px 12px', borderRadius: 10, border: '1px solid var(--rule)', background: 'var(--parchment-2)',
                        color: 'var(--muted)', fontSize: 13, cursor: 'pointer', fontFamily: 'var(--sans-portal)',
                    }}
                >
                    <span>Search Portal pages…</span>
                    <kbd style={{ fontSize: 11, border: '1px solid var(--rule)', borderRadius: 4, padding: '1px 6px' }}>⌘K</kbd>
                </button>
            ) : (
                <nav className="portal-hide-mobile" style={{ display: 'flex', gap: 18, marginLeft: 18 }}>
                    {PUBLIC_TOP_LINKS.map((l) => (
                        <a key={l.href} href={l.href} style={{ fontSize: 14, color: 'var(--muted)', textDecoration: 'none' }}>{l.label}</a>
                    ))}
                </nav>
            )}

            <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 10 }}>
                {currentUser ? (
                    <>
                        <button type="button" aria-label="Search" onClick={() => setSearchOpen(true)} className="flex md:hidden" style={{ ...iconButton, display: undefined }}>⌕</button>
                        <Link href="/portal/help" aria-label="Help" title="Help" className="portal-hide-mobile" style={iconButton}>?</Link>
                        <Link href="/portal/notifications" aria-label="Inbox" title="Inbox" style={iconButton}>✉</Link>
                        <AccountMenu />
                    </>
                ) : (
                    <>
                        <Link href="/portal/auth" style={{ fontSize: 14, color: 'var(--ink)', textDecoration: 'none', padding: '7px 10px' }}>Sign in</Link>
                        <Link href="/portal/auth?tab=join" style={{ fontSize: 14, fontWeight: 600, color: 'var(--on-accent)', background: 'var(--terracotta)', borderRadius: 10, padding: '8px 14px', textDecoration: 'none' }}>Join</Link>
                    </>
                )}
            </div>

            {searchOpen && <PortalSearch open onClose={() => setSearchOpen(false)} />}
        </header>
    );
}
