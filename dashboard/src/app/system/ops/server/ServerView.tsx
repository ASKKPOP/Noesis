'use client';

/**
 * Server & backups (/system/ops/server): read-only. Disk and memory of the host, the space Docker
 * uses, and the last nightly database backup (when, how big, whether it worked, how many are kept),
 * all from the status snapshot.
 */
import { Card, DataTable, EmptyState, Notice, PageHeader, StatTile, StatusTag } from '@/components/system';
import { formatDateTime } from '@/lib/system-format';
import { BACKUP_STALE_MS, formatBytes, isStale, type OpsDockerUse } from '@/lib/system-ops';
import { OpsSnapshotGate } from '../OpsSnapshotGate';

/** Disk use at or above this percentage is shown as a warning. */
const DISK_WARN_PCT = 85;

export default function ServerView() {
    return (
        <>
            <PageHeader title="Server & backups" description="How full the server is, and whether last night's database backup worked. Read-only." />
            <OpsSnapshotGate>
                {(s, now) => {
                    const b = s.backup;
                    const backupLate = b !== null && isStale(b.at_ms, now, BACKUP_STALE_MS);
                    return (
                        <div className="space-y-6">
                            {b && !b.ok ? <Notice tone="bad">The last backup, on {formatDateTime(b.at_ms)}, failed. The {b.kept} older backups are kept.</Notice> : null}
                            {backupLate ? <Notice tone="bad">No backup since {formatDateTime(b!.at_ms)}. The nightly job may have stopped.</Notice> : null}
                            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                                <StatTile label="Disk used" value={s.disk ? `${s.disk.used_pct}%` : '—'}
                                    hint={s.disk ? <>{formatBytes(s.disk.free_bytes)} free of {formatBytes(s.disk.size_bytes)}{s.disk.used_pct >= DISK_WARN_PCT ? <> · <StatusTag tone="warn">Low space</StatusTag></> : null}</> : 'not read'} />
                                <StatTile label="Memory available" value={s.memory ? formatBytes(s.memory.available_bytes) : '—'}
                                    hint={s.memory ? `of ${formatBytes(s.memory.total_bytes)}` : 'not read'} />
                                <StatTile label="Last backup" value={b ? <StatusTag tone={b.ok ? 'good' : 'bad'}>{b.ok ? 'Worked' : 'Failed'}</StatusTag> : '—'}
                                    hint={b ? formatDateTime(b.at_ms) : 'none recorded yet'} />
                                <StatTile label="Backups kept" value={b ? b.kept : '—'} hint={b ? `newest ${b.retention} are kept` : 'nightly at 03:10'} />
                            </div>

                            <Card title="Last backup">
                                {b ? (
                                    <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-[9rem_1fr]">
                                        <dt style={{ color: 'var(--sys-text-2)' }}>When</dt><dd>{formatDateTime(b.at_ms)}</dd>
                                        <dt style={{ color: 'var(--sys-text-2)' }}>Result</dt><dd><StatusTag tone={b.ok ? 'good' : 'bad'}>{b.ok ? 'Worked' : 'Failed'}</StatusTag></dd>
                                        <dt style={{ color: 'var(--sys-text-2)' }}>File</dt><dd className="sys-mono text-xs" style={{ overflowWrap: 'anywhere' }}>{b.file || '—'}</dd>
                                        <dt style={{ color: 'var(--sys-text-2)' }}>Size</dt><dd>{b.ok ? formatBytes(b.bytes) : '—'}</dd>
                                        <dt style={{ color: 'var(--sys-text-2)' }}>Kept</dt><dd>{b.kept} on the server; the newest {b.retention} are kept, older ones deleted</dd>
                                    </dl>
                                ) : (
                                    <EmptyState title="No backup recorded yet" body="The nightly backup runs at 03:10 once the server's scheduled jobs are installed." />
                                )}
                            </Card>

                            <Card title="Docker space" flush>
                                <DataTable<OpsDockerUse> caption="Docker space" rows={s.docker} rowKey={(d) => d.type}
                                    empty={<EmptyState title="Not read" body="The snapshot could not read Docker's space use." />}
                                    columns={[
                                        { key: 'type', header: 'Kind', render: (d) => d.type },
                                        { key: 'total', header: 'Count', align: 'right', render: (d) => d.total },
                                        { key: 'active', header: 'In use', align: 'right', render: (d) => d.active },
                                        { key: 'size', header: 'Size', align: 'right', render: (d) => d.size },
                                        { key: 'reclaimable', header: 'Can be freed', align: 'right', render: (d) => d.reclaimable },
                                    ]} />
                            </Card>
                            <p className="text-sm" style={{ color: 'var(--sys-muted)' }}>
                                Old Noēsis images are removed every Sunday at 04:00; volumes and other projects&apos; images are never touched.
                            </p>
                        </div>
                    );
                }}
            </OpsSnapshotGate>
        </>
    );
}
