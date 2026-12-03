/**
 * Download page tests. The release shown is the one /api/nous-app/latest answers with — nothing
 * hardcoded — and with no release the page says so and offers no download button.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import DownloadPage from './page';

const RELEASE = {
    version: '0.1.42', tag: 'nous-app-v0.1.42', publishedAt: '2026-12-03T00:00:00Z',
    url: 'https://github.com/ASKKPOP/Noesis/releases/download/nous-app-v0.1.42/Nous-macOS.zip',
    size: 9_123_456, sha256: 'a'.repeat(64), notesUrl: 'https://github.com/ASKKPOP/Noesis/releases/tag/nous-app-v0.1.42',
};

function answer(body: unknown) {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => body }) as unknown as Response));
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('Download page', () => {
    it('shows the release the route answers with and links its zip', async () => {
        answer({ release: RELEASE });
        render(<DownloadPage />);
        await waitFor(() => expect(screen.getByText('Version 0.1.42')).toBeTruthy());
        expect(screen.getByTestId('download-button').getAttribute('href')).toBe(RELEASE.url);
        expect(screen.getByText('a'.repeat(64))).toBeTruthy();
        expect(screen.getAllByText(/8\.7 MB/).length).toBeGreaterThan(0);
    });

    it('with no release, says so and offers no download button', async () => {
        answer({ release: null, problem: 'GitHub answered 503' });
        render(<DownloadPage />);
        await waitFor(() => expect(screen.getByText(/No app release is published yet \(GitHub answered 503\)/)).toBeTruthy());
        expect(screen.queryByTestId('download-button')).toBeNull();
    });
});
