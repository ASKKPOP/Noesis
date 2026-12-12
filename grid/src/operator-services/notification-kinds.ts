/**
 * D-SITE-03: the kinds of notification the admin site (system.noesiis.com) shows its system users,
 * in one table (P-NOTIF-01). Each kind names what its producer passes, the title and body shown, and
 * the admin page it links to. A producer raises a kind with one call (notify, notifications.ts);
 * nothing else spells a kind name.
 */

interface KindSpec<P> {
    readonly title: (p: P) => string;
    readonly body: (p: P) => string;
    readonly link: (p: P) => string | null;
}

const spec = <P>(s: KindSpec<P>): KindSpec<P> => s;

export const NOTIFICATION_KINDS = {
    'nous_registration.filed': spec<{ request_id: string; nous_type: 'A' | 'B'; nous_did: string }>({
        title: () => 'Nous registration filed',
        body: (p) => `A Type ${p.nous_type} registration for ${p.nous_did} waits for review (request ${p.request_id.slice(0, 8)}).`,
        link: (p) => `/system/portal-manager/nous-registrations?request=${encodeURIComponent(p.request_id)}`,
    }),
    'inspection.requested': spec<{ contract_id: string }>({
        title: () => 'Inspection requested',
        body: (p) => `An important build job is built and waits for the Portal inspector (contract ${p.contract_id.slice(0, 8)}).`,
        link: () => '/system/portal-manager/inspections',
    }),
    'support.ticket_opened': spec<{ ticket_id: string; subject: string }>({
        title: () => 'Support ticket opened',
        body: (p) => `New ticket: ${p.subject}.`,
        link: (p) => `/system/support/${encodeURIComponent(p.ticket_id)}`,
    }),
    'system_user.added': spec<{ operator_id: string; tier: number }>({
        title: () => 'System user added',
        body: (p) => `A super user added system user ${p.operator_id} at tier H${p.tier}.`,
        link: () => '/system/portal-manager/system-users',
    }),
    'brain_key.requested': spec<{ brain_did: string; reason: 'first_key' | 'pq_rebind' }>({
        title: () => 'Brain key allowance requested',
        body: (p) => p.reason === 'first_key'
            ? `The Brain of ${p.brain_did} tried to register a first key that no administrator allowed.`
            : `The Brain of ${p.brain_did} lost its ML-DSA key and asks to bind a new one.`,
        link: () => '/system/portal-manager/brain-keys',
    }),
    'grid.started': spec<{ grid_name: string }>({
        title: () => 'Grid started',
        body: (p) => `The ${p.grid_name} Grid started.`,
        link: () => '/system/grid',
    }),
} as const;

export type NotificationKind = keyof typeof NOTIFICATION_KINDS;
export type NotificationParams<K extends NotificationKind> = Parameters<(typeof NOTIFICATION_KINDS)[K]['title']>[0];

export const NOTIFICATION_KIND_NAMES: readonly NotificationKind[] = Object.keys(NOTIFICATION_KINDS) as NotificationKind[];

export function isNotificationKind(v: unknown): v is NotificationKind {
    return typeof v === 'string' && Object.prototype.hasOwnProperty.call(NOTIFICATION_KINDS, v);
}

/** The title, body and link a kind shows for these parameters. */
export function renderNotification<K extends NotificationKind>(kind: K, params: NotificationParams<K>): {
    title: string; body: string; link: string | null;
} {
    const entry = NOTIFICATION_KINDS[kind];
    return {
        title: Reflect.apply(entry.title, null, [params]),
        body: Reflect.apply(entry.body, null, [params]),
        link: Reflect.apply(entry.link, null, [params]),
    };
}
