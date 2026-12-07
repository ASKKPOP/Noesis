'use client';

/**
 * Operator notifications on the admin site (CONTRACT W1: GET /api/v1/operator/notifications,
 * POST …/:id/read, POST …/read-all). The bell polls every 30 s, as the EMR does; the
 * /system/notifications page reads the same hook.
 */
import { useSystemData } from './use-system-data';
import { systemFetch } from './system-api';

/** The Grid's NotificationKind registry, with the words a person reads for each. */
export const NOTIFICATION_KINDS = {
    'nous_registration.filed': 'Nous registration filed',
    'inspection.requested': 'Inspection requested',
    'support.ticket_opened': 'Support ticket opened',
    'system_user.added': 'System user added',
    'brain_key.requested': 'Brain key requested',
    'grid.started': 'Grid started',
} as const;

export type NotificationKind = keyof typeof NOTIFICATION_KINDS;

export interface OperatorNotification {
    id: string;
    kind: NotificationKind;
    title: string;
    body: string;
    link: string | null;
    created_at_ms: number;
    read: boolean;
}

export interface NotificationsResponse {
    items: OperatorNotification[];
    unread_count: number;
}

export const NOTIFICATIONS_POLL_MS = 30_000;

export const notificationKindLabel = (kind: string): string =>
    (NOTIFICATION_KINDS as Record<string, string>)[kind] ?? kind;

export function useNotifications(limit = 50, refreshInterval = NOTIFICATIONS_POLL_MS) {
    return useSystemData<NotificationsResponse>(`/api/v1/operator/notifications?limit=${limit}`, refreshInterval);
}

export const markNotificationRead = (id: string) =>
    systemFetch<{ ok: true }>(`/api/v1/operator/notifications/${encodeURIComponent(id)}/read`, { method: 'POST' });

export const markAllNotificationsRead = () =>
    systemFetch<{ ok: true; marked: number }>('/api/v1/operator/notifications/read-all', { method: 'POST' });
