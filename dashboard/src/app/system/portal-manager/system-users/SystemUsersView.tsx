'use client';

/**
 * The System users view (/system/portal-manager/system-users). Lists who may run the administration
 * site and with which permission. A super user (named in the Grid's .env, fixed) adds a system user
 * by the email of their noesiis.com account and removes the ones added here. Anyone else who opens
 * the page reads why they cannot manage users.
 */
import { useState, useSyncExternalStore } from 'react';
import {
    addSystemOperator, listSystemOperators, refusalText, removeSystemOperator,
    type SystemOperator, type Tier,
} from '@/lib/api/system-operators';
import { createSystemUsersStore, type SystemUsersListing } from '@/lib/stores/system-users-store';

const mono = 'var(--mono-portal)';
const sans = 'var(--sans-portal)';
const field: React.CSSProperties = { display: 'block', width: '100%', marginTop: 4, fontFamily: mono, fontSize: 13, padding: '6px 8px' };
const label: React.CSSProperties = { fontFamily: sans, fontSize: 12, color: 'var(--muted)', display: 'block' };
const cell: React.CSSProperties = { fontFamily: sans, fontSize: 13, color: 'var(--ink)', padding: '8px 10px', borderBottom: '1px solid var(--rule)', textAlign: 'left' };
const head: React.CSSProperties = { ...cell, fontSize: 11, fontWeight: 600, color: 'var(--muted)' };
const button: React.CSSProperties = { fontFamily: sans, fontSize: 13, fontWeight: 600, borderRadius: 6, padding: '6px 14px', cursor: 'pointer', minHeight: 32, border: '1px solid var(--bronze)', background: 'var(--bronze)', color: '#fff' };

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
        <div style={{ padding: '36px 40px', maxWidth: 860 }}>
            <div style={{ fontFamily: mono, fontSize: 9, fontWeight: 600, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--muted)', marginBottom: 8 }}>Portal Manager · System users</div>
            <h1 style={{ fontFamily: 'var(--serif)', fontSize: 32, fontWeight: 600, color: 'var(--ink)', margin: '0 0 6px' }}>System users</h1>
            <p style={{ fontFamily: sans, fontSize: 13, color: 'var(--muted)', margin: '0 0 28px', maxWidth: '64ch', lineHeight: 1.55 }}>
                The people who may run this administration site, and what each may do. Super users are set in the Grid&apos;s
                settings and cannot be removed here; a super user adds and removes everyone else.
            </p>
            {notice && (
                <p role={notice.tone === 'bad' ? 'alert' : 'status'} style={{ fontFamily: sans, fontSize: 13, margin: '0 0 20px', padding: '10px 14px', borderRadius: 6, border: '1px solid var(--rule)', color: 'var(--ink)', wordBreak: 'break-all' }}>{notice.text}</p>
            )}

            {listing.state === 'loading' && <p style={{ fontFamily: sans, fontSize: 13, color: 'var(--muted)' }}>Loading…</p>}
            {listing.state === 'refused' && (
                <p data-testid="list-refused" style={{ fontFamily: sans, fontSize: 13, color: 'var(--ink)', padding: '10px 14px', borderRadius: 6, border: '1px solid var(--rule)' }}>{listing.text}</p>
            )}
            {listing.state === 'ready' && (
                <table style={{ width: '100%', borderCollapse: 'collapse', background: 'var(--parchment)', border: '1px solid var(--rule)', borderRadius: 6 }}>
                    <thead>
                        <tr><th style={head}>Email</th><th style={head}>Permission</th><th style={head}>Source</th><th style={head}>Since</th><th style={head} aria-label="Actions" /></tr>
                    </thead>
                    <tbody>
                        {listing.rows.map((row) => (
                            <tr key={row.operator_id}>
                                <td style={{ ...cell, fontFamily: mono }}>{row.email ?? '—'}</td>
                                <td style={cell}>{TIER_NAMES[row.tier] ?? `H${row.tier}`}</td>
                                <td style={cell}>{row.source === 'env' ? 'Super user (.env)' : 'Added'}</td>
                                <td style={{ ...cell, fontFamily: mono }}>{since(row.added_at_ms)}</td>
                                <td style={cell}>
                                    {row.source === 'db' && (
                                        <button type="button" onClick={() => void onRemove(row)}
                                            style={{ ...button, background: 'transparent', color: 'var(--bronze)', padding: '3px 10px', minHeight: 26 }}>Remove</button>
                                    )}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}

            <section style={{ marginTop: 36 }}>
                <h2 style={{ fontFamily: 'var(--serif)', fontSize: 24, fontWeight: 600, color: 'var(--ink)', margin: '0 0 6px' }}>Add a system user</h2>
                <p style={{ fontFamily: sans, fontSize: 13, color: 'var(--muted)', margin: '0 0 20px', maxWidth: '64ch', lineHeight: 1.55 }}>
                    They need a noesiis.com account first; use the email they signed up with. Every change is recorded on the audit chain.
                </p>
                <form onSubmit={(e) => void submit(e)} style={{ display: 'flex', flexDirection: 'column', gap: 14, background: 'var(--parchment)', border: '1px solid var(--rule)', borderRadius: 6, padding: '18px 20px' }}>
                    <label style={label}>Email (their noesiis.com account)
                        <input aria-label="System user: email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" style={field} />
                    </label>
                    <label style={label}>Permission
                        <select aria-label="System user: permission" value={tier} onChange={(e) => setTier(Number(e.target.value) as Tier)} style={{ ...field, fontFamily: sans }}>
                            {TIERS.map((t) => <option key={t} value={t}>{TIER_NAMES[t]}</option>)}
                        </select>
                    </label>
                    <label style={label}>Note (who this is, and why they need access)
                        <textarea aria-label="System user: note" value={note} maxLength={500} rows={2} onChange={(e) => setNote(e.target.value)} style={{ ...field, fontFamily: sans }} />
                    </label>
                    <div>
                        <button type="submit" disabled={!ready} style={button}>{busy ? 'Adding…' : 'Add system user'}</button>
                    </div>
                </form>
            </section>
        </div>
    );
}
