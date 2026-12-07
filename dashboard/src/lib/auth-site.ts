/**
 * Which sign-in the Portal auth page offers, by the site it is served on (D-SITE-01).
 *
 * system.<domain> is the administration site: email and password only (no Google, Apple,
 * wallet, and no Join). Every other host keeps every way in. P-SYSAUTH-01..02.
 */

export interface AuthOptions {
    system: boolean;
    google: boolean;
    apple: boolean;
    wallet: boolean;
    join: boolean;
}

export function isSystemHost(hostname: string): boolean {
    const h = hostname.toLowerCase();
    return h.startsWith('system.') && h.length > 'system.'.length;
}

export function authOptions(hostname: string): AuthOptions {
    const system = isSystemHost(hostname);
    return { system, google: !system, apple: !system, wallet: !system, join: !system };
}

/**
 * Where to go after signing in. Only internal paths: /portal… anywhere, and /system, /system/…
 * or /system?… on the system site. Anything else gets the site's own start page.
 */
export function afterSignIn(next: string | null, hostname: string): string {
    const system = isSystemHost(hostname);
    if (next !== null && next.startsWith('/portal')) return next;
    if (system && next !== null && (next === '/system' || next.startsWith('/system/') || next.startsWith('/system?'))) return next;
    return system ? '/system' : '/portal';
}
