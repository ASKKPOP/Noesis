'use client';

/**
 * /system/grid/immigration — the Genesis border (D-V3-48): its mode, who holds a visitor pass, and
 * who was refused (GET /api/v1/grid-manager/immigration). Read-only. A pass shows only a hash of the
 * visitor's ID. The two lists are paged together.
 */
import { useState } from 'react';
import { PageHeader, Pagination, StatTile, StatusTag } from '@/components/system';
import { AsOf, ListSearch, Loaded, PartCard, cell, useListState } from '@/components/system-grid/parts';
import { AUDIT_COLUMNS, AuditDrawer, auditKey } from '@/components/system-grid/audit';
import { useSystemData } from '@/lib/use-system-data';
import { formatDateTime } from '@/lib/system-format';
import { PAGE_SIZE, largestTotal, oversightPath, type AuditItem, type ImmigrationResponse, type Row } from '@/lib/grid-oversight';

const ms = (r: Row, k: string) => (typeof r[k] === 'number' ? formatDateTime(r[k] as number) : '—');

export default function GridImmigrationPage() {
    const list = useListState();
    const { data, mutate } = useSystemData<ImmigrationResponse>(oversightPath('immigration', { q: list.q, offset: list.offset }));
    const [open, setOpen] = useState<AuditItem | null>(null);

    return (
        <>
            <PageHeader title="Immigration" description="The Genesis border: who holds a visitor pass, and who the border refused." />
            <ListSearch q={list.q} onSearch={list.search} label="Search passes and refusals" />
            <Loaded result={data} retry={() => void mutate()}>
                {(d) => (
                    <div className="space-y-6">
                        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                            <StatTile label="Border" value={d.mode ?? '—'} hint={d.mode === 'enforce' ? 'passes are checked' : d.mode === null ? 'not running here' : undefined} />
                            <StatTile label="Visitors inside" value={d.visitors_present ?? '—'} />
                        </div>
                        <PartCard title="Visitor passes" part={d.passes} q={list.q} noun="passes" rowKey={(r) => cell(r, 'pass_id')}
                            columns={[
                                { key: 'pass', header: 'Pass', mono: true, render: (r) => cell(r, 'pass_id') },
                                { key: 'who', header: 'Visitor (ID hash)', mono: true, render: (r) => cell(r, 'did_hash') },
                                { key: 'basis', header: 'Basis', render: (r) => cell(r, 'basis') },
                                { key: 'live', header: 'State', render: (r) => <StatusTag tone={r.live ? 'good' : 'neutral'}>{r.live ? 'Live' : r.revoked_at_ms ? 'Revoked' : 'Expired'}</StatusTag> },
                                { key: 'issued', header: 'Issued', render: (r) => ms(r, 'issued_at_ms') },
                                { key: 'expires', header: 'Expires', render: (r) => ms(r, 'expires_at_ms') },
                            ]} />
                        <PartCard title="Refusals" part={d.refusals} q={list.q} noun="refusals" rowKey={auditKey} columns={AUDIT_COLUMNS} onRowClick={setOpen} />
                        <Pagination total={largestTotal(d.passes, d.refusals)} limit={PAGE_SIZE} offset={list.offset} onChange={list.setOffset} />
                        <AsOf ms={d.as_of_ms} />
                        <AuditDrawer event={open} onClose={() => setOpen(null)} />
                    </div>
                )}
            </Loaded>
        </>
    );
}
