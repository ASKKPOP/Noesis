/**
 * refillFromDropped — REST backfill triggered by a DroppedFrame (P-WSTRANSPORT-02).
 *
 * When the server emits `{type:'dropped', sinceId, latestId}`, it means the
 * client's resume point fell outside the ring-buffer replay window and the
 * server cannot replay over the socket. This module closes the gap by
 * paginating /api/v1/audit/trail over the trailing `MAX_REFILL_ENTRIES`
 * sliding window (`(Math.max(sinceId, latestId - 1_000), latestId]`, D-36-06).
 *
 * Concurrency contract: concurrent calls with the same `(origin, sinceId,
 * latestId)` key share one in-flight `Promise<AuditEntry[]>`, while
 * `onEntries(entries)` runs outside the shared promise body so EVERY
 * coalesced caller receives its callback once.
 */

import { normalizeAuditEntry, type AuditEntry } from '../protocol/audit-types';
import type { DroppedFrame } from '../protocol/ws-protocol';

export class RefillError extends Error {
    override readonly cause?: unknown;
    constructor(message: string, cause?: unknown) {
        super(message);
        this.name = 'RefillError';
        this.cause = cause;
    }
}

/** Matches the server's 1,000-entry `/api/v1/audit/trail` sliding window (D-36-06). */
export const MAX_REFILL_ENTRIES = 1_000;
const PAGE_LIMIT = 1_000;

/**
 * Module-level coalesce map storing the raw fetch promise. Each caller chains
 * its own `onEntries` invocation on resolution so all coalesced callers are
 * notified once without duplicating network requests.
 */
const inFlight = new Map<string, Promise<AuditEntry[]>>();

export function refillFromDropped(
    frame: Pick<DroppedFrame, 'sinceId' | 'latestId'>,
    gridOrigin: string,
    onEntries: (entries: AuditEntry[]) => void,
    signal?: AbortSignal,
): Promise<AuditEntry[]> {
    if (
        !Number.isSafeInteger(frame.sinceId) ||
        frame.sinceId < 0 ||
        !Number.isSafeInteger(frame.latestId) ||
        frame.latestId < 0 ||
        frame.latestId <= frame.sinceId
    ) {
        onEntries?.([]);
        return Promise.resolve([]);
    }

    const key = `${gridOrigin}|${frame.sinceId}|${frame.latestId}`;
    let shared = inFlight.get(key);
    if (!shared) {
        shared = runRefill(frame, gridOrigin, signal);
        inFlight.set(key, shared);
        shared
            .finally(() => {
                inFlight.delete(key);
            })
            .catch(() => {
                // Swallow — rejection is propagated to each caller via `shared.then(...)`.
            });
    }

    return shared.then((entries) => {
        onEntries?.(entries);
        return entries;
    });
}

async function runRefill(
    frame: Pick<DroppedFrame, 'sinceId' | 'latestId'>,
    gridOrigin: string,
    signal?: AbortSignal,
): Promise<AuditEntry[]> {
    const startId = Math.max(frame.sinceId, frame.latestId - MAX_REFILL_ENTRIES);
    const collected: AuditEntry[] = [];
    const seenIds = new Set<number>();
    let cursor = startId;

    while (cursor < frame.latestId) {
        const remaining = frame.latestId - cursor;
        const limit = Math.min(PAGE_LIMIT, remaining);
        const url = `${gridOrigin}/api/v1/audit/trail?offset=${cursor}&limit=${limit}`;

        let response: Response;
        try {
            // D-V3-48: the audit trail is an inside route — the border's pass cookie must travel.
            response = await fetch(
                url,
                signal ? { signal, credentials: 'include' } : { credentials: 'include' },
            );
        } catch (err) {
            throw new RefillError(`Refill fetch failed at offset=${cursor}`, err);
        }
        if (!response.ok) {
            throw new RefillError(`Refill HTTP ${response.status} at offset=${cursor}`);
        }

        let body: { entries: Record<string, unknown>[]; total: number };
        try {
            body = (await response.json()) as { entries: Record<string, unknown>[]; total: number };
        } catch (err) {
            throw new RefillError(`Refill JSON parse failed at offset=${cursor}`, err);
        }
        if (!Array.isArray(body.entries)) {
            throw new RefillError(`Refill response malformed at offset=${cursor}`);
        }
        if (body.entries.length === 0) {
            break;
        }

        let nextCursor = cursor;
        for (const raw of body.entries) {
            const entry = normalizeAuditEntry(raw);
            if (
                typeof entry.id === 'number' &&
                Number.isSafeInteger(entry.id) &&
                entry.id > startId &&
                entry.id <= frame.latestId &&
                !seenIds.has(entry.id)
            ) {
                seenIds.add(entry.id);
                collected.push(entry);
                if (entry.id > nextCursor) {
                    nextCursor = entry.id;
                }
            }
        }

        if (nextCursor <= cursor) {
            // Zero forward cursor progress (e.g. endpoint ignored `offset` or
            // returned only already-seen / out-of-window entries) — stop immediately.
            break;
        }
        cursor = nextCursor;
    }

    return collected;
}

/** Test-only helper: reset the coalesce map between tests. */
export function __resetRefillState(): void {
    inFlight.clear();
}
