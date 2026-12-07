'use client';

/**
 * The Portal inside the Nous Mac app (D-EMBED-01): the app's web view shows a Portal page as
 * content only — the app has its own left menu, so the page's sidebar, top bar and footer are
 * not drawn. The app says who it is in its user agent (`NousMac`, apps/nous-mac MapPane.swift).
 * `?embed=1` does the same in any browser and is remembered for the tab, so a link followed from
 * an embedded page stays embedded.
 */

import { useEffect, useState } from 'react';

export const EMBED_TOKEN = 'NousMac';
export const EMBED_PARAM = 'embed';
const EMBED_KEY = 'portal-embedded';

/** Pure: whether a page is embedded, from the user agent and the query string. */
export function isEmbeddedPortal(userAgent: string, search: string): boolean {
    if (userAgent.includes(EMBED_TOKEN)) return true;
    return new URLSearchParams(search).get(EMBED_PARAM) === '1';
}

/** Whether this page is embedded in the Nous app (false until the client knows). */
export function useEmbeddedPortal(): boolean {
    const [embedded, setEmbedded] = useState(false);
    useEffect(() => {
        let remembered = false;
        try { remembered = window.sessionStorage.getItem(EMBED_KEY) === '1'; } catch { /* storage off */ }
        const now = remembered || isEmbeddedPortal(navigator.userAgent, window.location.search);
        if (now && !remembered) { try { window.sessionStorage.setItem(EMBED_KEY, '1'); } catch { /* storage off */ } }
        setEmbedded(now);
    }, []);
    return embedded;
}
