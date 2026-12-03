/**
 * GET /api/nous-app/latest — the newest Nous for Mac release, for the portal's Download page.
 *
 * Asks GitHub's public releases list (the repository is public) at most every five minutes and
 * answers with the release `pickLatestApp` chooses, or `{ release: null }` when there is none or
 * GitHub does not answer. Nothing else is passed through.
 */
import { pickLatestApp, type GitHubRelease } from '@/lib/nous-app-release';

const RELEASES = 'https://api.github.com/repos/ASKKPOP/Noesis/releases?per_page=100';

export const revalidate = 300;

export async function GET(): Promise<Response> {
    try {
        const res = await fetch(RELEASES, {
            headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'noesiis-portal' },
            next: { revalidate },
        });
        if (!res.ok) return Response.json({ release: null, problem: `GitHub answered ${res.status}` });
        const releases = (await res.json()) as GitHubRelease[];
        return Response.json({ release: Array.isArray(releases) ? pickLatestApp(releases) : null });
    } catch {
        return Response.json({ release: null, problem: 'GitHub did not answer' });
    }
}
