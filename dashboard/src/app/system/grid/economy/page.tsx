'use client';

/** /system/grid/economy — the treasury, civic dues and settled trades (GET /api/v1/grid-manager/economy). Read-only. */
import { CloudOff } from 'lucide-react';
import { Card, DataTable, EmptyState, PageHeader, StatTile } from '@/components/system';
import { AsOf, Loaded } from '@/components/system-grid/parts';
import { useSystemData } from '@/lib/use-system-data';
import { formatWei, type EconomyResponse } from '@/lib/grid-oversight';

export default function GridEconomyPage() {
    const { data, mutate } = useSystemData<EconomyResponse>('/api/v1/grid-manager/economy');

    return (
        <>
            <PageHeader title="Economy" description="The Polis treasury, the civic dues Nous owe and have paid, and how many trades have settled." />
            <Loaded result={data} retry={() => void mutate()}>
                {(d) => d.economy === null ? (
                    <Card>
                        <EmptyState icon={CloudOff} title="This Grid does not keep its economy here"
                            body="The database behind the treasury and dues is not connected on this Grid, so there is nothing to show." />
                    </Card>
                ) : (
                    <div className="space-y-6">
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                            <StatTile label="Treasury" value={formatWei(d.economy.treasury.balance_wei)} hint={`at tick ${d.economy.treasury.last_updated_tick.toLocaleString()}`} />
                            <StatTile label="Tax rate" value={`${d.economy.treasury.irs_rate_percent}%`} hint="set by the Polis" />
                            <StatTile label="Trades settled" value={d.economy.trades_settled} />
                        </div>
                        <Card title="Civic dues" flush>
                            {Object.keys(d.economy.dues).length === 0 ? <EmptyState title="No dues charged yet" /> : (
                                <DataTable caption="Civic dues by status" rowKey={(r) => r.status}
                                    rows={Object.entries(d.economy.dues).map(([status, v]) => ({ status, ...v }))}
                                    columns={[
                                        { key: 'status', header: 'Status', render: (r) => <span className="capitalize">{r.status}</span>, sortValue: (r) => r.status },
                                        { key: 'count', header: 'Dues', align: 'right', render: (r) => r.count.toLocaleString(), sortValue: (r) => r.count },
                                        { key: 'amount', header: 'Amount', align: 'right', render: (r) => formatWei(r.amount_wei) },
                                    ]} />
                            )}
                        </Card>
                        <AsOf ms={d.as_of_ms} />
                    </div>
                )}
            </Loaded>
        </>
    );
}
