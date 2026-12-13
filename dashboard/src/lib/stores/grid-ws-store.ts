/**
 * GridWsStore — external WebSocket connection store for /grid, subscribed via
 * `useSyncExternalStore`.
 *
 * Lifecycle invariants:
 *   - Opens ONE WsClient to `<origin>/ws/events` on the first subscriber and
 *     closes it + aborts any in-flight refill when the last subscriber leaves
 *     (StrictMode double-invoke safe, T-03-19 mitigation).
 *   - Pipes incoming `event` and `dropped` frames into the shared `Stores`
 *     (firehose, presence via `flushSync` for SC-5 / MAP-03, heartbeat).
 *   - On `dropped` frames, invokes `refillFromDropped` and advances
 *     `WsClient.lastSeenId` so the server does not replay refilled entries.
 */

import { flushSync } from 'react-dom';
import type { Stores } from '@/app/grid/use-stores';
import { WsClient } from '@/lib/transport/ws-client';
import { refillFromDropped } from '@/lib/transport/refill';
import type { AuditEntry } from '@/lib/protocol/audit-types';

export interface GridWsStore {
    subscribe: (listener: () => void) => () => void;
    getSnapshot: () => null;
    getServerSnapshot: () => null;
}

export function createGridWsStore(origin: string, stores: Stores): GridWsStore {
    const listeners = new Set<() => void>();
    let teardown: (() => void) | null = null;

    function connect(): () => void {
        // Derive WS URL by swapping the scheme on the (validated) origin.
        // The Grid exposes /ws/events per Plan 03-03.
        const wsUrl = origin.replace(/^http/, 'ws') + '/ws/events';
        const client = new WsClient({
            url: wsUrl,
            onError: (err) => {
                // Non-fatal — log for developer visibility. Reconnect loop
                // inside WsClient handles transient failures.
                console.error('[GridClient] WsClient error', err);
            },
        });

        const abort = new AbortController();

        /** Batch-apply a set of entries to all three stores in one shot. */
        const ingestAll = (entries: readonly AuditEntry[]): void => {
            if (entries.length === 0) return;
            stores.firehose.ingest(entries);
            // flushSync so the Nous marker position commits in the same render
            // cycle as the nous.moved frame arrives (SC-5 + MAP-03). React 19
            // batches by default across async boundaries; flushSync is the
            // explicit escape hatch for this synchronous-UX guarantee.
            // Firehose + heartbeat updates stay OUTSIDE the flushSync so React
            // can batch them normally — only presence needs one-render-cycle
            // consistency.
            flushSync(() => {
                stores.presence.applyEvents(entries);
            });
            stores.heartbeat.ingestBatch(entries);
        };

        const offEvent = client.on('event', (entry) => ingestAll([entry]));
        const offDropped = client.on('dropped', (frame) => {
            // Fire-and-forget: refillFromDropped resolves with the collected
            // entries; the onEntries callback inside has already ingested them.
            // We still await it here to bump lastSeenId atomically on success.
            void (async () => {
                try {
                    const entries = await refillFromDropped(
                        frame,
                        origin,
                        ingestAll,
                        abort.signal,
                    );
                    // Advance the WsClient resume pointer past the refilled range
                    // so the server does not replay entries we already have.
                    if (entries.length > 0) {
                        const last = entries[entries.length - 1];
                        if (typeof last.id === 'number') {
                            client.bumpLastSeenId(last.id);
                        }
                    } else if (frame.latestId > 0) {
                        // Empty refill (ring buffer trimmed past our window). Skip
                        // forward to latestId so we do not request the same gap
                        // on the next reconnect.
                        client.bumpLastSeenId(frame.latestId);
                    }
                } catch (err) {
                    console.error('[GridClient] refill failed', err);
                }
            })();
        });

        client.connect();

        return () => {
            offEvent();
            offDropped();
            abort.abort();
            client.close();
        };
    }

    return {
        subscribe(listener: () => void): () => void {
            listeners.add(listener);
            if (listeners.size === 1) {
                teardown = connect();
            }
            return () => {
                listeners.delete(listener);
                if (listeners.size === 0 && teardown) {
                    const stop = teardown;
                    teardown = null;
                    stop();
                }
            };
        },
        getSnapshot: (): null => null,
        getServerSnapshot: (): null => null,
    };
}
