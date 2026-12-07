/** The status snapshot helpers: byte sizes, Docker's time text, and when a snapshot is out of date. */
import { describe, expect, it } from 'vitest';
import { dockerTimeMs, formatBytes, isStale, SNAPSHOT_STALE_MS } from './system-ops';

describe('formatBytes', () => {
    it('writes decimal units as docker does', () => {
        expect(formatBytes(0)).toBe('0 B');
        expect(formatBytes(999)).toBe('999 B');
        expect(formatBytes(1536)).toBe('1.54 KB');
        expect(formatBytes(26_500_000_000)).toBe('26.5 GB');
        expect(formatBytes(9_600_000_000)).toBe('9.60 GB');
        expect(formatBytes(-1)).toBe('—');
        expect(formatBytes(Number.NaN)).toBe('—');
    });
});

describe('dockerTimeMs', () => {
    it('reads compose ps text and RFC 3339, else null', () => {
        expect(dockerTimeMs('2026-12-07 03:55:12 +0000 UTC')).toBe(Date.UTC(2026, 11, 7, 3, 55, 12));
        expect(dockerTimeMs('2026-12-07 05:55:12 +0200 EET')).toBe(Date.UTC(2026, 11, 7, 3, 55, 12));
        expect(dockerTimeMs('2026-12-07T03:55:12.123456789Z')).toBe(Date.UTC(2026, 11, 7, 3, 55, 12));
        expect(dockerTimeMs('')).toBeNull();
        expect(dockerTimeMs('About an hour ago')).toBeNull();
    });
});

describe('isStale', () => {
    it('is false before the browser knows the time, and after the limit only', () => {
        expect(isStale(1_000, 0, SNAPSHOT_STALE_MS)).toBe(false);
        expect(isStale(1_000, 1_000 + SNAPSHOT_STALE_MS, SNAPSHOT_STALE_MS)).toBe(false);
        expect(isStale(1_000, 1_001 + SNAPSHOT_STALE_MS, SNAPSHOT_STALE_MS)).toBe(true);
    });
});
