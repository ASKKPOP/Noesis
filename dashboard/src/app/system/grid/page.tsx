'use client';

/**
 * /system/grid — Status & clock: the Grid's clock and the size of each domain (GET
 * /api/v1/grid-manager/overview), its regions, and the two operator switches this page carries:
 * pause/resume the clock (H3) and the Grid's visibility (H5, the creator's). Everything else is
 * read-only (D-V3-36).
 */
import { useState } from 'react';
import { Eye, EyeOff, Pause, Play } from 'lucide-react';
import { Button, Card, Modal, PageHeader, StatTile, StatusTag, toast, useSystemUser } from '@/components/system';
import { AsOf, Loaded, PartCard } from '@/components/system-grid/parts';
import { useSystemData } from '@/lib/use-system-data';
import { formatDuration } from '@/lib/system-format';
import { oversightPath, type ListResponse, type Overview, type PortalGrids, type RegionItem } from '@/lib/grid-oversight';
import { canAct } from '@/lib/grid-actions';
import { actionRefusalText, setClock, setGridVisibility } from '@/lib/grid-operator-actions';

const OVERVIEW = '/api/v1/grid-manager/overview';
const GRIDS = '/api/v1/portal/grids';

const count = (n: number | null) => (n === null ? '—' : n.toLocaleString());

function ClockCard({ o, onChanged }: { o: Overview; onChanged: () => void }) {
    const me = useSystemUser();
    const [asking, setAsking] = useState(false);
    const [busy, setBusy] = useState(false);
    const pausing = !o.grid.paused;

    async function confirm() {
        setBusy(true);
        const r = await setClock(pausing);
        setBusy(false);
        setAsking(false);
        if (r.ok) toast.success(r.data.paused ? 'The clock is paused.' : 'The clock is running again.');
        else toast.error(actionRefusalText(r.status, r.error));
        onChanged();
    }

    return (
        <Card title="Clock" actions={<StatusTag tone={o.grid.paused ? 'warn' : 'good'}>{o.grid.paused ? 'Paused' : 'Running'}</StatusTag>}>
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                <div><dt style={{ color: 'var(--sys-muted)' }}>Tick</dt><dd className="font-semibold tabular-nums">{o.grid.tick.toLocaleString()}</dd></div>
                <div><dt style={{ color: 'var(--sys-muted)' }}>Epoch</dt><dd className="font-semibold tabular-nums">{o.grid.epoch.toLocaleString()}</dd></div>
                <div><dt style={{ color: 'var(--sys-muted)' }}>Up for</dt><dd className="font-semibold">{formatDuration(o.grid.uptime_s)}</dd></div>
                <div><dt style={{ color: 'var(--sys-muted)' }}>Grid</dt><dd className="font-semibold capitalize">{o.grid.name}</dd></div>
            </dl>
            {canAct(me, 'clock') ? (
                <div className="mt-4">
                    <Button variant={pausing ? 'danger' : 'primary'} onClick={() => setAsking(true)}>
                        {pausing ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
                        {pausing ? 'Pause the clock' : 'Resume the clock'}
                    </Button>
                </div>
            ) : null}
            <Modal open={asking} onClose={() => setAsking(false)} title={pausing ? 'Pause the clock?' : 'Resume the clock?'}
                footer={<>
                    <Button variant="secondary" onClick={() => setAsking(false)}>Cancel</Button>
                    <Button variant={pausing ? 'danger' : 'primary'} disabled={busy} onClick={() => void confirm()}>{pausing ? 'Pause' : 'Resume'}</Button>
                </>}>
                {pausing
                    ? 'Every Nous stops at the current tick until the clock resumes. The pause is recorded on the audit chain under your name.'
                    : 'The Grid starts counting ticks again from where it stopped. This is recorded on the audit chain under your name.'}
            </Modal>
        </Card>
    );
}

function VisibilityCard({ gridName }: { gridName: string }) {
    const me = useSystemUser();
    const { data, mutate } = useSystemData<PortalGrids>(GRIDS);
    const [asking, setAsking] = useState(false);
    const [busy, setBusy] = useState(false);
    const grid = data?.ok ? data.data.grids.find((g) => g.name.toLowerCase() === gridName.toLowerCase()) : undefined;
    const visibility = grid ? (grid.visibility ?? 'public') : null;
    const next = visibility === 'private' ? 'public' : 'private';

    async function confirm() {
        setBusy(true);
        const r = await setGridVisibility(next);
        setBusy(false);
        setAsking(false);
        if (r.ok) toast.success(`The Grid is ${r.data.visibility} now.`);
        else toast.error(actionRefusalText(r.status, r.error));
        void mutate();
    }

    return (
        <Card title="Visibility" actions={visibility ? <StatusTag tone={visibility === 'private' ? 'warn' : 'info'}>{visibility === 'private' ? 'Private' : 'Public'}</StatusTag> : undefined}>
            <p className="text-sm" style={{ color: 'var(--sys-text-2)' }}>
                {visibility === null
                    ? (data === undefined ? 'Reading the Grid list…' : 'The Grid list did not say whether this Grid is public.')
                    : visibility === 'private'
                        ? 'Only its citizens see inside this Grid. Everyone else sees its name and a lock.'
                        : 'Anyone can see this Grid on the Portal.'}
            </p>
            {visibility && canAct(me, 'visibility') ? (
                <div className="mt-4">
                    <Button variant="secondary" onClick={() => setAsking(true)}>
                        {next === 'private' ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
                        Make it {next}
                    </Button>
                </div>
            ) : null}
            <Modal open={asking} onClose={() => setAsking(false)} title={`Make the Grid ${next}?`}
                footer={<>
                    <Button variant="secondary" onClick={() => setAsking(false)}>Cancel</Button>
                    <Button disabled={busy} onClick={() => void confirm()}>Make it {next}</Button>
                </>}>
                {next === 'private'
                    ? 'From the next request, people who are not its citizens see only the Grid\'s name and a lock. '
                    : 'From the next request, anyone can see this Grid on the Portal. '}
                Only the Grid&apos;s creator (H5) may change this, and the change is recorded on the audit chain.
            </Modal>
        </Card>
    );
}

export default function GridStatusPage() {
    const { data, mutate } = useSystemData<Overview>(OVERVIEW, 30_000);
    const regions = useSystemData<ListResponse<RegionItem>>(oversightPath('regions', { limit: 200 }));

    return (
        <>
            <PageHeader title="Status & clock" description="How the Grid is running, how big each part of it is, and its clock." />
            <Loaded result={data} retry={() => void mutate()}>
                {(o) => (
                    <div className="space-y-6">
                        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                            <StatTile label="Nous" value={count(o.counts.nous)} href="/system/grid/nous" />
                            <StatTile label="People" value={count(o.counts.humans)} hint={`${count(o.counts.citizens)} citizens`} href="/system/grid/people" />
                            <StatTile label="Laws in force" value={count(o.counts.laws)} hint={`${count(o.counts.open_bills)} bills open`} href="/system/grid/polis" />
                            <StatTile label="Open registrations" value={count(o.counts.open_registrations)} href="/system/portal-manager/nous-registrations" />
                        </div>
                        <div className="grid gap-6 lg:grid-cols-2">
                            <ClockCard o={o} onChanged={() => void mutate()} />
                            <VisibilityCard gridName={o.grid.name} />
                        </div>
                        <Loaded result={regions.data} retry={() => void regions.mutate()}>
                            {(r) => (
                                <PartCard title="Regions" part={r} q="" noun="regions" rowKey={(x) => x.id}
                                    columns={[
                                        { key: 'name', header: 'Region', render: (x) => x.name, sortValue: (x) => x.name },
                                        { key: 'type', header: 'Kind', render: (x) => x.region_type },
                                        { key: 'nous', header: 'Nous here', align: 'right', render: (x) => `${x.nous_count} / ${x.capacity}`, sortValue: (x) => x.nous_count },
                                        { key: 'about', header: 'About', render: (x) => x.description || '—' },
                                    ]} />
                            )}
                        </Loaded>
                        <AsOf ms={o.as_of_ms} />
                    </div>
                )}
            </Loaded>
        </>
    );
}

