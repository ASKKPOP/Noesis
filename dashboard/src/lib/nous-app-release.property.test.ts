/**
 * Property tests for the Download page's release choice (nous-app-release.ts), generated inputs only.
 * P-APPDL-01, P-APPDL-02 — verification/PROPERTIES.md. Seed: FC_SEED, else random; printed on every run.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
    APP_ASSET,
    compareVersions,
    parseAppTag,
    pickLatestApp,
    sha256FromDigest,
    sha256FromNotes,
    type GitHubRelease,
} from './nous-app-release';

const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = 2000;
console.log(`[nous-app-release properties] seed=${SEED} runs=${RUNS}`);
const opts = { seed: SEED, numRuns: RUNS };

const part = fc.oneof(fc.integer({ min: 0, max: 12 }), fc.integer({ min: 0, max: 999_999_999 }));
const version = fc.tuple(part, part, part);
const tag = fc.oneof(
    { weight: 5, arbitrary: version.map(([a, b, c]) => `nous-app-v${a}.${b}.${c}`) },
    { weight: 2, arbitrary: version.map(([a, b, c]) => `brain-v${a}.${b}.${c}`) },
    { weight: 1, arbitrary: fc.constantFrom('nous-app-v1.2', 'nous-app-v01.2.3', 'nous-app-v1.2.3.4', 'nous-app-v-1.0.0', 'Nous-app-v1.0.0', 'nous-app-v1.0.0-beta', 'v1.0.0', '') },
    { weight: 1, arbitrary: fc.string() },
);
const hex64 = fc.stringMatching(/^[0-9a-f]{64}$/);
const asset = fc.record({
    name: fc.oneof({ weight: 4, arbitrary: fc.constant(APP_ASSET) }, { weight: 1, arbitrary: fc.constantFrom('Nous-macOS.zip.sha256', 'nous-macos.zip', 'noesis-brain.tar.gz') }),
    size: fc.nat(),
    browser_download_url: fc.oneof(
        { weight: 4, arbitrary: fc.constant('https://github.com/ASKKPOP/Noesis/releases/download/x/Nous-macOS.zip') },
        { weight: 1, arbitrary: fc.constantFrom('http://github.com/a', 'https://evil.io/github.com/', 'https://github.com.evil.io/x') },
    ),
});
const release: fc.Arbitrary<GitHubRelease> = fc.record({
    tag_name: tag,
    draft: fc.boolean(),
    prerelease: fc.boolean(),
    published_at: fc.option(fc.constant('2026-12-03T00:00:00Z'), { nil: null }),
    body: fc.option(fc.oneof(hex64.map((h) => `Built from main.\nSHA-256: ${h}\n`), fc.string()), { nil: null }),
    html_url: fc.constant('https://github.com/ASKKPOP/Noesis/releases/tag/x'),
    assets: fc.array(asset, { maxLength: 3 }),
});

/** The release P-APPDL-01 says must be offered, found the slow way. */
function eligible(r: GitHubRelease): boolean {
    return !r.draft && !r.prerelease && parseAppTag(r.tag_name) !== null
        && r.assets.some((a) => a.name === APP_ASSET && a.browser_download_url.startsWith('https://github.com/'));
}

describe('P-APPDL-01: the Download page offers the newest published app release, and only one', () => {
    it('picks an eligible release no older than any other eligible one, or none when none is eligible', () => {
        let picked = 0;
        fc.assert(fc.property(fc.array(release, { maxLength: 12 }), (rs) => {
            const got = pickLatestApp(rs);
            const ok = rs.filter(eligible);
            if (ok.length === 0) { expect(got).toBeNull(); return; }
            picked++;
            expect(got).not.toBeNull();
            // The release it came from: same tag, eligible, and carrying the offered zip. (Generated lists
            // can repeat a tag, which GitHub never does, so match on more than the tag.)
            const from = rs.filter((r) => r.tag_name === got!.tag && eligible(r)
                && r.assets.some((a) => a.name === APP_ASSET && a.browser_download_url === got!.url));
            expect(from.length).toBeGreaterThan(0);
            expect(got!.tag.startsWith('nous-app-v')).toBe(true);
            expect(got!.url.startsWith('https://github.com/')).toBe(true);
            const v = parseAppTag(got!.tag)!;
            expect(got!.version).toBe(v.join('.'));
            for (const r of ok) expect(compareVersions(v, parseAppTag(r.tag_name)!)).toBeGreaterThanOrEqual(0);
        }), opts);
        expect(picked).toBeGreaterThan(RUNS / 4);
    });

    it('regression (seed 444438174, PR 242): a repeated tag, the first copy ineligible, the second eligible', () => {
        const base = { draft: false, prerelease: false, published_at: '2026-12-03T00:00:00Z', body: null, html_url: 'https://github.com/ASKKPOP/Noesis/releases/tag/x' };
        const zip = { name: APP_ASSET, size: 1, browser_download_url: 'https://github.com/ASKKPOP/Noesis/releases/download/x/Nous-macOS.zip' };
        const rs: GitHubRelease[] = [
            { ...base, tag_name: 'nous-app-v7.4.11', assets: [] },
            { ...base, tag_name: 'nous-app-v7.4.11', assets: [zip] },
        ];
        const got = pickLatestApp(rs);
        expect(got).not.toBeNull();
        expect(got!.tag).toBe('nous-app-v7.4.11');
        expect(got!.url).toBe(zip.browser_download_url);
        // The oracle must accept it: some release with that tag and that url is eligible.
        expect(rs.some((r) => r.tag_name === got!.tag && eligible(r)
            && r.assets.some((a) => a.name === APP_ASSET && a.browser_download_url === got!.url))).toBe(true);
    });

    it('never offers a Brain release, a draft or a pre-release, whatever else is in the list', () => {
        fc.assert(fc.property(fc.array(release, { maxLength: 12 }), (rs) => {
            const got = pickLatestApp(rs);
            if (!got) return;
            const from = rs.filter((r) => r.tag_name === got.tag);
            expect(from.some((r) => !r.draft && !r.prerelease)).toBe(true);
            expect(got.tag.startsWith('brain-')).toBe(false);
        }), opts);
    });

    it('orders versions by number, not as text (1.10.0 is newer than 1.9.0)', () => {
        fc.assert(fc.property(version, version, fc.boolean(), (a, b0, same) => {
            const b = same ? ([...a] as typeof a) : b0;
            const c = compareVersions(a, b);
            // + 0 turns -0 into 0: equal versions compare as 0 both ways.
            expect(Math.sign(c) + 0).toBe(-Math.sign(compareVersions(b, a)) + 0);
            const byNumber = a[0] !== b[0] ? a[0] - b[0] : a[1] !== b[1] ? a[1] - b[1] : a[2] - b[2];
            expect(Math.sign(c) + 0).toBe(Math.sign(byNumber) + 0);
        }), opts);
        expect(compareVersions([1, 10, 0], [1, 9, 0])).toBeGreaterThan(0);
    });
});

describe('P-APPDL-02: tags and checksums are read exactly', () => {
    it('reads back every well-formed app tag and refuses everything else', () => {
        fc.assert(fc.property(version, (v) => {
            expect(parseAppTag(`nous-app-v${v.join('.')}`)).toEqual(v);
        }), opts);
        fc.assert(fc.property(fc.string(), (s) => {
            const got = parseAppTag(s);
            if (got) expect(s).toBe(`nous-app-v${got.join('.')}`);
        }), opts);
    });

    it('takes the SHA-256 line the workflow writes, lower case, and nothing that is not 64 hex digits', () => {
        fc.assert(fc.property(hex64, fc.string(), (h, before) => {
            const clean = before.replace(/SHA-256:/g, '');
            expect(sha256FromNotes(`${clean}\nSHA-256: ${h.toUpperCase()}\n`)).toBe(h);
        }), opts);
        fc.assert(fc.property(fc.string(), (s) => {
            const got = sha256FromNotes(s);
            if (got) expect(got).toMatch(/^[0-9a-f]{64}$/);
        }), opts);
        expect(sha256FromNotes('SHA-256: abc')).toBeNull();
        expect(sha256FromNotes(null)).toBeNull();
    });

    it("takes GitHub's own digest of the offered file first, and the notes only when there is none", () => {
        const notes = fc.option(hex64, { nil: null });
        const digest = fc.oneof(
            hex64.map((h) => `sha256:${h}`), hex64.map((h) => `sha256:${h.toUpperCase()}`),
            hex64, hex64.map((h) => `sha512:${h}`), hex64.map((h) => `sha256:${h}0`), fc.string(), fc.constantFrom(null, undefined),
        );
        fc.assert(fc.property(digest, notes, (d, n) => {
            const got = pickLatestApp([{
                tag_name: 'nous-app-v1.2.3', draft: false, prerelease: false, published_at: null, html_url: 'https://github.com/x',
                body: n && `Built.\nSHA-256: ${n}\n`,
                assets: [{ name: APP_ASSET, size: 1, browser_download_url: 'https://github.com/x/Nous-macOS.zip', digest: d }],
            }]);
            const own = /^sha256:[0-9a-f]{64}$/i.test(d ?? '') ? d!.slice(7).toLowerCase() : null;
            expect(got!.sha256).toBe(own ?? n);
            expect(sha256FromDigest(d)).toBe(own);
        }), opts);
    });

    it('regression (nous-app-v0.2.15): the notes carry the checksum mid-sentence, GitHub gives the digest', () => {
        const h = '7451adc7beeb015abd4658d3073363a8c26649cf4a5c4a4d56485ae69710cae0';
        const got = pickLatestApp([{
            tag_name: 'nous-app-v0.2.15', draft: false, prerelease: false, published_at: null, html_url: 'https://github.com/x',
            body: `Paired Nous for Mac from 27e46e42. SHA-256: ${h}`,
            assets: [{ name: APP_ASSET, size: 1, browser_download_url: 'https://github.com/x/Nous-macOS.zip', digest: `sha256:${h}` }],
        }]);
        expect(got!.sha256).toBe(h);
    });
});
