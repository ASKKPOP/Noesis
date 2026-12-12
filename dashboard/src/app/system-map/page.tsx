'use client';

/**
 * /system-map — the live System Map. PUBLIC page (no operator/agency gate).
 *
 * Polls GET /api/v1/system/map every ~12s and hands the response to
 * SystemMapView, which renders the 3 cloned SVGs with every status colour, badge,
 * and metric BOUND to the live data. An AbortController is created per poll and
 * cleared on unmount; AbortErrors from in-flight polls are ignored.
 */

import { useId } from 'react';
import useSWR from 'swr';
import {
    fetchSystemMap,
    type SystemMap,
    type SystemMapErrorKind,
} from '@/lib/api/system-map';
import SystemMapView from './SystemMapView';

const POLL_MS = 12_000;

export default function SystemMapPage() {
    const instanceId = useId();
    const { data: snap, isLoading } = useSWR<{ data: SystemMap | null; error?: SystemMapErrorKind }>(
        ['public-system-map', instanceId],
        async () => {
            try {
                const res = await fetchSystemMap();
                return res.ok ? { data: res.data } : { data: null, error: res.error.kind };
            } catch {
                return { data: null, error: 'network' };
            }
        },
        { refreshInterval: POLL_MS, revalidateOnFocus: false, shouldRetryOnError: false },
    );

    return <SystemMapView data={snap?.data ?? null} error={snap?.error} loading={isLoading && !snap} />;
}
