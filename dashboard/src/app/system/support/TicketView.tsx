'use client';

/**
 * One support ticket: the person's message, the answers in order, a reply box (1 to 4,000
 * characters, with a counter), and close or reopen behind a confirmation. A reply to a ticket that
 * was closed meanwhile is refused by the Grid (409) and the page says so.
 */
import { personHref } from '@/lib/grid-oversight';
import { useState } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { useSWRConfig } from 'swr';
import { Button, Card, EmptyState, Modal, Notice, PageHeader, StatusTag, toast, useSystemUser } from '@/components/system';
import { useSystemData } from '@/lib/use-system-data';
import { formatDateTime } from '@/lib/system-format';
import {
    closeTicket, reopenTicket, replyCheck, REPLY_MAX, sendReply, supportRefusalText, ticketPath, TICKETS_PATH,
    type SupportReply, type TicketThread,
} from '@/lib/system-support';

const muted = { color: 'var(--sys-muted)' };

function Message({ who, at, body, mine }: { who: string; at: number; body: string; mine?: boolean }) {
    return (
        <article className="rounded-[var(--sys-radius)] border px-4 py-3"
            style={{ borderColor: 'var(--sys-border)', background: mine ? 'var(--sys-terra-tint)' : '#FFFFFF' }}>
            <header className="mb-1.5 flex flex-wrap items-baseline gap-x-2 text-xs" style={muted}>
                <span className="font-semibold" style={{ color: 'var(--sys-text)' }}>{who}</span>
                <span>{formatDateTime(at)}</span>
            </header>
            <p className="whitespace-pre-wrap text-sm leading-relaxed" style={{ color: 'var(--sys-text)', overflowWrap: 'anywhere' }}>{body}</p>
        </article>
    );
}

export default function TicketView({ id }: { id: string }) {
    const me = useSystemUser();
    const { data, mutate } = useSystemData<TicketThread>(ticketPath(id));
    const { mutate: mutateAll } = useSWRConfig();
    const [text, setText] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [asking, setAsking] = useState<'close' | 'reopen' | null>(null);

    const back = (
        <Link href="/system/support" className="mb-4 inline-flex items-center gap-1.5 text-sm hover:underline" style={{ color: 'var(--sys-terra-text)' }}>
            <ArrowLeft size={14} aria-hidden="true" />Support inbox
        </Link>
    );

    if (data === undefined) return <>{back}<p className="text-sm" style={muted}>Loading…</p></>;
    if (!data.ok) {
        return (
            <>{back}<Card><EmptyState title={data.status === 404 ? 'There is no such ticket' : 'This ticket is not available right now'}
                body={data.status === 404 ? 'It may have been filed on another Grid, or the link is wrong.' : 'The Grid did not answer. Try again in a moment.'} /></Card></>
        );
    }
    const { ticket, replies } = data.data;
    const check = replyCheck(text);
    const open = ticket.status === 'open';

    /** The list, its counts and the Home "waiting on you" figure change with this ticket. */
    const refresh = async () => {
        await mutate();
        await mutateAll((key) => typeof key === 'string' && (key.startsWith(`${TICKETS_PATH}?`) || key === '/api/v1/grid-manager/overview'));
    };

    async function send(e: React.FormEvent) {
        e.preventDefault();
        if (!check.ok) return;
        setBusy(true);
        setError(null);
        const r = await sendReply(ticket.id, text);
        setBusy(false);
        if (r.ok) { setText(''); toast.success('Reply sent'); } else setError(supportRefusalText(r.error));
        await refresh();
    }

    async function step() {
        const action = asking;
        setAsking(null);
        if (!action) return;
        setBusy(true);
        setError(null);
        const r = action === 'close' ? await closeTicket(ticket.id) : await reopenTicket(ticket.id);
        setBusy(false);
        if (r.ok) toast.success(action === 'close' ? 'Ticket closed' : 'Ticket reopened'); else setError(supportRefusalText(r.error));
        await refresh();
    }

    const who = (r: SupportReply) => (r.author === 'user' ? 'The person who asked' : r.author_id === me?.operator_id ? 'You' : 'A system user');

    return (
        <>
            {back}
            <PageHeader title={ticket.subject}
                description={<span className="inline-flex flex-wrap items-center gap-2">
                    <StatusTag tone={open ? 'warn' : 'neutral'}>{open ? 'Open' : 'Closed'}</StatusTag>
                    <span>Filed {formatDateTime(ticket.created_at_ms)} by</span>
                    <Link href={personHref(ticket.human_did)} className="sys-mono text-xs underline-offset-2 hover:underline" style={{ overflowWrap: 'anywhere' }}>{ticket.human_did}</Link>
                </span>}
                actions={open
                    ? <Button variant="secondary" size="sm" disabled={busy} onClick={() => setAsking('close')}>Close ticket</Button>
                    : <Button variant="secondary" size="sm" disabled={busy} onClick={() => setAsking('reopen')}>Reopen ticket</Button>} />
            {error ? <Notice tone="bad">{error}</Notice> : null}
            <div className="max-w-3xl space-y-3" aria-label="Conversation">
                <Message who="The person who asked" at={ticket.created_at_ms} body={ticket.message} />
                {replies.map((r) => <Message key={r.id} who={who(r)} at={r.created_at_ms} body={r.body} mine={r.author === 'operator'} />)}
            </div>
            <div className="mt-6 max-w-3xl">
                {open ? (
                    <Card title="Reply">
                        <form onSubmit={(e) => void send(e)}>
                            <label className="block text-xs font-medium" style={{ color: 'var(--sys-text-2)' }}>
                                Your answer (the person reads it in their account; it is not signed with your name)
                                <textarea aria-label="Reply" value={text} rows={5} onChange={(e) => setText(e.target.value)}
                                    className="mt-1 block w-full rounded-md border bg-white px-2.5 py-1.5 text-sm" style={{ borderColor: check.ok || check.problem === 'empty' ? 'var(--sys-border)' : 'var(--sys-danger)', color: 'var(--sys-text)' }} />
                            </label>
                            <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
                                <span className="text-xs" data-testid="reply-counter" style={{ color: !check.ok && check.problem === 'too_long' ? 'var(--sys-danger)' : 'var(--sys-muted)' }}>
                                    {check.length.toLocaleString('en-US')} / {REPLY_MAX.toLocaleString('en-US')}
                                    {!check.ok && check.problem === 'too_long' ? ` · ${(-check.remaining).toLocaleString('en-US')} too many` : ''}
                                </span>
                                <Button type="submit" disabled={busy || !check.ok}>{busy ? 'Sending…' : 'Send reply'}</Button>
                            </div>
                        </form>
                    </Card>
                ) : (
                    <Card><p className="text-sm" style={{ color: 'var(--sys-text-2)' }}>This ticket is closed. Reopen it to answer again.</p></Card>
                )}
            </div>
            <Modal open={asking !== null} onClose={() => setAsking(null)} title={asking === 'close' ? 'Close this ticket?' : 'Reopen this ticket?'}
                footer={<>
                    <Button variant="secondary" onClick={() => setAsking(null)}>Cancel</Button>
                    <Button onClick={() => void step()}>{asking === 'close' ? 'Close ticket' : 'Reopen ticket'}</Button>
                </>}>
                <p>{asking === 'close'
                    ? 'A closed ticket takes no more replies until someone reopens it. The person still sees every answer.'
                    : 'The ticket goes back to the open list and can be answered again.'}</p>
            </Modal>
        </>
    );
}
