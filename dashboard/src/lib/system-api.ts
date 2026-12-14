/**
 * systemFetch — the admin site's one way to call the Grid (system.<domain>, D-SITE-01).
 *
 * The browser calls the Grid (NEXT_PUBLIC_GRID_ORIGIN, api.<domain>) with `credentials: 'include'`,
 * so the httpOnly Portal session cookie identifies the operator; the Grid resolves who they are.
 * No operator header is sent (x-operator-tier is retired). A 401 means the session is gone: the
 * page goes to the sign-in page and comes back here after. The border's own 401
 * (immigration_required) is not a sign-in problem and is returned like any other refusal.
 */
import { isImmigrationRefusal } from './immigration-refusal';
import { goSignIn } from './system-redirect';
import type { Overview } from './grid-oversight';

export type SystemResult<T> =
    | { ok: true; data: T; overviewStartedMs?: number }
    /** `status` 0: the request got no answer (network, CORS). `error`: the Grid's `{ error }` code. */
    | { ok: false; status: number; error: string };

export const gridOrigin = (): string => process.env.NEXT_PUBLIC_GRID_ORIGIN ?? 'http://localhost:8080';

export interface SystemFetchInit extends Omit<RequestInit, 'body' | 'credentials'> {
    /** A JSON body; sent with content-type application/json. */
    json?: unknown;
    /** Leave a 401 to the caller instead of going to sign in (the shell's own whoami check). */
    keepUnauthorized?: boolean;
}

export async function systemFetch<T>(path: string, init: SystemFetchInit = {}): Promise<SystemResult<T>> {
    const { json, keepUnauthorized, headers, ...rest } = init;
    // Cache the local start with this overview so a remount cannot restart its freshness window.
    const overview = path === '/api/v1/grid-manager/overview' ? { overviewStartedMs: Date.now() } : {};
    let resp: Response;
    try {
        resp = await fetch(`${gridOrigin()}${path}`, {
            ...rest,
            credentials: 'include',
            headers: {
                accept: 'application/json',
                ...(json !== undefined ? { 'content-type': 'application/json' } : {}),
                ...(headers as Record<string, string> | undefined),
            },
            ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
        });
    } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') throw err;
        return { ok: false, status: 0, error: 'network' };
    }

    let body: unknown = null;
    try { body = await resp.json(); } catch { /* an empty or non-JSON answer */ }

    if (resp.ok) return { ok: true, data: body as T, ...overview };
    const error = typeof (body as { error?: unknown } | null)?.error === 'string' ? (body as { error: string }).error : `http_${resp.status}`;
    if (resp.status === 401 && !keepUnauthorized && !isImmigrationRefusal(401, body) && typeof window !== 'undefined') goSignIn();
    return { ok: false, status: resp.status, error };
}

// ── Shapes of the Grid routes the shell reads (CONTRACT: W1 operator services, W2 oversight) ──

/** GET /api/v1/operator/whoami */
export interface Whoami {
    operator_id: string;
    did: string;
    email: string | null;
    tier: 1 | 2 | 3 | 4 | 5;
    super_user: boolean;
}

export interface GenesisDuty {
    name: 'Sophia' | 'Hermes' | 'Themis';
    checked_at_ms: number | null;
    focus: 'registrations' | 'inspections' | 'support' | 'clock' | 'idle' | 'hold' | null;
    active: boolean;
}

/** GET /api/v1/grid-manager/overview */
export interface GridOverview extends Overview {
    genesis_duty?: GenesisDuty[];
}

/** GET /api/v1/operator/system-settings */
export interface SystemSettingsResponse {
    settings: { maintenance_notice: string; help_contact: string };
    updated_at_ms: number | null;
    updated_by: string | null;
}
