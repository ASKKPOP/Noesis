/**
 * Portal overview — the dashboard's client for the Portal Manager's read-only routes on the Grid:
 * GET /api/v1/portal-manager/{registrations,did-issuance,audit-chain}.
 *
 * Through systemFetch: the Portal session cookie identifies the operator (no operator header; a
 * 401 goes to sign-in). A refusal maps to a `kind` only — raw error text never reaches the page.
 */
import { systemFetch } from '../system-api';

export type RegistrationStatus = 'pending' | 'approved' | 'rejected';

export interface RegistrationRow {
    application_id: string;
    grid_name: string;
    status: RegistrationStatus;
    civic_did: string | null;
    reason_code: string | null;
    requested_at_tick: number;
    decided_at_tick: number | null;
    /** SHA-256 of the human operator-DID — the raw DID is never returned. */
    human_did_hash: string;
}

export interface RegistrationsResponse {
    grid_name: string;
    applications: RegistrationRow[];
    counts: { pending: number; approved: number; rejected: number; total: number };
    activity: { registrations_total: number; civic_dids_issued: number };
}

/** A recently issued PUBLIC Civic-DID (did:civic:noesis:…) — safe to display raw. */
export interface DidIssuanceRow {
    civic_did: string;
    status: 'active' | 'revoked';
    issued_at_tick: number;
    kind: 'civic';
}

export interface DidIssuanceResponse {
    grid_name: string;
    issued: DidIssuanceRow[];
    counts: { active: number; revoked: number; total: number; nous_active: number };
}

/** A recent audit event — PII-free projection ({ event_type, tick } only). */
export interface AuditChainEvent {
    event_type: string;
    /** The event's number on the audit chain (the Grid sends its id under this name). */
    tick: number;
}

export interface AuditChainResponse {
    integrity: {
        in_memory_length: number | null;
        persisted_max_id: number | null;
        divergence: number | null;
        divergence_threshold: number;
        healthy: boolean;
    };
    recent: AuditChainEvent[];
}

export type PortalManagerErrorKind =
    | 'unauthorized'      // 400 / 401 / 403: this account may not read it
    | 'console_disabled'  // 503 { error: 'portal_manager_disabled' }: the Portal Manager is off on this Grid
    | 'db_unavailable'    // 503 { error: 'db_unavailable' }: the registration store is down
    | 'network';          // no answer, or any other refusal

export interface PortalManagerFetchError {
    readonly kind: PortalManagerErrorKind;
}

export type PortalManagerResult<T> =
    | { ok: true; data: T }
    | { ok: false; error: PortalManagerFetchError };

/** One refusal → its kind. 503 is split by the Grid's code (the console flag vs the store). */
function kindOf(status: number, error: string): PortalManagerErrorKind {
    if (status === 400 || status === 401 || status === 403) return 'unauthorized';
    if (status === 503) return error === 'portal_manager_disabled' ? 'console_disabled' : 'db_unavailable';
    return 'network';
}

async function read<T>(path: string, signal?: AbortSignal): Promise<PortalManagerResult<T>> {
    const r = await systemFetch<T>(path, { signal });
    return r.ok ? { ok: true, data: r.data } : { ok: false, error: { kind: kindOf(r.status, r.error) } };
}

/** The registration log; `status` filters the list to one group (counts stay grid-wide). */
export function fetchRegistrations(status?: RegistrationStatus, signal?: AbortSignal): Promise<PortalManagerResult<RegistrationsResponse>> {
    const qs = status ? `?status=${encodeURIComponent(status)}` : '';
    return read<RegistrationsResponse>(`/api/v1/portal-manager/registrations${qs}`, signal);
}

/** The recently issued Civic-DIDs and their counts. */
export function fetchDidIssuance(signal?: AbortSignal): Promise<PortalManagerResult<DidIssuanceResponse>> {
    return read<DidIssuanceResponse>('/api/v1/portal-manager/did-issuance', signal);
}

/** The latest civic audit events and the chain's integrity. */
export function fetchAuditChain(signal?: AbortSignal): Promise<PortalManagerResult<AuditChainResponse>> {
    return read<AuditChainResponse>('/api/v1/portal-manager/audit-chain', signal);
}
