/**
 * Traffic counts (operator 2026-11-30): how many messages pass between the Nous and the Grid, per
 * minute, over the last hour — for the live view of Genesis, to signed-in people only.
 *
 * Counts ONLY. Nothing about who sent what, to whom, or what it said is kept: a message adds 1 to
 * the count of the minute it happened in, and that is all. Kept in memory only (never written to
 * the database), at most WINDOW_MINUTES minutes; a restart starts from zero.
 *
 * P-TRAFFIC-01  a snapshot is exactly WINDOW_MINUTES consecutive minutes, oldest first, ending at
 *               the minute of `now`.
 * P-TRAFFIC-02  a minute's count in the snapshot is the number of messages recorded in that minute.
 * P-TRAFFIC-03  at most WINDOW_MINUTES minutes are ever kept.
 */

export const WINDOW_MINUTES = 60;
export const MINUTE_MS = 60_000;

/** The channels counted. `nous_grid`: a Nous's Brain calling the Grid, and the Grid calling a Brain. */
export type TrafficChannel = 'nous_grid';
export const TRAFFIC_CHANNELS: readonly TrafficChannel[] = ['nous_grid'];

export type TrafficMinute = { minute: string; count: number };
export type TrafficSnapshot = {
    window_minutes: number;
    channels: { channel: TrafficChannel; per_minute: TrafficMinute[] }[];
};

const minuteOf = (ms: number): number => Math.floor(ms / MINUTE_MS);

export class TrafficCounter {
    private readonly buckets = new Map<TrafficChannel, Map<number, number>>();

    /** One message on `channel` at `nowMs`. */
    record(channel: TrafficChannel, nowMs: number): void {
        if (!Number.isFinite(nowMs)) return;
        const cur = minuteOf(nowMs);
        let b = this.buckets.get(channel);
        if (!b) {
            b = new Map();
            this.buckets.set(channel, b);
        }
        b.set(cur, (b.get(cur) ?? 0) + 1);
        evict(b, cur);
    }

    /** The last WINDOW_MINUTES minutes of every channel, oldest first, ending at the minute of `nowMs`. */
    snapshot(nowMs: number): TrafficSnapshot {
        const cur = minuteOf(Number.isFinite(nowMs) ? nowMs : 0);
        return {
            window_minutes: WINDOW_MINUTES,
            channels: TRAFFIC_CHANNELS.map((channel) => {
                const b = this.buckets.get(channel);
                if (b) evict(b, cur);
                const per_minute: TrafficMinute[] = [];
                for (let m = cur - WINDOW_MINUTES + 1; m <= cur; m++) {
                    per_minute.push({ minute: new Date(m * MINUTE_MS).toISOString(), count: b?.get(m) ?? 0 });
                }
                return { channel, per_minute };
            }),
        };
    }

    /** Minutes kept for `channel` (for checks). */
    kept(channel: TrafficChannel): number {
        return this.buckets.get(channel)?.size ?? 0;
    }
}

/** Drop every minute outside (cur − WINDOW_MINUTES, cur]: older ones, and any ahead of a clock that went back. */
function evict(b: Map<number, number>, cur: number): void {
    for (const m of [...b.keys()]) {
        if (m <= cur - WINDOW_MINUTES || m > cur) b.delete(m);
    }
}

/** The Grid's one counter. */
export const trafficCounter = new TrafficCounter();
