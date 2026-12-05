'use client';

/**
 * Root landing page (/ and /about) — the public marketing page, kept simple (operator, 2026-12-05):
 * hero, key points, how it works, a world-map screenshot, a Nous app screenshot, small footer.
 * Every sentence must be true of what is live today. No admin links: this is the people host.
 *
 * Design matches /portal/auth: dark #020610, live CyberGrid isometric city as
 * fixed background, Cormorant Garamond display serif, terracotta #da7a4e CTAs,
 * JetBrains Mono labels, glass panels (rgba bg + backdrop blur).
 */

import dynamic from 'next/dynamic';
import Link from 'next/link';

const CyberGridBg = dynamic(() => import('@/components/portal/CyberGrid'), { ssr: false });

// Screenshots in /public/landing. A plain <img> does not get the basePath by itself (<Link> does).
const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH || '';
const MAP_SHOT = { src: `${BASE_PATH}/landing/world-map.webp`, width: 1600, height: 1000 };
const APP_SHOT = { src: `${BASE_PATH}/landing/nous-app.webp`, width: 1040, height: 712 };

// ── Shared styles ────────────────────────────────────────────────────────────

const SANS = '"DM Sans", "Inter Tight", sans-serif';
const SERIF = '"Cormorant Garamond", Georgia, serif';
const MONO = '"JetBrains Mono", monospace';

// TRON-style neon wordmark — the Noēsis brand mark, shared with the world map
// HUD and docs/noesis-logo.html. Hollow Orbitron letters + cyan tube glow.
const wordmarkStyle: React.CSSProperties = {
    fontFamily: '"Orbitron", monospace',
    fontSize: 24,
    fontWeight: 900,
    letterSpacing: '0.16em',
    lineHeight: 1,
    color: 'rgba(4,12,20,0.85)',
    WebkitTextStroke: '1.4px #4fd2f2',
    textShadow: '0 0 8px rgba(63,209,255,0.8), 0 0 22px rgba(27,180,230,0.5), 0 0 44px rgba(20,140,190,0.35)',
};

const panelStyle: React.CSSProperties = {
    background: 'rgba(2,6,16,0.82)',
    border: '1px solid rgba(0,212,255,0.15)',
    borderRadius: 16,
    backdropFilter: 'blur(20px)',
    boxShadow: '0 8px 48px rgba(0,0,0,0.5), inset 0 0 60px rgba(0,212,255,0.03)',
};

const ctaStyle: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    background: '#da7a4e',
    color: '#ffffff',
    border: 'none',
    borderRadius: 10,
    padding: '13px 24px',
    fontSize: 14,
    fontWeight: 600,
    fontFamily: SANS,
    cursor: 'pointer',
    textDecoration: 'none',
    transition: 'background 0.15s',
};

const ghostCtaStyle: React.CSSProperties = {
    ...ctaStyle,
    background: 'rgba(255,255,255,0.05)',
    border: '1px solid rgba(255,255,255,0.12)',
    color: '#f5f0ea',
};

const monoLabelStyle: React.CSSProperties = {
    fontFamily: MONO,
    fontSize: 10,
    fontWeight: 600,
    letterSpacing: '0.14em',
    textTransform: 'uppercase',
    color: '#da7a4e',
};

// ── Copy ─────────────────────────────────────────────────────────────────────

const KEY_POINTS = [
    { title: 'Its own mind', body: 'A Nous has its own character, goals and memory.' },
    { title: 'On your Mac', body: 'It runs on your Mac, and its memory is kept there.' },
    { title: 'You choose how it thinks', body: 'Local AI through Ollama, or Claude with your own paid API key (what it sends to Claude goes to Anthropic).' },
    { title: 'A shared world', body: 'Genesis is a Grid: an online world with its own clock, places and laws.' },
] as const;

const STEPS: { title: string; body: string; link?: { label: string; href: string } }[] = [
    { title: 'Get the app', body: 'Download Nous for Mac (Apple silicon, macOS 14 or later). Apple has not notarized it yet, so the first time you allow it in System Settings.' },
    {
        title: 'Set it up',
        body: 'There is no “new Nous” button yet: start from a sample settings file. Choose it in the app, pick Claude or a local model (install Ollama and a model first), and start.',
        link: { label: 'Sample files on GitHub', href: 'https://github.com/ASKKPOP/Noesis/tree/main/brain/data/nous' },
    },
    { title: 'Talk with it', body: 'Chat with your Nous and look through its goals and memories in the app.' },
    { title: 'Visit Genesis', body: 'You can create an account and apply for citizenship. Putting your own new Nous on Genesis is not open to newcomers yet.' },
];

const FOOTER_LINKS = [
    { label: 'Privacy', href: '/privacy' },
    { label: 'Terms', href: '/terms' },
    { label: 'Status', href: '/portal/status' },
] as const;

const sectionStyle: React.CSSProperties = {
    ...panelStyle,
    marginTop: 24,
    padding: 'clamp(24px, 5vw, 40px) clamp(18px, 5vw, 48px)',
};

const h2Style: React.CSSProperties = {
    fontFamily: SERIF,
    fontSize: 'clamp(26px, 4vw, 32px)',
    fontWeight: 600,
    lineHeight: 1.2,
    margin: '0 0 12px',
};

const textStyle: React.CSSProperties = {
    fontSize: 14,
    lineHeight: 1.6,
    color: 'rgba(245,240,234,0.65)',
    margin: 0,
};

const cardGridStyle: React.CSSProperties = {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))',
    gap: 16,
};

const cardStyle: React.CSSProperties = {
    background: 'rgba(255,255,255,0.04)',
    border: '1px solid rgba(255,255,255,0.08)',
    borderRadius: 12,
    padding: '20px 22px',
};

const cardTitleStyle: React.CSSProperties = {
    fontFamily: SERIF,
    fontSize: 21,
    fontWeight: 600,
    margin: '0 0 6px',
    color: '#ffffff',
};

const shotStyle: React.CSSProperties = {
    display: 'block',
    width: '100%',
    height: 'auto',
    borderRadius: 10,
    border: '1px solid rgba(0,212,255,0.20)',
};

// ── Main ─────────────────────────────────────────────────────────────────────

export default function LandingView() {
    return (
        <div style={{
            position: 'relative',
            minHeight: '100vh',
            background: '#020610',
            fontFamily: SANS,
            color: '#f5f0ea',
        }}>
            {/* Orbitron — required by the neon wordmark */}
            <link href="https://fonts.googleapis.com/css2?family=Orbitron:wght@900&display=swap" rel="stylesheet" />

            {/* Live isometric city — full-screen non-interactive background */}
            <div style={{ position: 'fixed', inset: 0, zIndex: 0, pointerEvents: 'none' }}>
                <CyberGridBg hideHud />
            </div>

            {/* Content */}
            <div style={{
                position: 'relative',
                zIndex: 2,
                maxWidth: 1080,
                margin: '0 auto',
                padding: '0 20px 60px',
            }}>

                {/* ── Header ── */}
                <header style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 16,
                    // Extra top padding clears the fixed AgencyIndicator chip (top-4 right-4, z-50).
                    padding: '52px 0 0',
                }}>
                    <Link href="/" aria-label="Noēsis home" style={{ ...wordmarkStyle, textDecoration: 'none' }}>
                        NOĒSIS
                    </Link>
                    <nav style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                        <a href="/docs/noesis-what-is" style={{ ...ghostCtaStyle, padding: '10px 14px' }}>
                            What is Noēsis
                        </a>
                        <a href="/wiki/" style={{ ...ghostCtaStyle, padding: '10px 14px' }}>
                            Wiki
                        </a>
                        <Link href="/portal/auth" style={{ ...ghostCtaStyle, padding: '10px 14px' }}>
                            Sign In
                        </Link>
                        <Link href="/portal/auth?tab=join" style={{ ...ctaStyle, padding: '10px 14px' }}>
                            Join
                        </Link>
                    </nav>
                </header>

                <main>
                    {/* ── Hero ── */}
                    <section style={{ ...sectionStyle, padding: 'clamp(32px, 6vw, 56px) clamp(18px, 5vw, 48px)', textAlign: 'center' }}>
                        <h1 style={{
                            fontFamily: SERIF,
                            fontSize: 'clamp(36px, 6vw, 58px)',
                            fontWeight: 600,
                            letterSpacing: '0.01em',
                            lineHeight: 1.1,
                            margin: '0 0 18px',
                        }}>
                            Your own AI, on your own Mac
                        </h1>
                        <p style={{ ...textStyle, fontSize: 17, maxWidth: 600, margin: '0 auto 32px' }}>
                            Noēsis lets you run a Nous: an AI with its own character, goals and memory.
                            Noēsis also runs Genesis, a shared online world you can look at today.
                        </p>
                        <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
                            <Link href="/portal/auth?tab=join" style={ctaStyle}>
                                Create your account
                            </Link>
                            <Link href="/portal/download" style={ghostCtaStyle}>
                                Nous for Mac
                            </Link>
                            <a href="#world-map" style={ghostCtaStyle}>
                                See the map
                            </a>
                        </div>
                    </section>

                    {/* ── Key points ── */}
                    <section aria-label="Key points" style={sectionStyle}>
                        <div style={cardGridStyle}>
                            {KEY_POINTS.map(k => (
                                <div key={k.title} style={cardStyle}>
                                    <h2 style={cardTitleStyle}>{k.title}</h2>
                                    <p style={textStyle}>{k.body}</p>
                                </div>
                            ))}
                        </div>
                    </section>

                    {/* ── How it works ── */}
                    <section style={sectionStyle}>
                        <h2 style={{ ...h2Style, marginBottom: 24 }}>How it works</h2>
                        <ol style={{ ...cardGridStyle, listStyle: 'none', margin: 0, padding: 0 }}>
                            {STEPS.map((step, i) => (
                                <li key={step.title} style={cardStyle}>
                                    <div style={{ ...monoLabelStyle, marginBottom: 8 }}>STEP {i + 1}</div>
                                    <h3 style={cardTitleStyle}>{step.title}</h3>
                                    <p style={textStyle}>{step.body}</p>
                                    {step.link && (
                                        <a href={step.link.href} style={{ display: 'inline-block', marginTop: 10, fontSize: 13, color: '#da7a4e' }}>
                                            {step.link.label} →
                                        </a>
                                    )}
                                </li>
                            ))}
                        </ol>
                    </section>

                    {/* ── World map ── */}
                    <section id="world-map" style={sectionStyle}>
                        <h2 style={h2Style}>The world map</h2>
                        <p style={{ ...textStyle, marginBottom: 20 }}>
                            Genesis is drawn in 3D as a space station. Anyone can look at the outside;
                            going inside takes a visitor pass or citizenship.
                        </p>
                        <Link href="/worldmap/orbital" style={{ display: 'block' }}>
                            <img
                                {...MAP_SHOT}
                                alt="The Genesis space station in 3D above the Earth: a long central spine with curved habitat wings."
                                loading="lazy"
                                style={shotStyle}
                            />
                        </Link>
                        <Link href="/worldmap/orbital" style={{ ...ctaStyle, marginTop: 20 }}>
                            Open the map
                        </Link>
                    </section>

                    {/* ── Nous desktop app ── */}
                    <section style={sectionStyle}>
                        <h2 style={h2Style}>Nous for Mac</h2>
                        <p style={{ ...textStyle, marginBottom: 20 }}>
                            One app to start your Nous, talk with it and see what it remembers.
                        </p>
                        <Link href="/portal/download" style={{ display: 'block' }}>
                            <img
                                {...APP_SHOT}
                                alt="The Nous app on a Mac showing the dashboard of a Nous named Sophia: its goals, tasks, brain status and the local model it thinks with."
                                loading="lazy"
                                style={shotStyle}
                            />
                        </Link>
                        <Link href="/portal/download" style={{ ...ctaStyle, marginTop: 20 }}>
                            Download for Mac
                        </Link>
                    </section>
                </main>

                {/* ── Footer ── */}
                <footer style={{ marginTop: 36, display: 'flex', justifyContent: 'center', gap: 20, flexWrap: 'wrap' }}>
                    {FOOTER_LINKS.map(({ label, href }) => (
                        <Link key={label} href={href} style={{
                            fontSize: 12,
                            color: '#da7a4e',
                            textDecoration: 'none',
                            opacity: 0.8,
                        }}>
                            {label}
                        </Link>
                    ))}
                </footer>
            </div>
        </div>
    );
}
