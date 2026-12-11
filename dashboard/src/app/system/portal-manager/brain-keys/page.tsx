'use client';

/**
 * /system/portal-manager/brain-keys — audit 2026-12-10 C5 (P-BRAINKEYUI-01): lists every registered
 * Brain token and waiting first-key allowance from `GET /api/v1/grid-manager/brain-keys` (previously
 * unused), links each Nous to `/system/grid/nous/<did>`, and replaces the two near-identical forms
 * with one panel (`NousBrainKeyPanel`) that chooses `allow-first-key` vs `allow-pq-rebind` itself.
 */
import { useState } from 'react';
import Link from 'next/link';
import { Button, PageHeader, StatusTag, useSystemUser } from '@/components/system';
import { AsOf, ListSearch, Loaded, PartCard, useListState } from '@/components/system-grid/parts';
import { NousBrainKeyPanel } from '@/components/system-grid/NousBrainKeyPanel';
import { useSystemData } from '@/lib/use-system-data';
import { formatDateTime } from '@/lib/system-format';
import { oversightPath, type BrainKeyTokenItem, type BrainKeysResponse, type FirstKeyAllowanceItem } from '@/lib/grid-oversight';

export default function BrainKeysPage() {
    const me = useSystemUser();
    const list = useListState();
    const [selectedDid, setSelectedDid] = useState('');
    const { data, mutate } = useSystemData<BrainKeysResponse>(oversightPath('brain-keys', { q: list.q, offset: list.offset }));

    return (
        <>
            <PageHeader
                title="Brain keys"
                description="Registered Brain tokens and pending first-key allowances on this Grid. Select any Nous (or open its Nous page) to allow a first Brain key or replace a lost ML-DSA key in one step."
            />
            <div className="space-y-6">
                <NousBrainKeyPanel
                    selectedDid={selectedDid}
                    onSelectDid={setSelectedDid}
                    canManage={me === null || me.tier === 5}
                    preloaded={data?.ok ? data.data : undefined}
                    onChanged={() => void mutate()}
                />

                <ListSearch q={list.q} onSearch={list.search} label="Search Brain keys by Nous or operator DID" />

                <Loaded result={data} retry={() => void mutate()}>
                    {(d) => (
                        <div className="space-y-6">
                            <PartCard<BrainKeyTokenItem>
                                title="Registered Brain tokens"
                                part={d.tokens}
                                q={list.q}
                                noun="tokens"
                                rowKey={(t) => `${t.brain_did}-${t.issued_at_ms ?? 0}`}
                                columns={[
                                    {
                                        key: 'did',
                                        header: 'Nous',
                                        mono: true,
                                        render: (t) => (
                                            <Link href={`/system/grid/nous/${encodeURIComponent(t.brain_did)}`} className="underline-offset-2 hover:underline" style={{ color: 'var(--sys-text)' }}>
                                                {t.brain_did}
                                            </Link>
                                        ),
                                    },
                                    {
                                        key: 'status',
                                        header: 'Standing',
                                        render: (t) => t.revoked
                                            ? <StatusTag tone="bad">Revoked</StatusTag>
                                            : t.pq_rebind_allowed
                                                ? <StatusTag tone="warn">PQ rebind waiting</StatusTag>
                                                : t.has_pq_key
                                                    ? <StatusTag tone="good">ML-DSA bound</StatusTag>
                                                    : <StatusTag tone="info">Primary key only</StatusTag>,
                                    },
                                    { key: 'kem', header: 'ML-KEM', render: (t) => (t.has_kem_key ? 'Bound' : '—') },
                                    { key: 'issued', header: 'Issued', render: (t) => (t.issued_at_ms ? formatDateTime(t.issued_at_ms) : '—') },
                                    {
                                        key: 'pick',
                                        header: '',
                                        align: 'right',
                                        render: (t) => !t.revoked && t.has_pq_key ? (
                                            <Button variant="secondary" onClick={() => setSelectedDid(t.brain_did)}>Select</Button>
                                        ) : null,
                                    },
                                ]}
                            />

                            <PartCard<FirstKeyAllowanceItem>
                                title="Waiting first-key allowances"
                                part={d.first_key_allowances}
                                q={list.q}
                                noun="allowances"
                                rowKey={(a) => a.brain_did}
                                columns={[
                                    {
                                        key: 'did',
                                        header: 'Nous',
                                        mono: true,
                                        render: (a) => (
                                            <Link href={`/system/grid/nous/${encodeURIComponent(a.brain_did)}`} className="underline-offset-2 hover:underline" style={{ color: 'var(--sys-text)' }}>
                                                {a.brain_did}
                                            </Link>
                                        ),
                                    },
                                    {
                                        key: 'pq',
                                        header: 'Post-quantum pin',
                                        render: (a) => <StatusTag tone={a.pq_pinned ? 'good' : 'neutral'}>{a.pq_pinned ? 'ML-DSA pinned' : 'Primary key only'}</StatusTag>,
                                    },
                                    {
                                        key: 'pick',
                                        header: '',
                                        align: 'right',
                                        render: (a) => <Button variant="secondary" onClick={() => setSelectedDid(a.brain_did)}>Select</Button>,
                                    },
                                ]}
                            />
                            <AsOf ms={d.as_of_ms} />
                        </div>
                    )}
                </Loaded>
            </div>
        </>
    );
}
