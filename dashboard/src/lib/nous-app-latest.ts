/**
 * Reads GitHub's public release list for the Nous for Mac release to offer (server side only; at most every
 * five minutes). Used by the Download page and by GET /api/nous-app/latest. Never throws.
 */
import { pickLatestApp, type AppRelease, type GitHubRelease } from './nous-app-release';

const RELEASES = 'https://api.github.com/repos/ASKKPOP/Noesis/releases?per_page=100';

export async function latestAppRelease(): Promise<{ release: AppRelease | null; problem?: string }> {
    try {
        const res = await fetch(RELEASES, {
            headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'noesiis-portal' },
            next: { revalidate: 300 },
        });
        if (!res.ok) return { release: null, problem: `GitHub answered ${res.status}` };
        const releases = (await res.json()) as unknown;
        return { release: Array.isArray(releases) ? pickLatestApp(releases as GitHubRelease[]) : null };
    } catch {
        return { release: null, problem: 'GitHub did not answer' };
    }
}
