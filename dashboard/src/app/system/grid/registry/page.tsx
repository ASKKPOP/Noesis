'use client';

/**
 * /system/grid/registry — the Civic-DIDs and business DIDs issued on this Grid (GET
 * /api/v1/grid-manager/registry). Read-only: issuing and revoking belong to the Portal → Polis
 * pipeline (D-V3-33), never to this site. The two lists are paged together.
 */
import { Pagination, PageHeader, StatusTag } from '@/components/system';
import { AsOf, ListSearch, Loaded, PartCard, cell, useListState } from '@/components/system-grid/parts';
import { useSystemData } from '@/lib/use-system-data';
import { PAGE_SIZE, largestTotal, oversightPath, type RegistryResponse, type Row } from '@/lib/grid-oversight';

const tone = (r: Row) => (r.status === 'active' ? 'good' : r.status === 'revoked' || r.status === 'dissolved' ? 'bad' : 'neutral');

export default function GridRegistryPage() {
    const list = useListState();
    const { data, mutate } = useSystemData<RegistryResponse>(oversightPath('registry', { q: list.q, offset: list.offset }));

    return (
        <>
            <PageHeader title="Registry" description="Every Civic-DID and business DID this Grid has issued. Only the Polis issues or revokes them." />
            <ListSearch q={list.q} onSearch={list.search} label="Search DIDs, business names or status" />
            <Loaded result={data} retry={() => void mutate()}>
                {(d) => (
                    <div className="space-y-6">
                        <PartCard title="Civic-DIDs" part={d.civic} q={list.q} noun="Civic-DIDs" rowKey={(r) => cell(r, 'civic_did')}
                            columns={[
                                { key: 'did', header: 'Civic-DID', mono: true, render: (r) => cell(r, 'civic_did') },
                                { key: 'status', header: 'Status', render: (r) => <StatusTag tone={tone(r)}>{cell(r, 'status')}</StatusTag> },
                                { key: 'issued', header: 'Issued (tick)', align: 'right', render: (r) => cell(r, 'issued_at_tick') },
                                { key: 'revoked', header: 'Revoked (tick)', align: 'right', render: (r) => cell(r, 'revoked_at_tick') },
                            ]} />
                        <PartCard title="Businesses" part={d.business} q={list.q} noun="businesses" rowKey={(r) => cell(r, 'business_did')}
                            columns={[
                                { key: 'name', header: 'Business', render: (r) => cell(r, 'business_name') },
                                { key: 'cat', header: 'Category', render: (r) => cell(r, 'category') },
                                { key: 'did', header: 'Business DID', mono: true, render: (r) => cell(r, 'business_did') },
                                { key: 'owner', header: 'Owner (Civic-DID)', mono: true, render: (r) => cell(r, 'civic_did') },
                                { key: 'status', header: 'Status', render: (r) => <StatusTag tone={tone(r)}>{cell(r, 'status')}</StatusTag> },
                                { key: 'issued', header: 'Issued (tick)', align: 'right', render: (r) => cell(r, 'issued_at_tick') },
                            ]} />
                        <Pagination total={largestTotal(d.civic, d.business)} limit={PAGE_SIZE} offset={list.offset} onChange={list.setOffset} />
                        <AsOf ms={d.as_of_ms} />
                    </div>
                )}
            </Loaded>
        </>
    );
}
