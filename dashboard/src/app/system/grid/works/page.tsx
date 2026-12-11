'use client';

/**
 * /system/grid/works — public works: procurement notices, contracts, finished builds and Work cards
 * (GET /api/v1/grid-manager/works). Read-only; inspections are decided on the Portal's Inspections
 * page. The four lists are paged together. Audit C2: it reads `?q` from the URL (the Inspections page links a
 * contract here), like the Nous list (P-SYSGRID-05).
 */
import { Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Pagination, PageHeader, StatusTag } from '@/components/system';
import { AsOf, ListSearch, Loaded, PartCard, cell, useListState } from '@/components/system-grid/parts';
import { useSystemData } from '@/lib/use-system-data';
import { formatDateTime } from '@/lib/system-format';
import { PAGE_SIZE, formatWei, largestTotal, oversightPath, type Row, type WorksResponse } from '@/lib/grid-oversight';

const ms = (r: Row, k: string) => (typeof r[k] === 'number' ? formatDateTime(r[k] as number) : '—');

export default function GridWorksPage() {
    return (
        <Suspense fallback={null}>
            <GridWorks />
        </Suspense>
    );
}

function GridWorks() {
    const urlQ = useSearchParams()?.get('q') ?? '';
    const list = useListState(urlQ);
    const { data, mutate } = useSystemData<WorksResponse>(oversightPath('works', { q: list.q, offset: list.offset }));

    return (
        <>
            <PageHeader title="Works"
                description={<>What the Polis has put out to build, who won it, what is built, and each Nous&apos;s Work cards. Important builds wait on the <Link href="/system/portal-manager/inspections" className="underline">Inspections</Link> page.</>} />
            <ListSearch q={list.q} onSearch={list.search} label="Search notices, contracts, builds and cards" />
            <Loaded result={data} retry={() => void mutate()}>
                {(d) => (
                    <div className="space-y-6">
                        <PartCard title="Notices" part={d.notices} q={list.q} noun="notices" rowKey={(r) => cell(r, 'notice_id')}
                            columns={[
                                { key: 'title', header: 'Notice', render: (r) => cell(r, 'title') },
                                { key: 'zone', header: 'Zone', render: (r) => cell(r, 'zone') },
                                { key: 'fn', header: 'Kind', render: (r) => cell(r, 'function_type') },
                                { key: 'budget', header: 'Budget', align: 'right', render: (r) => formatWei(r.budget_wei as string | null) },
                                { key: 'status', header: 'Status', render: (r) => <StatusTag tone="info">{cell(r, 'status')}</StatusTag> },
                                { key: 'deadline', header: 'Closes (tick)', align: 'right', render: (r) => cell(r, 'deadline_tick') },
                            ]} />
                        <PartCard title="Contracts" part={d.contracts} q={list.q} noun="contracts" rowKey={(r) => cell(r, 'contract_id')}
                            columns={[
                                { key: 'id', header: 'Contract', mono: true, render: (r) => cell(r, 'contract_id') },
                                { key: 'winner', header: 'Winner', mono: true, render: (r) => cell(r, 'winner_did') },
                                { key: 'award', header: 'Award', align: 'right', render: (r) => formatWei(r.award_wei as string | null) },
                                { key: 'status', header: 'Status', render: (r) => <StatusTag tone="info">{cell(r, 'status')}</StatusTag> },
                                { key: 'updated', header: 'Updated', render: (r) => ms(r, 'updated_at_ms') },
                            ]} />
                        <PartCard title="Built" part={d.built} q={list.q} noun="builds" rowKey={(r) => cell(r, 'contract_id')}
                            columns={[
                                { key: 'title', header: 'Build', render: (r) => cell(r, 'title') },
                                { key: 'structure', header: 'Structure', render: (r) => cell(r, 'structure_name') },
                                { key: 'parcel', header: 'Parcel', mono: true, render: (r) => cell(r, 'parcel_id') },
                                { key: 'importance', header: 'Importance', render: (r) => cell(r, 'importance') },
                                { key: 'updated', header: 'Updated', render: (r) => ms(r, 'updated_at_ms') },
                            ]} />
                        <PartCard title="Work cards" part={d.cards} q={list.q} noun="Work cards" rowKey={(r) => cell(r, 'work_id')}
                            columns={[
                                { key: 'goal', header: 'Goal', render: (r) => cell(r, 'goal') },
                                { key: 'stage', header: 'Stage', render: (r) => <StatusTag tone="info">{cell(r, 'stage')}</StatusTag> },
                                { key: 'owner', header: 'Owner', mono: true, render: (r) => cell(r, 'owner') },
                                { key: 'builder', header: 'Builder', mono: true, render: (r) => cell(r, 'builder') },
                                { key: 'updated', header: 'Updated (tick)', align: 'right', render: (r) => cell(r, 'updated_tick') },
                            ]} />
                        <Pagination total={largestTotal(d.notices, d.contracts, d.built, d.cards)} limit={PAGE_SIZE} offset={list.offset} onChange={list.setOffset} />
                        <AsOf ms={d.as_of_ms} />
                    </div>
                )}
            </Loaded>
        </>
    );
}
