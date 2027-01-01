/**
 * Which Nous for Mac release the portal's Download page offers (P-APPDL-01, P-APPDL-02).
 *
 * The app is published as GitHub releases tagged `nous-app-vMAJOR.MINOR.PATCH`
 * (.github/workflows/nous-app-release.yml); the Brain's own releases (`brain-v…`) share the
 * repository and must never be offered here. Pure: the route fetches, this decides.
 */

export const APP_ASSET = 'Nous-macOS.zip';
export const APP_TAG_PREFIX = 'nous-app-v';

export interface GitHubAsset {
    name: string;
    size: number;
    browser_download_url: string;
    /** `sha256:<64 hex>`, computed by GitHub from the uploaded file; older assets have none. */
    digest?: string | null;
}

export interface GitHubRelease {
    tag_name: string;
    draft: boolean;
    prerelease: boolean;
    published_at: string | null;
    body: string | null;
    html_url: string;
    assets: GitHubAsset[];
}

export interface AppRelease {
    version: string;
    tag: string;
    publishedAt: string | null;
    url: string;
    size: number;
    sha256: string | null;
    notesUrl: string;
}

/** `nous-app-v1.2.3` → [1, 2, 3]; anything else (another prefix, a fourth part, a leading zero, a sign) → null. */
export function parseAppTag(tag: string): [number, number, number] | null {
    const m = /^nous-app-v(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.exec(tag);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** The checksum GitHub gives for an uploaded file, lower case; null unless it is exactly `sha256:<64 hex>`. */
export function sha256FromDigest(digest: string | null | undefined): string | null {
    const m = /^sha256:([0-9a-fA-F]{64})$/.exec(digest ?? '');
    return m ? m[1].toLowerCase() : null;
}

/** Negative, zero or positive as `a` is older than, the same as, or newer than `b`. */
export function compareVersions(a: [number, number, number], b: [number, number, number]): number {
    for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
    return 0;
}

/** The checksum the workflow writes into the release notes (`SHA-256: <64 hex>`), lower case; null if absent. */
export function sha256FromNotes(body: string | null): string | null {
    const m = /^SHA-256: ([0-9a-fA-F]{64})\s*$/m.exec(body ?? '');
    return m ? m[1].toLowerCase() : null;
}

/**
 * The newest published app release that carries the app: not a draft, not a pre-release, an app tag, and an
 * asset named exactly `Nous-macOS.zip` on github.com. Null when there is none. Ties (impossible for distinct
 * tags) keep the first seen.
 */
export function pickLatestApp(releases: GitHubRelease[]): AppRelease | null {
    let best: { v: [number, number, number]; r: GitHubRelease; a: GitHubAsset } | null = null;
    for (const r of releases) {
        if (r.draft || r.prerelease) continue;
        const v = parseAppTag(r.tag_name);
        if (!v) continue;
        const a = r.assets.find((x) => x.name === APP_ASSET && x.browser_download_url.startsWith('https://github.com/'));
        if (!a) continue;
        if (!best || compareVersions(v, best.v) > 0) best = { v, r, a };
    }
    if (!best) return null;
    return {
        version: best.v.join('.'),
        tag: best.r.tag_name,
        publishedAt: best.r.published_at,
        url: best.a.browser_download_url,
        size: best.a.size,
        sha256: sha256FromDigest(best.a.digest) ?? sha256FromNotes(best.r.body),
        notesUrl: best.r.html_url,
    };
}

export function formatBytes(n: number): string {
    if (!Number.isFinite(n) || n < 0) return '';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
