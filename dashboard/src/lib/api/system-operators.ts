/**
 * System users: the people who may run the administration site (system.<domain>). A super user
 * (named in the Grid's .env, fixed) adds or removes the others, each with a permission tier.
 * Auth is the Portal session cookie.
 *   GET    {GRID}/api/v1/portal-manager/system-operators                 → { operators: SystemOperator[] }
 *   POST   {GRID}/api/v1/portal-manager/system-operators   {email, tier, note} → { ok, operator_id, tier }
 *   DELETE {GRID}/api/v1/portal-manager/system-operators/:operatorId     → { ok }
 */
import type { ApiResult } from './brain-pq-rebind';

const GRID_ORIGIN = (): string => process.env.NEXT_PUBLIC_GRID_ORIGIN ?? '';
const BASE = '/api/v1/portal-manager/system-operators';

export type Tier = 1 | 2 | 3 | 4 | 5;

export interface SystemOperator {
    operator_id: string;
    tier: Tier;
    /** 'env': a super user from the Grid's .env (cannot be removed here); 'db': added on this page. */
    source: 'env' | 'db';
    email: string | null;
    did_hash: string;
    added_at_ms: number | null;
    added_by_operator_id: string | null;
}

export interface OperatorAdded { ok: true; operator_id: string; tier: Tier }

async function call<T>(path: string, init: RequestInit): Promise<ApiResult<T>> {
    let resp: Response;
    try {
        const headers = new Headers({ accept: 'application/json' });
        if (init.body != null) headers.set('content-type', 'application/json');
        resp = await fetch(`${GRID_ORIGIN()}${path}`, { credentials: 'include', ...init, headers });
    } catch {
        return { ok: false, code: 'network' };
    }
    let body: unknown = null;
    try { body = await resp.json(); } catch { /* no body */ }
    if (!resp.ok) return { ok: false, code: String((body as { error?: string } | null)?.error ?? `http_${resp.status}`), status: resp.status };
    return { ok: true, data: body as T };
}

export async function listSystemOperators(): Promise<ApiResult<SystemOperator[]>> {
    const r = await call<{ operators: SystemOperator[] }>(BASE, { method: 'GET' });
    return r.ok ? { ok: true, data: r.data.operators } : r;
}

export function addSystemOperator(email: string, tier: Tier, note: string): Promise<ApiResult<OperatorAdded>> {
    return call<OperatorAdded>(BASE, { method: 'POST', body: JSON.stringify({ email, tier, note }) });
}

export function removeSystemOperator(operatorId: string): Promise<ApiResult<{ ok: true }>> {
    return call<{ ok: true }>(`${BASE}/${encodeURIComponent(operatorId)}`, { method: 'DELETE' });
}

/** Plain words for the Grid's refusal codes. */
export function refusalText(code: string): string {
    switch (code) {
        case 'super_user_required': return 'Only a super user can add or remove system users.';
        case 'no_account_for_email': return 'No noesiis.com account has this email. Ask them to sign up on noesiis.com first.';
        case 'super_user': return 'This person is a super user already.';
        case 'already_operator': return 'This person is a system user already.';
        case 'super_user_fixed': return 'A super user is set in the Grid’s settings and cannot be removed here.';
        case 'not_found': return 'This system user is no longer there.';
        case 'portal_manager_disabled': return 'The Portal Manager is switched off on this Grid.';
        case 'not_operator': return 'Only a system user can open this page.';
        case 'unauthorized': case 'portal_session_required': return 'Sign in to the Portal first.';
        case 'invalid_email': return 'Write a whole email address.';
        case 'invalid_tier': return 'Pick a permission from H1 to H5.';
        case 'invalid_note': return 'Write a note: who this is, and why they need access.';
        case 'network': return 'The Grid could not be reached.';
        default: return `The Grid refused: ${code.replace(/_/g, ' ')}.`;
    }
}
