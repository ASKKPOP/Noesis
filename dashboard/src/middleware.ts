/**
 * Next.js Edge middleware — host routing.
 *
 * Grid host (D-V3-41, surfaces re-plan G1): on grid.<domain>, /<grid> is the Grid's entry page,
 * rewritten to /g/<grid>.
 *
 * System host (D-SITE-01): system.<domain> serves only the admin site. `/` and every path that is
 * not an admin page, the sign-in flow, Next's own files or a static file go to /system
 * (lib/system-gate.ts, P-SYSGATE-01..03). The session itself is checked by the admin shell: the
 * session cookie belongs to the Grid's host (api.<domain>), so it never reaches this server.
 *
 * Every other host and path passes untouched; /portal pages check their session client-side.
 */

import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { buildSystemRedirectUrl } from '@/lib/auth-site';
import { gridHostRewrite } from '@/lib/grid-host';
import { systemHostRoute } from '@/lib/system-gate';

export function middleware(request: NextRequest): NextResponse {
    const host = request.headers.get('host');
    const { pathname } = request.nextUrl;

    const route = systemHostRoute(host, pathname);
    if (route.kind === 'redirect') {
        // Next needs an absolute Location. nginx speaks plain HTTP behind the TLS load balancer and
        // says so in X-Forwarded-Proto, so the scheme comes from there (strictly allowlisted to
        // http/https, P-EDGE-REDIRECT-01), while the host stays pinned to request.nextUrl.
        const url = buildSystemRedirectUrl(
            request.nextUrl.clone(),
            request.headers.get('x-forwarded-proto'),
            route.to,
        );
        return NextResponse.redirect(url, 307);
    }

    const target = gridHostRewrite(host, pathname);
    if (target) {
        const url = request.nextUrl.clone();
        url.pathname = target;
        return NextResponse.rewrite(url);
    }
    return NextResponse.next();
}

export const config = {
    // Every path but Next's static chunks and images: the system host must see the user site's
    // paths to send them away.
    matcher: ['/((?!_next/static|_next/image).*)'],
};
