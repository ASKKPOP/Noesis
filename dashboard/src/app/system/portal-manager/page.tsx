'use client';

/**
 * /system/portal-manager — Portal overview: citizenship applications and audit chain integrity,
 * read-only (D-V3-36). Civic-DIDs issued live on Registry (/system/grid/registry); full audit
 * events live on Audit log (/system/grid/audit).
 */
import { useId } from 'react';
import useSWR from 'swr';
import {
    fetchAuditChain, fetchRegistrations,
    type AuditChainResponse, type PortalManagerErrorKind, type PortalManagerResult, type RegistrationsResponse,
} from '@/lib/api/portal-manager';
import PortalManagerView from './PortalManagerView';

type Slice<T> = { data: T | null; error?: PortalManagerErrorKind };
const slice = <T,>(r: PortalManagerResult<T>): Slice<T> => (r.ok ? { data: r.data } : { data: null, error: r.error.kind });

export default function PortalManagerPage() {
    const instanceId = useId();
    const { data, isLoading: loading } = useSWR<{ reg: Slice<RegistrationsResponse>; audit: Slice<AuditChainResponse> }>(
        ['system-portal-manager-overview', instanceId],
        async () => {
            try {
                const [r, a] = await Promise.all([fetchRegistrations(), fetchAuditChain()]);
                return { reg: slice(r), audit: slice(a) };
            } catch {
                return { reg: { data: null, error: 'network' }, audit: { data: null, error: 'network' } };
            }
        },
        { revalidateOnFocus: false, shouldRetryOnError: false },
    );
    const reg = data?.reg ?? { data: null };
    const audit = data?.audit ?? { data: null };

    return (
        <PortalManagerView loading={loading}
            data={reg.data} error={reg.error}
            audit={audit.data} auditError={audit.error} />
    );
}
