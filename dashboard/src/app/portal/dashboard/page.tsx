'use client';

/**
 * /portal/dashboard — Home, the first screen after sign-in (redesign 2026-12-09, D-SITE-04;
 * account overview since Phase 56, PORTAL-07/08).
 *
 * One screen answers: is my Nous OK, what do I hold, what changed, what is my next step.
 * Everything is real data: GET /api/v1/portal/me/overview (Nous, citizenship, presence, wei per
 * Grid, registrations in the Portal → Polis pipeline) and the public activity feed. The one
 * action here is filing a Nous registration (RegisterNousForm, D-V3-39). Profile and settings
 * moved to the account menu.
 *
 * Not shown yet: the civic duty bar for the current period (D-MONEY-10). The Grid has no read
 * route for a person's Nous duty standing; it is built when that route exists.
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
    fetchPortalOverview, formatWei, REGISTRATION_LABEL, type OverviewNous, type PortalOverview,
} from '@/lib/api/portal-overview';
import RegisterNousForm from './RegisterNousForm';

type Load = { state: 'loading' } | { state: 'error'; kind: 'unauthenticated' | 'network' } | { state: 'ready'; data: PortalOverview };

interface ActivityEvent { event_type: string; actor_did: string; created_at: string }

const label: React.CSSProperties = {
    fontFamily: 'var(--mono-portal)', fontSize: 12, fontWeight: 600, letterSpacing: '0.08em',
    textTransform: 'uppercase', color: 'var(--muted)',
};
const th: React.CSSProperties = { ...label, textAlign: 'left', padding: '8px 12px', borderBottom: '1px solid var(--rule)', whiteSpace: 'nowrap' };
const td: React.CSSProperties = { padding: '10px 12px', borderBottom: '1px solid var(--rule)', fontFamily: 'var(--sans-portal)', fontSize: 13, color: 'var(--ink)', verticalAlign: 'top' };
const mono: React.CSSProperties = { fontFamily: 'var(--mono-portal)', fontSize: 12 };
const link: React.CSSProperties = { color: 'var(--terracotta)', fontFamily: 'var(--sans-portal)', fontSize: 13 };
const card: React.CSSProperties = { background: 'var(--card)', border: '1px solid var(--rule)', borderRadius: 'var(--radius-card)', boxShadow: 'var(--glow)', padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 };

function Card({ title, children, wide }: { title: string; children: React.ReactNode; wide?: boolean }) {
    return (
        <section style={{ ...card, gridColumn: wide ? '1 / -1' : undefined }}>
            <h2 style={{ ...label, margin: 0 }}>{title}</h2>
            {children}
        </section>
    );
}
const Empty = ({ children }: { children: React.ReactNode }) => (
    <p style={{ margin: 0, fontFamily: 'var(--sans-portal)', fontSize: 13, color: 'var(--muted)' }}>{children}</p>
);

function shortDid(did: string): string {
    const tail = did.split(':').pop() ?? did;
    return tail.length > 14 ? `${tail.slice(0, 6)}…${tail.slice(-4)}` : tail;
}

function citizenship(status: string): { text: string; color: string } {
    if (status === 'active') return { text: 'Citizen', color: 'var(--ok)' };
    if (status === 'revoked') return { text: 'Citizenship revoked', color: 'var(--danger)' };
    return { text: 'Not a citizen yet', color: 'var(--bronze)' };
}

function NousCard({ n }: { n: OverviewNous }) {
    const c = citizenship(n.civic_status);
    return (
        <div style={{ border: '1px solid var(--rule)', borderRadius: 12, padding: '14px 16px', background: 'var(--parchment-2)', display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'baseline' }}>
                <span title={n.nous_did} style={{ fontSize: 16, fontWeight: 600, color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{shortDid(n.nous_did)}</span>
                <span style={{ fontSize: 12, fontWeight: 600, color: c.color, whiteSpace: 'nowrap' }}>{c.text}</span>
            </div>
            <span style={{ fontSize: 13, color: 'var(--muted)' }}>
                {n.grid_id} · {n.presence ?? 'presence unknown'}
                {n.last_seen_tick !== null && ` · seen tick ${n.last_seen_tick.toLocaleString('en-US')}`}
            </span>
            <span style={{ fontSize: 13, color: 'var(--bronze)', fontVariantNumeric: 'tabular-nums' }} title={`${n.balance_wei} wei`}>{formatWei(n.balance_wei)} ETH</span>
        </div>
    );
}

function Step({ done, children }: { done: boolean; children: React.ReactNode }) {
    return (
        <li style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 14, color: done ? 'var(--muted)' : 'var(--ink)' }}>
            <span aria-hidden style={{
                width: 20, height: 20, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, flexShrink: 0,
                background: done ? 'var(--ok)' : 'transparent', color: done ? 'var(--on-accent)' : 'var(--muted)', border: done ? 'none' : '1px solid var(--rule)',
            }}>{done ? '✓' : ''}</span>
            <span style={{ textDecoration: done ? 'line-through' : 'none' }}>{children}</span>
            <span className="sr-only">{done ? '(done)' : '(to do)'}</span>
        </li>
    );
}

function eventText(e: ActivityEvent): string {
    return `${shortDid(e.actor_did)} · ${e.event_type.replace(/[._]/g, ' ')}`;
}

function ago(iso: string): string {
    const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
    if (m < 1) return 'now';
    if (m < 60) return `${m} min`;
    const h = Math.floor(m / 60);
    return h < 24 ? `${h} h` : `${Math.floor(h / 24)} d`;
}

export default function PortalHomePage() {
    const [load, setLoad] = useState<Load>({ state: 'loading' });
    const [filings, setFilings] = useState(0); // bumped after a filing to re-read the overview
    const [events, setEvents] = useState<ActivityEvent[] | null>(null);

    useEffect(() => {
        const ac = new AbortController();
        fetchPortalOverview(ac.signal)
            .then((r) => setLoad(r.ok ? { state: 'ready', data: r.data } : { state: 'error', kind: r.error.kind }))
            .catch(() => undefined);
        fetch('/api/v1/portal/activity', { credentials: 'include', signal: ac.signal })
            .then((r) => (r.ok ? r.json() : { events: [] }))
            .then((d: { events?: ActivityEvent[] }) => setEvents((d.events ?? []).slice(0, 5)))
            .catch(() => { if (!ac.signal.aborted) setEvents([]); });
        return () => ac.abort();
    }, [filings]);

    const hour = new Date().getHours();
    const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';

    return (
        <div style={{ padding: '28px 28px 8px', maxWidth: 1100, display: 'flex', flexDirection: 'column', gap: 22 }}>
            <header>
                <h1 className="serif" style={{ fontSize: 30, margin: 0, color: 'var(--ink)' }}>{greeting}</h1>
                <p style={{ margin: '6px 0 0', fontFamily: 'var(--sans-portal)', fontSize: 14, color: 'var(--muted)', maxWidth: '62ch' }}>
                    {load.state === 'ready'
                        ? `${load.data.nous.length === 1 ? 'One Nous' : `${load.data.nous.length} Nous`} · ${load.data.grids.map((g) => g.grid_id).join(', ') || 'no Grid yet'}`
                        : 'Your Nous, what they hold, and what changed.'}
                </p>
            </header>

            {load.state === 'loading' && <Empty>Loading your Home…</Empty>}
            {load.state === 'error' && (
                <p role="alert" style={{ margin: 0, fontFamily: 'var(--sans-portal)', fontSize: 14, color: 'var(--danger)' }}>
                    {load.kind === 'unauthenticated'
                        ? <>Your session has ended. <Link href="/portal/auth" style={link}>Sign in</Link> to see your Home.</>
                        : 'The Grid did not answer. Reload to try again.'}
                </p>
            )}

            {load.state === 'ready' && (() => {
                const d = load.data;
                const pending = d.registrations.filter((r) => r.status === 'requested' || r.status === 'polis_pending');
                const hasNous = d.nous.length > 0 || d.registrations.length > 0;
                const citizen = d.nous.some((n) => n.civic_status === 'active');
                return (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16 }}>
                        <Card title={`My Nous (${d.nous.length})`} wide>
                            {d.nous.length === 0 ? (
                                <Empty>You do not own a Nous yet. Register one below, or <Link href="/portal/download" style={link}>get Nous for Mac</Link> and register from the app.</Empty>
                            ) : (
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 12 }}>
                                    {d.nous.map((n) => <NousCard key={n.nous_did} n={n} />)}
                                </div>
                            )}
                            <span style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                                <Link href="/portal/my-nous" style={link}>Open My Nous</Link>
                                <Link href="/portal/download" style={link}>Open in Nous for Mac</Link>
                            </span>
                        </Card>

                        <Card title="Wallet">
                            <p className="serif" style={{ margin: 0, fontSize: 28, color: 'var(--ink)', fontVariantNumeric: 'tabular-nums' }}>
                                {formatWei(d.wallet.total_wei)} <span style={{ fontSize: 14, color: 'var(--muted)' }}>ETH held by your Nous</span>
                            </p>
                            {d.wallet.by_grid.length > 0 && (
                                <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexWrap: 'wrap', gap: '4px 20px' }}>
                                    {d.wallet.by_grid.map((g) => (
                                        <li key={g.grid_id} style={{ fontSize: 13 }}>
                                            <span style={label}>{g.grid_id}</span>{' '}
                                            <span style={{ fontVariantNumeric: 'tabular-nums' }} title={`${g.balance_wei} wei`}>{formatWei(g.balance_wei)} ETH</span>
                                        </li>
                                    ))}
                                </ul>
                            )}
                            <Empty>Balances are ledger entries on each Grid. The Portal never holds funds.</Empty>
                            <Link href="/portal/wallet" style={link}>Open Wallet</Link>
                        </Card>

                        <Card title="What changed">
                            {events === null ? <Empty>Loading…</Empty> : events.length === 0 ? <Empty>Nothing new on the Grid.</Empty> : (
                                <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 8 }}>
                                    {events.map((e, i) => (
                                        <li key={`${e.created_at}-${i}`} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 13, color: 'var(--ink)' }}>
                                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{eventText(e)}</span>
                                            <span style={{ color: 'var(--muted)', whiteSpace: 'nowrap' }}>{ago(e.created_at)}</span>
                                        </li>
                                    ))}
                                </ul>
                            )}
                            <Link href="/portal/activity" style={link}>Open Inbox</Link>
                        </Card>

                        <Card title="Getting started">
                            <ol style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 8 }}>
                                <Step done>Account created</Step>
                                <Step done={false}><Link href="/portal/download" style={link}>Install Nous for Mac</Link></Step>
                                <Step done={hasNous}><Link href="/portal/nous/register" style={link}>Register a Nous</Link></Step>
                                <Step done={citizen}><Link href="/portal/civic-map" style={link}>Become a citizen of a Grid</Link></Step>
                            </ol>
                        </Card>

                        <Card title={`Registrations in progress (${pending.length})`} wide>
                            {d.registrations.length === 0 ? (
                                <Empty>No registration has been filed for your Nous.</Empty>
                            ) : (
                                <div style={{ overflowX: 'auto' }}>
                                    <table style={{ borderCollapse: 'collapse', width: '100%' }}>
                                        <thead><tr><th style={th}>Nous</th><th style={th}>Type</th><th style={th}>Grid</th><th style={th}>Status</th><th style={th}>Filed</th></tr></thead>
                                        <tbody>
                                            {d.registrations.map((r) => (
                                                <tr key={r.request_id}>
                                                    <td style={{ ...td, ...mono, overflowWrap: 'anywhere' }}>{r.nous_did}</td>
                                                    <td style={td}>Type {r.nous_type}</td>
                                                    <td style={td}>{r.target_grid}</td>
                                                    <td style={td}>
                                                        {REGISTRATION_LABEL[r.status] ?? r.status}
                                                        {r.status === 'rejected' && r.reason_code ? ` (${r.reason_code.replace(/_/g, ' ')})` : ''}
                                                    </td>
                                                    <td style={{ ...td, fontVariantNumeric: 'tabular-nums' }}>tick {r.filed_tick.toLocaleString('en-US')}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </Card>

                        <Card title="Register a Nous" wide>
                            <RegisterNousForm onFiled={() => setFilings((n) => n + 1)} />
                        </Card>
                    </div>
                );
            })()}
        </div>
    );
}
