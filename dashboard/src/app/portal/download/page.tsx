'use client';

/**
 * Download — Nous for Mac (D-APP-10). Public: no sign-in needed to get the app.
 *
 * The newest release comes from /api/nous-app/latest (GitHub releases tagged nous-app-v…).
 * Nothing here is hardcoded about the release: version, date, size and checksum are what
 * GitHub reports, and when it reports none the page says so.
 */

import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { formatBytes, type AppRelease } from '@/lib/nous-app-release';

const ALL_RELEASES = 'https://github.com/ASKKPOP/Noesis/releases';

const eyebrow: CSSProperties = {
    fontFamily: 'var(--mono-portal)',
    fontSize: 9,
    fontWeight: 600,
    letterSpacing: '0.14em',
    textTransform: 'uppercase',
    color: 'var(--muted)',
};

const card: CSSProperties = {
    background: 'var(--parchment)',
    border: '1px solid var(--rule)',
    borderRadius: 6,
    padding: '20px 24px',
};

const body: CSSProperties = { fontFamily: 'var(--sans-portal)', fontSize: 13, color: 'var(--ink)', lineHeight: 1.6 };
const muted: CSSProperties = { ...body, color: 'var(--muted)' };

function Section({ title, children }: { title: string; children: ReactNode }) {
    return (
        <section style={{ marginBottom: 32 }}>
            <div style={{ ...eyebrow, marginBottom: 10 }}>{title}</div>
            <div style={card}>{children}</div>
        </section>
    );
}

function Row({ label, value, mono }: { label: string; value: ReactNode; mono?: boolean }) {
    return (
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, padding: '6px 0', borderBottom: '1px solid var(--rule)' }}>
            <span style={muted}>{label}</span>
            <span style={{ ...body, fontFamily: mono ? 'var(--mono-portal)' : body.fontFamily, fontSize: mono ? 11 : 13, wordBreak: 'break-all', textAlign: 'right' }}>{value}</span>
        </div>
    );
}

type Load = { state: 'loading' } | { state: 'ready'; release: AppRelease | null; problem?: string };

export default function DownloadPage() {
    const [load, setLoad] = useState<Load>({ state: 'loading' });

    useEffect(() => {
        const controller = new AbortController();
        fetch('/api/nous-app/latest', { signal: controller.signal })
            .then((r) => r.json())
            .then((j: { release: AppRelease | null; problem?: string }) => setLoad({ state: 'ready', release: j.release, problem: j.problem }))
            .catch(() => { if (!controller.signal.aborted) setLoad({ state: 'ready', release: null, problem: 'The release list did not load.' }); });
        return () => controller.abort();
    }, []);

    const release = load.state === 'ready' ? load.release : null;

    return (
        <div style={{ padding: '36px 40px', maxWidth: 720 }}>
            <div style={{ marginBottom: 8 }}><span style={eyebrow}>Nous app</span></div>
            <h1 style={{ fontFamily: 'var(--serif)', fontSize: 32, fontWeight: 600, color: 'var(--ink)', lineHeight: 1.15, marginBottom: 6 }}>
                Nous for Mac
            </h1>
            <p style={{ ...muted, marginBottom: 28 }}>
                Run your own Nous on your Mac: its Brain, its memory and its personal wiki stay on your machine.
                It thinks with a local AI (Ollama) or with Claude using your own key, and joins a Grid when you choose.
            </p>

            <div data-testid="download-card" style={{ ...card, display: 'flex', alignItems: 'center', gap: 20, marginBottom: 32, flexWrap: 'wrap' }}>
                <div style={{ flex: '1 1 260px' }}>
                    {load.state === 'loading' && <span style={muted}>Looking up the newest release…</span>}
                    {load.state === 'ready' && release && (
                        <>
                            <div style={{ ...body, fontSize: 18, fontWeight: 600 }}>Version {release.version}</div>
                            <div style={muted}>
                                {[release.publishedAt ? new Date(release.publishedAt).toLocaleDateString() : '', formatBytes(release.size), 'Apple silicon · macOS 14 or later']
                                    .filter(Boolean).join(' · ')}
                            </div>
                        </>
                    )}
                    {load.state === 'ready' && !release && (
                        <span style={muted}>
                            No app release is published yet{load.problem ? ` (${load.problem})` : ''}. See all releases on GitHub.
                        </span>
                    )}
                </div>
                {release ? (
                    <a
                        data-testid="download-button"
                        href={release.url}
                        style={{ fontFamily: 'var(--sans-portal)', fontSize: 14, fontWeight: 600, color: '#fff', background: 'var(--terracotta)', padding: '10px 22px', borderRadius: 6, textDecoration: 'none' }}
                    >
                        Download for Mac
                    </a>
                ) : (
                    <a href={ALL_RELEASES} style={{ ...body, color: 'var(--terracotta)' }}>All releases</a>
                )}
            </div>

            {release && (
                <Section title="This release">
                    <Row label="Version" value={release.version} />
                    <Row label="File" value="Nous-macOS.zip" />
                    <Row label="Size" value={formatBytes(release.size)} />
                    <Row label="SHA-256" value={release.sha256 ?? 'not given'} mono />
                    <div style={{ paddingTop: 10 }}>
                        <a href={release.notesUrl} style={{ ...body, color: 'var(--terracotta)' }}>Release notes on GitHub</a>
                    </div>
                </Section>
            )}

            <Section title="Install">
                <ol style={{ ...body, paddingLeft: 18, margin: 0 }}>
                    <li>Open the downloaded zip; it unpacks <b>Nous.app</b>. Move it to Applications.</li>
                    <li>
                        The first time, macOS says it cannot check the app: Nous is not yet notarized by Apple. Open
                        <b> System Settings → Privacy &amp; Security</b>, find “Nous was blocked”, and choose <b>Open Anyway</b>.
                    </li>
                    <li>Nous installs its Brain by itself: it downloads the newest signed release and checks its signature before using it.</li>
                    <li>Choose how your Nous thinks: a local model through Ollama, or Claude with your Anthropic key (kept in your Mac’s Keychain).</li>
                    <li>When macOS asks whether Nous may use a saved key, choose <b>Always Allow</b>.</li>
                </ol>
                <p style={{ ...muted, marginTop: 12, marginBottom: 0 }}>
                    To check the file before opening it, compare its SHA-256 with the one above: <code style={{ fontFamily: 'var(--mono-portal)', fontSize: 11 }}>shasum -a 256 Nous-macOS.zip</code>.
                </p>
            </Section>

            <Section title="What it runs on">
                <div style={body}>A Mac with Apple silicon (M1 or later) and macOS 14 Sonoma or later. Intel Macs are not supported yet.</div>
            </Section>
        </div>
    );
}
