// P-MACMYNOUS-03: bookmarked owner pages hand off to the Mac app and Portal navigation has no owner management.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import fc from 'fast-check';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { activeDestination, searchPages, tabsFor } from '@/lib/portal-nav';
import { helpContent } from '@/lib/help-content';
import DownloadPage from '../../download/page';
import PortalHomePage from '../../dashboard/page';
vi.mock('@/lib/nous-app-latest', () => ({
    latestAppRelease: async () => ({ release: null, problem: null }),
}));

afterEach(() => vi.unstubAllGlobals());

const aliases = ['/portal/my-nous', '/portal/nous/register', '/portal/nous/spawn'];
const target = '/portal/download#my-nous';
const seed = Number(process.env.PBT_SEED ?? 44171);
const numRuns = 1_000;
console.log(`[P-MACMYNOUS-03] seed=${seed} cases=${numRuns}`);

describe('My Nous desktop handoff', () => {
    it.each(aliases)('%s redirects to desktop instructions before the Portal auth gate', async (path) => {
        const configUrl = pathToFileURL(resolve(__dirname, '../../../../../next.config.mjs')).href;
        const { default: config } = await import(/* @vite-ignore */ configUrl) as {
            default: { redirects(): Promise<{ source: string; destination: string; permanent: boolean }[]> };
        };
        const redirects = await config.redirects();
        expect(redirects.filter(({ source }) => source === path)).toEqual([
            { source: path, destination: target, permanent: false },
        ]);
    });

    it('keeps owner management out of navigation and search across generated paths and queries', () => {
        const segment = fc.stringMatching(/^[a-z0-9_-]{1,12}$/);
        fc.assert(fc.property(fc.constantFrom(...aliases), fc.array(segment, { maxLength: 4 }), fc.string(), (path, parts, query) => {
            const pathname = [path, ...parts].join('/');
            expect(activeDestination(pathname)).toBeNull();
            expect(tabsFor(pathname)).toEqual([]);
            expect(searchPages(query).some(({ href }) => aliases.includes(href))).toBe(false);
        }), { seed, numRuns });
    });

    it('keeps the original My Nous bookmark out of the active navigation', () => {
        // Counterexample from reintroducing the alias as a Home prefix (seed 44171, path 2:0:0).
        expect(activeDestination('/portal/my-nous')).toBeNull();
        expect(tabsFor('/portal/my-nous')).toEqual([]);
        expect(searchPages('').some(({ href }) => href === '/portal/my-nous')).toBe(false);
    });

    it('serves Mac instructions at the redirect anchor', async () => {
        const { container } = render(await DownloadPage());
        const instructions = container.querySelector('#my-nous');
        expect(instructions?.textContent).toContain('Grid Access');
        expect(instructions?.textContent).toContain('file or track a registration');
    });

    it('shows the wallet and a Mac handoff on Home even when the account owns a Nous', async () => {
        const overview = {
            human_did: 'did:noesis:human:owner',
            nous: [{ nous_did: 'did:noesis:nous:sample', civic_status: 'active' }],
            registrations: [{ nous_did: 'did:noesis:nous:sample', status: 'requested' }],
            wallet: { total_wei: '0', by_grid: [] },
        };
        vi.stubGlobal('fetch', vi.fn(async (path: string) => ({
            ok: true,
            json: async () => path.endsWith('/overview') ? overview : { events: [] },
        })));
        render(<PortalHomePage />);
        expect(await screen.findByRole('heading', { name: 'Wallet' })).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Set up Nous for Mac' }).getAttribute('href')).toBe(target);
        expect(screen.queryByRole('heading', { name: /my nous|registration/i })).toBeNull();
        expect(screen.queryByText('did:noesis:nous:sample')).toBeNull();
        expect(screen.queryByRole('button', { name: /file registration/i })).toBeNull();
    });

    it('directs registration help to the instructions for Nous for Mac', () => {
        const serialized = JSON.stringify(helpContent);
        expect(serialized).toContain(target);
        for (const path of aliases) expect(serialized).not.toContain(path);
    });
});
