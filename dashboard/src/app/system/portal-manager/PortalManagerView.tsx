'use client';

/**
 * Portal overview — the read-only view (D-V3-36: the Portal Manager runs the service and decides
 * nothing here; VOTE-05). Registrations by status, the Civic-DIDs issued and the audit chain's
 * health, from data the page fetched. Prop-driven for tests.
 */
import Link from 'next/link';
import { Card, DataTable, EmptyState, PageHeader, StatTile, StatusTag, type StatusTone } from '@/components/system';
import type {
    AuditChainEvent, AuditChainResponse, DidIssuanceResponse, DidIssuanceRow, PortalManagerErrorKind,
    RegistrationRow, RegistrationStatus, RegistrationsResponse,
} from '@/lib/api/portal-manager';

export interface PortalManagerViewProps {
    data: RegistrationsResponse | null;
    /** Set when the registrations read was refused. */
    error?: PortalManagerErrorKind;
    loading?: boolean;
    didIssuance?: DidIssuanceResponse | null;
    didError?: PortalManagerErrorKind;
    audit?: AuditChainResponse | null;
    auditError?: PortalManagerErrorKind;
}

const STATUS_ORDER: RegistrationStatus[] = ['pending', 'approved', 'rejected'];
const STATUS_LABEL: Record<RegistrationStatus, string> = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected' };
const STATUS_TONE: Record<RegistrationStatus, StatusTone> = { pending: 'warn', approved: 'good', rejected: 'bad' };

const shortHash = (h: string): string => (h.length > 16 ? `${h.slice(0, 8)}…${h.slice(-6)}` : h);
const truncMid = (v: string): string => (v.length > 30 ? `${v.slice(0, 20)}…${v.slice(-8)}` : v);

/** What a refused section says. No internal names: the reader is an operator, not a deployer. */
function refusal(kind: PortalManagerErrorKind, subject: string): string {
    switch (kind) {
        case 'unauthorized': return `Your account does not have permission to view ${subject}.`;
        case 'console_disabled': return `The Portal Manager is turned off on this Grid, so ${subject} cannot be shown.`;
        case 'db_unavailable': return `${subject.charAt(0).toUpperCase()}${subject.slice(1)} is not available right now.`;
        default: return `Could not load ${subject}. Try again in a moment.`;
    }
}

function Refused({ kind, subject }: { kind: PortalManagerErrorKind; subject: string }) {
    return <Card><EmptyState title={refusal(kind, subject)} /></Card>;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
    return (
        <section className="space-y-3">
            <h2 className="text-base font-semibold" style={{ color: 'var(--sys-text)' }}>{title}</h2>
            {children}
        </section>
    );
}

const loadingLine = (what: string) => <p className="text-sm" style={{ color: 'var(--sys-muted)' }}>Loading {what}…</p>;

export default function PortalManagerView({ data, error, loading, didIssuance, didError, audit, auditError }: PortalManagerViewProps) {
    return (
        <>
            <PageHeader title="Portal overview"
                description={<>
                    Citizenship applications on the Genesis Grid, the Civic-DIDs issued and the audit chain, read-only.
                    Nous filings are decided on <Link href="/system/portal-manager/nous-registrations" className="underline" style={{ color: 'var(--sys-terra-text)' }}>Nous registrations</Link>;
                    important build jobs on <Link href="/system/portal-manager/inspections" className="underline" style={{ color: 'var(--sys-terra-text)' }}>Inspections</Link>.
                </>} />

            <div className="space-y-8">
                <Section title="Citizenship applications">
                    {loading ? loadingLine('citizenship applications') : error ? <Refused kind={error} subject="citizenship applications" /> : data ? (
                        <>
                            <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
                                <StatTile label="Citizenship" value={data.activity.registrations_total} />
                                <StatTile label="Civic-DIDs Issued" value={data.activity.civic_dids_issued} />
                                {STATUS_ORDER.map((s) => <StatTile key={s} label={STATUS_LABEL[s]} value={data.counts[s]} />)}
                            </div>
                            <Card flush>
                                <DataTable<RegistrationRow> caption="Citizenship applications" rows={data.applications} rowKey={(r) => r.application_id}
                                    empty={<EmptyState title="No citizenship applications on record." />}
                                    columns={[
                                        { key: 'who', header: 'Person (hash)', mono: true, render: (r) => <span title={r.human_did_hash}>{shortHash(r.human_did_hash)}</span> },
                                        { key: 'tick', header: 'Requested', render: (r) => `tick ${r.requested_at_tick.toLocaleString()}` },
                                        { key: 'reason', header: 'Reason', mono: true, render: (r) => r.reason_code ?? '—' },
                                        { key: 'status', header: 'Status', render: (r) => <StatusTag tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</StatusTag> },
                                    ]} />
                            </Card>
                        </>
                    ) : null}
                </Section>

                <Section title="Civic-DIDs issued">
                    {loading ? loadingLine('DID issuance') : didError ? <Refused kind={didError} subject="the DID issuance log" /> : didIssuance ? (
                        <>
                            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                                <StatTile label="Active" value={didIssuance.counts.active} />
                                <StatTile label="Revoked" value={didIssuance.counts.revoked} />
                                <StatTile label="Total" value={didIssuance.counts.total} />
                                <StatTile label="Nous Active" value={didIssuance.counts.nous_active} />
                            </div>
                            <Card flush>
                                <DataTable<DidIssuanceRow> caption="Civic-DIDs issued" rows={didIssuance.issued} rowKey={(r) => r.civic_did}
                                    empty={<EmptyState title="No Civic-DIDs issued on record." />}
                                    columns={[
                                        { key: 'did', header: 'Civic-DID', mono: true, render: (r) => <span title={r.civic_did}>{truncMid(r.civic_did)}</span> },
                                        { key: 'tick', header: 'Issued', render: (r) => `tick ${r.issued_at_tick.toLocaleString()}` },
                                        { key: 'status', header: 'Status', render: (r) => <StatusTag tone={r.status === 'active' ? 'good' : 'bad'}>{r.status === 'active' ? 'Active' : 'Revoked'}</StatusTag> },
                                    ]} />
                            </Card>
                        </>
                    ) : null}
                </Section>

                <Section title="Audit chain">
                    {loading ? loadingLine('the audit chain') : auditError ? <Refused kind={auditError} subject="the audit chain" /> : audit ? (
                        <>
                            <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
                                <StatTile label="In memory" value={audit.integrity.in_memory_length ?? '—'} />
                                <StatTile label="Persisted (last id)" value={audit.integrity.persisted_max_id ?? '—'} />
                                <StatTile label="Divergence" value={audit.integrity.divergence ?? '—'} />
                                <StatTile label="Threshold" value={audit.integrity.divergence_threshold} />
                                <StatTile label="Integrity" value={<StatusTag tone={audit.integrity.healthy ? 'good' : 'bad'}>{audit.integrity.healthy ? 'Healthy' : 'Diverged'}</StatusTag>} />
                            </div>
                            <Card flush>
                                <DataTable<AuditChainEvent & { i: number }> caption="Recent civic audit events"
                                    rows={audit.recent.map((e, i) => ({ ...e, i }))} rowKey={(e) => `${e.event_type}-${e.tick}-${e.i}`}
                                    empty={<EmptyState title="No recent civic audit events." />}
                                    columns={[
                                        { key: 'type', header: 'Event', mono: true, render: (e) => e.event_type },
                                        { key: 'n', header: 'Chain #', align: 'right', render: (e) => `#${e.tick}` },
                                    ]} />
                            </Card>
                        </>
                    ) : null}
                </Section>
            </div>
        </>
    );
}
