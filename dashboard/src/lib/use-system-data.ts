'use client';

/**
 * Read a Grid route for an admin page, through systemFetch, with SWR's cache: two parts of the
 * page that read the same path share one request. `data` is undefined while the first answer is
 * on its way, then the SystemResult (a refusal is data, not a thrown error).
 */
import useSWR from 'swr';
import { systemFetch, type SystemResult } from './system-api';

export function useSystemData<T>(path: string | null, refreshInterval = 0) {
    return useSWR<SystemResult<T>>(path, (p: string) => systemFetch<T>(p), {
        refreshInterval,
        revalidateOnFocus: false,
        shouldRetryOnError: false,
    });
}
