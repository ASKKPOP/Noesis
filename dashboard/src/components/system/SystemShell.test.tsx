import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

let pathname = '/system/portal-manager/nous-registrations';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));

import { SystemShell } from './SystemShell';

function installLocalStorage(): void {
    const m = new Map<string, string>();
    Object.defineProperty(window, 'localStorage', {
        configurable: true,
        value: {
            getItem: (k: string) => m.get(k) ?? null,
            setItem: (k: string, v: string) => void m.set(k, v),
            removeItem: (k: string) => void m.delete(k),
            clear: () => m.clear(),
            key: () => null,
            length: 0,
        },
    });
}

describe('SystemShell', () => {
    beforeEach(() => { installLocalStorage(); pathname = '/system/portal-manager/nous-registrations'; });

    it('shows the left menu with every administration entry', () => {
        render(<SystemShell><p>page</p></SystemShell>);
        const nav = screen.getByRole('navigation', { name: 'Administration' });
        for (const label of ['Portal Manager', 'Nous registrations', 'Inspections', 'Steward console']) {
            expect(nav.textContent).toContain(label);
        }
        expect(screen.getByText('page')).toBeTruthy();
    });

    it('lights only the most specific entry', () => {
        render(<SystemShell><p>x</p></SystemShell>);
        const lit = document.querySelectorAll('[aria-current="page"]');
        expect(lit.length).toBe(1);
        expect(lit[0].textContent).toBe('Nous registrations');
        expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Nous registrations');
    });

    it('links the Steward console as a plain link and wears the system theme', () => {
        pathname = '/system/portal-manager';
        render(<SystemShell><p>x</p></SystemShell>);
        const consoleLink = screen.getByText('Steward console').closest('a');
        expect(consoleLink?.getAttribute('href')).toBe('/console');
        expect(screen.getByTestId('system-shell').className).toContain('system-theme');
        expect(document.querySelector('[aria-current="page"]')?.textContent).toBe('Portal Manager');
    });

    it('opens the drawer, and Escape or following a link closes it', () => {
        render(<SystemShell><p>x</p></SystemShell>);
        fireEvent.click(screen.getByLabelText('Open navigation'));
        const dialog = screen.getByRole('dialog', { name: 'Navigation' });
        fireEvent.keyDown(dialog, { key: 'Escape' });
        expect(screen.queryByRole('dialog')).toBeNull();
        fireEvent.click(screen.getByLabelText('Open navigation'));
        const links = screen.getByRole('dialog').querySelectorAll('a');
        fireEvent.click(Array.from(links).find((a) => a.textContent === 'Inspections')!);
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('Collapse makes the rail icon-only and is remembered', () => {
        render(<SystemShell><p>x</p></SystemShell>);
        fireEvent.click(screen.getByLabelText('Collapse sidebar'));
        expect(document.querySelector('aside')?.getAttribute('data-collapsed')).toBe('true');
        expect(window.localStorage.getItem('noesis.system.sidebar.collapsed')).toBe('1');
        fireEvent.click(screen.getByLabelText('Expand sidebar'));
        expect(document.querySelector('aside')?.getAttribute('data-collapsed')).toBe('false');
    });
});
