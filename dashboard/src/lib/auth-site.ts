/**
 * Which sign-in the Portal auth page offers, by the site it is served on (D-SITE-01).
 *
 * system.<domain> is the administration site: email and password only (no Google, Apple,
 * wallet, and no Join). Every other host offers every way in that works: Apple is offered
 * nowhere until the Grid can complete it (it answers 501). P-SYSAUTH-01..02.
 */

export interface AuthOptions {
    system: boolean;
    google: boolean;
    apple: boolean;
    wallet: boolean;
    join: boolean;
}

const VALID_HOSTNAME = /^[a-z0-9.-]+$/;

export function isSystemHost(hostname: string): boolean {
    const h = hostname.toLowerCase();
    return h.startsWith('system.') && h.length > 'system.'.length && VALID_HOSTNAME.test(h);
}

export type RedirectProto = 'http' | 'https';

/**
 * Allowlist `x-forwarded-proto` strictly to `'http' | 'https'` (P-EDGE-REDIRECT-01).
 * Any other value (including crafted schemes, credentials, or whitespace) falls back to the
 * request's own protocol.
 */
export function safeRedirectProto(
    forwardedProto: string | null | undefined,
    fallbackProtocol: string,
): RedirectProto {
    const candidate = forwardedProto?.split(',')[0]?.trim().toLowerCase();
    if (candidate === 'http' || candidate === 'https') {
        return candidate;
    }
    const fb = fallbackProtocol.replace(/:$/, '').trim().toLowerCase();
    return fb === 'http' ? 'http' : 'https';
}

/**
 * Clone-mutating helper that builds a same-host system redirect URL without string-interpolating
 * untrusted `Host` or `X-Forwarded-Proto` headers (P-EDGE-REDIRECT-01).
 */
export function buildSystemRedirectUrl<T extends { protocol: string; pathname: string; search: string }>(
    clonedUrl: T,
    forwardedProto: string | null | undefined,
    targetPath: string,
): T {
    const proto = safeRedirectProto(forwardedProto, clonedUrl.protocol);
    const safePath = targetPath.startsWith('/') && !targetPath.startsWith('//') ? targetPath : '/system';
    clonedUrl.protocol = `${proto}:`;
    clonedUrl.pathname = safePath;
    clonedUrl.search = '';
    return clonedUrl;
}

export function authOptions(hostname: string): AuthOptions {
    const system = isSystemHost(hostname);
    return { system, google: !system, apple: false, wallet: !system, join: !system };
}

/**
 * Where to go after signing in (P-SYSAUTH-02, P-SYSAUTH-04).
 * Host-confined and segment-boundary-safe: `/portal`, `/portal/…` or `/portal?…` on non-system
 * sites; `/system`, `/system/…` or `/system?…` on the system site. Anything else gets the site's
 * own start page.
 */
export function afterSignIn(next: string | null, hostname: string): string {
    const system = isSystemHost(hostname);
    if (!system && next !== null && (next === '/portal' || next.startsWith('/portal/') || next.startsWith('/portal?'))) return next;
    if (system && next !== null && (next === '/system' || next.startsWith('/system/') || next.startsWith('/system?'))) return next;
    return system ? '/system' : '/portal';
}
