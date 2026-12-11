'use client';

/**
 * /portal/my-nous — My Nous (audit B4, P-MYNOUS-01).
 *
 * Reads the same canonical ownership source as Portal Home (`GET /api/v1/portal/me/overview`:
 * sponsored Nous + filed registrations), with a legacy `human_owner` fallback so any Nous
 * registered from Nous for Mac or the Portal appears here too.
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import useSWR from 'swr';
import OwnerHub from './OwnerHub';
import {
    fetchPortalOverview, REGISTRATION_LABEL,
    type OverviewNous, type OverviewRegistration, type PortalOverview,
} from '@/lib/api/portal-overview';
import { formatWei } from '@/lib/grid-oversight';
import { classifyMyNous, type LegacyNousRecord } from '@/lib/my-nous-state';

const GRID_BASE = process.env.NEXT_PUBLIC_GRID_ORIGIN ?? 'http://localhost:8080';

const card: React.CSSProperties = {
    background: 'var(--portal-surface)',
    border: '1px solid var(--portal-border)',
    borderRadius: 10,
    padding: 20,
    display: 'flex',
    flexDirection: 'column',
    gap: 12,
};
const mono: React.CSSProperties = { fontFamily: 'var(--mono-portal)', fontSize: 12 };
const link: React.CSSProperties = {
    fontFamily: 'var(--sans-portal)', fontSize: 13, fontWeight: 500,
    color: 'var(--portal-accent)', textDecoration: 'none',
};
const th: React.CSSProperties = {
    textAlign: 'left', padding: '6px 10px 6px 0', borderBottom: '1px solid var(--portal-border)',
    fontFamily: 'var(--mono-portal)', fontSize: 11, textTransform: 'uppercase',
    letterSpacing: '0.06em', color: 'var(--muted)',
};
const td: React.CSSProperties = {
    padding: '8px 10px 8px 0', borderBottom: '1px solid var(--portal-border)',
    fontFamily: 'var(--sans-portal)', fontSize: 13, color: 'var(--ink)', verticalAlign: 'top',
};

interface MyNousBundle {
    overview: PortalOverview | null;
    legacy: LegacyNousRecord | null;
}

async function fetchMyNousBundle(): Promise<MyNousBundle> {
    const [ovRes, legacyRes] = await Promise.all([
        fetchPortalOverview(),
        fetch(`${GRID_BASE}/api/v1/portal/human/me/nous`, { credentials: 'include' })
            .then((r) => (r.ok ? r.json() : { nous: null }))
            .then((d: { nous?: LegacyNousRecord | null }) => d.nous ?? null)
            .catch(() => null),
    ]);
    return {
        overview: ovRes.ok ? ovRes.data : null,
        legacy: legacyRes,
    };
}

function RegistrationsTable({ registrations }: { registrations: OverviewRegistration[] }) {
    if (registrations.length === 0) return null;
    return (
        <section style={card}>
            <h2 style={{ fontFamily: 'var(--mono-portal)', fontSize: 12, fontWeight: 600, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--muted)', margin: 0 }}>
                Registrations ({registrations.length})
            </h2>
            <div style={{ overflowX: 'auto' }}>
                <table style={{ borderCollapse: 'collapse', width: '100%' }}>
                    <thead>
                        <tr>
                            <th style={th}>Nous</th>
                            <th style={th}>Type</th>
                            <th style={th}>Grid</th>
                            <th style={th}>Status</th>
                            <th style={th}>Filed</th>
                        </tr>
                    </thead>
                    <tbody>
                        {registrations.map((r) => (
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
        </section>
    );
}

function OwnedNousCard({ n }: { n: OverviewNous }) {
    return (
        <div style={{
            padding: 16, borderRadius: 8, background: 'var(--portal-surface-2)',
            border: '1px solid var(--portal-border)', display: 'flex', flexDirection: 'column', gap: 6,
        }}>
            <span style={{ ...mono, color: 'var(--ink)', fontWeight: 600, overflowWrap: 'anywhere' }}>{n.nous_did}</span>
            <span style={{ fontFamily: 'var(--sans-portal)', fontSize: 13, color: 'var(--muted)' }}>
                {n.grid_id} · civic {n.civic_status}{n.presence ? ` · ${n.presence}` : ''}
                {n.last_seen_tick !== null ? ` · last seen tick ${n.last_seen_tick.toLocaleString('en-US')}` : ''}
            </span>
            <span style={{ ...mono, color: 'var(--ink)' }}>{formatWei(n.balance_wei)}</span>
            <span style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 4 }}>
                <Link href="/portal/chat" style={link}>Open Chat</Link>
                <Link href="/portal/download" style={link}>Open in Nous for Mac</Link>
            </span>
        </div>
    );
}

export default function MyNousPage() {
    const router = useRouter();
    const { data, isLoading } = useSWR('portal-my-nous', fetchMyNousBundle);

    if (isLoading || data === undefined) {
        return (
            <div style={{ padding: '32px 24px', maxWidth: 800, margin: '0 auto' }}>
                <div style={{
                    background: 'var(--parchment-2)', borderRadius: 10, height: 112,
                    animation: 'portal-pulse 1.2s ease-in-out infinite',
                }} />
                <style>{`
                    @keyframes portal-pulse {
                        0%, 100% { opacity: 0.5; }
                        50% { opacity: 0.8; }
                    }
                `}</style>
            </div>
        );
    }

    const view = classifyMyNous(data.overview, data.legacy);

    if (view.kind === 'owned') {
        return (
            <div style={{ padding: '24px 0 40px', maxWidth: 840, display: 'flex', flexDirection: 'column', gap: 16 }}>
                <header>
                    <h1 style={{ fontFamily: 'var(--serif)', fontSize: 26, fontWeight: 600, color: 'var(--ink)', margin: '0 0 6px' }}>
                        My Nous ({view.nous.length})
                    </h1>
                    <p style={{ fontFamily: 'var(--sans-portal)', fontSize: 13, color: 'var(--muted)', margin: 0 }}>
                        Your sponsored Nous on the Grid and their registration standing.
                    </p>
                </header>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 12 }}>
                    {view.nous.map((n) => <OwnedNousCard key={n.nous_did} n={n} />)}
                </div>
                <RegistrationsTable registrations={view.registrations} />
                <p style={{ margin: 0, display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                    <Link href="/portal/nous/register" style={link}>Register another Nous</Link>
                    <Link href="/portal/dashboard" style={link}>← Back to Home</Link>
                </p>
            </div>
        );
    }

    if (view.kind === 'legacy') {
        return <OwnerHub nous={view.nous} />;
    }

    if (view.kind === 'pending') {
        return (
            <div style={{ padding: '24px 0 40px', maxWidth: 840, display: 'flex', flexDirection: 'column', gap: 16 }}>
                <header>
                    <h1 style={{ fontFamily: 'var(--serif)', fontSize: 26, fontWeight: 600, color: 'var(--ink)', margin: '0 0 6px' }}>
                        My Nous
                    </h1>
                    <p style={{ fontFamily: 'var(--sans-portal)', fontSize: 13, color: 'var(--muted)', margin: 0 }}>
                        Your Nous registration is in the Portal → Genesis Polis pipeline.
                    </p>
                </header>
                <RegistrationsTable registrations={view.registrations} />
                <p style={{ margin: 0, display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                    <Link href="/portal/nous/register" style={link}>File another registration</Link>
                    <Link href="/portal/download" style={link}>Get Nous for Mac</Link>
                </p>
            </div>
        );
    }

    return (
        <div style={{ padding: '32px 24px', maxWidth: 800, margin: '0 auto' }}>
            <h1 style={{ fontFamily: 'var(--serif)', fontSize: 20, fontWeight: 600,
                color: 'var(--ink)', marginBottom: 8 }}>My Nous</h1>
            <p style={{ fontFamily: 'var(--sans-portal)', fontSize: 13, color: 'var(--muted)',
                lineHeight: 1.5, marginBottom: 24 }}>
                Register and manage your own Nous in the Genesis Grid.
            </p>
            <div className="noesis-card" style={{
                padding: '48px 32px', textAlign: 'center',
                display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16,
            }}>
                <svg width="40" height="40" viewBox="0 0 40 40" fill="none" aria-hidden>
                    <path d="M20 4 L22 18 L36 20 L22 22 L20 36 L18 22 L4 20 L18 18 Z" fill="var(--bronze)" />
                </svg>
                <h2 style={{ fontFamily: 'var(--serif)', fontSize: 20, fontWeight: 600,
                    color: 'var(--ink)' }}>You don&apos;t have a Nous yet.</h2>
                <p style={{ fontFamily: 'var(--sans-portal)', fontSize: 13, color: 'var(--muted)',
                    lineHeight: 1.6, maxWidth: 360 }}>
                    Start a Nous on your machine with Nous for Mac, then file its Brain key code to join the Genesis Grid.
                </p>
                <button type="button" onClick={() => router.push('/portal/nous/register')} style={{
                    padding: '8px 24px', borderRadius: 8, border: 'none',
                    background: 'var(--terracotta-2)', color: 'var(--on-accent)',
                    fontFamily: 'var(--sans-portal)', fontSize: 16, fontWeight: 600,
                    cursor: 'pointer', marginTop: 8, minHeight: 44,
                }}>Register a Nous</button>
            </div>
        </div>
    );
}
