/**
 * D-SITE-03: the admin site's system settings and each system user's own preferences
 * (P-SYSSET-01..04). Table system_settings (one row per Grid) and operator_preferences (one row
 * per operator id), migration 104.
 *
 * System settings are a typed registry of keys, each with its default and its check; a key outside
 * the registry is refused. Only a super user (a GRID_OPERATOR_DIDS entry) changes them.
 */
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { isNotificationKind, NOTIFICATION_KIND_NAMES, type NotificationKind } from './notification-kinds.js';

const boundedText = (max: number) => (v: unknown): string | null => (typeof v === 'string' && v.length <= max ? v : null);

/** P-SYSSET-01: every system setting, its default and its check. */
export const SYSTEM_SETTINGS = {
    /** A line shown across the admin site (empty: none). */
    maintenance_notice: { default: '', parse: boundedText(280) },
    /** Where the Help pages send a system user who needs a person. */
    help_contact: { default: '', parse: boundedText(200) },
} as const;

export type SystemSettingKey = keyof typeof SYSTEM_SETTINGS;
export type SystemSettings = { readonly [K in SystemSettingKey]: string };
export const SYSTEM_SETTING_KEYS = Object.keys(SYSTEM_SETTINGS) as SystemSettingKey[];

export const DEFAULT_SYSTEM_SETTINGS: SystemSettings = Object.fromEntries(
    SYSTEM_SETTING_KEYS.map((k) => [k, SYSTEM_SETTINGS[k].default]),
) as SystemSettings;

export type SettingsPatchVerdict =
    | { readonly kind: 'ok'; readonly patch: Partial<SystemSettings> }
    | { readonly kind: 'refuse'; readonly error: 'invalid_body' | 'unknown_setting' | 'invalid_setting'; readonly key?: string };

/** P-SYSSET-01, the PUT body (pure): `{ settings: { key: value, … } }`, registry keys only. */
export function parseSettingsPatch(body: unknown): SettingsPatchVerdict {
    const settings = (body as { settings?: unknown } | null | undefined)?.settings;
    if (typeof settings !== 'object' || settings === null || Array.isArray(settings)) return { kind: 'refuse', error: 'invalid_body' };
    const patch: Partial<Record<SystemSettingKey, string>> = {};
    for (const [k, v] of Object.entries(settings)) {
        if (!Object.prototype.hasOwnProperty.call(SYSTEM_SETTINGS, k)) return { kind: 'refuse', error: 'unknown_setting', key: k };
        const parsed = SYSTEM_SETTINGS[k as SystemSettingKey].parse(v);
        if (parsed === null) return { kind: 'refuse', error: 'invalid_setting', key: k };
        patch[k as SystemSettingKey] = parsed;
    }
    return { kind: 'ok', patch };
}

/** P-SYSSET-03: the keys a patch actually changes, in registry order. */
export function changedKeys(current: SystemSettings, patch: Partial<SystemSettings>): SystemSettingKey[] {
    return SYSTEM_SETTING_KEYS.filter((k) => patch[k] !== undefined && patch[k] !== current[k]);
}

export interface StoredSystemSettings {
    readonly settings: SystemSettings;
    readonly updated_at_ms: number | null;
    readonly updated_by: string | null;
}

// ── Preferences ─────────────────────────────────────────────────────────────────────────────────

export interface Preferences {
    readonly muted_kinds: NotificationKind[];
    /** An IANA time zone name. */
    readonly timezone: string;
}

export const DEFAULT_PREFERENCES: Preferences = { muted_kinds: [], timezone: 'UTC' };

export function isTimeZone(v: unknown): v is string {
    if (typeof v !== 'string' || v.length === 0 || v.length > 64) return false;
    try {
        new Intl.DateTimeFormat('en-US', { timeZone: v });
        return true;
    } catch {
        return false;
    }
}

export type PreferencesVerdict =
    | { readonly kind: 'ok'; readonly prefs: Preferences }
    | { readonly kind: 'refuse'; readonly error: 'invalid_muted_kinds' | 'invalid_timezone' };

/**
 * P-SYSSET-04, the PUT body (pure): `muted_kinds` a list of registry kinds (kept once each, in
 * registry order), `timezone` an IANA name. Both are required: a PUT replaces the preferences.
 */
export function parsePreferences(body: unknown): PreferencesVerdict {
    const b = (body ?? {}) as { muted_kinds?: unknown; timezone?: unknown };
    if (!Array.isArray(b.muted_kinds) || !b.muted_kinds.every(isNotificationKind)) return { kind: 'refuse', error: 'invalid_muted_kinds' };
    if (!isTimeZone(b.timezone)) return { kind: 'refuse', error: 'invalid_timezone' };
    const muted = new Set<NotificationKind>(b.muted_kinds);
    return { kind: 'ok', prefs: { muted_kinds: NOTIFICATION_KIND_NAMES.filter((k) => muted.has(k)), timezone: b.timezone } };
}

// ── Stores ──────────────────────────────────────────────────────────────────────────────────────

export interface SettingsStore {
    getSystem(gridName: string): Promise<StoredSystemSettings>;
    putSystem(gridName: string, settings: SystemSettings, byOperatorId: string, nowMs: number): Promise<void>;
    getPreferences(gridName: string, operatorId: string): Promise<Preferences>;
    putPreferences(gridName: string, operatorId: string, prefs: Preferences, nowMs: number): Promise<void>;
}

/** What is stored is read back through the registry: unknown keys dropped, bad values defaulted. */
function readSystem(raw: unknown): SystemSettings {
    const o = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Record<string, unknown> | null;
    return Object.fromEntries(SYSTEM_SETTING_KEYS.map((k) => [k, SYSTEM_SETTINGS[k].parse(o?.[k]) ?? SYSTEM_SETTINGS[k].default])) as SystemSettings;
}

function readPreferences(muted: unknown, timezone: unknown): Preferences {
    const list = (typeof muted === 'string' ? JSON.parse(muted) : muted) as unknown;
    const set = new Set(Array.isArray(list) ? list.filter(isNotificationKind) : []);
    return { muted_kinds: NOTIFICATION_KIND_NAMES.filter((k) => set.has(k)), timezone: isTimeZone(timezone) ? timezone : 'UTC' };
}

export function createInMemorySettingsStore(): SettingsStore {
    const system = new Map<string, StoredSystemSettings>();
    const prefs = new Map<string, Preferences>();
    return {
        async getSystem(g) {
            return system.get(g) ?? { settings: DEFAULT_SYSTEM_SETTINGS, updated_at_ms: null, updated_by: null };
        },
        async putSystem(g, settings, by, nowMs) {
            system.set(g, { settings: readSystem(settings), updated_at_ms: nowMs, updated_by: by });
        },
        async getPreferences(g, op) {
            const p = prefs.get(`${g}\u0000${op}`);
            return p ? { muted_kinds: [...p.muted_kinds], timezone: p.timezone } : { ...DEFAULT_PREFERENCES, muted_kinds: [] };
        },
        async putPreferences(g, op, p) {
            prefs.set(`${g}\u0000${op}`, readPreferences(p.muted_kinds, p.timezone));
        },
    };
}

export function createMysqlSettingsStore(pool: Pool): SettingsStore {
    return {
        async getSystem(g) {
            const [rows] = await pool.query<RowDataPacket[]>(
                'SELECT settings, updated_at_ms, updated_by FROM system_settings WHERE grid_name = ? LIMIT 1', [g],
            );
            const r = rows[0] as { settings: unknown; updated_at_ms: number | string; updated_by: string } | undefined;
            if (!r) return { settings: DEFAULT_SYSTEM_SETTINGS, updated_at_ms: null, updated_by: null };
            return { settings: readSystem(r.settings), updated_at_ms: Number(r.updated_at_ms), updated_by: r.updated_by };
        },
        async putSystem(g, settings, by, nowMs) {
            await pool.query(
                `INSERT INTO system_settings (grid_name, settings, updated_at_ms, updated_by) VALUES (?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE settings = VALUES(settings), updated_at_ms = VALUES(updated_at_ms), updated_by = VALUES(updated_by)`,
                [g, JSON.stringify(settings), nowMs, by],
            );
        },
        async getPreferences(g, op) {
            const [rows] = await pool.query<RowDataPacket[]>(
                'SELECT muted_kinds, timezone FROM operator_preferences WHERE grid_name = ? AND operator_id = ? LIMIT 1', [g, op],
            );
            const r = rows[0] as { muted_kinds: unknown; timezone: unknown } | undefined;
            return r ? readPreferences(r.muted_kinds, r.timezone) : { ...DEFAULT_PREFERENCES, muted_kinds: [] };
        },
        async putPreferences(g, op, p, nowMs) {
            await pool.query(
                `INSERT INTO operator_preferences (grid_name, operator_id, muted_kinds, timezone, updated_at_ms) VALUES (?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE muted_kinds = VALUES(muted_kinds), timezone = VALUES(timezone), updated_at_ms = VALUES(updated_at_ms)`,
                [g, op, JSON.stringify(p.muted_kinds), p.timezone, nowMs],
            );
        },
    };
}
