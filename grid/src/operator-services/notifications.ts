/**
 * D-SITE-03: notifications for the system users of system.noesiis.com (P-NOTIF-01..04).
 *
 * A notification is addressed to every system user (recipient null) or to one operator id. Read
 * state is a set of (notification id, operator id) rows, so one operator reading never changes what
 * another sees. An operator's muted kinds are hidden from their list and their unread count.
 * Tables system_notifications and system_notification_reads (migration 102).
 */
import { randomUUID } from 'node:crypto';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { logger } from '../util/logger.js';
import { renderNotification, type NotificationKind, type NotificationParams } from './notification-kinds.js';

export interface StoredNotification {
    readonly id: string;
    readonly kind: NotificationKind;
    readonly title: string;
    readonly body: string;
    readonly link: string | null;
    /** null: every system user; else one operator id. */
    readonly recipient: string | null;
    readonly createdAtMs: number;
}

export interface NotificationView {
    readonly id: string;
    readonly kind: NotificationKind;
    readonly title: string;
    readonly body: string;
    readonly link: string | null;
    readonly created_at_ms: number;
    readonly read: boolean;
}

export interface NotificationQuery {
    readonly limit: number;
    readonly unreadOnly: boolean;
    readonly muted: ReadonlySet<NotificationKind>;
}

export interface NotificationList {
    readonly items: NotificationView[];
    readonly unread_count: number;
}

export interface NotificationStore {
    /** False when a notification with this dedupe key exists already (nothing written). */
    add(gridName: string, n: StoredNotification, dedupeKey: string | null): Promise<boolean>;
    list(gridName: string, operatorId: string, q: NotificationQuery): Promise<NotificationList>;
    /** False when no notification with this id is addressed to this operator (nothing written). */
    markRead(gridName: string, operatorId: string, id: string, nowMs: number): Promise<boolean>;
    /** Marks every unread, unmuted notification addressed to this operator; returns how many. */
    markAllRead(gridName: string, operatorId: string, muted: ReadonlySet<NotificationKind>, nowMs: number): Promise<number>;
}

/** P-NOTIF-02: is this notification on this operator's list? */
export const addressedTo = (n: StoredNotification, operatorId: string): boolean =>
    n.recipient === null || n.recipient === operatorId;

/** Newest first; ties by id, descending (the MySQL ORDER BY). */
const newestFirst = (a: StoredNotification, b: StoredNotification): number =>
    b.createdAtMs - a.createdAtMs || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

/** P-NOTIF-02/03, the list itself (pure): `readIds` are the ids this operator has read. */
export function viewFor(all: readonly StoredNotification[], readIds: ReadonlySet<string>, operatorId: string, q: NotificationQuery): NotificationList {
    const shown = all.filter((n) => addressedTo(n, operatorId) && !q.muted.has(n.kind));
    const unread = shown.filter((n) => !readIds.has(n.id));
    const items = (q.unreadOnly ? unread : shown).slice().sort(newestFirst).slice(0, q.limit).map((n) => ({
        id: n.id, kind: n.kind, title: n.title, body: n.body, link: n.link, created_at_ms: n.createdAtMs, read: readIds.has(n.id),
    }));
    return { items, unread_count: unread.length };
}

export function createInMemoryNotificationStore(): NotificationStore {
    const rows = new Map<string, StoredNotification[]>();
    const keys = new Set<string>();
    const reads = new Map<string, Set<string>>(); // operator id → notification ids read
    const of = (g: string): StoredNotification[] => rows.get(g) ?? [];
    const readBy = (op: string): Set<string> => {
        let s = reads.get(op);
        if (!s) reads.set(op, (s = new Set()));
        return s;
    };
    return {
        async add(g, n, dedupeKey) {
            if (dedupeKey !== null) {
                if (keys.has(`${g}\u0000${dedupeKey}`)) return false;
                keys.add(`${g}\u0000${dedupeKey}`);
            }
            rows.set(g, [...of(g), { ...n }]);
            return true;
        },
        async list(g, op, q) {
            return viewFor(of(g), readBy(op), op, q);
        },
        async markRead(g, op, id) {
            const n = of(g).find((x) => x.id === id);
            if (!n || !addressedTo(n, op)) return false;
            readBy(op).add(id);
            return true;
        },
        async markAllRead(g, op, muted) {
            const r = readBy(op);
            let marked = 0;
            for (const n of of(g)) {
                if (!addressedTo(n, op) || muted.has(n.kind) || r.has(n.id)) continue;
                r.add(n.id);
                marked++;
            }
            return marked;
        },
    };
}

interface ListRow extends RowDataPacket {
    id: string; kind: NotificationKind; title: string; body: string; link: string | null;
    created_at_ms: number | string; is_read: number | string;
}

export function createMysqlNotificationStore(pool: Pool): NotificationStore {
    /** WHERE for "addressed to this operator, not muted", with its parameters. */
    const scope = (g: string, op: string, muted: ReadonlySet<NotificationKind>): [string, unknown[]] => {
        const m = [...muted];
        return [
            `n.grid_name = ? AND (n.recipient_operator_id IS NULL OR n.recipient_operator_id = ?)${m.length ? ` AND n.kind NOT IN (${m.map(() => '?').join(', ')})` : ''}`,
            [g, op, ...m],
        ];
    };
    const JOIN = 'LEFT JOIN system_notification_reads r ON r.notification_id = n.id AND r.operator_id = ?';
    return {
        async add(g, n, dedupeKey) {
            // The unique key (grid_name, dedupe_key) refuses a second row for a key: not raised.
            // (Not ON DUPLICATE KEY UPDATE: mysql2 counts found rows, so a no-op update reads as 1.)
            try {
                await pool.query(
                    `INSERT INTO system_notifications
                        (id, grid_name, kind, title, body, link, recipient_operator_id, dedupe_key, created_at_ms)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    [n.id, g, n.kind, n.title, n.body, n.link, n.recipient, dedupeKey, n.createdAtMs],
                );
                return true;
            } catch (err) {
                if ((err as { code?: string } | null)?.code === 'ER_DUP_ENTRY' && dedupeKey !== null) return false;
                throw err;
            }
        },
        async list(g, op, q) {
            const [where, params] = scope(g, op, q.muted);
            const [rows] = await pool.query<ListRow[]>(
                `SELECT n.id, n.kind, n.title, n.body, n.link, n.created_at_ms, (r.notification_id IS NOT NULL) AS is_read
                 FROM system_notifications n ${JOIN}
                 WHERE ${where}${q.unreadOnly ? ' AND r.notification_id IS NULL' : ''}
                 ORDER BY n.created_at_ms DESC, n.id DESC LIMIT ?`,
                [op, ...params, q.limit],
            );
            const [count] = await pool.query<RowDataPacket[]>(
                `SELECT COUNT(*) AS c FROM system_notifications n ${JOIN} WHERE ${where} AND r.notification_id IS NULL`,
                [op, ...params],
            );
            return {
                items: rows.map((r) => ({
                    id: r.id, kind: r.kind, title: r.title, body: r.body, link: r.link ?? null,
                    created_at_ms: Number(r.created_at_ms), read: Number(r.is_read) === 1,
                })),
                unread_count: Number((count[0] as { c: number | string } | undefined)?.c ?? 0),
            };
        },
        async markRead(g, op, id, nowMs) {
            const [found] = await pool.query<RowDataPacket[]>(
                `SELECT 1 FROM system_notifications
                 WHERE grid_name = ? AND id = ? AND (recipient_operator_id IS NULL OR recipient_operator_id = ?) LIMIT 1`,
                [g, id, op],
            );
            if (found.length === 0) return false;
            await pool.query(
                'INSERT IGNORE INTO system_notification_reads (notification_id, operator_id, read_at_ms) VALUES (?, ?, ?)',
                [id, op, nowMs],
            );
            return true;
        },
        async markAllRead(g, op, muted, nowMs) {
            const [where, params] = scope(g, op, muted);
            const [res] = await pool.query(
                `INSERT IGNORE INTO system_notification_reads (notification_id, operator_id, read_at_ms)
                 SELECT n.id, ?, ? FROM system_notifications n ${JOIN} WHERE ${where} AND r.notification_id IS NULL`,
                [op, nowMs, op, ...params],
            );
            return (res as { affectedRows?: number }).affectedRows ?? 0;
        },
    };
}

/** Column bounds of system_notifications (migration 102). */
const clip = (s: string, n: number): string => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);

export interface NotifyTarget {
    readonly gridName: string;
    readonly operatorServices?: { readonly notifications: NotificationStore };
}

/**
 * P-NOTIF-04: raise one notification of `kind` (the producer's one line). Never throws and never
 * delays its caller's answer: a failure is logged. `dedupeKey`: at most one notification per key
 * and Grid (a public route that could be called again and again raises it once).
 */
export function notify<K extends NotificationKind>(
    target: NotifyTarget,
    kind: K,
    params: NotificationParams<K>,
    opts: { readonly recipient?: string; readonly dedupeKey?: string } = {},
): Promise<boolean> {
    const store = target.operatorServices?.notifications;
    if (!store) return Promise.resolve(false);
    const r = renderNotification(kind, params);
    const n: StoredNotification = {
        id: randomUUID(),
        kind,
        title: clip(r.title, 160),
        body: clip(r.body, 600),
        link: r.link === null ? null : clip(r.link, 255),
        recipient: opts.recipient ?? null,
        createdAtMs: Date.now(),
    };
    return store.add(target.gridName, n, opts.dedupeKey ?? null).catch((err: unknown) => {
        logger.warn({ event: 'operator_notification_failed', kind, error_message: (err as Error)?.message }, 'notification not stored');
        return false;
    });
}
