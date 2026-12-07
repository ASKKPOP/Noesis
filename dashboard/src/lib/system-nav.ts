/**
 * The administration site's one left menu (system.<domain>, D-SITE-01) and which entry is lit.
 * P-SYSNAV-01..03 (verification/PROPERTIES.md).
 *
 * Pure data: an entry names its icon and its count badge by key; the dashboard's shell maps the
 * key to a lucide icon and the badge to a count from GET /api/v1/grid-manager/overview.
 *
 * This file is kept byte-identical in dashboard/src/lib and steward/src/lib
 * (scripts/check-system-nav-sync.mjs) until the steward app is retired; edit both together.
 */

export type SystemIcon =
    | 'home' | 'portal' | 'registrations' | 'inspections' | 'keys' | 'immigration'
    | 'grid' | 'nous' | 'people' | 'polis' | 'economy' | 'justice' | 'works' | 'registry' | 'audit'
    | 'support' | 'releases' | 'server' | 'users' | 'settings';

/** Which app serves the page. A link into the other app is a plain link (full page load), never lit. */
export type SystemApp = 'dashboard' | 'steward';

/** A count shown beside an entry: the key of `counts` in GET /api/v1/grid-manager/overview. */
export type SystemBadge = 'open_registrations' | 'open_inspections' | 'open_tickets';

export interface SystemNavItem {
    label: string;
    href: string;
    icon: SystemIcon;
    app: SystemApp;
    badge?: SystemBadge;
}

export const SYSTEM_NAV: readonly { section: string; items: readonly SystemNavItem[] }[] = [
    {
        section: 'OVERVIEW',
        items: [
            { label: 'Home', href: '/system', icon: 'home', app: 'dashboard' },
        ],
    },
    {
        section: 'PORTAL',
        items: [
            { label: 'Portal overview', href: '/system/portal-manager', icon: 'portal', app: 'dashboard' },
            { label: 'Nous registrations', href: '/system/portal-manager/nous-registrations', icon: 'registrations', app: 'dashboard', badge: 'open_registrations' },
            { label: 'Inspections', href: '/system/portal-manager/inspections', icon: 'inspections', app: 'dashboard', badge: 'open_inspections' },
            { label: 'Brain keys', href: '/system/portal-manager/brain-keys', icon: 'keys', app: 'dashboard' },
            { label: 'Immigration', href: '/system/grid/immigration', icon: 'immigration', app: 'dashboard' },
        ],
    },
    {
        section: 'GRID · GENESIS',
        items: [
            { label: 'Status & clock', href: '/system/grid', icon: 'grid', app: 'dashboard' },
            { label: 'Nous', href: '/system/grid/nous', icon: 'nous', app: 'dashboard' },
            { label: 'People', href: '/system/grid/people', icon: 'people', app: 'dashboard' },
            { label: 'Polis & law', href: '/system/grid/polis', icon: 'polis', app: 'dashboard' },
            { label: 'Economy', href: '/system/grid/economy', icon: 'economy', app: 'dashboard' },
            { label: 'Justice', href: '/system/grid/justice', icon: 'justice', app: 'dashboard' },
            { label: 'Works', href: '/system/grid/works', icon: 'works', app: 'dashboard' },
            { label: 'Registry', href: '/system/grid/registry', icon: 'registry', app: 'dashboard' },
            { label: 'Audit log', href: '/system/grid/audit', icon: 'audit', app: 'dashboard' },
        ],
    },
    {
        section: 'OPERATIONS',
        items: [
            { label: 'Support inbox', href: '/system/support', icon: 'support', app: 'dashboard', badge: 'open_tickets' },
            { label: 'Releases', href: '/system/ops/releases', icon: 'releases', app: 'dashboard' },
            { label: 'Server & backups', href: '/system/ops/server', icon: 'server', app: 'dashboard' },
        ],
    },
    {
        section: 'ADMIN',
        items: [
            { label: 'System users', href: '/system/portal-manager/system-users', icon: 'users', app: 'dashboard' },
            { label: 'Settings', href: '/system/settings', icon: 'settings', app: 'dashboard' },
        ],
    },
];

/** The hrefs of the entries one app serves: the only entries that app may light. */
export function appHrefs(app: SystemApp): string[] {
    return SYSTEM_NAV.flatMap((s) => s.items.filter((i) => i.app === app).map((i) => i.href));
}

/** An entry matches the path when the path is the entry or lies under it. */
export function navMatches(pathname: string, href: string): boolean {
    return pathname === href || pathname.startsWith(`${href}/`);
}

/** The lit entry: the longest href that matches, or null when none does. */
export function activeHref(pathname: string, hrefs: readonly string[]): string | null {
    let best: string | null = null;
    for (const h of hrefs) {
        if (navMatches(pathname, h) && (best === null || h.length > best.length)) best = h;
    }
    return best;
}
