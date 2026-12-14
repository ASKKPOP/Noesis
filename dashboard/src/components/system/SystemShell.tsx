'use client';

/**
 * SystemShell — the administration site's frame (system.<domain>, D-SITE-01), in the eKlotho EMR
 * design: a warm dark left menu, a 56px top bar (date, search, help, notifications, account) and a
 * warm off-white page.
 *
 * The sign-in gate lives here. The session cookie belongs to the Grid's host, so the shell asks
 * the Grid who is signed in (GET /api/v1/operator/whoami) and draws nothing of the site until the
 * answer is 200: 401 goes to the sign-in page and back, 403 says the account is not a system user,
 * anything else offers a retry (lib/system-gate.ts, P-SYSGATE-05).
 */

import { createContext, useCallback, useContext, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { CircleHelp, Menu as MenuIcon, ShieldX, TriangleAlert, X } from 'lucide-react';
import { Sidebar } from './Sidebar';
import { MenuSearch } from './MenuSearch';
import { HeaderIconButton } from './HeaderIconButton';
import { NotificationBell } from './NotificationBell';
import { AccountMenu } from './AccountMenu';
import { HelpDrawer } from './HelpDrawer';
import { SystemToaster } from './Toaster';
import { Button } from './Button';
import { useFocusTrap } from './use-focus-trap';
import { gateFromWhoami, signInHref } from '@/lib/system-gate';
import { goSignIn } from '@/lib/system-redirect';
import { gridOrigin, systemFetch, type GridOverview, type SystemSettingsResponse, type Whoami } from '@/lib/system-api';
import { useSystemData } from '@/lib/use-system-data';
import { isTypingTarget } from '@/lib/system-search';
import useSWR from 'swr';

const COLLAPSE_KEY = 'noesis.system.sidebar.collapsed';
const WHOAMI = '/api/v1/operator/whoami';
const OVERVIEW_POLL_MS = 60_000;

/** The Collapse choice lives in localStorage; read it as an external store (server render: open). */
const collapseListeners = new Set<() => void>();
const collapseStore = {
    subscribe(fn: () => void) { collapseListeners.add(fn); return () => { collapseListeners.delete(fn); }; },
    get: () => window.localStorage.getItem(COLLAPSE_KEY) === '1',
    set(v: boolean) { window.localStorage.setItem(COLLAPSE_KEY, v ? '1' : '0'); collapseListeners.forEach((f) => f()); },
};

const SystemUserContext = createContext<Whoami | null>(null);

/** The signed-in system user (inside the shell, always set: the shell renders pages only after whoami). */
export function useSystemUser(): Whoami | null {
    return useContext(SystemUserContext);
}

/** End the Grid session, then the sign-in page (back to Home after). */
export async function signOut(): Promise<void> {
    try { await fetch(`${gridOrigin()}/api/v1/portal/auth/logout`, { method: 'POST', credentials: 'include' }); } catch { /* go to sign-in anyway */ }
    window.location.assign(signInHref('/system'));
}

/** A whole-page message in place of the site (gate states). */
function GateScreen({ icon: Icon, title, body, children }: { icon: typeof ShieldX; title: string; body: ReactNode; children?: ReactNode }) {
    return (
        <div className="system-theme flex min-h-screen items-center justify-center p-6" data-testid="system-shell">
            <div className="w-full max-w-md rounded-[var(--sys-radius)] border bg-white p-8 text-center" style={{ borderColor: 'var(--sys-border)' }}>
                <div className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-full" style={{ background: 'var(--sys-terra-tint)', color: 'var(--sys-terra-text)' }}>
                    <Icon size={20} aria-hidden="true" />
                </div>
                <h1 className="text-[20px] font-bold" style={{ color: 'var(--sys-text)' }}>{title}</h1>
                <p className="mt-2 text-sm leading-relaxed" style={{ color: 'var(--sys-text-2)' }}>{body}</p>
                {children ? <div className="mt-6 flex justify-center gap-2">{children}</div> : null}
            </div>
        </div>
    );
}

const noSubscribe = () => () => {};
const todayText = () => new Date().toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

function TodayLabel() {
    // The reader's day, not the server's: empty in the server render, filled in the browser.
    const today = useSyncExternalStore(noSubscribe, todayText, () => '');
    return <span className="hidden shrink-0 text-sm font-semibold lg:inline" style={{ color: 'var(--sys-text)' }} aria-label="Today's date">{today}</span>;
}

function MobileMenu({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
    const trap = useFocusTrap<HTMLDivElement>(onClose);
    if (!open) return null;
    return (
        <div className="fixed inset-0 z-40 md:hidden" role="presentation" onClick={onClose}>
            <div className="absolute inset-0" style={{ background: 'rgba(0,0,0,0.5)' }} />
            <div ref={trap.ref} onKeyDown={trap.onKeyDown} role="dialog" aria-modal="true" aria-label="Navigation" tabIndex={-1}
                className="absolute inset-y-0 left-0 flex w-64 max-w-[85vw] flex-col shadow-xl outline-none"
                style={{ background: 'var(--sys-sidebar-bg)' }} onClick={(e) => e.stopPropagation()}>
                <button type="button" aria-label="Close navigation" onClick={onClose}
                    className="absolute right-2 top-3 rounded p-1" style={{ color: 'var(--sys-sidebar-text)' }}>
                    <X size={18} />
                </button>
                {children}
            </div>
        </div>
    );
}

function Frame({ me, children }: { me: Whoami; children: ReactNode }) {
    const pathname = usePathname() ?? '/system';
    const [menuOpen, setMenuOpen] = useState(false);
    const [helpOpen, setHelpOpen] = useState(false);
    const search = useRef<HTMLInputElement>(null);
    const collapsed = useSyncExternalStore(collapseStore.subscribe, collapseStore.get, () => false);
    const closeMenu = useCallback(() => setMenuOpen(false), []);
    const closeHelp = useCallback(() => setHelpOpen(false), []);

    const { data: overview } = useSystemData<GridOverview>('/api/v1/grid-manager/overview', OVERVIEW_POLL_MS);
    const counts = overview?.ok ? overview.data?.counts : undefined;
    const { data: settings } = useSystemData<SystemSettingsResponse>('/api/v1/operator/system-settings');
    const notice = settings?.ok ? settings.data.settings.maintenance_notice.trim() : '';
    const contact = settings?.ok ? settings.data.settings.help_contact.trim() : '';

    // `/` and `?` anywhere on the page: listen on the document while the frame is mounted.
    const shortcuts = useCallback((root: HTMLDivElement | null) => {
        if (!root) return undefined;
        function onKey(e: KeyboardEvent) {
            if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return;
            if (e.key === '/') { e.preventDefault(); search.current?.focus(); }
            else if (e.key === '?') { e.preventDefault(); setHelpOpen(true); }
        }
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, []);

    return (
        <SystemUserContext.Provider value={me}>
            <div ref={shortcuts} className="system-theme flex" style={{ minHeight: '100vh' }} data-testid="system-shell">
                <aside data-collapsed={collapsed ? 'true' : 'false'}
                    className={`hidden shrink-0 flex-col md:flex ${collapsed ? 'w-16' : 'w-[200px]'}`}
                    style={{ background: 'var(--sys-sidebar-bg)', height: '100vh', position: 'sticky', top: 0 }}>
                    <Sidebar pathname={pathname} collapsed={collapsed} counts={counts} onToggle={() => collapseStore.set(!collapsed)} />
                </aside>

                <MobileMenu open={menuOpen} onClose={closeMenu}>
                    <Sidebar pathname={pathname} collapsed={false} counts={counts} onNavigate={closeMenu} />
                </MobileMenu>

                <div className="flex min-w-0 flex-1 flex-col">
                    <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b bg-white/85 px-4 backdrop-blur-sm md:px-5"
                        style={{ borderColor: 'var(--sys-border)' }}>
                        <button type="button" className="-ml-1 rounded p-2 hover:bg-zinc-100 md:hidden" aria-label="Open navigation"
                            onClick={() => setMenuOpen(true)} style={{ color: 'var(--sys-text)' }}>
                            <MenuIcon size={20} />
                        </button>
                        <TodayLabel />
                        <div className="flex flex-1 justify-center"><MenuSearch ref={search} /></div>
                        <div className="flex shrink-0 items-center gap-1">
                            <HeaderIconButton icon={CircleHelp} label="Help" active={helpOpen} onClick={() => setHelpOpen(true)} />
                            <NotificationBell />
                            <AccountMenu me={me} onSignOut={() => void signOut()} />
                        </div>
                    </header>
                    {notice ? (
                        <div role="status" className="flex items-center gap-2 border-b px-4 py-1.5 text-xs md:px-5"
                            style={{ background: 'var(--sys-terra-tint)', borderColor: 'var(--sys-border)', color: '#7C3A1E' }}>
                            <TriangleAlert size={14} aria-hidden="true" /><span>{notice}</span>
                        </div>
                    ) : null}
                    <main className="flex-1 px-4 py-6 md:px-8" style={{ background: 'var(--sys-page-bg)' }}>
                        <div className="mx-auto w-full max-w-6xl">{children}</div>
                    </main>
                </div>
                <HelpDrawer open={helpOpen} onClose={closeHelp} pathname={pathname} contact={contact} />
                <SystemToaster />
            </div>
        </SystemUserContext.Provider>
    );
}

/** Mounted only on the way to sign-in: leave for the sign-in page once. */
const leaveForSignIn = (node: HTMLDivElement | null) => { if (node) goSignIn(); };

export function SystemShell({ children }: { children: ReactNode }) {
    const { data, mutate, isValidating } = useSWR(WHOAMI, (p: string) => systemFetch<Whoami>(p, { keepUnauthorized: true }), {
        revalidateOnFocus: true,
        shouldRetryOnError: false,
    });
    const gate = data === undefined ? 'checking' : gateFromWhoami(data.ok ? 200 : data.status);

    if (gate === 'in' && data?.ok) return <Frame me={data.data}>{children}</Frame>;
    if (gate === 'not_operator') {
        return (
            <GateScreen icon={ShieldX} title="This account is not a system user"
                body="You are signed in, but this account may not use the administration site. Sign in with a system user's account, or ask a super user to add you.">
                <Button onClick={() => void signOut()}>Sign out</Button>
            </GateScreen>
        );
    }
    if (gate === 'unavailable') {
        return (
            <GateScreen icon={TriangleAlert} title="We could not confirm your sign-in"
                body="The Grid did not answer. Try again in a moment.">
                <Button onClick={() => void mutate()} disabled={isValidating}>Try again</Button>
                <Button variant="secondary" onClick={() => void signOut()}>Sign out</Button>
            </GateScreen>
        );
    }
    // Checking, or on the way to the sign-in page: show nothing of the site.
    return (
        <div ref={gate === 'sign_in' ? leaveForSignIn : undefined}
            className="system-theme flex min-h-screen items-center justify-center" data-testid="system-shell" aria-busy="true">
            <p className="text-sm" style={{ color: 'var(--sys-muted)' }}>{gate === 'sign_in' ? 'Taking you to sign in…' : 'Checking your sign-in…'}</p>
        </div>
    );
}
