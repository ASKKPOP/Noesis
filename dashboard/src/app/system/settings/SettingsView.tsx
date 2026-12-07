'use client';

/**
 * Settings (/system/settings): Profile (who is signed in), Preferences (muted notification kinds,
 * time zone), Sessions (this account's sign-ins, end one or all others) and, for a super user only,
 * System (the site-wide notice and help contact). Each section reads and writes its own Grid route
 * (CONTRACT W1); the Grid enforces the same rules.
 */
import { useState } from 'react';
import Link from 'next/link';
import { useSWRConfig } from 'swr';
import { Button, Card, DataTable, EmptyState, Modal, Notice, PageHeader, StatusTag, toast } from '@/components/system';
import { signOut } from '@/components/system';
import { useSystemData } from '@/lib/use-system-data';
import type { SystemSettingsResponse, Whoami } from '@/lib/system-api';
import { formatDateTime } from '@/lib/system-format';
import { NOTIFICATION_KINDS, type NotificationKind } from '@/lib/system-notifications';
import {
    revokeOtherSessions, revokeSession, saveSystemSettings, savePreferences, settingsHref, settingsRefusalText,
    settingsTabs, shownTab, SETTINGS_TAB_LABELS, SYSTEM_SETTING_LIMITS, TIER_NAMES, timeZones,
    type OperatorSession, type Preferences, type SettingsTab, type SystemSettings,
} from '@/lib/system-settings';

const fieldClass = 'mt-1 block w-full rounded-md border bg-white px-2.5 py-1.5 text-sm';
const fieldStyle = { borderColor: 'var(--sys-border)', color: 'var(--sys-text)' };
const labelClass = 'block text-xs font-medium';
const labelStyle = { color: 'var(--sys-text-2)' };
const muted = { color: 'var(--sys-muted)' };

const PREFS_PATH = '/api/v1/operator/me/preferences';
const SESSIONS_PATH = '/api/v1/operator/sessions';
const SYSTEM_PATH = '/api/v1/operator/system-settings';

function Loading() {
    return <p className="text-sm" style={muted}>Loading…</p>;
}

function Unavailable({ what }: { what: string }) {
    return <Card><EmptyState title={`${what} are not available right now`} body="The Grid did not answer. Try again in a moment." /></Card>;
}

// ── Profile ────────────────────────────────────────────────────────────────────────────────────

function ProfileSection({ me }: { me: Whoami }) {
    const rows: [string, React.ReactNode, boolean?][] = [
        ['Email', me.email ?? '—'],
        ['Permission', TIER_NAMES[me.tier] ?? `H${me.tier}`],
        ['Super user', me.super_user ? <StatusTag tone="accent">Yes, fixed in the Grid&apos;s settings</StatusTag> : 'No'],
        ['DID', me.did, true],
        ['Operator ID', me.operator_id, true],
    ];
    return (
        <Card title="Profile">
            <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-[10rem_1fr]">
                {rows.map(([k, v, mono]) => (
                    <div key={k} className="contents">
                        <dt className="font-medium" style={labelStyle}>{k}</dt>
                        <dd className={mono ? 'sys-mono text-xs' : ''} style={{ color: 'var(--sys-text)', overflowWrap: 'anywhere' }}>{v}</dd>
                    </div>
                ))}
            </dl>
            <p className="mt-4 text-sm" style={muted}>
                Your email and permission are set where your account was added. A super user changes permissions on the System users page.
            </p>
        </Card>
    );
}

// ── Preferences ────────────────────────────────────────────────────────────────────────────────

const KINDS = Object.keys(NOTIFICATION_KINDS) as NotificationKind[];

function PreferencesForm({ initial, onSaved }: { initial: Preferences; onSaved: (p: Preferences) => void }) {
    const [mutedKinds, setMutedKinds] = useState<Set<NotificationKind>>(() => new Set(initial.muted_kinds));
    const [timezone, setTimezone] = useState(initial.timezone);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const zones = timeZones(initial.timezone);

    function toggle(k: NotificationKind) {
        setMutedKinds((prev) => {
            const next = new Set(prev);
            if (next.has(k)) next.delete(k); else next.add(k);
            return next;
        });
    }

    async function save(e: React.FormEvent) {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const r = await savePreferences({ muted_kinds: KINDS.filter((k) => mutedKinds.has(k)), timezone });
        setBusy(false);
        if (r.ok) { toast.success('Preferences saved'); onSaved(r.data); } else setError(settingsRefusalText(r.error));
    }

    return (
        <form onSubmit={(e) => void save(e)} className="space-y-6">
            {error ? <Notice tone="bad">{error}</Notice> : null}
            <Card title="Notifications">
                <p className="mb-3 text-sm" style={{ color: 'var(--sys-text-2)' }}>
                    A muted kind no longer shows in your bell or your notifications list. Other system users still see it.
                </p>
                <fieldset>
                    <legend className="sr-only">Notification kinds to show</legend>
                    <ul className="space-y-2">
                        {KINDS.map((k) => (
                            <li key={k}>
                                <label className="flex items-center gap-2.5 text-sm" style={{ color: 'var(--sys-text)' }}>
                                    <input type="checkbox" className="h-4 w-4" checked={!mutedKinds.has(k)} onChange={() => toggle(k)}
                                        aria-label={`Show: ${NOTIFICATION_KINDS[k]}`} />
                                    {NOTIFICATION_KINDS[k]}
                                    {mutedKinds.has(k) ? <StatusTag tone="neutral">Muted</StatusTag> : null}
                                </label>
                            </li>
                        ))}
                    </ul>
                </fieldset>
            </Card>
            <Card title="Time zone">
                <label className={labelClass} style={labelStyle}>Your time zone (IANA)
                    <select aria-label="Time zone" value={timezone} onChange={(e) => setTimezone(e.target.value)} className={`${fieldClass} max-w-sm`} style={fieldStyle}>
                        {zones.map((z) => <option key={z} value={z}>{z}</option>)}
                    </select>
                </label>
                <p className="mt-2 text-sm" style={muted}>Kept with your account for messages the Grid writes to you. Pages show times in your browser&apos;s own zone.</p>
            </Card>
            <div><Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save preferences'}</Button></div>
        </form>
    );
}

function PreferencesSection() {
    const { data, mutate } = useSystemData<Preferences>(PREFS_PATH);
    const { mutate: mutateAll } = useSWRConfig();
    if (data === undefined) return <Loading />;
    if (!data.ok) return <Unavailable what="Your preferences" />;
    return (
        <PreferencesForm key={JSON.stringify(data.data)} initial={data.data} onSaved={(p) => {
            void mutate({ ok: true, data: p }, { revalidate: false });
            // The bell and the notifications page leave out what is now muted.
            void mutateAll((key) => typeof key === 'string' && key.startsWith('/api/v1/operator/notifications'));
        }} />
    );
}

// ── Sessions ───────────────────────────────────────────────────────────────────────────────────

type Ask = { kind: 'one'; session: OperatorSession } | { kind: 'others'; count: number } | null;

function SessionsSection() {
    const { data, mutate } = useSystemData<{ items: OperatorSession[] }>(SESSIONS_PATH);
    const [ask, setAsk] = useState<Ask>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    if (data === undefined) return <Loading />;
    if (!data.ok) return <Unavailable what="Your sessions" />;
    const items = data.data.items;
    const others = items.filter((s) => !s.current).length;

    async function confirm() {
        if (!ask) return;
        setBusy(true);
        setError(null);
        const r = ask.kind === 'one' ? await revokeSession(ask.session.id) : await revokeOtherSessions();
        setBusy(false);
        setAsk(null);
        if (!r.ok) { setError(settingsRefusalText(r.error)); void mutate(); return; }
        toast.success(ask.kind === 'one' ? 'Session ended' : `Signed out ${(r.data as { revoked?: number }).revoked ?? ask.count} other session(s)`);
        void mutate();
    }

    return (
        <>
            {error ? <Notice tone="bad">{error}</Notice> : null}
            <Card title="Where you are signed in" flush
                actions={<Button variant="secondary" size="sm" disabled={others === 0} onClick={() => setAsk({ kind: 'others', count: others })}>Sign out other sessions</Button>}>
                <DataTable<OperatorSession> caption="Your sessions" rows={items} rowKey={(s) => s.id}
                    empty={<EmptyState title="No sessions" body="You have no other sign-ins." />}
                    columns={[
                        { key: 'id', header: 'Session', mono: true, render: (s) => (
                            <span className="inline-flex flex-wrap items-center gap-2">{s.id}{s.current ? <StatusTag tone="good">This browser</StatusTag> : null}</span>
                        ) },
                        { key: 'created', header: 'Signed in', render: (s) => formatDateTime(s.created_at_ms), sortValue: (s) => s.created_at_ms },
                        { key: 'expires', header: 'Ends', render: (s) => formatDateTime(s.expires_at_ms), sortValue: (s) => s.expires_at_ms },
                        { key: 'action', header: 'Action', align: 'right', render: (s) => s.current
                            ? <Button variant="ghost" size="sm" onClick={() => void signOut()}>Sign out</Button>
                            : <Button variant="ghost" size="sm" onClick={() => setAsk({ kind: 'one', session: s })}>End session</Button> },
                    ]} />
            </Card>
            <p className="mt-3 text-sm" style={muted}>Ending a session signs that browser out at its next request. Every ending is recorded on the audit chain.</p>
            <Modal open={ask !== null} onClose={() => setAsk(null)} title={ask?.kind === 'others' ? 'Sign out other sessions?' : 'End this session?'}
                footer={<>
                    <Button variant="secondary" onClick={() => setAsk(null)}>Cancel</Button>
                    <Button variant="danger" disabled={busy} onClick={() => void confirm()}>{ask?.kind === 'others' ? 'Sign them out' : 'End session'}</Button>
                </>}>
                {ask?.kind === 'others'
                    ? <p>Every browser signed in as you, except this one, is signed out ({ask.count}).</p>
                    : ask ? <p>The browser holding session <span className="sys-mono">{ask.session.id}</span> is signed out.</p> : null}
            </Modal>
        </>
    );
}

// ── System (super user) ────────────────────────────────────────────────────────────────────────

function Counted({ label, name, value, onChange, rows = 2 }: { label: string; name: keyof SystemSettings; value: string; onChange: (v: string) => void; rows?: number }) {
    const max = SYSTEM_SETTING_LIMITS[name];
    return (
        <label className={labelClass} style={labelStyle}>{label}
            <textarea aria-label={label} value={value} rows={rows} maxLength={max} onChange={(e) => onChange(e.target.value)} className={fieldClass} style={fieldStyle} />
            <span className="mt-1 block text-right text-[11px]" style={muted}>{value.length} / {max}</span>
        </label>
    );
}

function SystemForm({ initial, onSaved }: { initial: SystemSettingsResponse; onSaved: (r: SystemSettingsResponse) => void }) {
    const [notice, setNotice] = useState(initial.settings.maintenance_notice);
    const [contact, setContact] = useState(initial.settings.help_contact);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const changed = notice !== initial.settings.maintenance_notice || contact !== initial.settings.help_contact;

    async function save(e: React.FormEvent) {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const r = await saveSystemSettings({ maintenance_notice: notice, help_contact: contact });
        setBusy(false);
        if (r.ok) { toast.success('System settings saved'); onSaved(r.data); } else setError(settingsRefusalText(r.error));
    }

    return (
        <form onSubmit={(e) => void save(e)}>
            {error ? <Notice tone="bad">{error}</Notice> : null}
            <Card title="System settings">
                <div className="space-y-4">
                    <Counted label="Maintenance notice" name="maintenance_notice" value={notice} onChange={setNotice} rows={3} />
                    <p className="-mt-2 text-sm" style={muted}>Shown across the top of every page of this site. Leave empty for none.</p>
                    <Counted label="Help contact" name="help_contact" value={contact} onChange={setContact} />
                    <p className="-mt-2 text-sm" style={muted}>Shown in the Help drawer under &quot;Need a person?&quot;. Leave empty to hide it.</p>
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-3">
                    <Button type="submit" disabled={busy || !changed}>{busy ? 'Saving…' : 'Save system settings'}</Button>
                    <span className="text-xs" style={muted}>
                        {initial.updated_at_ms ? `Last changed ${formatDateTime(initial.updated_at_ms)} by ${initial.updated_by ?? 'a super user'}` : 'Never changed'}
                    </span>
                </div>
            </Card>
            <p className="mt-3 text-sm" style={muted}>Only super users change these; every change is recorded on the audit chain.</p>
        </form>
    );
}

function SystemSection() {
    const { data, mutate } = useSystemData<SystemSettingsResponse>(SYSTEM_PATH);
    if (data === undefined) return <Loading />;
    if (!data.ok) return <Unavailable what="The system settings" />;
    return <SystemForm key={JSON.stringify(data.data)} initial={data.data} onSaved={(r) => void mutate({ ok: true, data: r }, { revalidate: false })} />;
}

// ── page ───────────────────────────────────────────────────────────────────────────────────────

export default function SettingsView({ me, tab }: { me: Whoami; tab: string | null }) {
    const tabs = settingsTabs(me);
    const shown: SettingsTab = shownTab(me, tab);
    return (
        <>
            <PageHeader title="Settings" description="Your account on this site, how it tells you things, and where you are signed in." />
            <nav aria-label="Settings sections" className="-mx-1 mb-6 flex gap-1 overflow-x-auto border-b" style={{ borderColor: 'var(--sys-border)' }}>
                {tabs.map((t) => (
                    <Link key={t} href={settingsHref(t)} aria-current={t === shown ? 'page' : undefined}
                        className="whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium"
                        style={t === shown
                            ? { borderColor: 'var(--sys-terra)', color: 'var(--sys-terra-text)' }
                            : { borderColor: 'transparent', color: 'var(--sys-text-2)' }}>
                        {SETTINGS_TAB_LABELS[t]}
                    </Link>
                ))}
            </nav>
            <div className="max-w-3xl">
                {shown === 'profile' ? <ProfileSection me={me} />
                    : shown === 'preferences' ? <PreferencesSection />
                    : shown === 'sessions' ? <SessionsSection />
                    : <SystemSection />}
            </div>
        </>
    );
}
