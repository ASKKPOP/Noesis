/**
 * The admin site's Settings page (/system/settings): its sections, and the Grid routes behind them
 * (CONTRACT W1: whoami, /me/preferences, /sessions, /system-settings). The System section is for
 * super users only (P-SITEOPS-07); the Grid refuses anyone else's change too (403 super_user_required).
 */
import { systemFetch, type SystemSettingsResponse, type Whoami } from './system-api';
import type { NotificationKind } from './system-notifications';

export type SettingsTab = 'profile' | 'preferences' | 'sessions' | 'system';

export const SETTINGS_TAB_LABELS: Record<SettingsTab, string> = {
    profile: 'Profile',
    preferences: 'Preferences',
    sessions: 'Sessions',
    system: 'System',
};

/** P-SITEOPS-07: the sections a system user sees, in order; System only for a super user. */
export function settingsTabs(me: Pick<Whoami, 'super_user'>): SettingsTab[] {
    return me.super_user ? ['profile', 'preferences', 'sessions', 'system'] : ['profile', 'preferences', 'sessions'];
}

/** Other names a link may use for a section (the account menu's "Notification settings"). */
const TAB_ALIASES: Record<string, SettingsTab> = { notifications: 'preferences' };

/** The section to show for the path's `asked` segment; one the user may not see falls back to Profile. */
export function shownTab(me: Pick<Whoami, 'super_user'>, asked: string | null | undefined): SettingsTab {
    const name = asked ? (TAB_ALIASES[asked] ?? asked) : 'profile';
    return settingsTabs(me).find((t) => t === name) ?? 'profile';
}

export const settingsHref = (tab: SettingsTab) => (tab === 'profile' ? '/system/settings' : `/system/settings/${tab}`);

export const TIER_NAMES: Record<Whoami['tier'], string> = { 1: 'H1 Observer', 2: 'H2 Reviewer', 3: 'H3 Partner', 4: 'H4 Driver', 5: 'H5 Sovereign' };

// ── preferences ────────────────────────────────────────────────────────────────────────────────

export interface Preferences {
    muted_kinds: NotificationKind[];
    timezone: string;
}

/** IANA time zones the browser knows, with UTC first and `current` kept even if the list lacks it. */
export function timeZones(current: string): string[] {
    const known = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
    return [...new Set(['UTC', current, ...known])];
}

export const savePreferences = (p: Preferences) =>
    systemFetch<Preferences>('/api/v1/operator/me/preferences', { method: 'PUT', json: p });

// ── sessions ───────────────────────────────────────────────────────────────────────────────────

export interface OperatorSession {
    id: string;
    created_at_ms: number | null;
    expires_at_ms: number;
    current: boolean;
}

export const revokeSession = (id: string) =>
    systemFetch<{ ok: true }>(`/api/v1/operator/sessions/${encodeURIComponent(id)}/revoke`, { method: 'POST' });

export const revokeOtherSessions = () =>
    systemFetch<{ ok: true; revoked: number }>('/api/v1/operator/sessions/revoke-others', { method: 'POST' });

// ── system settings ────────────────────────────────────────────────────────────────────────────

export type SystemSettings = SystemSettingsResponse['settings'];

/** The Grid's limits (P-SYSSET-01). */
export const SYSTEM_SETTING_LIMITS: Record<keyof SystemSettings, number> = { maintenance_notice: 280, help_contact: 200 };

export const saveSystemSettings = (settings: Partial<SystemSettings>) =>
    systemFetch<SystemSettingsResponse>('/api/v1/operator/system-settings', { method: 'PUT', json: { settings } });

/** Plain words for a refusal from these routes. */
export function settingsRefusalText(error: string): string {
    switch (error) {
        case 'super_user_required': return 'Only a super user can change the system settings.';
        case 'invalid_setting': return 'One of the values is too long.';
        case 'unknown_setting': return 'The Grid does not know one of these settings.';
        case 'invalid_timezone': return 'That time zone is not one the Grid knows.';
        case 'invalid_muted_kinds': return 'One of the notification kinds is not one the Grid knows.';
        case 'session_not_found': return 'That session has already ended.';
        case 'session_id_ambiguous': return 'Two sessions share that short ID. Use "Sign out other sessions" instead.';
        case 'invalid_session_id': return 'That session ID is not valid.';
        case 'network': return 'The Grid did not answer. Check your connection and try again.';
        default: return `The Grid refused the change (${error}).`;
    }
}
