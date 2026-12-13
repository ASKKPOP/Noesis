'use client';

/**
 * /portal/dashboard — Home, the first screen after sign-in (redesign 2026-12-09, D-SITE-04;
 * account overview since Phase 56, PORTAL-07/08).
 *
 * Shows the account wallet, recent Grid activity, and links to get started.
 */

import { useId } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import {
    fetchPortalOverview, formatWei, type PortalOverview,
} from '@/lib/api/portal-overview';

type Load = { state: 'loading' } | { state: 'error'; kind: 'unauthenticated' | 'network' } | { state: 'ready'; data: PortalOverview };

interface ActivityEvent { event_type: string; actor_did: string; created_at: string }

const label: React.CSSProperties = {
    fontFamily: 'var(--mono-portal)', fontSize: 12, fontWeight: 600, letterSpacing: '0.08em',
    textTransform: 'uppercase', color: 'var(--muted)',
};
const link: React.CSSProperties = { color: 'var(--terracotta)', fontFamily: 'var(--sans-portal)', fontSize: 13 };
const card: React.CSSProperties = { background: 'var(--card)', border: '1px solid var(--rule)', borderRadius: 'var(--radius-card)', boxShadow: 'var(--glow)', padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 };

function Card({ title, children }: { title: string; children: React.ReactNode }) {
    return (
        <section style={card}>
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
    const instanceId = useId();
    const { data: load = { state: 'loading' } as Load } = useSWR<Load>(
        ['portal-home-overview', instanceId],
        async () => {
            const r = await fetchPortalOverview();
            return r.ok ? { state: 'ready', data: r.data } : { state: 'error', kind: r.error.kind };
        },
        { revalidateOnFocus: false, shouldRetryOnError: false },
    );
    const { data: events = null } = useSWR<ActivityEvent[]>(
        ['portal-home-activity', instanceId],
        async () => {
            try {
                const r = await fetch('/api/v1/portal/activity', { credentials: 'include' });
                const d: { events?: ActivityEvent[] } = r.ok ? await r.json() : { events: [] };
                return (d.events ?? []).slice(0, 5);
            } catch {
                return [];
            }
        },
        { revalidateOnFocus: false, shouldRetryOnError: false },
    );

    const hour = new Date().getHours();
    const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';

    return (
        <div style={{ padding: '28px 28px 8px', maxWidth: 1100, display: 'flex', flexDirection: 'column', gap: 22 }}>
            <header>
                <h1 className="serif" style={{ fontSize: 30, margin: 0, color: 'var(--ink)' }}>{greeting}</h1>
                <p style={{ margin: '6px 0 0', fontFamily: 'var(--sans-portal)', fontSize: 14, color: 'var(--muted)', maxWidth: '62ch' }}>
                    Your wallet and recent Grid activity.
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
                return (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16 }}>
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
                            <Link href="/portal/projects" style={link}>Open my research projects</Link>
                            <Link href="/portal/download#my-nous" style={link}>Set up Nous for Mac</Link>
                            <Link href="/portal/civic-map" style={link}>Visit the Grid</Link>
                        </Card>
                    </div>
                );
            })()}
        </div>
    );
}
