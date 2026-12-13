import { parseDemand, selectDemand } from './eia-demand.js';

const base = 'https://www.eia.gov/electricity/gridmonitor/sixMonthFiles/';
const series = 'CISO · EIA-930 demand (MW) · UTC hour ending';
const limit = 64 * 1024 * 1024;

async function* csvLines(body: ReadableStream<Uint8Array>) {
    const reader = body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let bytes = 0;
    let pending = '';
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) {
                const last = pending + decoder.decode();
                if (last) yield last.replace(/\r$/, '');
                return;
            }
            bytes += value.byteLength;
            if (bytes > limit) throw new Error('EIA response exceeds size limit');
            const parts = (pending + decoder.decode(value, { stream: true })).split('\n');
            pending = parts.pop() ?? '';
            if (pending.length > 65536) throw new Error('EIA CSV line exceeds size limit');
            for (const line of parts) {
                if (line.length > 65536) throw new Error('EIA CSV line exceeds size limit');
                yield line.replace(/\r$/, '');
            }
        }
    } finally {
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
    }
}

function sourceFor(date: Date) {
    const half = date.getUTCMonth() < 6 ? 'Jan_Jun' : 'Jul_Dec';
    return base + 'EIA930_BALANCE_' + date.getUTCFullYear() + '_' + half + '.csv';
}

async function load(now: number) {
    const date = new Date(now);
    const month = date.getUTCMonth() < 6 ? 0 : 6;
    const first = Date.UTC(date.getUTCFullYear(), month, 1);
    // A new half-year file cannot cover a two-week window until it has at least 14 days.
    const fileDate = new Date(now - first < 16 * 86400000 ? first - 1 : first);
    const sourceUrl = sourceFor(fileDate);
    const options = {
        redirect: 'error' as const, cache: 'no-store', signal: AbortSignal.timeout(25000),
    };
    const response = await fetch(sourceUrl, options);
    if (!response.ok || !response.body) {
        await response.body?.cancel();
        throw new Error('EIA unavailable');
    }
    const window = selectDemand(await parseDemand(csvLines(response.body)), now);
    if (!window) throw new Error('EIA has no usable window');
    return { ...window, series, sourceUrl, isSimulation: false };
}

let cached: { expires: number; result: ReturnType<typeof load> } | undefined;

export function latestDemand() {
    const now = Date.now();
    if (cached && now < cached.expires) return cached.result;
    const entry = { expires: now + 3600000, result: load(now) };
    cached = entry;
    void entry.result.catch(() => { entry.expires = Date.now() + 60000; });
    return entry.result;
}
