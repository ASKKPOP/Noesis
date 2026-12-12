/**
 * Pure aggregation for Portal Inbox `/portal/notifications` (audit B3 & C7, P-INBOX-01).
 *
 * Combines real account records served by the Grid — Nous registrations and build-job inspection
 * verdicts for the owner's Nous from `/api/v1/portal/me/overview`, plus support tickets from
 * `/api/v1/portal/support/tickets` — so the Inbox shows every operator/crew decision to the owner.
 */
import {
    INSPECTION_LABEL, REGISTRATION_LABEL, type OverviewInspection, type OverviewRegistration,
} from './api/portal-overview';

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
    kind: 'registration' | 'inspection' | 'support';
    id: string;
    title: string;
    detail: string;
    status: string;
    meta: string;
    href: string;
    actionLabel: string;
    hasReplies: boolean;
    ticketId?: string;
}

export function buildInboxItems(
    registrations: readonly OverviewRegistration[],
    tickets: readonly SupportTicketSummary[],
    inspections: readonly OverviewInspection[] = [],
): InboxItem[] {
    const sortedRegs = [...registrations].sort((a, b) => b.filed_tick - a.filed_tick);
    const sortedInsps = [...inspections].sort((a, b) => b.tick - a.tick);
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
            actionLabel: 'Open in Nous for Mac',
            hasReplies: false,
        };
    });

    const inspItems: InboxItem[] = sortedInsps.map((ins) => {
        const label = INSPECTION_LABEL[ins.verdict] ?? ins.verdict;
        const trimmedNote = ins.note?.trim() ?? '';
        const noteText = trimmedNote.length > 0 ? ` — ${trimmedNote}` : '';
        const place = ins.structure_name && ins.structure_name.trim().length > 0
            ? ins.structure_name
            : ins.title;
        const metaParts = [
            ins.parcel_id,
            `contract ${ins.contract_id}`,
            `tick ${ins.tick.toLocaleString('en-US')}`,
        ].filter((x): x is string => Boolean(x));
        return {
            kind: 'inspection',
            id: `insp:${ins.contract_id}`,
            title: `Inspection · ${place} (${ins.nous_did})`,
            detail: `${label}${noteText}`,
            status: ins.verdict,
            meta: metaParts.join(' · '),
            href: '/portal/activity',
            actionLabel: 'View Grid Activity',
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
            actionLabel: 'Open Support',
            hasReplies: replies > 0,
            ticketId: t.id,
        };
    });

    return [...regItems, ...inspItems, ...ticketItems];
}
