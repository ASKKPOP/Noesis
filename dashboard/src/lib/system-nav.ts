/**
 * The administration site's left menu (system.<domain>, D-SITE-01) and which entry is lit.
 * P-SYSNAV-01..03 (verification/PROPERTIES.md).
 */

export type SystemIcon = 'overview' | 'registrations' | 'inspections' | 'keys' | 'console';

export interface SystemNavItem {
    label: string;
    href: string;
    icon: SystemIcon;
    /** Not a page of this app (served by another container): a plain link, never lit. */
    external?: boolean;
}

export const SYSTEM_NAV: readonly { section: string; items: readonly SystemNavItem[] }[] = [
    { section: 'OVERVIEW', items: [{ label: 'Portal Manager', href: '/system/portal-manager', icon: 'overview' }] },
    {
        section: 'REVIEW',
        items: [
            { label: 'Nous registrations', href: '/system/portal-manager/nous-registrations', icon: 'registrations' },
            { label: 'Inspections', href: '/system/portal-manager/inspections', icon: 'inspections' },
            { label: 'Brain keys', href: '/system/portal-manager/brain-keys', icon: 'keys' },
        ],
    },
    { section: 'OPERATIONS', items: [{ label: 'Steward console', href: '/console', icon: 'console', external: true }] },
];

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

/** The title shown in the top bar for a path. */
export function systemPageTitle(pathname: string): string {
    const items = SYSTEM_NAV.flatMap((s) => s.items).filter((i) => !i.external);
    const hit = activeHref(pathname, items.map((i) => i.href));
    return items.find((i) => i.href === hit)?.label ?? 'System';
}
