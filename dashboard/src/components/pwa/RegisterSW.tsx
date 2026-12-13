'use client';

/** O3 Forest — register the service worker so the Portal is an installable,
 * offline-capable PWA. No-op where service workers are unavailable. */
import { useSyncExternalStore } from 'react';

function subscribeSW(): () => void {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
    }
    return () => {};
}

const getNull = (): null => null;

export function RegisterSW(): null {
    useSyncExternalStore(subscribeSW, getNull, getNull);
    return null;
}

export default RegisterSW;
