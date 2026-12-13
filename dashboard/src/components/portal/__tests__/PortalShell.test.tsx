/**
 * Tests for PortalShell mobile hamburger menu — Plan 24-03.
 *
 * Covers:
 * - menuOpen state threading: isOpen, onClose props to PortalSidebar
 * - onMenuOpen prop to PortalHeader
 * - route-change effect closes sidebar
 * - /portal/auth bypass preserved
 */

import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { PortalShell } from '../PortalShell';

// ── Module mocks ─────────────────────────────────────────────────────────────

// Track props passed to child components
let lastSidebarProps: Record<string, unknown> = {};
let lastHeaderProps: Record<string, unknown> = {};

vi.mock('../PortalSidebar', () => ({
    PortalSidebar: (props: Record<string, unknown>) => {
        lastSidebarProps = props;
        return <div data-testid="portal-sidebar" />;
    },
}));

vi.mock('../PortalHeader', () => ({
    PortalHeader: (props: Record<string, unknown>) => {
        lastHeaderProps = props;
        return <div data-testid="portal-header" />;
    },
}));

// Track pathname for usePathname mock
let currentPathname = '/portal';

vi.mock('next/navigation', () => ({
    usePathname: () => currentPathname,
    useRouter: () => ({ replace: vi.fn() }),
}));

// ── Tests ────────────────────────────────────────────────────────────────────

describe('PortalShell — mobile menu state threading', () => {
    beforeEach(() => {
        lastSidebarProps = {};
        lastHeaderProps = {};
        currentPathname = '/portal';
    });

    it('Test 1: PortalShell passes isOpen prop to PortalSidebar', () => {
        render(<PortalShell>content</PortalShell>);
        expect('isOpen' in lastSidebarProps).toBe(true);
    });

    it('Test 2: PortalShell passes onClose prop to PortalSidebar', () => {
        render(<PortalShell>content</PortalShell>);
        expect(typeof lastSidebarProps.onClose).toBe('function');
    });

    it('Test 3: PortalShell passes onMenuOpen prop to PortalHeader', () => {
        render(<PortalShell>content</PortalShell>);
        expect(typeof lastHeaderProps.onMenuOpen).toBe('function');
    });

    it('Test 4: menuOpen starts false — isOpen is false by default', () => {
        render(<PortalShell>content</PortalShell>);
        expect(lastSidebarProps.isOpen).toBe(false);
    });

    it.each(['/portal', '/portal/civic-map', '/portal/polis', '/portal/marketplace', '/portal/library', '/portal/projects'])(
        'hides the Grids section strip at %s while retaining the route content',
        (path) => {
            currentPathname = path;
            render(<PortalShell>grid page content</PortalShell>);
            expect(screen.queryByRole('navigation', { name: 'Section' })).toBeNull();
            expect(screen.getByText('grid page content')).toBeTruthy();
        },
    );

    it('retains the Help navigation', () => {
        currentPathname = '/portal/help';
        render(<PortalShell>help page content</PortalShell>);
        expect(screen.getByRole('navigation', { name: 'Section' })).toBeTruthy();
    });

    it('Test 5: /portal/auth path bypasses shell layout (returns children only)', () => {
        currentPathname = '/portal/auth';
        const { container } = render(<PortalShell>auth-page</PortalShell>);
        // No sidebar or header rendered on auth path
        expect(screen.queryByTestId('portal-sidebar')).toBeNull();
        expect(screen.queryByTestId('portal-header')).toBeNull();
        expect(container.textContent).toContain('auth-page');
    });
});

describe('PortalShell — embedded in the Nous app (D-EMBED-01)', () => {
    const realUA = navigator.userAgent;
    beforeEach(() => {
        currentPathname = '/portal/help';
        window.sessionStorage.clear();
        window.history.replaceState(null, '', '/portal/help');
        Object.defineProperty(navigator, 'userAgent', { value: realUA, configurable: true });
    });

    it('Test 6: the Nous app user agent gets the content alone — no sidebar, no header', async () => {
        Object.defineProperty(navigator, 'userAgent', { value: `${realUA} NousMac/0.1`, configurable: true });
        const { container } = render(<PortalShell>help-page</PortalShell>);
        await waitFor(() => expect(screen.queryByTestId('portal-sidebar')).toBeNull());
        expect(screen.queryByTestId('portal-header')).toBeNull();
        expect(container.querySelector('.portal-embedded')?.textContent).toContain('help-page');
    });

    it('Test 7: ?embed=1 does the same in a browser and is remembered for the tab', async () => {
        window.history.replaceState(null, '', '/portal/help?embed=1');
        render(<PortalShell>help-page</PortalShell>);
        await waitFor(() => expect(screen.queryByTestId('portal-sidebar')).toBeNull());
        expect(window.sessionStorage.getItem('portal-embedded')).toBe('1');
    });

    it('Test 8: a plain browser keeps the sidebar and header', async () => {
        render(<PortalShell>help-page</PortalShell>);
        await new Promise((r) => setTimeout(r, 0));
        expect(screen.getByTestId('portal-sidebar')).toBeTruthy();
        expect(screen.getByTestId('portal-header')).toBeTruthy();
    });
});
