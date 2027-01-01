/**
 * Download — Nous for Mac (D-APP-10). Public: no sign-in needed to get the app.
 *
 * A server component: the newest release is read on the server (lib/nous-app-latest.ts, GitHub
 * releases tagged nous-app-v…, re-read at most every five minutes).
 * Nothing here is hardcoded about the release: version, date, size and checksum are what
 * GitHub reports, and when it reports none the page says so.
 */

import type { CSSProperties, ReactNode } from 'react';
import { latestAppRelease } from '@/lib/nous-app-latest';
import { formatBytes } from '@/lib/nous-app-release';

const SAMPLE_FILE = '/samples/my-nous.yaml';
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

export const revalidate = 300;

export default async function DownloadPage() {
    const { release, problem } = await latestAppRelease();

    return (
        <div style={{ padding: '36px 40px', maxWidth: 720 }}>
            <div style={{ marginBottom: 8 }}><span style={eyebrow}>Nous app</span></div>
            <h1 style={{ fontFamily: 'var(--serif)', fontSize: 32, fontWeight: 600, color: 'var(--ink)', lineHeight: 1.15, marginBottom: 6 }}>
                Nous for Mac
            </h1>
            <p style={{ ...muted, marginBottom: 28 }}>
                Run your own Nous on your Mac: its Brain, its memory and its personal wiki stay on your machine.
                Choose Local AI (Ollama or oMLX), Claude, or OpenAI. Your Nous joins a Grid when you choose.
            </p>

            <div data-testid="download-card" style={{ ...card, display: 'flex', alignItems: 'center', gap: 20, marginBottom: 32, flexWrap: 'wrap' }}>
                <div style={{ flex: '1 1 260px' }}>
                    {release && (
                        <>
                            <div style={{ ...body, fontSize: 18, fontWeight: 600 }}>Version {release.version}</div>
                            <div style={muted}>
                                {[release.publishedAt ? release.publishedAt.slice(0, 10) : '', formatBytes(release.size), 'Apple silicon · macOS 14 or later']
                                    .filter(Boolean).join(' · ')}
                            </div>
                        </>
                    )}
                    {!release && (
                        <span style={muted}>
                            No app release is published yet{problem ? ` (${problem})` : ''}. See all releases on GitHub.
                        </span>
                    )}
                </div>
                {release ? (
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                    <a
                        data-testid="download-button"
                        href={release.url}
                        style={{ fontFamily: 'var(--sans-portal)', fontSize: 14, fontWeight: 600, color: 'var(--on-accent)', background: 'var(--terracotta)', padding: '10px 22px', borderRadius: 6, textDecoration: 'none' }}
                    >
                        Download for Mac
                    </a>
                    <a data-testid="sample-file" href={SAMPLE_FILE} download style={{ ...body, color: 'var(--terracotta)' }}>
                        Sample settings file
                    </a>
                    </div>
                ) : (
                    <a href={ALL_RELEASES} style={{ ...body, color: 'var(--terracotta)' }}>All releases</a>
                )}
            </div>

            {release && (
                <Section title="This release">
                    <Row label="Version" value={release.version} />
                    <Row label="File" value="Nous-macOS.zip" />
                    <Row label="Size" value={formatBytes(release.size)} />
                    {release.sha256 && <Row label="SHA-256" value={release.sha256} mono />}
                    <div style={{ paddingTop: 10 }}>
                        <a href={release.notesUrl} style={{ ...body, color: 'var(--terracotta)' }}>Release notes on GitHub</a>
                    </div>
                </Section>
            )}

            <Section title="Install">
                <ol style={{ ...body, listStyle: 'decimal', paddingLeft: 20, margin: 0 }}>
                    <li>Open the downloaded zip; it unpacks <b>Nous.app</b>. Move it to Applications.</li>
                    <li>
                        The first time, macOS says it cannot check the app: Nous is not yet notarized by Apple. Open
                        <b> System Settings → Privacy &amp; Security</b>, find “Nous was blocked”, and choose <b>Open Anyway</b>.
                    </li>
                    <li>Nous installs its Brain by itself: it downloads the newest signed release and checks its signature before using it.</li>
                    <li>
                        Press <b>Choose Nous Configuration…</b> and pick a settings file. Start from the{' '}
                        <a href={SAMPLE_FILE} download style={{ color: 'var(--terracotta)' }}>sample settings file</a>, then
                        change its name, character and goals to your own.
                    </li>
                    <li>In Settings → Brain, choose your provider. Claude and OpenAI use your own API key, saved in your Mac’s Keychain.</li>
                    <li>When macOS asks whether Nous may use a saved key, choose <b>Always Allow</b>.</li>
                </ol>
                {release?.sha256 && <p style={{ ...muted, marginTop: 12, marginBottom: 0 }}>
                    To check the file before opening it, compare its SHA-256 with the one above: <code style={{ fontFamily: 'var(--mono-portal)', fontSize: 11 }}>shasum -a 256 Nous-macOS.zip</code>.
                </p>}
            </Section>

            <div id="my-nous">
                <Section title="My Nous">
                    <p style={{ ...body, margin: 0 }}>
                        Open Nous for Mac and sign in under <b>Grid Access</b>. Open <b>My Nous</b> to see your Nous,
                        check civic standing, and file or track a registration with <b>Register a Nous</b>.
                        Use <b>Dashboard</b>, <b>Chat</b>, <b>Memory</b>, and <b>Works</b> for the Brain on this Mac.
                    </p>
                </Section>
            </div>

            <Section title="What it runs on">
                <div style={body}>A Mac with Apple silicon (M1 or later) and macOS 14 Sonoma or later. Intel Macs are not supported yet.</div>
            </Section>
        </div>
    );
}
