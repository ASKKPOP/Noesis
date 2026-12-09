'use client';

/**
 * Portal light/dark mode (redesign 2026-12-09): dark is A · Orbital Night (the default),
 * light is C · Civic Clean. Chosen in the account menu, kept in localStorage for this browser.
 */

import { useCallback, useSyncExternalStore } from 'react';

export type PortalMode = 'dark' | 'light';
const KEY = 'portal-mode';
const listeners = new Set<() => void>();

function read(): PortalMode {
    try { return window.localStorage.getItem(KEY) === 'light' ? 'light' : 'dark'; } catch { return 'dark'; }
}

function subscribe(fn: () => void) {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
}

export function usePortalMode(): [PortalMode, (m: PortalMode) => void] {
    const mode = useSyncExternalStore(subscribe, read, () => 'dark' as PortalMode);
    const set = useCallback((m: PortalMode) => {
        try { window.localStorage.setItem(KEY, m); } catch { /* storage off */ }
        listeners.forEach((fn) => fn());
    }, []);
    return [mode, set];
}
