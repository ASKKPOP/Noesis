/**
 * Pure aggregation for Portal Inbox `/portal/notifications` (audit B3, P-INBOX-01).
 *
 * Combines real account records already served by the Grid — Nous registrations from
 * `/api/v1/portal/me/overview` and support tickets from `/api/v1/portal/support/tickets` —
 * so the Inbox shows real operator decisions instead of the empty Phase 36 stub.
 */
import { REGISTRATION_LABEL, type OverviewRegistration } from './api/portal-overview';

export interface SupportTicketSummary {
    id: string;
    subject: string;
    status: string;
    created_at: string;
    created_at_ms: number;
    reply_count: number;
    last_activity_ms: number;
}

export interface SupportTicketReply {
    id: string;
    author: string;
    body: string;
    created_at_ms: number;
}

export interface SupportTicketDetail {
    ticket: {
        id: string;
        subject: string;
        message: string;
        status: string;
        created_at_ms: number;
        last_activity_ms: number;
    };
    replies: SupportTicketReply[];
}

export interface InboxItem {
    kind: 'registration' | 'support';
    id: string;
    title: string;
    detail: string;
    status: string;
    meta: string;
    href: string;
    hasReplies: boolean;
    ticketId?: string;
}

export function buildInboxItems(
    registrations: readonly OverviewRegistration[],
    tickets: readonly SupportTicketSummary[],
): InboxItem[] {
    const sortedRegs = [...registrations].sort((a, b) => b.filed_tick - a.filed_tick);
    const sortedTickets = [...tickets].sort((a, b) => b.last_activity_ms - a.last_activity_ms);

    const regItems: InboxItem[] = sortedRegs.map((r) => {
        const label = REGISTRATION_LABEL[r.status] ?? r.status;
        const reason = r.status === 'rejected' && r.reason_code
            ? ` — ${r.reason_code.replace(/_/g, ' ')}`
            : '';
        return {
            kind: 'registration',
            id: `reg:${r.request_id}`,
            title: `Nous registration · ${r.nous_did}`,
            detail: `${label}${reason}`,
            status: r.status,
            meta: `Type ${r.nous_type} · ${r.target_grid} · tick ${r.filed_tick.toLocaleString('en-US')}`,
            href: '/portal/download#my-nous',
            hasReplies: false,
        };
    });

    const ticketItems: InboxItem[] = sortedTickets.map((t) => {
        const replies = Math.max(0, Math.trunc(t.reply_count));
        const replyLabel = replies === 0 ? 'No replies yet' : replies === 1 ? '1 reply' : `${replies} replies`;
        return {
            kind: 'support',
            id: `ticket:${t.id}`,
            title: `Support · ${t.subject}`,
            detail: `${t.status} · ${replyLabel}`,
            status: t.status,
            meta: t.created_at,
            href: '/portal/help/contact',
            hasReplies: replies > 0,
            ticketId: t.id,
        };
    });

    return [...regItems, ...ticketItems];
}
