// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { middleware } from './middleware';

function req(url: string, host: string, proto?: string): NextRequest {
    const headers = new Headers({ host });
    if (proto) headers.set('x-forwarded-proto', proto);
    return new NextRequest(url, { headers });
}

describe('middleware on the system host', () => {
    it('sends the user site to /system with an absolute https Location behind the proxy', () => {
        for (const path of ['/', '/portal', '/grid', '/systemx']) {
            const res = middleware(req(`http://system.noesiis.com${path}`, 'system.noesiis.com', 'https'));
            expect(res.status).toBe(307);
            expect(res.headers.get('location')).toBe('https://system.noesiis.com/system');
        }
    });

    it('keeps the port of a local system host and falls back to the request scheme', () => {
        const res = middleware(req('http://system.localhost:3001/portal', 'system.localhost:3001'));
        expect(res.headers.get('location')).toBe('http://system.localhost:3001/system');
    });

    it('lets admin pages and the sign-in flow through, and leaves other hosts alone', () => {
        for (const path of ['/system', '/system/portal-manager', '/portal/auth']) {
            expect(middleware(req(`http://system.noesiis.com${path}`, 'system.noesiis.com', 'https')).headers.get('location')).toBeNull();
        }
        expect(middleware(req('http://noesiis.com/portal', 'noesiis.com', 'https')).headers.get('location')).toBeNull();
    });
});
