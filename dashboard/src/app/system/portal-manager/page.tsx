'use client';

/**
 * /system/portal-manager — Portal overview: citizenship applications and audit chain integrity,
 * read-only (D-V3-36). Civic-DIDs issued live on Registry (/system/grid/registry); full audit
 * events live on Audit log (/system/grid/audit).
 */
import { useEffect, useState } from 'react';
import {
    fetchAuditChain, fetchRegistrations,
    type AuditChainResponse, type PortalManagerErrorKind, type PortalManagerResult, type RegistrationsResponse,
} from '@/lib/api/portal-manager';
import PortalManagerView from './PortalManagerView';

type Slice<T> = { data: T | null; error?: PortalManagerErrorKind };
const slice = <T,>(r: PortalManagerResult<T>): Slice<T> => (r.ok ? { data: r.data } : { data: null, error: r.error.kind });

export default function PortalManagerPage() {
    const [loading, setLoading] = useState(true);
    const [reg, setReg] = useState<Slice<RegistrationsResponse>>({ data: null });
    const [audit, setAudit] = useState<Slice<AuditChainResponse>>({ data: null });

    useEffect(() => {
        const ac = new AbortController();
        Promise.all([fetchRegistrations(undefined, ac.signal), fetchAuditChain(ac.signal)])
            .then(([r, a]) => { setReg(slice(r)); setAudit(slice(a)); setLoading(false); })
            .catch((err) => {
                if ((err as { name?: string })?.name === 'AbortError') return;
                setReg({ data: null, error: 'network' }); setAudit({ data: null, error: 'network' });
                setLoading(false);
            });
        return () => ac.abort();
    }, []);

    return (
        <PortalManagerView loading={loading}
            data={reg.data} error={reg.error}
            audit={audit.data} auditError={audit.error} />
    );
}
