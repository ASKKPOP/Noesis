'use client';

/**
 * The Support inbox (/system/support): the tickets people filed on noesiis.com, open ones first by
 * default, newest activity first (the Grid's order), 25 a page. A row opens its ticket.
 */
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Card, DataTable, EmptyState, PageHeader, Pagination, StatusTag } from '@/components/system';
import { useSystemData } from '@/lib/use-system-data';
import { formatDateTime } from '@/lib/system-format';
import { TICKET_PAGE_SIZE, ticketsPath, type SupportTicket, type TicketFilter, type TicketList } from '@/lib/system-support';

const FILTERS: { value: TicketFilter; label: string }[] = [
    { value: 'open', label: 'Open' },
    { value: 'closed', label: 'Closed' },
    { value: 'all', label: 'All' },
];

export const shortDid = (did: string) => (did.length > 28 ? `${did.slice(0, 20)}…${did.slice(-6)}` : did);

export default function SupportInbox() {
    const router = useRouter();
    const [filter, setFilter] = useState<TicketFilter>('open');
    const [offset, setOffset] = useState(0);
    const { data } = useSystemData<TicketList>(ticketsPath(filter, offset), 60_000);
    const list = data?.ok ? data.data : null;

    const choose = (f: TicketFilter) => { setFilter(f); setOffset(0); };

    return (
        <>
            <PageHeader title="Support inbox"
                description="Questions people sent from their noesiis.com account. Open one to read it, answer, and close it when it is done." />
            <div className="mb-4 flex flex-wrap items-center gap-2" role="group" aria-label="Status">
                {FILTERS.map((f) => (
                    <button key={f.value} type="button" onClick={() => choose(f.value)} aria-pressed={filter === f.value}
                        className="rounded-full border px-3 py-1 text-xs font-semibold"
                        style={filter === f.value
                            ? { background: 'var(--sys-terra-tint)', borderColor: 'var(--sys-terra)', color: 'var(--sys-terra-text)' }
                            : { background: '#FFFFFF', borderColor: 'var(--sys-border)', color: 'var(--sys-text-2)' }}>
                        {f.label}
                    </button>
                ))}
                {list ? <span className="text-xs" style={{ color: 'var(--sys-muted)' }}>{list.total.toLocaleString()} ticket{list.total === 1 ? '' : 's'}</span> : null}
            </div>
            <Card flush>
                {data === undefined ? (
                    <p className="px-4 py-10 text-center text-sm" style={{ color: 'var(--sys-muted)' }}>Loading…</p>
                ) : list === null ? (
                    <EmptyState title="The inbox is not available right now" body="The Grid did not answer. Try again in a moment." />
                ) : (
                    <>
                        <DataTable<SupportTicket> caption="Support tickets" rows={list.items} rowKey={(t) => t.id}
                            onRowClick={(t) => router.push(`/system/support/${encodeURIComponent(t.id)}`)}
                            empty={<EmptyState title={filter === 'open' ? 'No open tickets' : 'No tickets'} body="A ticket shows here when someone asks for help from their account." />}
                            columns={[
                                { key: 'subject', header: 'Subject', render: (t) => (
                                    <span className="block min-w-0">
                                        <span className="block font-medium">{t.subject}</span>
                                        <span className="block truncate text-xs" style={{ color: 'var(--sys-text-2)', maxWidth: '48ch' }}>{t.message}</span>
                                    </span>
                                ) },
                                { key: 'from', header: 'From', mono: true, render: (t) => shortDid(t.human_did) },
                                { key: 'status', header: 'Status', render: (t) => <StatusTag tone={t.status === 'open' ? 'warn' : 'neutral'}>{t.status === 'open' ? 'Open' : 'Closed'}</StatusTag> },
                                { key: 'replies', header: 'Replies', align: 'right', render: (t) => t.reply_count.toLocaleString() },
                                { key: 'activity', header: 'Last activity', render: (t) => formatDateTime(t.last_activity_ms) },
                            ]} />
                        <Pagination total={list.total} limit={TICKET_PAGE_SIZE} offset={offset} onChange={setOffset} />
                    </>
                )}
            </Card>
        </>
    );
}
