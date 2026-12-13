'use client';
/**
 * EconomyPanel — Tab-2 container that hydrates three sub-panels on mount
 * and invalidates roster + trades (NOT shops) on each new `trade.settled`
 * firehose event. Shops are launcher-registered and don't change on trade
 * settlement; re-fetching them on every settlement would be wasted bytes.
 *
 * Firehose dedup strategy: a `lastTradeId` ref tracks the last event id we
 * acted on. Each store-change effect scans the snapshot for the newest
 * `trade.settled` entry; if its id matches `lastTradeId`, we no-op. This
 * prevents a refetch storm when multiple subscribers replay the buffer
 * (T-04-27 mitigation).
 *
 * Per-section error isolation: the three fetches run in parallel but each
 * writes to its own Slot state. A roster failure does not blank trades
 * or shops — every section renders its own EmptyState copy.
 *
 * AbortController lifecycle: one controller per load pass (initial mount
 * + each trade.settled invalidation). Cleanup fires controller.abort() so
 * late-resolving promises cannot setState into an unmounted tree.
 *
 * Primitives: `@/components/primitives` (Plan 04-04).
 */

import {
    useMemo,
    useSyncExternalStore,
} from 'react';
import type { FirehoseStore } from '@/lib/stores/firehose-store';
import {
    fetchRoster,
    fetchTrades,
    fetchShops,
    type RosterResponse,
    type TradesResponse,
    type ShopsResponse,
    type EconomyResult,
} from '@/lib/api/economy';
import { InsideGridNotice } from '@/components/immigration/InsideGridNotice';
import { EmptyState } from '@/components/primitives';
import { useStores } from '../use-stores';
import { BalancesTable } from './balances-table';
import { TradesTable } from './trades-table';
import { ShopsList } from './shops-list';

type Slot<T> =
    | { state: 'loading' }
    | { state: 'ready'; data: T }
    | { state: 'refused' } // D-V3-48: refused at the border (immigration_required)
    | { state: 'error' };

const LOADING: Slot<never> = { state: 'loading' };

function toSlot<T>(r: EconomyResult<T> | null): Slot<T> {
    if (r && r.ok) return { state: 'ready', data: r.data };
    if (r && !r.ok && r.error.kind === 'immigration_required') return { state: 'refused' };
    return { state: 'error' };
}

function resolveOrigin(): string {
    const fromEnv = process.env.NEXT_PUBLIC_GRID_ORIGIN;
    return fromEnv && fromEnv.length > 0 ? fromEnv : 'http://localhost:8080';
}

interface EconomyState {
    roster: Slot<RosterResponse>;
    trades: Slot<TradesResponse>;
    shops: Slot<ShopsResponse>;
}

function latestTradeSettledId(firehose: FirehoseStore): number | null {
    const entries = firehose.getSnapshot().entries;
    for (let i = entries.length - 1; i >= 0; i -= 1) {
        const e = entries[i]!;
        if (e.eventType === 'trade.settled' && typeof e.id === 'number') {
            return e.id;
        }
    }
    return null;
}

function createEconomyStore(origin: string, firehose: FirehoseStore) {
    let state: EconomyState = { roster: LOADING, trades: LOADING, shops: LOADING };
    let lastTradeId: number | null = null;
    const listeners = new Set<() => void>();
    const emit = () => { for (const l of listeners) l(); };

    let initialAc: AbortController | null = null;
    let tradeAc: AbortController | null = null;
    let unsubFirehose: (() => void) | null = null;

    function start(): void {
        lastTradeId = latestTradeSettledId(firehose);
        initialAc = new AbortController();
        const ac = initialAc;
        void (async () => {
            const [r, t, s] = await Promise.all([
                fetchRoster(origin, ac.signal).catch(() => null),
                fetchTrades(origin, ac.signal).catch(() => null),
                fetchShops(origin, ac.signal).catch(() => null),
            ]);
            if (ac.signal.aborted) return;
            state = { roster: toSlot(r), trades: toSlot(t), shops: toSlot(s) };
            emit();
        })();

        unsubFirehose = firehose.subscribe(() => {
            const latest = latestTradeSettledId(firehose);
            if (latest === null || latest === lastTradeId) return;
            lastTradeId = latest;

            tradeAc?.abort();
            tradeAc = new AbortController();
            const tac = tradeAc;
            void (async () => {
                const [r, t] = await Promise.all([
                    fetchRoster(origin, tac.signal).catch(() => null),
                    fetchTrades(origin, tac.signal).catch(() => null),
                ]);
                if (tac.signal.aborted) return;
                state = { ...state, roster: toSlot(r), trades: toSlot(t) };
                emit();
            })();
        });
    }

    function stop(): void {
        initialAc?.abort();
        initialAc = null;
        tradeAc?.abort();
        tradeAc = null;
        unsubFirehose?.();
        unsubFirehose = null;
    }

    return {
        subscribe(l: () => void): () => void {
            const wasEmpty = listeners.size === 0;
            listeners.add(l);
            if (wasEmpty) start();
            return () => {
                listeners.delete(l);
                if (listeners.size === 0) stop();
            };
        },
        getSnapshot: (): EconomyState => state,
    };
}

export function EconomyPanel(): React.ReactElement {
    const stores = useStores();
    const origin = useMemo(resolveOrigin, []);
    const firehose = stores.firehose;
    const store = useMemo(() => createEconomyStore(origin, firehose), [origin, firehose]);
    const { roster, trades, shops } = useSyncExternalStore(
        store.subscribe,
        store.getSnapshot,
        store.getSnapshot,
    );

    const rosterEntries = roster.state === 'ready' ? roster.data.nous : [];

    return (
        <div
            data-testid="economy-panel"
            className="flex flex-col gap-3"
            aria-labelledby="economy-heading"
        >
            <h2
                id="economy-heading"
                className="text-sm font-semibold text-neutral-100"
            >
                Economy
            </h2>

            <section aria-label="Balances">
                {roster.state === 'loading' ? (
                    <div
                        data-testid="balances-loading"
                        className="text-xs text-neutral-500"
                    >
                        Loading roster…
                    </div>
                ) : roster.state === 'refused' ? (
                    <InsideGridNotice compact />
                ) : roster.state === 'error' ? (
                    <EmptyState
                        title="Could not load roster."
                        description="Check the Grid is reachable at the configured origin."
                        testId="balances-error"
                    />
                ) : (
                    <BalancesTable roster={roster.data.nous} />
                )}
            </section>

            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                <section aria-label="Shops">
                    {shops.state === 'loading' ? (
                        <div
                            data-testid="shops-loading"
                            className="text-xs text-neutral-500"
                        >
                            Loading shops…
                        </div>
                    ) : shops.state === 'refused' ? (
                    <InsideGridNotice compact />
                ) : shops.state === 'error' ? (
                        <EmptyState
                            title="Could not load shops."
                            description="The launcher registry is unreachable."
                            testId="shops-error"
                        />
                    ) : (
                        <ShopsList
                            shops={shops.data.shops}
                            roster={rosterEntries}
                        />
                    )}
                </section>

                <section aria-label="Recent Trades">
                    {trades.state === 'loading' ? (
                        <div
                            data-testid="trades-loading"
                            className="text-xs text-neutral-500"
                        >
                            Loading trades…
                        </div>
                    ) : trades.state === 'refused' ? (
                    <InsideGridNotice compact />
                ) : trades.state === 'error' ? (
                        <EmptyState
                            title="Could not load trades."
                            description="The Grid /economy/trades endpoint did not respond."
                            testId="trades-error"
                        />
                    ) : (
                        <TradesTable
                            trades={trades.data.trades}
                            roster={rosterEntries}
                        />
                    )}
                </section>
            </div>
        </div>
    );
}
