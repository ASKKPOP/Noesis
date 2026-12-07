'use client';

/**
 * /system/portal-manager — Portal overview: the civic registration log, the Civic-DIDs issued and
 * the audit chain, read-only (D-V3-36). The Grid identifies the operator by the session.
 */
import { useEffect, useState } from 'react';
import {
    fetchAuditChain, fetchDidIssuance, fetchRegistrations,
    type AuditChainResponse, type DidIssuanceResponse, type PortalManagerErrorKind, type PortalManagerResult, type RegistrationsResponse,
} from '@/lib/api/portal-manager';
import PortalManagerView from './PortalManagerView';

type Slice<T> = { data: T | null; error?: PortalManagerErrorKind };
const slice = <T,>(r: PortalManagerResult<T>): Slice<T> => (r.ok ? { data: r.data } : { data: null, error: r.error.kind });

export default function PortalManagerPage() {
    const [loading, setLoading] = useState(true);
    const [reg, setReg] = useState<Slice<RegistrationsResponse>>({ data: null });
    const [did, setDid] = useState<Slice<DidIssuanceResponse>>({ data: null });
    const [audit, setAudit] = useState<Slice<AuditChainResponse>>({ data: null });

    useEffect(() => {
        const ac = new AbortController();
        Promise.all([fetchRegistrations(undefined, ac.signal), fetchDidIssuance(ac.signal), fetchAuditChain(ac.signal)])
            .then(([r, d, a]) => { setReg(slice(r)); setDid(slice(d)); setAudit(slice(a)); setLoading(false); })
            .catch((err) => {
                if ((err as { name?: string })?.name === 'AbortError') return;
                setReg({ data: null, error: 'network' }); setDid({ data: null, error: 'network' }); setAudit({ data: null, error: 'network' });
                setLoading(false);
            });
        return () => ac.abort();
    }, []);

    return (
        <PortalManagerView loading={loading}
            data={reg.data} error={reg.error}
            didIssuance={did.data} didError={did.error}
            audit={audit.data} auditError={audit.error} />
    );
}
