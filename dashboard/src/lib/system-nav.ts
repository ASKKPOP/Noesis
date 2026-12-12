/**
 * The administration site's one left menu (system.<domain>, D-SITE-01) and which entry is lit.
 * P-SYSNAV-01..03 (verification/PROPERTIES.md).
 *
 * Pure data: an entry names its icon and its count badge by key; the dashboard's shell maps the
 * key to a lucide icon and the badge to a count from GET /api/v1/grid-manager/overview.
 */

export type SystemIcon =
    | 'home' | 'portal' | 'registrations' | 'inspections' | 'keys' | 'immigration'
    | 'grid' | 'nous' | 'people' | 'polis' | 'economy' | 'justice' | 'works' | 'registry' | 'audit'
    | 'support' | 'server' | 'users' | 'settings';

/** A count shown beside an entry: the key of `counts` in GET /api/v1/grid-manager/overview. */
export type SystemBadge = 'open_registrations' | 'open_inspections' | 'open_tickets';

export interface SystemNavItem {
    label: string;
    href: string;
    icon: SystemIcon;
    badge?: SystemBadge;
}

export const SYSTEM_NAV: readonly { section: string; items: readonly SystemNavItem[] }[] = [
    {
        section: 'OVERVIEW',
        items: [
            { label: 'Home', href: '/system', icon: 'home' },
        ],
    },
    {
        section: 'PORTAL',
        items: [
            { label: 'Portal overview', href: '/system/portal-manager', icon: 'portal' },
            { label: 'Nous registrations', href: '/system/portal-manager/nous-registrations', icon: 'registrations', badge: 'open_registrations' },
            { label: 'Inspections', href: '/system/portal-manager/inspections', icon: 'inspections', badge: 'open_inspections' },
            { label: 'Brain keys', href: '/system/portal-manager/brain-keys', icon: 'keys' },
            { label: 'Immigration', href: '/system/grid/immigration', icon: 'immigration' },
        ],
    },
    {
        section: 'GRID · GENESIS',
        items: [
            { label: 'Status & clock', href: '/system/grid', icon: 'grid' },
            { label: 'Nous', href: '/system/grid/nous', icon: 'nous' },
            { label: 'People', href: '/system/grid/people', icon: 'people' },
            { label: 'Polis & law', href: '/system/grid/polis', icon: 'polis' },
            { label: 'Economy', href: '/system/grid/economy', icon: 'economy' },
            { label: 'Justice', href: '/system/grid/justice', icon: 'justice' },
            { label: 'Works', href: '/system/grid/works', icon: 'works' },
            { label: 'Registry', href: '/system/grid/registry', icon: 'registry' },
            { label: 'Audit log', href: '/system/grid/audit', icon: 'audit' },
        ],
    },
    {
        section: 'OPERATIONS',
        items: [
            { label: 'Support inbox', href: '/system/support', icon: 'support', badge: 'open_tickets' },
            { label: 'Server', href: '/system/ops/server', icon: 'server' },
        ],
    },
    {
        section: 'ADMIN',
        items: [
            { label: 'System users', href: '/system/portal-manager/system-users', icon: 'users' },
            { label: 'Settings', href: '/system/settings', icon: 'settings' },
        ],
    },
];

/** Every href in the administration menu. */
export function systemNavHrefs(): string[] {
    return SYSTEM_NAV.flatMap((s) => s.items.map((i) => i.href));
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
