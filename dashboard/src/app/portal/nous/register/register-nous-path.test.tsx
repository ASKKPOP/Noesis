/**
 * Audit B2 regression tests: "Register a Nous" routes to the real D-V3-39 registration form
 * (/portal/nous/register), legacy /portal/nous/spawn redirects there, and Help no longer links
 * to the legacy USDT spawn wizard.
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { DESTINATIONS } from '@/lib/portal-nav';
import { helpContent } from '@/lib/help-content';

const redirectSpy = vi.fn();
vi.mock('next/navigation', () => ({
    redirect: (to: string) => redirectSpy(to),
}));

import SpawnNousPage from '../spawn/page';
import RegisterNousPage from './page';

describe('Portal Register a Nous path (audit B2)', () => {
    it('My Nous menu tab points to /portal/nous/register, never /portal/nous/spawn', () => {
        const nous = DESTINATIONS.find((d) => d.key === 'nous');
        const regTab = nous?.tabs?.find((t) => t.label === 'Register a Nous');
        expect(regTab?.href).toBe('/portal/nous/register');
        const allHrefs = DESTINATIONS.flatMap((d) => [d.href, ...(d.tabs ?? []).map((t) => t.href)]);
        expect(allHrefs).not.toContain('/portal/nous/spawn');
    });

    it('legacy /portal/nous/spawn redirects to /portal/nous/register', () => {
        redirectSpy.mockClear();
        SpawnNousPage();
        expect(redirectSpy).toHaveBeenCalledWith('/portal/nous/register');
    });

    it('/portal/nous/register renders the real registration form (Nous ID + Brain key code, no USDT)', () => {
        render(<RegisterNousPage />);
        expect(screen.getByRole('heading', { name: 'Register a Nous' })).toBeTruthy();
        expect(screen.getByLabelText(/Nous ID/i)).toBeTruthy();
        expect(screen.getByLabelText(/Brain key code/i)).toBeTruthy();
        expect(screen.getByRole('button', { name: /File registration/i })).toBeTruthy();
        expect(screen.queryByText(/USDT/i)).toBeNull();
    });

    it('Help content points to /portal/nous/register and never mentions /portal/nous/spawn', () => {
        const serialized = JSON.stringify(helpContent);
        expect(serialized).toContain('/portal/nous/register');
        expect(serialized).not.toContain('/portal/nous/spawn');
    });
});
