/**
 * The administration site's one left menu (system.<domain>, D-SITE-01) and which entry is lit.
 * P-SYSNAV-01..03 (verification/PROPERTIES.md).
 *
 * Two apps serve the site: the dashboard (/system/…) and the steward (/console/…). Both draw this
 * same menu. This file is kept byte-identical in dashboard/src/lib and steward/src/lib
 * (scripts/check-system-nav-sync.mjs); edit both together.
 */

export type SystemIcon = 'overview' | 'registrations' | 'inspections' | 'keys' | 'users' | 'console';

/** Which app serves the page. A link into the other app is a plain link (full page load), never lit. */
export type SystemApp = 'dashboard' | 'steward';

export interface SystemNavItem {
    label: string;
    href: string;
    icon: SystemIcon;
    app: SystemApp;
}

export const SYSTEM_NAV: readonly { section: string; items: readonly SystemNavItem[] }[] = [
    {
        section: 'PORTAL',
        items: [
            { label: 'Portal Manager', href: '/system/portal-manager', icon: 'overview', app: 'dashboard' },
            { label: 'Nous registrations', href: '/system/portal-manager/nous-registrations', icon: 'registrations', app: 'dashboard' },
            { label: 'Inspections', href: '/system/portal-manager/inspections', icon: 'inspections', app: 'dashboard' },
            { label: 'Brain keys', href: '/system/portal-manager/brain-keys', icon: 'keys', app: 'dashboard' },
            { label: 'System users', href: '/system/portal-manager/system-users', icon: 'users', app: 'dashboard' },
        ],
    },
    {
        section: 'GRID · GENESIS',
        items: [
            { label: 'Dashboard', href: '/console', icon: 'overview', app: 'steward' },
            { label: 'Nous roster', href: '/console/nous', icon: 'console', app: 'steward' },
            { label: 'Economy', href: '/console/economy', icon: 'console', app: 'steward' },
            { label: 'Governance', href: '/console/governance', icon: 'console', app: 'steward' },
            { label: 'Users', href: '/console/users', icon: 'console', app: 'steward' },
            { label: 'Firehose', href: '/console/firehose', icon: 'console', app: 'steward' },
            { label: 'Audit log', href: '/console/audit', icon: 'console', app: 'steward' },
            { label: 'Replay', href: '/console/replay', icon: 'console', app: 'steward' },
            { label: 'Culture', href: '/console/culture', icon: 'console', app: 'steward' },
            { label: 'Grid system', href: '/console/system', icon: 'console', app: 'steward' },
            { label: 'World map', href: '/console/map', icon: 'console', app: 'steward' },
        ],
    },
    {
        section: 'LOCAL ADMIN',
        items: [
            { label: 'Overview', href: '/console/admin', icon: 'console', app: 'steward' },
            { label: 'Setup & config', href: '/console/admin/setup', icon: 'console', app: 'steward' },
            { label: 'Monitoring', href: '/console/admin/audit', icon: 'console', app: 'steward' },
            { label: 'Nous chat', href: '/console/admin/chat', icon: 'console', app: 'steward' },
            { label: 'Skills & APIs', href: '/console/admin/skills', icon: 'console', app: 'steward' },
            { label: 'Local AI', href: '/console/system/local-ai', icon: 'console', app: 'steward' },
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

/** The title shown in the dashboard's top bar for a path. */
export function systemPageTitle(pathname: string): string {
    const items = SYSTEM_NAV.flatMap((s) => s.items).filter((i) => i.app === 'dashboard');
    const hit = activeHref(pathname, items.map((i) => i.href));
    return items.find((i) => i.href === hit)?.label ?? 'System';
}
