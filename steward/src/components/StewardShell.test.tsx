/** The steward draws the administration site's one menu (src/lib/system-nav.ts) and lights only its own entries. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

let pathname = '/';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));

import StewardShell from './StewardShell';

afterEach(cleanup);

function lit(): string[] {
    return Array.from(document.querySelectorAll('[aria-current="page"]')).map((a) => a.textContent ?? '');
}

describe('StewardShell menu', () => {
    it('shows every section of the site, with dashboard pages as plain /system links', () => {
        render(<StewardShell title="T" breadcrumb="B"><p>x</p></StewardShell>);
        const nav = screen.getByRole('navigation', { name: 'Administration' });
        for (const s of ['PORTAL', 'GRID · GENESIS']) expect(nav.textContent).toContain(s);
        expect(nav.textContent).not.toContain('LOCAL ADMIN');
        const a = Array.from(nav.querySelectorAll('a'));
        expect(a.find((l) => l.textContent === 'System users')?.getAttribute('href')).toBe('/system/portal-manager/system-users');
        expect(a.find((l) => l.textContent === 'Nous roster')?.getAttribute('href')).toBe('/console/nous');
        expect(screen.getByText('Noēsis · System · Genesis Grid')).toBeTruthy();
    });

    it('lights the most specific steward entry (usePathname has no /console prefix)', () => {
        for (const [p, want] of [['/', 'Dashboard'], ['/system/local-ai', 'Grid system'], ['/system', 'Grid system'],
            ['/nous/did:noesis:nous:sophia', 'Nous roster'], ['/map', 'World map']] as const) {
            pathname = p;
            render(<StewardShell title="T" breadcrumb="B"><p>x</p></StewardShell>);
            expect(lit()).toEqual([want]);
            cleanup();
        }
    });

    it('lights only Dashboard on the unlisted Local Admin pages', () => {
        pathname = '/admin/setup';
        render(<StewardShell title="T" breadcrumb="B"><p>x</p></StewardShell>);
        expect(lit()).toEqual(['Dashboard']);
    });
});
