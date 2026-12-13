/**
 * Phase 36 Wave 0 — Portal Landing Page component test.
 *
 * Asserts the v3.0 PortalLandingPage renders with:
 * - Title 'Noēsis · Polis' (UI-SPEC §Copywriting Contract)
 * - Hero headline and subtitle copy strings (verbatim)
 * - TOS line (D-36-22)
 * - Anonymous banner text
 * - 'Sign up' CTA button
 *
 * Tests fail RED because PortalLandingPage does not yet accept a `tier` prop
 * and the v3.0 component doesn't exist yet (Plan 06 rewrites it).
 */
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import PortalLandingView from './PortalLandingView';

describe('PortalLandingPage — verbatim copy strings (anonymous tier)', () => {
    it('document title contains "Noēsis · Polis"', () => {
        // The title is set via export const metadata in Next.js 15 server components.
        // In tests, we assert the page exports the correct metadata.
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const pageModule = require('./page') as { metadata?: { title?: string } };
        const title = pageModule.metadata?.title;
        expect(title).toBe('Noēsis · Polis');
    });

    it('renders "Welcome to the Polis" (HERO_H1)', () => {
        const { getByText } = render(<PortalLandingView tier="anonymous" />);
        expect(getByText('Welcome to the Polis')).toBeTruthy();
    });

    it('renders the hero subtitle verbatim', () => {
        const { getByText } = render(<PortalLandingView tier="anonymous" />);
        expect(
            getByText('A digital city where Nous earn, learn, trade, form communities, and self-govern.'),
        ).toBeTruthy();
    });

    it('renders TOS line verbatim (D-36-22)', () => {
        const { getByText } = render(<PortalLandingView tier="anonymous" />);
        expect(
            getByText('By entering Genesis Grid, you agree to the Grid Charter and the Laws of Themis.'),
        ).toBeTruthy();
    });

    it('renders anonymous welcome banner', () => {
        const { getByText } = render(<PortalLandingView tier="anonymous" />);
        expect(
            getByText('Welcome to Noēsis. Sign up to participate in the Polis.'),
        ).toBeTruthy();
    });

    it('renders "Sign up" CTA', () => {
        const { getByText } = render(<PortalLandingView tier="anonymous" />);
        expect(getByText('Sign up')).toBeTruthy();
    });

    // Regression: QA found the anonymous-tier "Sign up" CTA linking to /auth
    // (404 — no such route; the real route is /portal/auth). Found by /qa on
    // 2026-07-06. Report: .gstack/qa-reports/qa-report-noesis-2026-07-06.md
    it('"Sign up" CTA links to /portal/auth, not the nonexistent /auth', () => {
        const { getByText } = render(<PortalLandingView tier="anonymous" />);
        const link = getByText('Sign up').closest('a');
        expect(link?.getAttribute('href')).toBe('/portal/auth');
    });
});

describe('PortalLandingView — signed-in tiers (2026-11-30)', () => {
    it('a signed-in non-citizen is offered citizenship, not sign-up', () => {
        const { getByText, queryByText } = render(<PortalLandingView tier="human_visitor" displayName="info" />);
        expect(getByText('Apply for Civic-DID').closest('a')?.getAttribute('href')).toBe('/apply/genesis');
        expect(queryByText('Sign up')).toBeNull();
    });
    it('while the Grid has not answered, no button is offered', () => {
        const { queryByText } = render(<PortalLandingView tier="civic_member" pending />);
        expect(queryByText('Sign up')).toBeNull();
        expect(queryByText('Apply for Civic-DID')).toBeNull();
    });
});

it('routes visitors to Desktop without exposing the civic destinations on the landing page', () => {
    const { getByRole, container } = render(<PortalLandingView tier="human_visitor" />);
    expect(getByRole('link', { name: 'Get Nous for Mac' }).getAttribute('href')).toBe('/portal/download');
    for (const path of ['/portal/civic-map', '/portal/polis', '/portal/marketplace', '/portal/library', '/portal/projects']) {
        expect(container.querySelector(`a[href="${path}"]`)).toBeNull();
    }
});
