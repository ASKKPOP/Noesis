'use client';

/**
 * The server status snapshot behind the Releases and Server & backups pages
 * (GET /api/v1/operator/ops/status; the host's cron writes it every five minutes with
 * scripts/ops/status-snapshot.sh). Shapes as the Grid answers them (grid/src/operator-services/ops-status.ts).
 */
import { useSyncExternalStore } from 'react';
import { useSystemData } from './use-system-data';

export interface OpsGit { commit: string; branch: string; committed_at_ms: number; subject: string }
export interface OpsContainer { name: string; service: string; image: string; state: string; status: string; created_at: string }
export interface OpsDisk { mount: string; size_bytes: number; used_bytes: number; free_bytes: number; used_pct: number }
export interface OpsMemory { total_bytes: number; available_bytes: number }
export interface OpsDockerUse { type: string; total: string; active: string; size: string; reclaimable: string }
export interface OpsBackup { at_ms: number; file: string; bytes: number; ok: boolean; kept: number; retention: number }
export interface OpsRelease { tag: string; published_at: string }

export interface OpsSnapshot {
    version: 1;
    generated_at_ms: number;
    git: OpsGit | null;
    containers: OpsContainer[];
    disk: OpsDisk | null;
    memory: OpsMemory | null;
    docker: OpsDockerUse[];
    backup: OpsBackup | null;
    releases: { brain: OpsRelease | null; app: OpsRelease | null } | null;
}

export type OpsStatus =
    | { available: true; snapshot: OpsSnapshot }
    | { available: false; reason: 'missing' | 'unreadable' };

export const OPS_STATUS_PATH = '/api/v1/operator/ops/status';
/** The snapshot is written every 5 minutes; older than this, the page says it is out of date. */
export const SNAPSHOT_STALE_MS = 15 * 60_000;
/** A backup older than this (the cron runs nightly) is flagged. */
export const BACKUP_STALE_MS = 26 * 60 * 60_000;
export const RELEASES_URL = 'https://github.com/ASKKPOP/Noesis/releases/tag/';

export function useOpsStatus() {
    return useSystemData<OpsStatus>(OPS_STATUS_PATH, 60_000);
}

/** 1536 → "1.5 KB", 26_500_000_000 → "26.5 GB" (decimal units, as `docker system df`). */
export function formatBytes(n: number): string {
    if (!Number.isFinite(n) || n < 0) return '—';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let v = n, i = 0;
    while (v >= 1000 && i < units.length - 1) { v /= 1000; i += 1; }
    return `${i === 0 ? v : v.toFixed(v < 10 ? 2 : 1)} ${units[i]}`;
}

/**
 * Docker's own time text as epoch ms: "2026-12-07 03:55:12 +0000 UTC" (compose ps) or RFC 3339.
 * null when it is neither.
 */
export function dockerTimeMs(text: string): number | null {
    const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})?/.exec(text.trim());
    if (!m) return null;
    const zone = !m[3] || m[3] === 'Z' ? 'Z' : `${m[3].slice(0, 3)}:${m[3].slice(-2)}`;
    const ms = Date.parse(`${m[1]}T${m[2]}${zone}`);
    return Number.isFinite(ms) ? ms : null;
}

/** Older than `limitMs` at `nowMs` (never when the time is not known yet, nowMs 0). */
export const isStale = (atMs: number, nowMs: number, limitMs: number) => nowMs > 0 && nowMs - atMs > limitMs;

// ── the reader's clock, a minute at a time (for "out of date" checks; no effect, no timer per row) ──

const minuteListeners = new Set<() => void>();
let minuteTimer: ReturnType<typeof setInterval> | null = null;
const minuteStore = {
    subscribe(fn: () => void) {
        minuteListeners.add(fn);
        minuteTimer ??= setInterval(() => minuteListeners.forEach((f) => f()), 30_000);
        return () => {
            minuteListeners.delete(fn);
            if (minuteListeners.size === 0 && minuteTimer) { clearInterval(minuteTimer); minuteTimer = null; }
        };
    },
    get: () => Math.floor(Date.now() / 60_000) * 60_000,
};

/** Now, to the minute; 0 in the server render (nothing is called stale before the browser knows the time). */
export function useMinuteClock(): number {
    return useSyncExternalStore(minuteStore.subscribe, minuteStore.get, () => 0);
}
