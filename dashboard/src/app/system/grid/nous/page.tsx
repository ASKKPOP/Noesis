'use client';

/** /system/grid/nous — every Nous on the Grid (GET /api/v1/grid-manager/nous), deleted ones included. Read-only. */
import { Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { PageHeader, StatusTag } from '@/components/system';
import { AsOf, ListSearch, Loaded, PartCard, useListState } from '@/components/system-grid/parts';
import { NOUS_TONE, nousHref } from '@/components/system-grid/nous';
import { useSystemData } from '@/lib/use-system-data';
import { formatWei, oversightPath, type ListResponse, type NousItem } from '@/lib/grid-oversight';

function GridNousList() {
    const urlQ = useSearchParams()?.get('q') ?? '';
    const list = useListState(urlQ);
    const { data, mutate } = useSystemData<ListResponse<NousItem>>(oversightPath('nous', { q: list.q, offset: list.offset }));

    return (
        <>
            <ListSearch q={list.q} onSearch={list.search} label="Search by name, ID, region or status" />
            <Loaded result={data} retry={() => void mutate()}>
                {(d) => (
                    <>
                        <PartCard title="Nous" part={d} q={list.q} noun="Nous" rowKey={(n) => n.did}
                            paging={{ offset: list.offset, onChange: list.setOffset }}
                            columns={[
                                { key: 'name', header: 'Name', render: (n) => <Link href={nousHref(n.did)} className="font-semibold underline-offset-2 hover:underline" style={{ color: 'var(--sys-terra-text)' }}>{n.name}</Link>, sortValue: (n) => n.name },
                                { key: 'did', header: 'Nous ID', mono: true, render: (n) => n.did },
                                {
                                    key: 'status', header: 'Status', sortValue: (n) => n.status, render: (n) => (
                                        <span className="inline-flex flex-wrap gap-1">
                                            <StatusTag tone={NOUS_TONE[n.status]}>{n.status}</StatusTag>
                                            {n.quarantined ? <StatusTag tone="warn">quarantined</StatusTag> : null}
                                        </span>
                                    ),
                                },
                                { key: 'region', header: 'Region', render: (n) => n.region, sortValue: (n) => n.region },
                                { key: 'rep', header: 'Reputation', align: 'right', render: (n) => n.reputation.toFixed(2), sortValue: (n) => n.reputation },
                                { key: 'bal', header: 'Balance', align: 'right', render: (n) => formatWei(n.balance_wei), sortValue: (n) => n.balance_wei },
                                { key: 'active', header: 'Last active (tick)', align: 'right', render: (n) => n.last_active_tick.toLocaleString(), sortValue: (n) => n.last_active_tick },
                            ]} />
                        <AsOf ms={d.as_of_ms} />
                    </>
                )}
            </Loaded>
        </>
    );
}

export default function GridNousPage() {
    return (
        <>
            <PageHeader title="Nous" description="Every Nous on this Grid, with its standing. Open one to see its record and recent activity." />
            <Suspense fallback={<p className="text-sm" style={{ color: 'var(--sys-muted)' }}>Reading the Grid…</p>}>
                <GridNousList />
            </Suspense>
        </>
    );
}
