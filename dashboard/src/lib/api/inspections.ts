/**
 * D-MONEY-12 — the Portal administrator's inspections of IMPORTANT build jobs (energy or safety
 * parts, government halls, a budget above a Polis-law value). The administrator decides; the Portal
 * signs with its own server-held key. Auth is the Portal session cookie (tier-5 operator).
 *   GET  {GRID}/api/v1/portal-manager/inspections
 *   POST {GRID}/api/v1/portal-manager/inspections/:contractId   {verdict, note}
 */
const GRID_ORIGIN = (): string => process.env.NEXT_PUBLIC_GRID_ORIGIN ?? '';

export interface ImportantJob {
    contract_id: string;
    /** The Nous holding the job (audit C2: the row links to it). */
    winner_did: string | null;
    parcel_id: string | null;
    structure_name: string | null;
    title: string;
    spec: string;
    function_type: string;
    important_reason: 'energy_safety' | 'government_hall' | 'budget' | null;
    budget_wei: string;
}

export interface VerdictResult {
    verdict: 'pass' | 'fail';
    fired: boolean;
    hall_built: boolean;
    paid_wei: string;
    paid_to_debts_wei: string;
    paid_to_worker_wei: string;
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; code: string; status?: number };

async function call<T>(path: string, init?: RequestInit): Promise<ApiResult<T>> {
    let resp: Response;
    try {
        resp = await fetch(`${GRID_ORIGIN()}${path}`, { credentials: 'include', ...init, headers: { accept: 'application/json', ...(init?.body ? { 'content-type': 'application/json' } : {}) } });
    } catch {
        return { ok: false, code: 'network' };
    }
    let body: unknown = null;
    try { body = await resp.json(); } catch { /* no body */ }
    if (!resp.ok) return { ok: false, code: String((body as { error?: string } | null)?.error ?? `http_${resp.status}`), status: resp.status };
    return { ok: true, data: body as T };
}

export const fetchImportantJobs = () => call<{ jobs: ImportantJob[]; count: number }>('/api/v1/portal-manager/inspections');

export const decideInspection = (contractId: string, verdict: 'pass' | 'fail', note: string) =>
    call<VerdictResult>(`/api/v1/portal-manager/inspections/${encodeURIComponent(contractId)}`, {
        method: 'POST', body: JSON.stringify({ verdict, note }),
    });

/** Plain words for the Grid's refusal codes. */
export function inspectionRefusalText(code: string): string {
    switch (code) {
        case 'not_operator': case 'operator_scope_required': return 'Only a Portal administrator (tier-5 operator) can inspect important jobs.';
        case 'portal_session_required': return 'Sign in to the Portal first.';
        case 'portal_manager_disabled': return 'The Portal Manager is switched off on this Grid.';
        case 'invalid_note': return 'Write a note: what you checked, and why it passes or fails.';
        case 'contract_not_built': return 'This job is no longer waiting for inspection.';
        case 'routine_job_crew_inspects': return 'This is a routine job; the Grid Builder Crew inspects it.';
        case 'verdict_older_than_build': return 'The job was rebuilt since; reload and inspect again.';
        default: return `The Grid refused: ${code.replace(/_/g, ' ')}.`;
    }
}

/**
 * P-INSPNOTE-01 (audit C2), the same rule as the Grid's `portalVerdictNoteOk`: a pass may go
 * without a note; a fail needs one that says why; a note is at most 500 characters.
 */
export function canSendVerdict(verdict: 'pass' | 'fail', note: string): boolean {
    if (note.length > 500) return false;
    return verdict === 'pass' || note.trim().length > 0;
}
