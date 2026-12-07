'use client';

/**
 * /system/grid/justice — police officers, court cases and exiles (GET /api/v1/grid-manager/justice).
 * Read-only: the Grid Manager cannot sanction, pardon or decide a case (D-V3-36). The three lists are
 * paged together; an exile shows only a hash of the person's ID.
 */
import { Pagination, PageHeader, StatusTag } from '@/components/system';
import { AsOf, ListSearch, Loaded, PartCard, cell, useListState } from '@/components/system-grid/parts';
import { useSystemData } from '@/lib/use-system-data';
import { formatDateTime } from '@/lib/system-format';
import { PAGE_SIZE, largestTotal, oversightPath, type JusticeResponse } from '@/lib/grid-oversight';

export default function GridJusticePage() {
    const list = useListState();
    const { data, mutate } = useSystemData<JusticeResponse>(oversightPath('justice', { q: list.q, offset: list.offset }));

    return (
        <>
            <PageHeader title="Justice" description="Who polices the Grid, the cases before its court, and who has been exiled. You watch here; only the Polis and its court decide." />
            <ListSearch q={list.q} onSearch={list.search} label="Search officers, cases and exiles" />
            <Loaded result={data} retry={() => void mutate()}>
                {(d) => (
                    <div className="space-y-6">
                        <PartCard title="Police officers" part={d.officers} q={list.q} noun="officers" rowKey={(o) => `${o.officer_civic_did}:${o.law_id}`}
                            columns={[
                                { key: 'did', header: 'Officer (Civic-DID)', mono: true, render: (o) => o.officer_civic_did },
                                { key: 'law', header: 'Appointed under law', mono: true, render: (o) => o.law_id },
                                { key: 'tick', header: 'Since (tick)', align: 'right', render: (o) => o.appointed_at_tick.toLocaleString(), sortValue: (o) => o.appointed_at_tick },
                            ]} />
                        <PartCard title="Court cases" part={d.cases} q={list.q} noun="cases" rowKey={(c) => cell(c, 'case_no')}
                            columns={[
                                { key: 'no', header: 'Case', mono: true, render: (c) => cell(c, 'case_no') },
                                { key: 'kind', header: 'Kind', render: (c) => cell(c, 'kind') },
                                { key: 'stage', header: 'Stage', render: (c) => <StatusTag tone={c.stage === 'decided' ? 'neutral' : 'info'}>{cell(c, 'stage')}</StatusTag> },
                                { key: 'jury', header: 'Jury votes', align: 'right', render: (c) => (c.stage === 'decided' ? '—' : `${cell(c, 'votes_cast')} / ${cell(c, 'jury_size')}`) },
                                { key: 'outcome', header: 'Outcome', render: (c) => cell(c, 'outcome') },
                            ]} />
                        <PartCard title="Exiles" part={d.exiles} q={list.q} noun="exiles" rowKey={(e) => `${e.did_hash}:${e.recorded_at_ms}`}
                            columns={[
                                { key: 'hash', header: 'Person (ID hash)', mono: true, render: (e) => e.did_hash },
                                { key: 'when', header: 'Recorded', render: (e) => formatDateTime(e.recorded_at_ms), sortValue: (e) => e.recorded_at_ms },
                            ]} />
                        <Pagination total={largestTotal(d.officers, d.cases, d.exiles)} limit={PAGE_SIZE} offset={list.offset} onChange={list.setOffset} />
                        <AsOf ms={d.as_of_ms} />
                    </div>
                )}
            </Loaded>
        </>
    );
}
