'use client';

/**
 * /system/grid/polis — the Genesis Polis's laws in force, its bills and the open proposals (GET
 * /api/v1/grid-manager/laws, /bills, /proposals). Oversight only: the Polis legislates, the Grid
 * Manager never does (D-V3-36), so this page has no way to add or change a law.
 */
import { PageHeader, StatusTag } from '@/components/system';
import { AsOf, ListSearch, Loaded, PartCard, useListState } from '@/components/system-grid/parts';
import { useSystemData } from '@/lib/use-system-data';
import { oversightPath, type BillItem, type LawItem, type ListResponse, type ProposalItem } from '@/lib/grid-oversight';

function Laws({ q }: { q: string }) {
    const list = useListState();
    const { data, mutate } = useSystemData<ListResponse<LawItem>>(oversightPath('laws', { q, offset: list.offset }));
    return (
        <Loaded result={data} retry={() => void mutate()}>
            {(d) => (
                <PartCard title="Laws in force" part={d} q={q} noun="laws" rowKey={(l) => `${l.source}:${l.id}`}
                    paging={{ offset: list.offset, onChange: list.setOffset }}
                    columns={[
                        { key: 'title', header: 'Law', render: (l) => l.title ?? <span className="sys-mono text-xs">{l.id}</span>, sortValue: (l) => l.title ?? l.id },
                        { key: 'source', header: 'From', render: (l) => (l.source === 'polis' ? 'Polis' : 'Rule engine') },
                        { key: 'status', header: 'Status', render: (l) => <StatusTag tone={l.status === 'active' ? 'good' : 'neutral'}>{l.status}</StatusTag> },
                        { key: 'sev', header: 'Severity', render: (l) => l.severity ?? '—' },
                        { key: 'tick', header: 'Enacted (tick)', align: 'right', render: (l) => (l.enacted_at_tick === null ? '—' : l.enacted_at_tick.toLocaleString()), sortValue: (l) => l.enacted_at_tick },
                    ]} />
            )}
        </Loaded>
    );
}

function Bills({ q }: { q: string }) {
    const list = useListState();
    const { data, mutate } = useSystemData<ListResponse<BillItem>>(oversightPath('bills', { q, offset: list.offset }));
    return (
        <Loaded result={data} retry={() => void mutate()}>
            {(d) => (
                <PartCard title="Bills" part={d} q={q} noun="bills" rowKey={(b) => b.bill_id}
                    paging={{ offset: list.offset, onChange: list.setOffset }}
                    columns={[
                        { key: 'title', header: 'Bill', render: (b) => b.title, sortValue: (b) => b.title },
                        { key: 'cat', header: 'Category', render: (b) => b.category },
                        { key: 'status', header: 'Status', render: (b) => <StatusTag tone={b.status === 'enacted' ? 'good' : b.status === 'failed' || b.status === 'withdrawn' ? 'neutral' : 'info'}>{b.status}</StatusTag>, sortValue: (b) => b.status },
                        { key: 'co', header: 'Co-sponsors', align: 'right', render: (b) => b.cosponsor_count, sortValue: (b) => b.cosponsor_count },
                        { key: 'author', header: 'Author', mono: true, render: (b) => b.author_civic_did },
                        { key: 'tick', header: 'Filed (tick)', align: 'right', render: (b) => b.created_at_tick.toLocaleString(), sortValue: (b) => b.created_at_tick },
                    ]} />
            )}
        </Loaded>
    );
}

function Proposals({ q }: { q: string }) {
    const list = useListState();
    const { data, mutate } = useSystemData<ListResponse<ProposalItem>>(oversightPath('proposals', { q, offset: list.offset }));
    return (
        <Loaded result={data} retry={() => void mutate()}>
            {(d) => (
                <>
                    <PartCard title="Open proposals" part={d} q={q} noun="open proposals" rowKey={(p) => p.proposal_id}
                        paging={{ offset: list.offset, onChange: list.setOffset }}
                        columns={[
                            { key: 'id', header: 'Proposal', mono: true, render: (p) => p.proposal_id },
                            { key: 'status', header: 'Status', render: (p) => <StatusTag tone="info">{p.status}</StatusTag> },
                            { key: 'quorum', header: 'Quorum', align: 'right', render: (p) => `${p.quorum_pct}%` },
                            { key: 'super', header: 'Majority needed', align: 'right', render: (p) => `${p.supermajority_pct}%` },
                            { key: 'opened', header: 'Opened (tick)', align: 'right', render: (p) => p.opened_at_tick.toLocaleString(), sortValue: (p) => p.opened_at_tick },
                            { key: 'deadline', header: 'Closes (tick)', align: 'right', render: (p) => p.deadline_tick.toLocaleString(), sortValue: (p) => p.deadline_tick },
                        ]} />
                    <AsOf ms={d.as_of_ms} />
                </>
            )}
        </Loaded>
    );
}

export default function GridPolisPage() {
    const list = useListState();
    return (
        <>
            <PageHeader title="Polis & law"
                description="What the Genesis Polis has made law and what it is debating. You watch here; only the Polis legislates." />
            <ListSearch q={list.q} onSearch={list.search} label="Search laws, bills and proposals" />
            <div className="space-y-6">
                <Laws key={`laws:${list.q}`} q={list.q} />
                <Bills key={`bills:${list.q}`} q={list.q} />
                <Proposals key={`proposals:${list.q}`} q={list.q} />
            </div>
        </>
    );
}
