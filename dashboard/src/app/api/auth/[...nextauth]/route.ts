import type { NextRequest } from 'next/server';
import { handlers } from '@/auth';
import { isSystemHost } from '@/lib/auth-site';

function isBlockedSystemHost(req: NextRequest): boolean {
    return isSystemHost((req.headers.get('host') ?? '').split(':')[0] ?? '');
}

export async function GET(req: NextRequest): Promise<Response> {
    if (isBlockedSystemHost(req)) {
        return Response.json({ error: 'oauth_disabled_on_system_host' }, { status: 403 });
    }
    return handlers.GET(req);
}

export async function POST(req: NextRequest): Promise<Response> {
    if (isBlockedSystemHost(req)) {
        return Response.json({ error: 'oauth_disabled_on_system_host' }, { status: 403 });
    }
    return handlers.POST(req);
}
