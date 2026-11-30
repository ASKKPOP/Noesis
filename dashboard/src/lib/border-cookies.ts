/**
 * Server components read inside Grid routes from the Next server, not the browser, so the browser's
 * cookies do not travel by themselves. The border's pass (`noesis_pass`, set with Domain=<domain> so this
 * host receives it too) and the Portal session (`noesis_portal_token`) are forwarded as a Cookie header,
 * exactly as the notifications page forwards the session. Nothing else is forwarded.
 */
import { cookies } from 'next/headers';

const FORWARDED = ['noesis_pass', 'noesis_portal_token'] as const;

export async function borderCookieHeaders(): Promise<Record<string, string>> {
    const store = await cookies();
    const parts = FORWARDED.flatMap((name) => {
        const v = store.get(name)?.value;
        return v ? [`${name}=${v}`] : [];
    });
    return parts.length > 0 ? { Cookie: parts.join('; ') } : {};
}
