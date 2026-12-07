/**
 * D-SITE-03: the services behind the admin site's own pages — notifications, system settings,
 * preferences and support. One bundle per Grid: MySQL when the Grid has a database, memory otherwise
 * (tests, a Grid without a database).
 */
import type { Pool } from 'mysql2/promise';
import { createInMemoryNotificationStore, createMysqlNotificationStore, type NotificationStore } from './notifications.js';
import { createInMemorySupportStore, createMysqlSupportStore, type SupportStore } from './support.js';
import { createInMemorySettingsStore, createMysqlSettingsStore, type SettingsStore } from './settings.js';

export interface OperatorServices {
    readonly notifications: NotificationStore;
    readonly support: SupportStore;
    readonly settings: SettingsStore;
}

export function createOperatorServices(pool?: Pool): OperatorServices {
    return pool
        ? { notifications: createMysqlNotificationStore(pool), support: createMysqlSupportStore(pool), settings: createMysqlSettingsStore(pool) }
        : { notifications: createInMemoryNotificationStore(), support: createInMemorySupportStore(), settings: createInMemorySettingsStore() };
}
