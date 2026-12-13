'use client';

/**
 * PortalAuthGate — the Portal requires login (2026-06-12).
 *
 * Every /portal/* page is gated on a live Grid session
 * (GET /api/v1/portal/auth/me with credentials). Anonymous visitors are
 * redirected to /portal/auth. The public pages are listed once, in
 * lib/portal-nav.ts PUBLIC_PREFIXES: the auth page, the legal pages (readable
 * BEFORE signing up), status (must render when the Grid is down), Nous for Mac,
 * and Help (a person who cannot sign in can still read the FAQ, 2026-12-09).
 *
 * The session cookie lives on the Grid API origin, so Edge middleware cannot
 * see it — the check has to happen client-side, before the portal shell
 * renders anything.
 */

import { useMemo, useSyncExternalStore } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { useHumanAuthStore } from '@/lib/stores/human-auth-store';
import { isPublicPath } from '@/lib/portal-nav';
import type { HumanUser } from '@/lib/web3/siwe-auth';

function createAuthGateStore(
    pathname: string,
    publicPage: boolean,
    setUser: (user: HumanUser) => void,
    redirectToAuth: () => void,
) {
    let allowed = publicPage;
    const listeners = new Set<() => void>();
    const emit = () => { for (const l of listeners) l(); };

    return {
        subscribe(l: () => void): () => void {
            listeners.add(l);
            // The auth page itself needs no session read.
            if (pathname === '/portal/auth' || pathname.startsWith('/portal/auth/')) {
                return () => { listeners.delete(l); };
            }
            let cancelled = false;
            const gridApiBase = process.env.NEXT_PUBLIC_GRID_ORIGIN ?? 'http://localhost:8080';
            fetch(`${gridApiBase}/api/v1/portal/auth/me`, { credentials: 'include' })
                .then(async res => {
                    if (cancelled) return;
                    if (!res.ok) {
                        if (!publicPage) redirectToAuth();
                        return;
                    }
                    // Hydrate the client auth store from the authoritative /me body so
                    // currentUser survives a reload / direct-nav — not only right after
                    // login. Without this the store is null on every fresh load and
                    // Profile/PortalHeader render blank for a logged-in user.
                    const user = await res.json().catch(() => null) as HumanUser | null;
                    if (cancelled) return;
                    if (user) setUser(user);
                    if (!allowed) {
                        allowed = true;
                        emit();
                    }
                })
                .catch(() => {
                    if (!cancelled && !publicPage) redirectToAuth();
                });
            return () => {
                cancelled = true;
                listeners.delete(l);
            };
        },
        getSnapshot: (): boolean => allowed,
        getServerSnapshot: (): boolean => publicPage,
    };
}

export default function PortalAuthGate({ children }: { children: ReactNode }) {
    const pathname = usePathname() ?? '/portal';
    const router = useRouter();
    const setUser = useHumanAuthStore((s) => s.setUser);
    const publicPage = isPublicPath(pathname);

    const store = useMemo(
        () => createAuthGateStore(
            pathname,
            publicPage,
            setUser,
            () => router.replace(`/portal/auth?next=${encodeURIComponent(pathname)}`),
        ),
        [pathname, publicPage, router, setUser],
    );
    const allowed = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot);

    if (!allowed) {
        return (
            <div className="flex h-screen items-center justify-center" style={{ background: '#070b14', color: '#8693aa' }}>
                <div className="text-center">
                    <div className="mx-auto mb-3 h-8 w-8 animate-pulse rounded-full border border-neutral-700" />
                    <p className="font-mono text-xs tracking-widest">CHECKING SESSION…</p>
                </div>
            </div>
        );
    }
    return <>{children}</>;
}
