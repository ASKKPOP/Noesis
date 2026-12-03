/**
 * The legal pages must be readable without JavaScript and without signing in: Google's OAuth
 * branding check reads them as plain HTML, and /portal/* renders only in the browser.
 * /privacy and /terms render the same pages outside the portal frame, so their text is in the
 * server's HTML. Class C (content and routing, no logic).
 */
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import PrivacyRoute from '@/app/privacy/page';
import TermsRoute from '@/app/terms/page';
import PortalPrivacy from '@/app/portal/privacy/page';
import PortalTerms from '@/app/portal/terms/page';

describe('public legal pages', () => {
    it('/privacy renders the full policy as HTML, including the Google user data section', () => {
        const html = renderToStaticMarkup(<PrivacyRoute />);
        for (const heading of ['Privacy Policy', 'What We Collect', 'How We Use Your Data', 'Google User Data',
            'Cookies &amp; Session Storage', 'Data Retention', 'Your Rights']) {
            expect(html).toContain(heading);
        }
        expect(html).toContain('Limited Use');
        expect(html).toContain('&quot;openid&quot; and &quot;email&quot;');
        expect(html).toContain('privacy@eklotho.com');
        // No longer claims Google gives us a name or picture.
        expect(html).not.toContain('profile picture');
    });

    it('/terms renders the terms as HTML', () => {
        const html = renderToStaticMarkup(<TermsRoute />);
        expect(html).toContain('Terms of Service');
        expect(html).toContain('1. Acceptance');
    });

    it('the top-level routes are the same pages as the portal ones', () => {
        expect(PrivacyRoute).toBe(PortalPrivacy);
        expect(TermsRoute).toBe(PortalTerms);
    });
});
