/**
 * The Portal side of Google sign-in for people: hand Google's ID token (kept by Auth.js) to the
 * Grid, which verifies it itself and opens the Portal session. Used by /portal/auth/google.
 *
 * Defense-in-depth (P-SYSAUTH-03, P-SYSAUTH-04):
 *  - `completeGoogleSignIn` refuses to run on `system.<domain>` so `/portal/auth/oauth/google`
 *    can never wipe an operator's `password_hash`.
 *  - `nextFrom` accepts only segment-boundary-safe `/portal` paths (`/portal`, `/portal/...`,
 *    `/portal?...`), rejecting `/portalx` and protocol-relative `//...`.
 */
import { isSystemHost } from './auth-site';

const GRID = process.env.NEXT_PUBLIC_GRID_ORIGIN ?? 'http://localhost:8080';

/** Where to go after: a boundary-safe Portal path from ?next=, else /portal. */
export function nextFrom(search: string): string {
    const next = new URLSearchParams(search).get('next');
    return next !== null && (next === '/portal' || next.startsWith('/portal/') || next.startsWith('/portal?'))
        ? next
        : '/portal';
}

/** Hand the token to the Grid; true when the Grid opened the session. */
export async function completeGoogleSignIn(
    fetcher: typeof fetch = fetch,
    hostname: string | undefined = typeof window !== 'undefined' ? window.location.hostname : undefined,
): Promise<boolean> {
    if (typeof hostname === 'string' && isSystemHost(hostname)) return false;
    const s = await fetcher('/api/auth/session', { cache: 'no-store' });
    if (!s.ok) return false;
    const session = (await s.json()) as { googleIdToken?: unknown } | null;
    const idToken = session?.googleIdToken;
    if (typeof idToken !== 'string' || idToken.length === 0) return false;
    const r = await fetcher(`${GRID}/portal/auth/oauth/google`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id_token: idToken }),
    });
    return r.ok;
}
