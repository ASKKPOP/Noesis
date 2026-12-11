'use client';

/**
 * /system/grid/people/[did] — one person (audit 2026-12-10 C3/C4, P-PERSON-01): the account (no email),
 * the Nous they sponsor, the registrations they filed and their support tickets, from
 * GET /api/v1/grid-manager/humans/:did. Read-only; each list links to its own page.
 */
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, SearchX } from 'lucide-react';
import { Card, EmptyState, PageHeader, StatusTag } from '@/components/system';
import { AsOf, Loaded } from '@/components/system-grid/parts';
import { useSystemData } from '@/lib/use-system-data';
import { formatDateTime } from '@/lib/system-format';
import type { HumanDetail } from '@/lib/grid-oversight';

function decodeSegment(raw: string | string[] | undefined): string {
    const s = Array.isArray(raw) ? raw[0] ?? '' : raw ?? '';
    try { return decodeURIComponent(s); } catch { return s; }
}

const REG_TONE: Record<string, 'warn' | 'info' | 'good' | 'bad'> = { requested: 'warn', polis_pending: 'info', approved: 'good', rejected: 'bad' };
const REG_LABEL: Record<string, string> = { requested: 'Waiting for pre-screen', polis_pending: 'Waiting for Polis review', approved: 'Approved', rejected: 'Rejected' };

function NotWired() {
    return <p className="m-0 text-sm" style={{ color: 'var(--sys-muted)' }}>Not available on this Grid.</p>;
}

export default function GridPersonPage() {
    const did = decodeSegment(useParams<{ did: string }>()?.did);
    const { data, mutate } = useSystemData<HumanDetail>(did ? `/api/v1/grid-manager/humans/${encodeURIComponent(did)}` : null);
    const back = (
        <Link href="/system/grid/people" className="inline-flex items-center gap-1 text-sm font-semibold" style={{ color: 'var(--sys-terra-text)' }}>
            <ArrowLeft size={14} aria-hidden="true" />All people
        </Link>
    );

    if (data && !data.ok && data.status === 404) {
        return (
            <>
                <PageHeader title="Person not found" actions={back} />
                <Card><EmptyState icon={SearchX} title="No person on this Grid has this ID" body={<span className="sys-mono break-all text-xs">{did}</span>} /></Card>
            </>
        );
    }

    return (
        <>
            <PageHeader title="Person" description={<span className="sys-mono break-all text-xs">{did}</span>} actions={back} />
            <Loaded result={data} retry={() => void mutate()}>
                {({ person, nous, registrations, tickets, as_of_ms }) => (
                    <div className="space-y-6">
                        <Card title="Account">
                            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2" style={{ color: 'var(--sys-text)' }}>
                                {([
                                    ['Wallet', person.eth_address ?? '—'],
                                    ['Region', person.region],
                                    ['Joined', formatDateTime(person.created_at_ms)],
                                ] as const).map(([k, v]) => (
                                    <div key={k} className="flex gap-3"><dt className="w-36 shrink-0" style={{ color: 'var(--sys-muted)' }}>{k}</dt><dd className="min-w-0 break-all">{v}</dd></div>
                                ))}
                            </dl>
                            <p className="mb-0 mt-3 text-xs" style={{ color: 'var(--sys-muted)' }}>Email addresses stay private and are not shown.</p>
                        </Card>

                        <Card title="Nous they sponsor">
                            {nous === null ? <NotWired /> : nous.length === 0 ? <p className="m-0 text-sm" style={{ color: 'var(--sys-muted)' }}>None.</p> : (
                                <ul className="m-0 list-none space-y-1 p-0 text-sm">
                                    {nous.map((n) => (
                                        <li key={n}><Link href={`/system/grid/nous/${encodeURIComponent(n)}`} className="sys-mono underline-offset-2 hover:underline" style={{ color: 'var(--sys-text)' }}>{n}</Link></li>
                                    ))}
                                </ul>
                            )}
                        </Card>

                        <Card title="Nous registrations they filed">
                            {registrations === null ? <NotWired /> : registrations.length === 0 ? <p className="m-0 text-sm" style={{ color: 'var(--sys-muted)' }}>None.</p> : (
                                <ul className="m-0 list-none divide-y p-0 text-sm" style={{ borderColor: 'var(--sys-border)' }}>
                                    {registrations.map((r) => (
                                        <li key={r.request_id} className="flex flex-wrap items-baseline gap-3 py-2">
                                            <Link href={`/system/portal-manager/nous-registrations?request=${encodeURIComponent(r.request_id)}`} className="sys-mono underline-offset-2 hover:underline" style={{ color: 'var(--sys-text)' }}>{r.nous_did}</Link>
                                            <span className="text-xs" style={{ color: 'var(--sys-muted)' }}>Type {r.type} · tick {r.filed_tick.toLocaleString('en-US')}</span>
                                            <span className="ml-auto"><StatusTag tone={REG_TONE[r.status] ?? 'info'}>{REG_LABEL[r.status] ?? r.status}{r.status === 'rejected' && r.reason_code ? ` · ${r.reason_code.replace(/_/g, ' ')}` : ''}</StatusTag></span>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </Card>

                        <Card title="Support tickets">
                            {tickets === null ? <NotWired /> : tickets.length === 0 ? <p className="m-0 text-sm" style={{ color: 'var(--sys-muted)' }}>None.</p> : (
                                <ul className="m-0 list-none divide-y p-0 text-sm" style={{ borderColor: 'var(--sys-border)' }}>
                                    {tickets.map((t) => (
                                        <li key={t.id} className="flex flex-wrap items-baseline gap-3 py-2">
                                            <Link href={`/system/support/${encodeURIComponent(t.id)}`} className="font-medium underline-offset-2 hover:underline" style={{ color: 'var(--sys-text)' }}>{t.subject}</Link>
                                            <span className="text-xs" style={{ color: 'var(--sys-muted)' }}>{t.reply_count.toLocaleString()} repl{t.reply_count === 1 ? 'y' : 'ies'} · {formatDateTime(t.last_activity_ms)}</span>
                                            <span className="ml-auto"><StatusTag tone={t.status === 'open' ? 'warn' : 'neutral'}>{t.status === 'open' ? 'Open' : 'Closed'}</StatusTag></span>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </Card>
                        <AsOf ms={as_of_ms} />
                    </div>
                )}
            </Loaded>
        </>
    );
}
