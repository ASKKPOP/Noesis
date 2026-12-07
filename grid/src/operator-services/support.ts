/**
 * D-SITE-03: support tickets, the operator side (P-SUPPORT-01..03).
 *
 * A person opens a ticket on noesiis.com (POST /api/v1/portal/support/tickets). A system user reads
 * it, answers it, closes it and may reopen it. The lifecycle is one table: open ⇄ closed; a reply is
 * taken only while the ticket is open; closing a closed ticket or reopening an open one is answered
 * with the ticket as it is and changes nothing. Tables support_tickets (v22, updated_at_ms since 103)
 * and support_ticket_replies (103).
 */
import type { Pool, RowDataPacket } from 'mysql2/promise';

export type TicketStatus = 'open' | 'closed';
export type TicketAction = 'reply' | 'close' | 'reopen';
export type TicketEvent = 'operator.support_replied' | 'operator.support_closed' | 'operator.support_reopened';

export type TicketVerdict =
    | { readonly kind: 'apply'; readonly next: TicketStatus; readonly event: TicketEvent }
    | { readonly kind: 'same' }
    | { readonly kind: 'refuse'; readonly status: 409; readonly error: 'ticket_closed' };

const SAME: TicketVerdict = { kind: 'same' };

/** P-SUPPORT-01: the whole lifecycle. */
export const TICKET_TRANSITIONS: Readonly<Record<TicketStatus, Readonly<Record<TicketAction, TicketVerdict>>>> = {
    open: {
        reply: { kind: 'apply', next: 'open', event: 'operator.support_replied' },
        close: { kind: 'apply', next: 'closed', event: 'operator.support_closed' },
        reopen: SAME,
    },
    closed: {
        reply: { kind: 'refuse', status: 409, error: 'ticket_closed' },
        close: SAME,
        reopen: { kind: 'apply', next: 'open', event: 'operator.support_reopened' },
    },
};

export const REPLY_MAX = 4000;
export const TICKET_LIST_MAX = 200;

export interface TicketView {
    readonly id: string;
    readonly human_did: string;
    readonly subject: string;
    readonly message: string;
    readonly status: TicketStatus;
    readonly created_at_ms: number;
    readonly reply_count: number;
    readonly last_activity_ms: number;
}

export interface ReplyView {
    readonly id: string;
    readonly author: 'operator' | 'user';
    readonly author_id: string;
    readonly body: string;
    readonly created_at_ms: number;
}

export interface NewReply extends ReplyView { readonly ticket_id: string }

export interface SupportStore {
    create(t: { id: string; humanDid: string; subject: string; message: string; nowMs: number }): Promise<void>;
    /** A person's own tickets, newest first. */
    listForPerson(humanDid: string, limit: number): Promise<TicketView[]>;
    list(q: { status: TicketStatus | 'all'; limit: number; offset: number }): Promise<{ items: TicketView[]; total: number }>;
    get(id: string): Promise<{ ticket: TicketView; replies: ReplyView[] } | null>;
    /** Stores the reply only while the ticket is open (one statement); false otherwise. */
    addReply(r: NewReply): Promise<boolean>;
    /** Moves the ticket from `from` to `to` only if it is still `from`; false otherwise. */
    setStatus(id: string, from: TicketStatus, to: TicketStatus, nowMs: number): Promise<boolean>;
}

interface MemTicket { id: string; humanDid: string; subject: string; message: string; status: TicketStatus; createdAtMs: number; updatedAtMs: number | null }

/** Newest activity first; ties by id, descending (the MySQL ORDER BY). */
const byActivity = (a: TicketView, b: TicketView): number =>
    b.last_activity_ms - a.last_activity_ms || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

export function createInMemorySupportStore(): SupportStore {
    const tickets = new Map<string, MemTicket>();
    const replies = new Map<string, ReplyView[]>();
    const view = (t: MemTicket): TicketView => ({
        id: t.id, human_did: t.humanDid, subject: t.subject, message: t.message, status: t.status,
        created_at_ms: t.createdAtMs, reply_count: (replies.get(t.id) ?? []).length,
        last_activity_ms: t.updatedAtMs ?? t.createdAtMs,
    });
    return {
        async create(t) {
            if (tickets.has(t.id)) throw new Error('support_tickets: duplicate key');
            tickets.set(t.id, { id: t.id, humanDid: t.humanDid, subject: t.subject, message: t.message, status: 'open', createdAtMs: t.nowMs, updatedAtMs: null });
        },
        async listForPerson(did, limit) {
            return [...tickets.values()].filter((t) => t.humanDid === did).map(view)
                .sort((a, b) => b.created_at_ms - a.created_at_ms || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)).slice(0, limit);
        },
        async list(q) {
            const all = [...tickets.values()].filter((t) => q.status === 'all' || t.status === q.status).map(view).sort(byActivity);
            return { items: all.slice(q.offset, q.offset + q.limit), total: all.length };
        },
        async get(id) {
            const t = tickets.get(id);
            return t ? { ticket: view(t), replies: [...(replies.get(id) ?? [])] } : null;
        },
        async addReply(r) {
            const t = tickets.get(r.ticket_id);
            if (!t || t.status !== 'open') return false;
            replies.set(r.ticket_id, [...(replies.get(r.ticket_id) ?? []), { id: r.id, author: r.author, author_id: r.author_id, body: r.body, created_at_ms: r.created_at_ms }]);
            t.updatedAtMs = r.created_at_ms;
            return true;
        },
        async setStatus(id, from, to, nowMs) {
            const t = tickets.get(id);
            if (!t || t.status !== from) return false;
            t.status = to;
            t.updatedAtMs = nowMs;
            return true;
        },
    };
}

interface TicketRow extends RowDataPacket {
    id: string; human_did: string; subject: string; message: string; status: TicketStatus;
    created_at_ms: number | string; reply_count: number | string; last_activity_ms: number | string;
}
interface ReplyRow extends RowDataPacket {
    id: string; author: 'operator' | 'user'; author_id: string; body: string; created_at_ms: number | string;
}

const TICKET_COLUMNS = `t.id, t.human_did, t.subject, t.message, t.status,
    ROUND(UNIX_TIMESTAMP(t.created_at) * 1000) AS created_at_ms,
    (SELECT COUNT(*) FROM support_ticket_replies r WHERE r.ticket_id = t.id) AS reply_count,
    COALESCE(t.updated_at_ms, ROUND(UNIX_TIMESTAMP(t.created_at) * 1000)) AS last_activity_ms`;

const toTicket = (r: TicketRow): TicketView => ({
    id: r.id, human_did: r.human_did, subject: r.subject, message: r.message, status: r.status,
    created_at_ms: Number(r.created_at_ms), reply_count: Number(r.reply_count), last_activity_ms: Number(r.last_activity_ms),
});

export function createMysqlSupportStore(pool: Pool): SupportStore {
    return {
        async create(t) {
            await pool.query(
                // created_at from the same clock as updated_at_ms and the replies (the Grid's), so
                // last activity orders on one clock.
                `INSERT INTO support_tickets (id, human_did, subject, message, attachment_url, status, created_at)
                 VALUES (?, ?, ?, ?, NULL, 'open', FROM_UNIXTIME(? / 1000))`,
                [t.id, t.humanDid, t.subject, t.message, t.nowMs],
            );
        },
        async listForPerson(did, limit) {
            const [rows] = await pool.query<TicketRow[]>(
                `SELECT ${TICKET_COLUMNS} FROM support_tickets t WHERE t.human_did = ?
                 ORDER BY t.created_at DESC, t.id DESC LIMIT ?`,
                [did, limit],
            );
            return rows.map(toTicket);
        },
        async list(q) {
            const where = q.status === 'all' ? '' : 'WHERE t.status = ?';
            const params = q.status === 'all' ? [] : [q.status];
            const [rows] = await pool.query<TicketRow[]>(
                `SELECT ${TICKET_COLUMNS} FROM support_tickets t ${where}
                 ORDER BY last_activity_ms DESC, t.id DESC LIMIT ? OFFSET ?`,
                [...params, q.limit, q.offset],
            );
            const [count] = await pool.query<RowDataPacket[]>(`SELECT COUNT(*) AS c FROM support_tickets t ${where}`, params);
            return { items: rows.map(toTicket), total: Number((count[0] as { c: number | string } | undefined)?.c ?? 0) };
        },
        async get(id) {
            const [rows] = await pool.query<TicketRow[]>(`SELECT ${TICKET_COLUMNS} FROM support_tickets t WHERE t.id = ? LIMIT 1`, [id]);
            const t = rows[0];
            if (!t) return null;
            const [rs] = await pool.query<ReplyRow[]>(
                `SELECT id, author, author_id, body, created_at_ms FROM support_ticket_replies
                 WHERE ticket_id = ? ORDER BY created_at_ms ASC, seq ASC`,
                [id],
            );
            return {
                ticket: toTicket(t),
                replies: rs.map((r) => ({ id: r.id, author: r.author, author_id: r.author_id, body: r.body, created_at_ms: Number(r.created_at_ms) })),
            };
        },
        async addReply(r) {
            const [res] = await pool.query(
                `INSERT INTO support_ticket_replies (id, ticket_id, author, author_id, body, created_at_ms)
                 SELECT ?, t.id, ?, ?, ?, ? FROM support_tickets t WHERE t.id = ? AND t.status = 'open'`,
                [r.id, r.author, r.author_id, r.body, r.created_at_ms, r.ticket_id],
            );
            if ((res as { affectedRows?: number }).affectedRows !== 1) return false;
            await pool.query('UPDATE support_tickets SET updated_at_ms = GREATEST(COALESCE(updated_at_ms, 0), ?) WHERE id = ?', [r.created_at_ms, r.ticket_id]);
            return true;
        },
        async setStatus(id, from, to, nowMs) {
            const [res] = await pool.query(
                `UPDATE support_tickets SET status = ?, updated_at_ms = ? WHERE id = ? AND status = ?`,
                [to, nowMs, id, from],
            );
            return (res as { affectedRows?: number }).affectedRows === 1;
        },
    };
}
