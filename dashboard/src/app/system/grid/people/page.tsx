'use client';

/**
 * /system/grid/people — the people with an account on this Grid (GET /api/v1/grid-manager/humans).
 * Read-only; no email is shown. Audit C3/C4: each person opens their own page, and the list reads `?q`
 * from the URL (the top bar's search links here), like the Nous list (P-SYSGRID-05).
 */
import { Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { PageHeader } from '@/components/system';
import { AsOf, ListSearch, Loaded, PartCard, useListState } from '@/components/system-grid/parts';
import { useSystemData } from '@/lib/use-system-data';
import { formatDateTime } from '@/lib/system-format';
import { oversightPath, personHref, type HumanItem, type ListResponse } from '@/lib/grid-oversight';

export default function GridPeoplePage() {
    return (
        <Suspense fallback={null}>
            <GridPeople />
        </Suspense>
    );
}

function GridPeople() {
    const urlQ = useSearchParams()?.get('q') ?? '';
    const list = useListState(urlQ);
    const { data, mutate } = useSystemData<ListResponse<HumanItem>>(oversightPath('humans', { q: list.q, offset: list.offset }));

    return (
        <>
            <PageHeader title="People" description="The people who joined this Grid, newest first. Email addresses stay private and are not shown." />
            <ListSearch q={list.q} onSearch={list.search} label="Search by ID, wallet or region" />
            <Loaded result={data} retry={() => void mutate()}>
                {(d) => (
                    <>
                        <PartCard title="People" part={d} q={list.q} noun="people" rowKey={(h) => h.did}
                            paging={{ offset: list.offset, onChange: list.setOffset }}
                            columns={[
                                { key: 'did', header: 'Person ID', mono: true, render: (h) => (
                                    <Link href={personHref(h.did)} className="underline-offset-2 hover:underline" style={{ color: 'var(--sys-text)' }}>{h.did}</Link>
                                ) },
                                { key: 'wallet', header: 'Wallet', mono: true, render: (h) => h.eth_address ?? '—' },
                                { key: 'region', header: 'Region', render: (h) => h.region, sortValue: (h) => h.region },
                                { key: 'joined', header: 'Joined', render: (h) => formatDateTime(h.created_at_ms), sortValue: (h) => h.created_at_ms },
                            ]} />
                        <AsOf ms={d.as_of_ms} />
                    </>
                )}
            </Loaded>
        </>
    );
}
