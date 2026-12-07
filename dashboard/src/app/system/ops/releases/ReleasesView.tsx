'use client';

/**
 * Releases (/system/ops/releases): read-only. The git commit the server's checkout is on, every
 * container of the Noēsis compose project (image, state, created), and the newest Brain and Nous
 * app releases on GitHub, all from the status snapshot.
 */
import { ExternalLink } from 'lucide-react';
import { Card, DataTable, EmptyState, PageHeader, StatTile, StatusTag } from '@/components/system';
import { formatDateTime } from '@/lib/system-format';
import { dockerTimeMs, RELEASES_URL, type OpsContainer, type OpsRelease } from '@/lib/system-ops';
import { OpsSnapshotGate } from '../OpsSnapshotGate';

const stateTone = (state: string) => (state === 'running' ? 'good' : state === 'restarting' ? 'warn' : state === 'exited' || state === 'dead' ? 'bad' : 'neutral');

function ReleaseTile({ label, release }: { label: string; release: OpsRelease | null }) {
    const published = release ? Date.parse(release.published_at) : NaN;
    return (
        <StatTile label={label}
            value={release ? <a href={`${RELEASES_URL}${encodeURIComponent(release.tag)}`} target="_blank" rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 hover:underline">{release.tag}<ExternalLink size={14} aria-hidden="true" /></a> : '—'}
            hint={release ? `published ${Number.isFinite(published) ? formatDateTime(published) : release.published_at}` : 'no release found'} />
    );
}

export default function ReleasesView() {
    return (
        <>
            <PageHeader title="Releases" description="What runs on the server now, and the newest Brain and Nous app releases. Read-only; deploys happen from the repository." />
            <OpsSnapshotGate>
                {(s) => (
                    <div className="space-y-6">
                        <Card title="Server checkout">
                            {s.git ? (
                                <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-[9rem_1fr]">
                                    <dt style={{ color: 'var(--sys-text-2)' }}>Commit</dt>
                                    <dd className="sys-mono text-xs" style={{ overflowWrap: 'anywhere' }}>
                                        <a href={`https://github.com/ASKKPOP/Noesis/commit/${encodeURIComponent(s.git.commit)}`} target="_blank" rel="noopener noreferrer" className="hover:underline">{s.git.commit.slice(0, 12)}</a>
                                    </dd>
                                    <dt style={{ color: 'var(--sys-text-2)' }}>Message</dt>
                                    <dd style={{ overflowWrap: 'anywhere' }}>{s.git.subject}</dd>
                                    <dt style={{ color: 'var(--sys-text-2)' }}>Branch</dt>
                                    <dd className="sys-mono text-xs">{s.git.branch}</dd>
                                    <dt style={{ color: 'var(--sys-text-2)' }}>Committed</dt>
                                    <dd>{formatDateTime(s.git.committed_at_ms)}</dd>
                                </dl>
                            ) : <p className="text-sm" style={{ color: 'var(--sys-muted)' }}>The snapshot could not read the checkout.</p>}
                        </Card>

                        {s.releases ? (
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                <ReleaseTile label="Latest Brain" release={s.releases.brain} />
                                <ReleaseTile label="Latest Nous app" release={s.releases.app} />
                            </div>
                        ) : (
                            <p className="text-sm" style={{ color: 'var(--sys-muted)' }}>Release tags are not in this snapshot (the server has no signed-in GitHub tool).</p>
                        )}

                        <Card title="Containers" flush>
                            <DataTable<OpsContainer> caption="Containers" rows={s.containers} rowKey={(c) => c.name}
                                empty={<EmptyState title="No containers listed" body="The snapshot could not read the compose project." />}
                                columns={[
                                    { key: 'service', header: 'Service', render: (c) => c.service || c.name, sortValue: (c) => c.service },
                                    { key: 'image', header: 'Image', mono: true, render: (c) => c.image },
                                    { key: 'state', header: 'State', render: (c) => <span className="inline-flex flex-wrap items-center gap-2"><StatusTag tone={stateTone(c.state)}>{c.state || '—'}</StatusTag><span className="text-xs" style={{ color: 'var(--sys-text-2)' }}>{c.status}</span></span>, sortValue: (c) => c.state },
                                    { key: 'created', header: 'Created', render: (c) => { const ms = dockerTimeMs(c.created_at); return ms === null ? c.created_at || '—' : formatDateTime(ms); }, sortValue: (c) => dockerTimeMs(c.created_at) },
                                ]} />
                        </Card>
                    </div>
                )}
            </OpsSnapshotGate>
        </>
    );
}
