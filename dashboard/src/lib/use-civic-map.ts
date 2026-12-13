// D-41-06: 30-second polling via external store + useSyncExternalStore + AbortController.
// Supersedes D-36-13's 5-second cadence. NO SWR, NO react-query (v2.1 invariant).

'use client';

import { useMemo, useSyncExternalStore } from 'react';
import { COPY } from './portal-copy';
import { responseIsRefusal } from './immigration-refusal';

const GRID_ORIGIN = process.env.NEXT_PUBLIC_GRID_ORIGIN ?? 'http://localhost:8080';

/** Zone shape matching grid/src/api/routes/civic-map.ts Zone interface. */
export interface Zone {
    id: string;
    label: string;
    polygon: string;
    labelX: number;
    labelY: number;
    fillColor: string;
    strokeColor: string;
    taxRate: number;
}

/** Nous map entry matching grid/src/api/routes/civic-map.ts NousMapEntry interface. */
export interface NousMapEntry {
    civic_did_hash: string;
    x: number;
    y: number;
    display_name: string;
    /** 'A' = Autonomous (Local Brain), 'B' = Interactive (Hosted Brain). */
    type: string;
    status: string;
    /** Zone label from the Grid response — may be absent in test mock data. */
    zone_label?: string;
    /** Phase 41 SLEEP-01 — civic presence state. Absent on pre-Phase-41 responses. */
    presence_status?: 'awake' | 'away' | 'absent' | 'presumed_departed';
    /** Phase 41 SLEEP-01 — ISO timestamp of last Brain heartbeat or reconnect. */
    last_seen_at?: string | null;
}

export interface CivicMapState {
    zones: Zone[];
    nous: NousMapEntry[];
}

export interface UseCivicMapResult {
    data: CivicMapState | null;
    error: string | null;
    isLoading: boolean;
    /** D-V3-48: the border refused this inside read (immigration_required). */
    refused: boolean;
}

function createCivicMapStore() {
    let state: UseCivicMapResult = { data: null, error: null, isLoading: true, refused: false };
    const listeners = new Set<() => void>();
    const emit = () => { for (const l of listeners) l(); };

    let cancelled = false;
    let controller: AbortController | null = null;
    let interval: ReturnType<typeof setInterval> | null = null;

    async function fetchCivicMap(): Promise<void> {
        const ac = controller;
        if (!ac) return;
        try {
            const res = await fetch(`${GRID_ORIGIN}/api/v1/civic-map/state`, {
                signal: ac.signal,
                cache: 'no-store',
                credentials: 'include', // D-V3-48: an inside route — the pass cookie must travel
            });
            if (cancelled) return;
            const isRefused = await responseIsRefusal(res);
            if (cancelled) return;
            if (isRefused) {
                state = { ...state, refused: true, error: null, isLoading: false };
                emit();
                return;
            }
            if (!res.ok) {
                state = { ...state, refused: false, error: COPY.CIVIC_MAP_LOADING, isLoading: false };
                emit();
                return;
            }
            const payload = (await res.json()) as CivicMapState;
            if (cancelled) return;
            state = { data: payload, error: null, isLoading: false, refused: false };
            emit();
        } catch (err) {
            if (cancelled) return;
            if (err instanceof Error && err.name === 'AbortError') return;
            state = { ...state, error: COPY.CIVIC_MAP_LOADING, isLoading: false };
            emit();
        }
    }

    return {
        subscribe(l: () => void): () => void {
            const wasEmpty = listeners.size === 0;
            listeners.add(l);
            if (wasEmpty) {
                cancelled = false;
                controller = new AbortController();
                void fetchCivicMap();
                interval = setInterval(() => { void fetchCivicMap(); }, 30_000);
            }
            return () => {
                listeners.delete(l);
                if (listeners.size === 0) {
                    cancelled = true;
                    controller?.abort();
                    controller = null;
                    if (interval !== null) {
                        clearInterval(interval);
                        interval = null;
                    }
                }
            };
        },
        getSnapshot: (): UseCivicMapResult => state,
    };
}

export function useCivicMap(): UseCivicMapResult {
    const store = useMemo(() => createCivicMapStore(), []);
    return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
