'use client';

/**
 * Portal overview — the read-only view (D-V3-36: the Portal Manager runs the service and decides
 * nothing here; VOTE-05). Citizenship applications by status and the audit chain's integrity
 * numbers, linking to Registry (/system/grid/registry) and Audit log (/system/grid/audit).
 * Prop-driven for tests.
 */
import Link from 'next/link';
import { Card, DataTable, EmptyState, PageHeader, StatTile, StatusTag, type StatusTone } from '@/components/system';
import type {
    AuditChainResponse, PortalManagerErrorKind,
    RegistrationRow, RegistrationStatus, RegistrationsResponse,
} from '@/lib/api/portal-manager';

export interface PortalManagerViewProps {
    data: RegistrationsResponse | null;
    /** Set when the registrations read was refused. */
    error?: PortalManagerErrorKind;
    loading?: boolean;
    audit?: AuditChainResponse | null;
    auditError?: PortalManagerErrorKind;
}

const STATUS_ORDER: RegistrationStatus[] = ['pending', 'approved', 'rejected'];
const STATUS_LABEL: Record<RegistrationStatus, string> = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected' };
const STATUS_TONE: Record<RegistrationStatus, StatusTone> = { pending: 'warn', approved: 'good', rejected: 'bad' };

const shortHash = (h: string): string => (h.length > 16 ? `${h.slice(0, 8)}…${h.slice(-6)}` : h);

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

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
    return (
        <section className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-base font-semibold" style={{ color: 'var(--sys-text)' }}>{title}</h2>
                {action}
            </div>
            {children}
        </section>
    );
}

const loadingLine = (what: string) => <p className="text-sm" style={{ color: 'var(--sys-muted)' }}>Loading {what}…</p>;

export default function PortalManagerView({ data, error, loading, audit, auditError }: PortalManagerViewProps) {
    return (
        <>
            <PageHeader title="Portal overview"
                description={<>
                    Citizenship applications on the Genesis Grid and audit chain integrity, read-only.
                    Issued Civic-DIDs are listed on <Link href="/system/grid/registry" className="underline" style={{ color: 'var(--sys-terra-text)' }}>Registry</Link>;
                    Nous filings are decided on <Link href="/system/portal-manager/nous-registrations" className="underline" style={{ color: 'var(--sys-terra-text)' }}>Nous registrations</Link>;
                    important build jobs on <Link href="/system/portal-manager/inspections" className="underline" style={{ color: 'var(--sys-terra-text)' }}>Inspections</Link>.
                </>} />

            <div className="space-y-8">
                <Section title="Citizenship applications">
                    {loading ? loadingLine('citizenship applications') : error ? <Refused kind={error} subject="citizenship applications" /> : data ? (
                        <>
                            <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
                                <StatTile label="Citizenship" value={data.activity.registrations_total} />
                                <StatTile label="Civic-DIDs Issued" value={data.activity.civic_dids_issued} href="/system/grid/registry" />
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

                <Section title="Audit chain"
                    action={<Link href="/system/grid/audit" className="text-sm font-medium underline" style={{ color: 'var(--sys-terra-text)' }}>Open Audit log</Link>}>
                    {loading ? loadingLine('the audit chain') : auditError ? <Refused kind={auditError} subject="the audit chain" /> : audit ? (
                        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
                            <StatTile label="In memory" value={audit.integrity.in_memory_length ?? '—'} />
                            <StatTile label="Persisted (last id)" value={audit.integrity.persisted_max_id ?? '—'} />
                            <StatTile label="Divergence" value={audit.integrity.divergence ?? '—'} />
                            <StatTile label="Threshold" value={audit.integrity.divergence_threshold} />
                            <StatTile label="Integrity" value={<StatusTag tone={audit.integrity.healthy ? 'good' : 'bad'}>{audit.integrity.healthy ? 'Healthy' : 'Diverged'}</StatusTag>} />
                        </div>
                    ) : null}
                </Section>
            </div>
        </>
    );
}
