'use client';

/**
 * /portal/notifications — Portal Inbox (audit B3 & C7, P-INBOX-01).
 *
 * Replaces the empty Phase 36 in-memory stub reader with live personal records from the Grid:
 *   - Nous registration decisions & pipeline status (GET /api/v1/portal/me/overview)
 *   - Build-job inspection verdicts for the owner's Nous (GET /api/v1/portal/me/overview, audit C7)
 *   - Support tickets and expandable operator replies (GET /api/v1/portal/support/tickets[/:id])
 */
import { useState } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import {
    fetchPortalOverview, type OverviewInspection, type OverviewRegistration,
} from '@/lib/api/portal-overview';
import {
    buildInboxItems, type SupportTicketDetail, type SupportTicketSummary,
} from '@/lib/portal-inbox';

const GRID_ORIGIN = process.env.NEXT_PUBLIC_GRID_ORIGIN ?? 'http://localhost:8080';

const card: React.CSSProperties = {
    background: 'var(--portal-surface)',
    border: '1px solid var(--portal-border)',
    borderRadius: 10,
    padding: 16,
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
};
const mono: React.CSSProperties = { fontFamily: 'var(--mono-portal)', fontSize: 12 };
const link: React.CSSProperties = {
    fontFamily: 'var(--sans-portal)', fontSize: 13, fontWeight: 500,
    color: 'var(--portal-accent)', textDecoration: 'none',
};

type InboxLoad =
    | { ok: true; registrations: OverviewRegistration[]; inspections: OverviewInspection[]; tickets: SupportTicketSummary[] }
    | { ok: false; kind: 'unauthenticated' | 'network' };

async function loadInbox(): Promise<InboxLoad> {
    const [ov, ticketRes] = await Promise.all([
        fetchPortalOverview(),
        fetch(`${GRID_ORIGIN}/api/v1/portal/support/tickets`, { credentials: 'include', cache: 'no-store' })
            .then(async (r) => {
                if (r.status === 401) return { unauth: true as const, tickets: [] as SupportTicketSummary[] };
                if (!r.ok) return { unauth: false as const, tickets: [] as SupportTicketSummary[] };
                const d = (await r.json()) as { tickets?: SupportTicketSummary[] };
                return { unauth: false as const, tickets: d.tickets ?? [] };
            })
            .catch(() => ({ unauth: false as const, tickets: [] as SupportTicketSummary[] })),
    ]);

    if (!ov.ok && ov.error.kind === 'unauthenticated' && ticketRes.unauth) {
        return { ok: false, kind: 'unauthenticated' };
    }
    if (!ov.ok && ov.error.kind === 'network' && ticketRes.tickets.length === 0) {
        return { ok: false, kind: 'network' };
    }
    return {
        ok: true,
        registrations: ov.ok ? ov.data.registrations : [],
        inspections: ov.ok ? (ov.data.inspections ?? []) : [],
        tickets: ticketRes.tickets,
    };
}

function TicketThread({ ticketId }: { ticketId: string }) {
    const { data, isLoading } = useSWR<SupportTicketDetail | null>(
        ['portal-support-ticket', ticketId],
        async () => {
            const r = await fetch(`${GRID_ORIGIN}/api/v1/portal/support/tickets/${encodeURIComponent(ticketId)}`, {
                credentials: 'include', cache: 'no-store',
            });
            if (!r.ok) return null;
            return (await r.json()) as SupportTicketDetail;
        },
    );

    if (isLoading) {
        return <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--muted)' }}>Loading thread…</p>;
    }
    if (!data) {
        return <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--muted)' }}>Could not load ticket details.</p>;
    }

    return (
        <div style={{
            marginTop: 8, paddingTop: 10, borderTop: '1px solid var(--portal-border)',
            display: 'flex', flexDirection: 'column', gap: 8,
        }}>
            <div style={{ fontSize: 13, color: 'var(--ink)', lineHeight: 1.5 }}>
                <strong style={{ color: 'var(--muted)', fontSize: 11, textTransform: 'uppercase' }}>Your message:</strong>{' '}
                {data.ticket.message}
            </div>
            {data.replies.length === 0 ? (
                <p style={{ margin: 0, fontSize: 12, color: 'var(--muted)' }}>No operator replies yet.</p>
            ) : (
                data.replies.map((rep) => (
                    <div key={rep.id} style={{
                        padding: 10, borderRadius: 6, background: 'var(--portal-surface-2)',
                        border: '1px solid var(--portal-border)', fontSize: 13, color: 'var(--ink)', lineHeight: 1.5,
                    }}>
                        <div style={{ ...mono, fontSize: 11, color: 'var(--muted)', marginBottom: 4 }}>
                            {rep.author === 'operator' ? 'Support reply' : rep.author} · {new Date(rep.created_at_ms).toLocaleString('en-US')}
                        </div>
                        {rep.body}
                    </div>
                ))
            )}
        </div>
    );
}

export default function NotificationsPage() {
    const { data, isLoading } = useSWR('portal-inbox-live', loadInbox);
    const [openTicketId, setOpenTicketId] = useState<string | null>(null);

    return (
        <div style={{ padding: '24px 0 40px', maxWidth: 840, display: 'flex', flexDirection: 'column', gap: 16 }}>
            <header>
                <h1 style={{ fontFamily: 'var(--serif)', fontSize: 26, fontWeight: 600, color: 'var(--ink)', margin: '0 0 6px' }}>
                    Inbox
                </h1>
                <p style={{ fontFamily: 'var(--sans-portal)', fontSize: 13, color: 'var(--muted)', margin: 0 }}>
                    Nous registration decisions, build-job inspection verdicts, and support ticket replies from the Grid.
                </p>
            </header>

            {isLoading || data === undefined ? (
                <p style={{ fontSize: 13, color: 'var(--muted)' }}>Loading your Inbox…</p>
            ) : !data.ok ? (
                <section style={card}>
                    <p style={{ margin: 0, fontSize: 13, color: 'var(--muted)' }}>
                        {data.kind === 'unauthenticated' ? (
                            <>Sign in to view your Inbox. <Link href="/portal/auth" style={link}>Sign in</Link></>
                        ) : (
                            'The Grid did not answer. Reload to try again.'
                        )}
                    </p>
                </section>
            ) : (() => {
                const items = buildInboxItems(data.registrations, data.tickets, data.inspections);
                if (items.length === 0) {
                    return (
                        <section style={card}>
                            <p style={{ margin: 0, fontSize: 13, color: 'var(--muted)' }}>
                                No registration updates, inspection verdicts, or support tickets yet.
                            </p>
                            <span style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                                <Link href="/portal/activity" style={link}>View Grid Activity</Link>
                                <Link href="/portal/help/contact" style={link}>Contact Support</Link>
                            </span>
                        </section>
                    );
                }
                return (
                    <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
                        {items.map((item) => {
                            const expanded = item.ticketId !== undefined && openTicketId === item.ticketId;
                            return (
                                <li key={item.id} style={card}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                            <span style={{ fontFamily: 'var(--sans-portal)', fontSize: 14, fontWeight: 600, color: 'var(--ink)', overflowWrap: 'anywhere' }}>
                                                {item.title}
                                            </span>
                                            <span style={{ fontFamily: 'var(--sans-portal)', fontSize: 13, color: 'var(--ink)' }}>
                                                {item.detail}
                                            </span>
                                            <span style={{ ...mono, color: 'var(--muted)' }}>
                                                {item.meta}
                                            </span>
                                        </div>
                                        {item.ticketId ? (
                                            <button
                                                type="button"
                                                onClick={() => setOpenTicketId(expanded ? null : item.ticketId!)}
                                                style={{
                                                    background: 'transparent', border: '1px solid var(--portal-border)',
                                                    borderRadius: 6, padding: '6px 12px', cursor: 'pointer',
                                                    fontFamily: 'var(--sans-portal)', fontSize: 12, fontWeight: 500,
                                                    color: 'var(--portal-accent)',
                                                }}
                                            >
                                                {expanded ? 'Hide thread' : 'View thread'}
                                            </button>
                                        ) : (
                                            <Link href={item.href} style={link}>{item.actionLabel}</Link>
                                        )}
                                    </div>
                                    {expanded && item.ticketId && <TicketThread ticketId={item.ticketId} />}
                                </li>
                            );
                        })}
                    </ul>
                );
            })()}

            <p style={{ margin: 0, display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                <Link href="/portal/activity" style={link}>Grid Activity</Link>
                <Link href="/portal/dashboard" style={link}>← Back to Home</Link>
            </p>
        </div>
    );
}
