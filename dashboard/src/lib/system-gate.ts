/**
 * The administration site's sign-in gate (system.<domain>, D-SITE-01). P-SYSGATE-01..05.
 *
 * Two halves, both pure:
 *  - `systemHostRoute`: what the edge middleware does with a request on the system host. The host
 *    serves only the admin pages, the sign-in flow, Next's own files and static files; `/` and
 *    every other path (the user site) go to /system.
 *  - `gateFromWhoami` + `signInHref`: what the shell does with GET /api/v1/operator/whoami. The
 *    session cookie belongs to the Grid's host (api.<domain>), so the edge cannot see it; the shell
 *    asks the Grid and renders the admin site only on a 200.
 */
import { isSystemHost } from './auth-site';

export type HostRoute = { kind: 'pass' } | { kind: 'redirect'; to: string };

const HOME = '/system';

/** `p` is `prefix` itself or lies under it. */
const under = (p: string, prefix: string): boolean => p === prefix || p.startsWith(`${prefix}/`);

/** One path segment with a file extension: /favicon.ico, /manifest.webmanifest, /sw.js. */
const STATIC_FILE = /^\/[^/]+\.[A-Za-z0-9]+$/;

/** The paths the system host serves as they are (P-SYSGATE-02, P-SYSAUTH-03: exact /portal/auth only, no OAuth). */
export function systemHostServes(pathname: string): boolean {
    return under(pathname, HOME)
        || pathname === '/portal/auth'
        || pathname.startsWith('/_next/')
        || STATIC_FILE.test(pathname);
}

/** What the middleware does with `pathname` on `host` (a Host header, port allowed). */
export function systemHostRoute(host: string | null | undefined, pathname: string): HostRoute {
    const hostname = (host ?? '').split(':')[0];
    if (!isSystemHost(hostname)) return { kind: 'pass' };
    return systemHostServes(pathname) ? { kind: 'pass' } : { kind: 'redirect', to: HOME };
}

export type GateState = 'in' | 'sign_in' | 'not_operator' | 'unavailable';

/** The shell's answer to whoami's HTTP status (0 = the request never got an answer). */
export function gateFromWhoami(status: number): GateState {
    if (status === 200) return 'in';
    if (status === 401) return 'sign_in';
    if (status === 403) return 'not_operator';
    return 'unavailable';
}

/** The sign-in page, told to come back to this admin page (or Home for any other path). */
export function signInHref(pathname: string, search = ''): string {
    const back = under(pathname, HOME) ? `${pathname}${search}` : HOME;
    return `/portal/auth?next=${encodeURIComponent(back)}`;
}
