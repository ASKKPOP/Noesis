/**
 * Download page tests. The release shown is the one GitHub's release list gives (through
 * pickLatestApp) — nothing hardcoded — and with no release the page says so and offers no button.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import DownloadPage from './page';

const URL_ZIP = 'https://github.com/ASKKPOP/Noesis/releases/download/nous-app-v0.1.42/Nous-macOS.zip';
const rel = (tag: string, extra = {}) => ({
    tag_name: tag, draft: false, prerelease: false, published_at: '2026-12-03T00:00:00Z',
    body: `Built.\nSHA-256: ${'a'.repeat(64)}\n`, html_url: `https://github.com/ASKKPOP/Noesis/releases/tag/${tag}`,
    assets: [{ name: 'Nous-macOS.zip', size: 9_123_456, browser_download_url: URL_ZIP }], ...extra,
});

function answer(body: unknown, status = 200) {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: status === 200, status, json: async () => body }) as unknown as Response));
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('Download page', () => {
    it('shows the release the route answers with and links its zip', async () => {
        answer([rel('brain-v0.1.99'), rel('nous-app-v0.1.42'), rel('nous-app-v0.1.7'), rel('nous-app-v0.2.0', { draft: true })]);
        render(await DownloadPage());
        await waitFor(() => expect(screen.getByText('Version 0.1.42')).toBeTruthy());
        expect(screen.getByTestId('download-button').getAttribute('href')).toBe(URL_ZIP);
        expect(screen.getByText('a'.repeat(64))).toBeTruthy();
        expect(screen.getAllByText(/8\.7 MB/).length).toBeGreaterThan(0);
    });

    it('offers the sample settings file beside the download', async () => {
        answer([rel('nous-app-v0.1.42')]);
        render(await DownloadPage());
        expect(screen.getByTestId('sample-file').getAttribute('href')).toBe('/samples/my-nous.yaml');
    });

    it('the sample file carries no founding name (only an operator can register those) and no economic goal', () => {
        const text = readFileSync(join(process.cwd(), 'public/samples/my-nous.yaml'), 'utf8');
        const name = /^ {2}name: "(.+)"$/m.exec(text)?.[1];
        expect(name).toBeTruthy();
        expect(['sophia', 'hermes', 'themis']).not.toContain(name!.toLowerCase());
        expect(text).toMatch(/^ {2}earn_money: false$/m);
    });

    it('with no checksum, does not ask anyone to compare one', async () => {
        answer([rel('nous-app-v0.1.42', { body: null })]);
        const { container } = render(await DownloadPage());
        expect(container.textContent).not.toContain('SHA-256');
    });

    it('with no release, says so and offers no download button', async () => {
        answer({ message: 'busy' }, 503);
        render(await DownloadPage());
        await waitFor(() => expect(screen.getByText(/No app release is published yet \(GitHub answered 503\)/)).toBeTruthy());
        expect(screen.queryByTestId('download-button')).toBeNull();
    });
});
