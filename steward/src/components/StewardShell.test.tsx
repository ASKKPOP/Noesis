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
    it('shows every section of the site, every entry a plain /system link', () => {
        render(<StewardShell title="T" breadcrumb="B"><p>x</p></StewardShell>);
        const nav = screen.getByRole('navigation', { name: 'Administration' });
        for (const s of ['OVERVIEW', 'PORTAL', 'GRID · GENESIS', 'OPERATIONS', 'ADMIN']) expect(nav.textContent).toContain(s);
        expect(nav.textContent).not.toContain('LOCAL ADMIN');
        const a = Array.from(nav.querySelectorAll('a'));
        expect(a.find((l) => l.textContent === 'System users')?.getAttribute('href')).toBe('/system/portal-manager/system-users');
        expect(a.find((l) => l.textContent === 'Nous')?.getAttribute('href')).toBe('/system/grid/nous');
        for (const l of a) expect(l.getAttribute('href')?.startsWith('/system')).toBe(true);
        expect(screen.getByText('Noēsis · System · Genesis Grid')).toBeTruthy();
    });

    it('lights nothing: every entry is served by the dashboard now', () => {
        for (const p of ['/', '/system', '/nous/did:noesis:nous:sophia', '/map', '/admin/setup']) {
            pathname = p;
            render(<StewardShell title="T" breadcrumb="B"><p>x</p></StewardShell>);
            expect(lit()).toEqual([]);
            cleanup();
        }
    });
});
