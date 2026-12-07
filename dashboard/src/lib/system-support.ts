/**
 * The Support inbox (/system/support): the operator side of the tickets people file on noesiis.com
 * (CONTRACT W1: GET /api/v1/operator/support/tickets, …/:id, POST …/replies | close | reopen).
 */
import { systemFetch } from './system-api';

export type TicketStatus = 'open' | 'closed';
export type TicketFilter = TicketStatus | 'all';

export interface SupportTicket {
    id: string;
    human_did: string;
    subject: string;
    message: string;
    status: TicketStatus;
    created_at_ms: number;
    reply_count: number;
    last_activity_ms: number;
}

export interface SupportReply {
    id: string;
    author: 'operator' | 'user';
    author_id: string;
    body: string;
    created_at_ms: number;
}

export interface TicketList { items: SupportTicket[]; total: number }
export interface TicketThread { ticket: SupportTicket; replies: SupportReply[] }

export const TICKET_PAGE_SIZE = 25;
export const TICKETS_PATH = '/api/v1/operator/support/tickets';

export const ticketsPath = (filter: TicketFilter, offset: number) =>
    `${TICKETS_PATH}?status=${filter}&limit=${TICKET_PAGE_SIZE}&offset=${offset}`;
export const ticketPath = (id: string) => `${TICKETS_PATH}/${encodeURIComponent(id)}`;

/** The Grid's reply limit (P-SUPPORT, REPLY_MAX): it trims, then takes 1..4000 characters. */
export const REPLY_MAX = 4000;

export type ReplyCheck =
    | { ok: true; length: number; remaining: number }
    | { ok: false; length: number; remaining: number; problem: 'empty' | 'too_long' };

/** P-SITEOPS-06: whether the Grid takes `text` as a reply, and the counter shown under the box. */
export function replyCheck(text: string): ReplyCheck {
    const length = text.trim().length;
    const remaining = REPLY_MAX - length;
    if (length === 0) return { ok: false, length, remaining, problem: 'empty' };
    if (length > REPLY_MAX) return { ok: false, length, remaining, problem: 'too_long' };
    return { ok: true, length, remaining };
}

export const sendReply = (id: string, body: string) =>
    systemFetch<{ reply: SupportReply }>(`${ticketPath(id)}/replies`, { method: 'POST', json: { body: body.trim() } });

export const closeTicket = (id: string) => systemFetch<{ ticket: SupportTicket }>(`${ticketPath(id)}/close`, { method: 'POST' });
export const reopenTicket = (id: string) => systemFetch<{ ticket: SupportTicket }>(`${ticketPath(id)}/reopen`, { method: 'POST' });

export function supportRefusalText(error: string): string {
    switch (error) {
        case 'ticket_closed': return 'This ticket was closed, so it takes no reply. Reopen it to answer.';
        case 'ticket_not_found': return 'There is no such ticket.';
        case 'invalid_body': return `A reply needs 1 to ${REPLY_MAX.toLocaleString('en-US')} characters.`;
        case 'network': return 'The Grid did not answer. Check your connection and try again.';
        default: return `The Grid refused this (${error}).`;
    }
}
