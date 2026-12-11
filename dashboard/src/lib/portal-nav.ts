/**
 * The Portal's one navigation map (redesign 2026-12-09, D-SITE-04).
 *
 * Six primary destinations after sign-in — Home · My Nous · Grids · Wallet · Community · Inbox —
 * each with its own tabs inside the page; an account menu; a footer for legal and status pages.
 * The top bar, the rail, the mobile tab bar, the section tabs, ⌘K search, the auth gate's public
 * list and the orphan-route check (scripts/check-portal-routes.mjs) all read this file, so a page
 * is either here or it is not reachable — no placeholders, no phase tags.
 *
 * P-NAV-01 (isPublicPath) and P-NAV-02 (matchLongest / activeDestination) are pure functions:
 * verification/lean/Verification/PortalNav.lean, src/lib/portal-nav.property.test.ts.
 */

export interface NavLink {
    href: string;
    label: string;
    /** Matches only this exact path (the Grids map at /portal), not the paths under it. */
    exact?: boolean;
}

export interface Destination extends NavLink {
    key: 'home' | 'nous' | 'grids' | 'wallet' | 'community' | 'inbox';
    /** Short glyph for the rail when it is collapsed and for the mobile tab bar. */
    icon: string;
    /** Every path that belongs to this destination (the path itself or anything under it). */
    prefixes: string[];
    /** Second level: tabs inside the page. Never a second sidebar. */
    tabs?: NavLink[];
    /** Shown in the mobile bottom tab bar (Community goes to the "More" sheet). */
    mobileTab: boolean;
}

export const DESTINATIONS: Destination[] = [
    { key: 'home', label: 'Home', href: '/portal/dashboard', icon: '⌂', prefixes: ['/portal/dashboard'], mobileTab: true },
    {
        key: 'nous', label: 'My Nous', href: '/portal/my-nous', icon: '◎', mobileTab: true,
        prefixes: ['/portal/my-nous', '/portal/chat', '/portal/nous'],
        tabs: [
            { href: '/portal/my-nous', label: 'My Nous' },
            { href: '/portal/chat', label: 'Chat' },
            { href: '/portal/nous/register', label: 'Register a Nous' },
        ],
    },
    {
        key: 'grids', label: 'Grids', href: '/portal', exact: true, icon: '◇', mobileTab: true,
        prefixes: ['/portal/polis', '/portal/civic-map', '/portal/marketplace', '/portal/library'],
        tabs: [
            { href: '/portal', label: 'Genesis', exact: true },
            { href: '/portal/civic-map', label: 'Civic map' },
            { href: '/portal/polis', label: 'Polis' },
            { href: '/portal/marketplace', label: 'Marketplace' },
            { href: '/portal/library', label: 'Library' },
        ],
    },
    { key: 'wallet', label: 'Wallet', href: '/portal/wallet', icon: '◈', prefixes: ['/portal/wallet'], mobileTab: true },
    // Community has its own Board · People · Leaderboard tabs inside the page.
    { key: 'community', label: 'Community', href: '/portal/community', icon: '❖', prefixes: ['/portal/community', '/portal/leaderboard'], mobileTab: false },
    {
        key: 'inbox', label: 'Inbox', href: '/portal/notifications', icon: '✉', mobileTab: true,
        prefixes: ['/portal/notifications', '/portal/activity'],
        tabs: [
            { href: '/portal/notifications', label: 'Notifications' },
            { href: '/portal/activity', label: 'Activity' },
        ],
    },
];

/** Help is one public section with its own tabs; it is in the footer and the top bar, not the rail. */
export const HELP_TABS: NavLink[] = [
    { href: '/portal/help', label: 'Help center', exact: true },
    { href: '/portal/help/guide', label: 'Getting started' },
    { href: '/portal/help/faq', label: 'FAQ' },
    { href: '/portal/help/glossary', label: 'Glossary' },
    { href: '/portal/help/contact', label: 'Contact' },
];

export const ACCOUNT_MENU: NavLink[] = [
    { href: '/portal/profile', label: 'Profile' },
    { href: '/portal/settings', label: 'Settings' },
];

export const FOOTER_LINKS: NavLink[] = [
    { href: '/portal/help', label: 'Help' },
    { href: '/portal/download', label: 'Nous for Mac' },
    { href: '/wiki/', label: 'Wiki' },
    { href: '/portal/status', label: 'Status' },
    { href: '/portal/privacy', label: 'Privacy' },
    { href: '/portal/terms', label: 'Terms' },
];

/** Signed-out top bar: the public pages. */
export const PUBLIC_TOP_LINKS: NavLink[] = [
    { href: '/portal/download', label: 'Nous for Mac' },
    { href: '/wiki/', label: 'Wiki' },
    { href: '/portal/help', label: 'Help' },
];

/**
 * Pages anyone may read without signing in. Help is public so a person who cannot sign in can
 * still read the FAQ (redesign finding, 2026-12-09); legal pages must be readable before sign-up;
 * status must render when the Grid is down.
 */
export const PUBLIC_PREFIXES = [
    '/portal/auth', '/portal/terms', '/portal/privacy', '/portal/status', '/portal/download', '/portal/help',
];

/** `path` is `prefix` itself or lies under it on a segment boundary ("/portal/helpdesk" is not under "/portal/help"). */
export function isUnder(path: string, prefix: string): boolean {
    return path === prefix || path.startsWith(`${prefix}/`);
}

/** P-NAV-01: public exactly when the path is a public prefix or lies under one. */
export function isPublicPath(path: string): boolean {
    return PUBLIC_PREFIXES.some((p) => isUnder(path, p));
}

export interface Rule<T> { prefix: string; exact: boolean; value: T }

/** P-NAV-02: the value of the longest rule that matches the path, or null when none does. */
export function matchLongest<T>(path: string, rules: Rule<T>[]): T | null {
    let best: Rule<T> | null = null;
    for (const r of rules) {
        const hit = r.exact ? path === r.prefix : isUnder(path, r.prefix);
        if (hit && (best === null || r.prefix.length > best.prefix.length)) best = r;
    }
    return best ? best.value : null;
}

const DESTINATION_RULES: Rule<Destination>[] = DESTINATIONS.flatMap((d) => [
    ...(d.exact ? [{ prefix: d.href, exact: true, value: d }] : []),
    ...d.prefixes.map((prefix) => ({ prefix, exact: false, value: d })),
]);

/** The rail item to light for a path, or null (account, help and legal pages light none). */
export function activeDestination(path: string): Destination | null {
    return matchLongest(path, DESTINATION_RULES);
}

/** The tabs to draw for a path: its destination's tabs, or Help's, or none. */
export function tabsFor(path: string): NavLink[] {
    if (isUnder(path, '/portal/help')) return HELP_TABS;
    return activeDestination(path)?.tabs ?? [];
}

/** The tab to light among `tabs` for a path. */
export function activeTab(path: string, tabs: NavLink[]): NavLink | null {
    return matchLongest(path, tabs.map((t) => ({ prefix: t.href, exact: !!t.exact, value: t })));
}

/** Everything ⌘K can open: destinations, their tabs, help, account, footer — each page once. */
export function searchablePages(): NavLink[] {
    const all = [
        ...DESTINATIONS.map(({ href, label, exact }) => ({ href, label, exact })),
        ...DESTINATIONS.flatMap((d) => (d.tabs ?? []).map((t) => ({ ...t, label: `${d.label} › ${t.label}` }))),
        ...HELP_TABS.map((t) => ({ ...t, label: `Help › ${t.label}` })),
        ...ACCOUNT_MENU,
        ...FOOTER_LINKS,
    ];
    const seen = new Set<string>();
    return all.filter((l) => (seen.has(l.href) ? false : (seen.add(l.href), true)));
}

/** ⌘K filter: every word of the query appears in the label (case-insensitive). */
export function searchPages(query: string, pages: NavLink[] = searchablePages()): NavLink[] {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return pages.filter((p) => words.every((w) => p.label.toLowerCase().includes(w)));
}
