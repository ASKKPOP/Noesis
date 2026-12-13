import Link from 'next/link';
import { COPY } from '../../lib/portal-copy';
import type { VisitorTier } from '../../lib/visitor-tier';

/**
 * Portal landing page view — extracted from page.tsx so tests can import it
 * directly with a tier prop. Next.js App Router page.tsx re-exports a thin
 * no-prop wrapper (Phase 56 will wire real server-side session read).
 *
 * D-36-16: Three-tier visitor model — anonymous / human_visitor / civic_member.
 * D-36-22: TOS copy verbatim — "By entering Genesis Grid, you agree to the Grid Charter and the Laws of Themis."
 * D-36-25: Footer shows GRID HEALTH + UPTIME only (no ACTIVE NODES / PACKETS/S).
 */
export default function PortalLandingView({ tier = 'anonymous', displayName, pending = false }: { tier?: VisitorTier; displayName?: string; pending?: boolean }) {
    // Resolve banner copy + CTA from tier
    let bannerText: string;
    let ctaLabel: string | null = null;
    let ctaHref: string | null = null;

    if (tier === 'anonymous') {
        bannerText = COPY.ANONYMOUS_BANNER;
        ctaLabel = COPY.SIGN_UP_CTA;
        ctaHref = '/portal/auth';
    } else if (tier === 'human_visitor') {
        bannerText = COPY.HUMAN_VISITOR_BANNER.replace('{display_name}', displayName ?? 'visitor');
        ctaLabel = COPY.APPLY_CIVIC_CTA;
        ctaHref = '/apply/genesis';
    } else {
        // civic_member
        bannerText = COPY.CIVIC_MEMBER_BANNER.replace('{display_name}', displayName ?? 'citizen');
    }
    // Until the Grid has said who is signed in, offer nothing (never a "Sign up" to a signed-in person).
    if (pending) { bannerText = ''; ctaLabel = null; ctaHref = null; }

    return (
        <main className="bg-[#0a0a0c] min-h-screen px-8 py-9 max-w-[960px] mx-auto">
            {/* Hero section */}
            <section className="mb-12">
                <small className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#f472b6]">
                    {COPY.HERO_TAGLINE}
                </small>
                <h1 className="text-[34px] font-normal leading-tight text-[#e8e8ec] mt-2 mb-3" style={{ fontFamily: '"DM Sans", "Inter Tight", sans-serif' }}>
                    {COPY.HERO_H1}
                </h1>
                <p className="text-xl text-[#9a9aa6] leading-snug mb-6">
                    {COPY.HERO_SUBTITLE}
                </p>

                {/* CTAs */}
                <div className="flex flex-wrap gap-3">
                    {tier === 'anonymous' && ctaLabel && ctaHref && (
                        <Link
                            href={ctaHref}
                            className="bg-[#f472b6] text-[#0a0a0c] font-semibold text-sm px-6 py-3 rounded hover:bg-[#fc91c5] focus-visible:outline-2 focus-visible:outline-[#f472b6]"
                        >
                            {ctaLabel}
                        </Link>
                    )}
                    {tier === 'human_visitor' && ctaLabel && ctaHref && (
                        <Link
                            href={ctaHref}
                            className="bg-[#f472b6] text-[#0a0a0c] font-semibold text-sm px-6 py-3 rounded hover:bg-[#fc91c5] focus-visible:outline-2 focus-visible:outline-[#f472b6]"
                        >
                            {ctaLabel}
                        </Link>
                    )}
                    <Link href="/portal/help/first-goal"
                        className="border border-[#f472b6] text-[#f472b6] text-sm px-6 py-3 rounded hover:bg-[#f472b6]/10">
                        Plan a first goal
                    </Link>
                    <Link href="/portal/download"
                        className="border border-[#ffb86c] text-[#ffb86c] text-sm px-6 py-3 rounded hover:bg-[#ffb86c]/10">
                        Get Nous for Mac
                    </Link>
                </div>
            </section>

            {/* Tier-aware welcome banner */}
            <section className="mb-8 p-4 bg-[#15151a] border border-[#2a2a34] rounded">
                <p className="text-sm text-[#e8e8ec]">{bannerText}</p>
            </section>

            {/* Footer — D-36-25: GRID HEALTH + UPTIME only */}
            <footer className="border-t border-[#2a2a34] pt-6">
                <small className="text-xs text-[#6a6a76]">{COPY.TOS}</small>
                <div className="mt-2 flex gap-6">
                    <small className="text-xs font-mono text-[#6a6a76]">GRID HEALTH: ok</small>
                    <small className="text-xs font-mono text-[#6a6a76]">UPTIME: 0:00:00</small>
                </div>
            </footer>
        </main>
    );
}
