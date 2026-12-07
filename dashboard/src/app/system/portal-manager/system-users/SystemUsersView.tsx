'use client';

/**
 * The System users view (/system/portal-manager/system-users). Lists who may run the administration
 * site and with which permission. A super user (fixed in the Grid's settings) adds a system user
 * by the email of their noesiis.com account and removes the ones added here. Anyone else who opens
 * the page reads why they cannot manage users.
 */
import { useState, useSyncExternalStore } from 'react';
import {
    addSystemOperator, listSystemOperators, refusalText, removeSystemOperator,
    type SystemOperator, type Tier,
} from '@/lib/api/system-operators';
import { Button, Card, DataTable, Notice as NoticeBox, PageHeader, StatusTag } from '@/components/system';
import { createSystemUsersStore, type SystemUsersListing } from '@/lib/stores/system-users-store';

const fieldClass = 'mt-1 block w-full rounded-md border bg-white px-2.5 py-1.5 text-sm';
const fieldStyle = { borderColor: 'var(--sys-border)', color: 'var(--sys-text)' };
const labelClass = 'block text-xs font-medium';
const labelStyle = { color: 'var(--sys-text-2)' };

const TIER_NAMES: Record<Tier, string> = { 1: 'H1 Observer', 2: 'H2 Reviewer', 3: 'H3 Partner', 4: 'H4 Driver', 5: 'H5 Sovereign' };
const TIERS: Tier[] = [1, 2, 3, 4, 5];

type Notice = { tone: 'good' | 'bad'; text: string } | null;
const LOADING: SystemUsersListing = { state: 'loading' };

const since = (ms: number | null): string => (ms === null ? '—' : new Date(ms).toISOString().slice(0, 10));

export default function SystemUsersView({
    list = listSystemOperators, add = addSystemOperator, remove = removeSystemOperator,
}: { list?: typeof listSystemOperators; add?: typeof addSystemOperator; remove?: typeof removeSystemOperator }) {
    const [store] = useState(() => createSystemUsersStore(list));
    const listing = useSyncExternalStore(store.subscribe, store.getSnapshot, () => LOADING);
    const reload = store.reload;
    const [email, setEmail] = useState('');
    const [tier, setTier] = useState<Tier>(5);
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState<Notice>(null);
    const ready = email.trim() !== '' && note.trim() !== '' && !busy;

    async function submit(e: React.FormEvent) {
        e.preventDefault();
        if (!ready) return;
        setBusy(true);
        setNotice(null);
        const r = await add(email.trim(), tier, note);
        setBusy(false);
        if (r.ok) {
            setNotice({ tone: 'good', text: `Added ${email.trim()} as ${TIER_NAMES[r.data.tier]}.` });
            setEmail('');
            setTier(5);
            setNote('');
            await reload();
        } else {
            setNotice({ tone: 'bad', text: refusalText(r.code) });
        }
    }

    async function onRemove(row: SystemOperator) {
        if (!window.confirm(`Remove ${row.email ?? row.operator_id} from the system users?`)) return;
        setNotice(null);
        const r = await remove(row.operator_id);
        if (r.ok) {
            setNotice({ tone: 'good', text: `Removed ${row.email ?? row.operator_id}.` });
            await reload();
        } else {
            setNotice({ tone: 'bad', text: refusalText(r.code) });
        }
    }

    return (
        <>
            <PageHeader title="System users"
                description="The people who may run this administration site, and what each may do. Super users are fixed in the Grid's settings and cannot be removed here; a super user adds and removes everyone else." />
            {notice && <NoticeBox tone={notice.tone}>{notice.text}</NoticeBox>}

            {listing.state === 'loading' && <p className="text-sm" style={{ color: 'var(--sys-muted)' }}>Loading…</p>}
            {listing.state === 'refused' && (
                <Card><p data-testid="list-refused" className="text-sm" style={{ color: 'var(--sys-text)' }}>{listing.text}</p></Card>
            )}
            {listing.state === 'ready' && (
                <Card flush>
                    <DataTable<SystemOperator> caption="System users" rows={listing.rows} rowKey={(r) => r.operator_id}
                        columns={[
                            { key: 'email', header: 'Email', mono: true, render: (r) => r.email ?? '—', sortValue: (r) => r.email },
                            { key: 'tier', header: 'Permission', render: (r) => TIER_NAMES[r.tier] ?? `H${r.tier}`, sortValue: (r) => r.tier },
                            { key: 'source', header: 'Source', render: (r) => r.source === 'env'
                                ? <StatusTag tone="accent">Super user (fixed)</StatusTag> : <StatusTag tone="neutral">Added</StatusTag> },
                            { key: 'since', header: 'Since', mono: true, render: (r) => since(r.added_at_ms), sortValue: (r) => r.added_at_ms },
                            { key: 'actions', header: 'Actions', align: 'right', render: (r) => r.source === 'db'
                                ? <Button variant="ghost" size="sm" onClick={() => void onRemove(r)}>Remove</Button> : null },
                        ]} />
                </Card>
            )}

            <div className="mt-8">
                <Card title="Add a system user">
                    <p className="mb-4 max-w-[64ch] text-sm leading-relaxed" style={{ color: 'var(--sys-text-2)' }}>
                        They need a noesiis.com account first; use the email they signed up with. Every change is recorded on the audit chain.
                    </p>
                    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3.5">
                        <label className={labelClass} style={labelStyle}>Email (their noesiis.com account)
                            <input aria-label="System user: email" type="email" value={email} onChange={(e) => setEmail(e.target.value)}
                                placeholder="name@example.com" className={fieldClass} style={fieldStyle} />
                        </label>
                        <label className={labelClass} style={labelStyle}>Permission
                            <select aria-label="System user: permission" value={tier} onChange={(e) => setTier(Number(e.target.value) as Tier)}
                                className={fieldClass} style={fieldStyle}>
                                {TIERS.map((t) => <option key={t} value={t}>{TIER_NAMES[t]}</option>)}
                            </select>
                        </label>
                        <label className={labelClass} style={labelStyle}>Note (who this is, and why they need access)
                            <textarea aria-label="System user: note" value={note} maxLength={500} rows={2} onChange={(e) => setNote(e.target.value)}
                                className={fieldClass} style={fieldStyle} />
                        </label>
                        <div><Button type="submit" disabled={!ready}>{busy ? 'Adding…' : 'Add system user'}</Button></div>
                    </form>
                </Card>
            </div>
        </>
    );
}
