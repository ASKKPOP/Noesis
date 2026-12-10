'use client';

/**
 * Whether the Portal's ⌘K search is open (redesign 2026-12-09). ⌘K / Ctrl+K opens it from
 * anywhere; the keyboard listener lives while anything subscribes, so no component needs an effect.
 */

import { useSyncExternalStore } from 'react';

let open = false;
const listeners = new Set<() => void>();

function emit() { listeners.forEach((fn) => fn()); }

export function setPortalSearchOpen(next: boolean) {
    if (open === next) return;
    open = next;
    emit();
}

function onKey(e: KeyboardEvent) {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPortalSearchOpen(true);
    }
}

function subscribe(fn: () => void) {
    if (listeners.size === 0) window.addEventListener('keydown', onKey);
    listeners.add(fn);
    return () => {
        listeners.delete(fn);
        if (listeners.size === 0) window.removeEventListener('keydown', onKey);
    };
}

export function usePortalSearchOpen(): boolean {
    return useSyncExternalStore(subscribe, () => open, () => false);
}
