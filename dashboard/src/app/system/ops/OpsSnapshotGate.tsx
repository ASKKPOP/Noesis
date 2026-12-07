'use client';

/**
 * The part the Releases and Server & backups pages share: read the status snapshot, say why there
 * is none, and say when it was taken (out of date after 15 minutes: the host writes it every 5).
 */
import type { ReactNode } from 'react';
import { ServerCrash } from 'lucide-react';
import { Card, EmptyState, Notice } from '@/components/system';
import { formatDateTime } from '@/lib/system-format';
import { isStale, SNAPSHOT_STALE_MS, useMinuteClock, useOpsStatus, type OpsSnapshot } from '@/lib/system-ops';

export function OpsSnapshotGate({ children }: { children: (s: OpsSnapshot, nowMs: number) => ReactNode }) {
    const { data } = useOpsStatus();
    const now = useMinuteClock();
    if (data === undefined) return <p className="text-sm" style={{ color: 'var(--sys-muted)' }}>Reading the server status…</p>;
    if (!data.ok) {
        return <Card><EmptyState icon={ServerCrash} title="The server status is not available right now" body="The Grid did not answer. Try again in a moment." /></Card>;
    }
    if (!data.data.available) {
        return (
            <Card>
                <EmptyState icon={ServerCrash}
                    title={data.data.reason === 'missing' ? 'No status snapshot on the server yet' : 'The status snapshot could not be read'}
                    body={data.data.reason === 'missing'
                        ? 'The server writes one every 5 minutes once its scheduled jobs are installed (scripts/ops/crontab.example).'
                        : 'The file on the server is not a snapshot this site understands. The next one, within 5 minutes, should be.'} />
            </Card>
        );
    }
    const s = data.data.snapshot;
    return (
        <>
            {isStale(s.generated_at_ms, now, SNAPSHOT_STALE_MS) ? (
                <Notice tone="bad">This snapshot is from {formatDateTime(s.generated_at_ms)}. The server writes one every 5 minutes, so its scheduled job may have stopped.</Notice>
            ) : null}
            <p className="mb-4 text-xs" style={{ color: 'var(--sys-muted)' }} data-testid="snapshot-time">Snapshot taken {formatDateTime(s.generated_at_ms)} · refreshes every 5 minutes</p>
            {children(s, now)}
        </>
    );
}
