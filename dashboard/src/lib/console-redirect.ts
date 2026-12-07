/**
 * Where an old Steward console address (/console…, retired 2026-12-07) goes on the admin site. nginx
 * answers these with a 301 before the dashboard sees them (docker/nginx.noesiis.conf.template, the
 * `$console_to_system` map); this function is that map's specification, and
 * console-redirect.property.test.ts checks the template against it.
 *
 * P-SYSGRID-03  Every /console path goes to a Grid · Genesis page of the menu: a known section by its
 *               first segment (whatever follows it), anything else to /system/grid. A path outside
 *               /console is not redirected.
 * P-SYSGRID-04  The nginx map sends every /console/ path where this function does.
 */

export const CONSOLE_HOME = '/system/grid';

/** The console's sections that have a page on the admin site: first path segment → page. */
export const CONSOLE_SECTIONS: ReadonlyMap<string, string> = new Map([
    ['nous', '/system/grid/nous'],
    ['audit', '/system/grid/audit'],
    ['replay', '/system/grid/audit'],
    ['humans', '/system/grid/people'],
    ['governance', '/system/grid/polis'],
    ['economy', '/system/grid/economy'],
]);

export function consoleRedirect(path: string): string | null {
    if (path === '/console') return CONSOLE_HOME;
    if (!path.startsWith('/console/')) return null;
    const first = path.slice('/console/'.length).split('/')[0];
    return CONSOLE_SECTIONS.get(first) ?? CONSOLE_HOME;
}
