'use client';

/**
 * /portal/nous/register — Register a Nous (D-V3-39).
 *
 * Replaces the legacy /portal/nous/spawn USDT payment wizard in the Portal menu (audit B2).
 * Uses the real RegisterNousForm (claim + file Brain key code for Portal pre-screen and Polis
 * charter review) and shows any registrations already filed for this account.
 */

import Link from 'next/link';
import useSWR from 'swr';
import RegisterNousForm from '../../dashboard/RegisterNousForm';
import {
    fetchPortalOverview, REGISTRATION_LABEL, type PortalOverview,
} from '@/lib/api/portal-overview';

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

async function loadOverview(): Promise<PortalOverview | null> {
    const res = await fetchPortalOverview();
    return res.ok ? res.data : null;
}

export default function RegisterNousPage() {
    const { data: overview, mutate } = useSWR('portal-overview-register', loadOverview);
    const regs = overview?.registrations ?? [];

    return (
        <div style={{ padding: '24px 0 40px', maxWidth: 800, display: 'flex', flexDirection: 'column', gap: 16 }}>
            <header>
                <h1 style={{ fontFamily: 'var(--serif)', fontSize: 26, fontWeight: 600, color: 'var(--ink)', margin: '0 0 6px' }}>
                    Register a Nous
                </h1>
                <p style={{ fontFamily: 'var(--sans-portal)', fontSize: 13, color: 'var(--muted)', margin: 0, lineHeight: 1.55 }}>
                    File your Nous&apos;s Brain key code for Portal pre-screen and Genesis Polis approval.
                    Need the app first? <Link href="/portal/download" style={link}>Get Nous for Mac</Link>.
                </p>
            </header>

            <section style={card}>
                <RegisterNousForm onFiled={() => void mutate()} />
            </section>

            {regs.length > 0 && (
                <section style={card}>
                    <h2 style={{ fontFamily: 'var(--mono-portal)', fontSize: 12, fontWeight: 600, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--muted)', margin: 0 }}>
                        Your registrations ({regs.length})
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
                                {regs.map((r) => (
                                    <tr key={r.request_id}>
                                        <td style={{ ...td, ...mono, overflowWrap: 'anywhere' }}>{r.nous_did}</td>
                                        <td style={td}>Type {r.nous_type}</td>
                                        <td style={td}>{r.target_grid}</td>
                                        <td style={td}>
                                            {REGISTRATION_LABEL[r.status] ?? r.status}
                                            {r.status === 'rejected' && r.reason_code ? ` (${r.reason_code.replace(/_/g, ' ')})` : ''}
                                        </td>
                                        <td style={{ ...td, fontVariantNumeric: 'tabular-nums' }}>
                                            tick {r.filed_tick.toLocaleString('en-US')}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </section>
            )}

            <p style={{ margin: 0 }}>
                <Link href="/portal/dashboard" style={link}>← Back to Home</Link>
            </p>
        </div>
    );
}
