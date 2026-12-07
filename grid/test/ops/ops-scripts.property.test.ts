/**
 * D-SITE-03 — the production host's ops scripts (scripts/ops/), run for real in bash on fixture
 * folders, with fake `docker` and `gh` commands on PATH (no Docker, no network):
 *
 *   P-SITEOPS-04  after a backup run, of the files named noesis-YYYYMMDD-HHMM.sql.gz exactly the
 *                newest min(n, 14) remain; no other file in the folder is touched; a second run
 *                deletes nothing; a failed dump writes ok:false and deletes nothing; the database
 *                password is never on the host's command line.
 *   P-SITEOPS-08  a file in the backup folder whose name is not exactly the script's own
 *                (noesis-YYYYMMDD-HHMM.sql.gz) is never deleted, counted or changed: hand-made dumps
 *                such as noesis-pre-pqc-2026-12-06.sql.gz survive any number of runs.
 *   P-SITEOPS-05  the status snapshot is always JSON the Grid reads as available, whatever text the
 *                tools report: every text arrives as reported, cut to 200 characters, with its
 *                control characters dropped; no environment value of the run reaches it.
 *
 * FC_SEED repeats a run (printed either way); FC_RUNS sets the cases (default 1000).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { answerFor } from '../../src/operator-services/ops-status.js';

const FC_SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const FC_RUNS = process.env.FC_RUNS ? Number(process.env.FC_RUNS) : 1000;
console.log(`[ops scripts properties] seed=${FC_SEED} runs=${FC_RUNS}`);

const OPS = resolve(__dirname, '../../../scripts/ops');
const BACKUP = join(OPS, 'backup-mysql.sh');
const SNAPSHOT = join(OPS, 'status-snapshot.sh');
const PRUNE = join(OPS, 'prune-images.sh');

let root: string;
let bin: string;
let fake: string;
beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'ops-scripts-'));
    bin = join(root, 'bin');
    fake = join(root, 'fake');
    mkdirSync(bin);
    mkdirSync(fake);
    // A fake docker: answers from files in $FAKE, logs every call's arguments.
    writeFileSync(join(bin, 'docker'), `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$FAKE/argv.log"
case "$1 $2" in
  "compose ps") cat "$FAKE/compose-ps.txt" ;;
  "system df") cat "$FAKE/system-df.txt" ;;
  "exec "*) [ -e "$FAKE/dump-fail" ] && exit 1; cat "$FAKE/dump.sql" ;;
  "ps -aq") cat "$FAKE/ps.txt" 2>/dev/null ;;
  "inspect --format") cat "$FAKE/uses-$4" ;;
  "image ls") cat "$FAKE/images.txt" ;;
  "image inspect") cat "$FAKE/created-$5" ;;
  "image prune") : ;;
  "image rm") : ;;
  *) echo "fake docker: unexpected $*" >&2; exit 3 ;;
esac
`);
    writeFileSync(join(bin, 'gh'), `#!/usr/bin/env bash
[ -e "$FAKE/gh.json" ] || exit 1
cat "$FAKE/gh.json"
`);
    chmodSync(join(bin, 'docker'), 0o755);
    chmodSync(join(bin, 'gh'), 0o755);
});
afterAll(() => { rmSync(root, { recursive: true, force: true }); });

const env = (extra: Record<string, string> = {}) => ({
    PATH: `${bin}:/usr/local/bin:/usr/bin:/bin`, HOME: root, FAKE: fake, ...extra,
});

/** Runs `fn args…` with the script sourced, in a fresh bash. */
function sourced(script: string, fn: string, args: string[], extra: Record<string, string> = {}): string {
    return execFileSync('bash', ['-c', `source "$1"; shift; ${fn} "$@"`, 'ops-test', script, ...args], { env: env(extra), encoding: 'utf8' });
}

// ── P-SITEOPS-04 · backup retention ─────────────────────────────────────────────────────────────

const stampArb = fc.record({
    y: fc.integer({ min: 2025, max: 2030 }), mo: fc.integer({ min: 1, max: 12 }), d: fc.integer({ min: 1, max: 28 }),
    h: fc.integer({ min: 0, max: 23 }), mi: fc.integer({ min: 0, max: 59 }),
}).map(({ y, mo, d, h, mi }) => `noesis-${y}${String(mo).padStart(2, '0')}${String(d).padStart(2, '0')}-${String(h).padStart(2, '0')}${String(mi).padStart(2, '0')}.sql.gz`);
/** Files that look close to a backup but are not one: never deleted. */
const decoyArb = fc.constantFrom(
    'noesis_grid-20261201-031000.sql.gz', 'noesis-20261201.sql.gz', 'noesis-20261201-0310.sql', 'noesis-2026120-0310.sql.gz',
    'manual-2026-12-01.sql.gz', 'last-backup.json', '.noesis-20261201-0310.sql.gz.partial', 'noesis-20261201-0310.sql.gz.bak', 'README',
);
const folderArb = fc.record({
    backups: fc.uniqueArray(stampArb, { maxLength: 30 }),
    decoys: fc.uniqueArray(decoyArb, { maxLength: 4 }),
    keep: fc.oneof({ arbitrary: fc.constant(14), weight: 4 }, { arbitrary: fc.integer({ min: 1, max: 32 }), weight: 1 }),
});

function fill(dir: string, names: string[]): void {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    for (const n of names) writeFileSync(join(dir, n), n);
}

// ── P-SITEOPS-08 · a file not of the script's own name is never deleted ──────────────────────────

/** The script's own name, written here independently of the script. */
const OWN = /^noesis-[0-9]{8}-[0-9]{4}\.sql\.gz$/;
/** Hand-made dumps that sit in prod's ~/noesiis-backups (deploy safety dumps). */
const PROD_FOREIGN = [
    'noesis-pre-pqc-2026-12-06.sql.gz', 'noesis-pre-auditfix-2026-12-06.sql.gz',
    'noesis_grid-pre-106-202612070752.sql.gz', 'pre-pqc-p3-2026-12-07.sql.gz',
];
const nameChar = fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789-_.'.split(''));
const fileName = (s: string) => s.length > 0 && s.length <= 120 && s !== '.' && s !== '..' && !s.includes('/');
/** Any name that is not the script's own: anything, a noesis-*.sql.gz look-alike, or an own name one edit off. */
const foreignArb = fc.oneof(
    { arbitrary: fc.constantFrom(...PROD_FOREIGN), weight: 3 },
    { arbitrary: fc.string({ unit: nameChar, minLength: 1, maxLength: 40 }), weight: 2 },
    { arbitrary: fc.string({ unit: nameChar, maxLength: 30 }).map((m) => `noesis-${m}.sql.gz`), weight: 3 },
    {
        arbitrary: fc.tuple(stampArb, fc.nat(30), fc.constantFrom('drop', 'dup', 'swap'), nameChar).map(([n, i, op, c]) => {
            const k = i % n.length;
            return op === 'drop' ? n.slice(0, k) + n.slice(k + 1) : op === 'dup' ? n.slice(0, k) + c + n.slice(k) : n.slice(0, k) + c + n.slice(k + 1);
        }),
        weight: 3,
    },
).filter((n) => fileName(n) && !OWN.test(n));

describe('P-SITEOPS-08 — a file not of the script\'s own name is never deleted', () => {
    it('in a folder mixing own dumps and foreign files, every foreign file survives unchanged; only own ones are counted', () => {
        const dir = join(root, 'foreign');
        fc.assert(fc.property(
            fc.uniqueArray(stampArb, { maxLength: 30 }),
            fc.uniqueArray(foreignArb, { minLength: 1, maxLength: 8 }),
            fc.integer({ min: 1, max: 20 }),
            (own, foreign, keep) => {
                fill(dir, [...own, ...foreign]);
                const kept = sourced(BACKUP, 'prune_backups', [dir, String(keep)]).trim();
                const left = new Set(readdirSync(dir));
                for (const f of foreign) {
                    expect(left.has(f), `${f} was deleted`).toBe(true);
                    expect(readFileSync(join(dir, f), 'utf8')).toBe(f);
                }
                expect(kept).toBe(String(Math.min(own.length, keep)));
                expect([...left].filter((n) => OWN.test(n)).sort()).toEqual([...own].sort().reverse().slice(0, keep).sort());
            },
        ), { seed: FC_SEED, numRuns: FC_RUNS });
    }, 600_000);

    it('prod\'s hand-made dumps survive 30 nightly runs at the default retention', () => {
        const dir = join(root, 'foreign-prod');
        fill(dir, PROD_FOREIGN);
        writeFileSync(join(fake, 'dump.sql'), '-- MySQL dump\nCREATE TABLE t (id int);\n-- Dump completed on 2026-12-07  3:10:00\n');
        rmSync(join(fake, 'dump-fail'), { force: true });
        for (let night = 1; night <= 30; night++) {
            // The script names its dump by the clock; earlier nights are planted as its own older files.
            writeFileSync(join(dir, `noesis-2026${String(Math.ceil(night / 28)).padStart(2, '0')}${String(((night - 1) % 28) + 1).padStart(2, '0')}-0310.sql.gz`), 'old');
            const r = spawnSync(BACKUP, [], { env: env({ BACKUP_DIR: dir }), encoding: 'utf8' });
            expect(r.status, r.stderr).toBe(0);
        }
        const left = readdirSync(dir);
        for (const f of PROD_FOREIGN) expect(left).toContain(f);
        expect(left.filter((n) => OWN.test(n))).toHaveLength(14);
    });
});

describe('P-SITEOPS-04 — backup retention keeps exactly the newest', () => {
    it('prune_backups keeps the newest min(n, keep), touches nothing else, and a second run changes nothing', () => {
        const dir = join(root, 'retention');
        fc.assert(fc.property(folderArb, ({ backups, decoys, keep }) => {
            fill(dir, [...backups, ...decoys]);
            const kept = sourced(BACKUP, 'prune_backups', [dir, String(keep)]).trim();
            const newest = [...backups].sort().reverse().slice(0, keep);
            const left = readdirSync(dir).sort();
            expect(left).toEqual([...newest, ...decoys].sort());
            expect(kept).toBe(String(newest.length));
            expect(sourced(BACKUP, 'prune_backups', [dir, String(keep)]).trim()).toBe(kept);
            expect(readdirSync(dir).sort()).toEqual(left);
        }), { seed: FC_SEED, numRuns: FC_RUNS });
    }, 600_000);

    const DUMP = '-- MySQL dump\nCREATE TABLE t (id int);\n-- Dump completed on 2026-12-07  3:10:00\n';
    const RESULT_RE = /^\{"at_ms":[0-9]+,"file":"[A-Za-z0-9._-]*","bytes":[0-9]+,"ok":(true|false),"kept":[0-9]+,"retention":[0-9]+\}$/;

    function runBackup(dir: string, extra: Record<string, string> = {}) {
        return spawnSync(BACKUP, [], { env: env({ BACKUP_DIR: dir, MYSQL_ROOT_PASSWORD: 'FAKE-HOST-SECRET-91', ...extra }), encoding: 'utf8' });
    }

    it('a run dumps inside the container, keeps the newest 14 and writes the result; the password stays off the host', () => {
        const dir = join(root, 'backup-ok');
        const old = Array.from({ length: 16 }, (_, i) => `noesis-202601${String(i + 1).padStart(2, '0')}-0310.sql.gz`);
        fill(dir, [...old, 'manual.sql.gz']);
        writeFileSync(join(fake, 'dump.sql'), DUMP);
        rmSync(join(fake, 'dump-fail'), { force: true });
        rmSync(join(fake, 'argv.log'), { force: true });
        const r = runBackup(dir);
        expect(r.status, r.stderr).toBe(0);
        const line = readFileSync(join(dir, 'last-backup.json'), 'utf8').trim();
        expect(line).toMatch(RESULT_RE);
        const res = JSON.parse(line);
        expect(res).toMatchObject({ ok: true, kept: 14, retention: 14 });
        expect(res.file).toMatch(/^noesis-[0-9]{8}-[0-9]{4}\.sql\.gz$/);
        expect(gunzipSync(readFileSync(join(dir, res.file))).toString()).toBe(DUMP);
        expect(res.bytes).toBe(readFileSync(join(dir, res.file)).length);
        const backups = readdirSync(dir).filter((n) => /^noesis-\d{8}-\d{4}\.sql\.gz$/.test(n)).sort();
        expect(backups).toEqual([...old.slice(-13), res.file].sort());
        expect(existsSync(join(dir, 'manual.sql.gz'))).toBe(true);
        const argv = readFileSync(join(fake, 'argv.log'), 'utf8');
        expect(argv).toContain('exec noesis-mysql sh -c');
        expect(argv).not.toContain('FAKE-HOST-SECRET-91');
        expect(r.stdout + r.stderr).not.toContain('FAKE-HOST-SECRET-91');
    });

    it('a failed or cut-short dump writes ok:false, leaves no partial file and deletes nothing', () => {
        for (const mode of ['docker fails', 'no trailer'] as const) {
            const dir = join(root, `backup-fail-${mode.replace(' ', '-')}`);
            const old = Array.from({ length: 16 }, (_, i) => `noesis-202601${String(i + 1).padStart(2, '0')}-0310.sql.gz`);
            fill(dir, old);
            if (mode === 'docker fails') writeFileSync(join(fake, 'dump-fail'), '');
            else { rmSync(join(fake, 'dump-fail'), { force: true }); writeFileSync(join(fake, 'dump.sql'), '-- MySQL dump\nCREATE TABLE t (id int);\n'); }
            const r = runBackup(dir);
            expect(r.status).toBe(1);
            const line = readFileSync(join(dir, 'last-backup.json'), 'utf8').trim();
            expect(line).toMatch(RESULT_RE);
            expect(JSON.parse(line)).toMatchObject({ ok: false, file: '', bytes: 0, kept: 16, retention: 14 });
            expect(readdirSync(dir).filter((n) => n !== 'last-backup.json').sort()).toEqual(old);
        }
        rmSync(join(fake, 'dump-fail'), { force: true });
    });

    it('refuses a BACKUP_KEEP that is not a whole number of at least 1, deleting nothing', () => {
        const dir = join(root, 'backup-keep');
        fill(dir, ['noesis-20260101-0310.sql.gz']);
        writeFileSync(join(fake, 'dump.sql'), DUMP);
        for (const keep of ['0', '-1', 'x', '']) {
            const r = runBackup(dir, { BACKUP_KEEP: keep });
            if (keep === '') { expect(r.status).toBe(0); continue; } // empty = the default, 14
            expect(r.status).toBe(2);
        }
        expect(readdirSync(dir)).toContain('noesis-20260101-0310.sql.gz');
    });
});

// ── P-SITEOPS-05 · the status snapshot ──────────────────────────────────────────────────────────

/** The script asks docker for its fields split by the unit separator (US in status-snapshot.sh). */
const US = '\u001f';
/** Text a tool may report: any characters but the separator and newline that split its fields. */
const fieldArb = fc.oneof(
    { arbitrary: fc.string({ maxLength: 30 }), weight: 4 },
    { arbitrary: fc.string({ unit: 'grapheme', maxLength: 12 }), weight: 2 },
    { arbitrary: fc.constantFrom('"', '\\', '\\"', '"}', '\u0001', '\u007f', '\r', 'a"b\\c', '$HOME', '`id`', '%s%n'), weight: 2 },
    { arbitrary: fc.string({ unit: fc.constantFrom('a', 'b', '"', '\\'), minLength: 195, maxLength: 260 }), weight: 1 },
).map((s) => s.replace(/[\u001f\n\0]/g, ''));

/** What the snapshot carries for a reported text (the script's json_str, written independently). */
const carried = (s: string) => {
    const bytes = Buffer.byteLength(s);
    expect(bytes <= 200 || /^[\x20-\x7e]*$/.test(s)).toBe(true); // the generators keep the cut locale-free
    return s.slice(0, 200).replace(/[\u0000-\u001f\u007f]/g, '');
};
const cutFree = (s: string) => (Buffer.byteLength(s) <= 200 || /^[\x20-\x7e]*$/.test(s) ? s : s.slice(0, 40));

describe('P-SITEOPS-05 — the status snapshot', () => {
    it('json_str: any reported text arrives as reported, cut to 200, control characters dropped', () => {
        fc.assert(fc.property(fieldArb.map(cutFree), (s) => {
            const out = sourced(SNAPSHOT, 'json_str', [s]);
            expect(JSON.parse(out)).toBe(carried(s));
        }), { seed: FC_SEED, numRuns: FC_RUNS });
    }, 600_000);

    let repo: string;
    beforeAll(() => {
        repo = join(root, 'checkout');
        mkdirSync(repo);
        const git = (...a: string[]) => execFileSync('git', a, { cwd: repo, env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 'ops-test', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 'ops-test', GIT_COMMITTER_DATE: '1765000000 +0000', GIT_AUTHOR_DATE: '1765000000 +0000' } });
        git('init', '-q', '-b', 'main');
        git('commit', '-q', '--allow-empty', '-m', 'fix(grid): a "quoted" \\ subject');
    });

    const rowArb = fc.array(fc.tuple(fieldArb, fieldArb, fieldArb, fieldArb, fieldArb, fieldArb).map((r) => r.map(cutFree)), { maxLength: 5 });
    const caseArb = fc.record({
        containers: rowArb.map((rows) => rows.map(([n, ...rest]) => [n || 'c', ...rest])),
        df: fc.array(fc.tuple(fieldArb, fieldArb, fieldArb, fieldArb, fieldArb).map((r) => r.map(cutFree)), { maxLength: 4 }).map((rows) => rows.map(([t, ...rest]) => [t || 'Images', ...rest])),
        backup: fc.option(fc.oneof(
            fc.record({ at_ms: fc.nat(), file: fc.constantFrom('noesis-20261207-0310.sql.gz', ''), bytes: fc.nat(), ok: fc.boolean(), kept: fc.nat(30), retention: fc.constant(14) }).map((b) => JSON.stringify(b)),
            fc.string(), // a broken result file reads as no backup
        ), { nil: undefined }),
        gh: fc.option(fc.constantFrom(
            '{"brain":{"tag":"brain-v0.1.61","published_at":"2026-12-07T05:47:16Z"},"app":{"tag":"nous-app-v0.1.60","published_at":"2026-12-07T06:35:36Z"}}',
            '{"brain":null,"app":null}', 'not json', '',
        ), { nil: undefined }),
        secret: fc.stringMatching(/^[A-Z]{6}-[0-9]{6}$/),
    });

    it('main: always a snapshot the Grid reads, carrying exactly what the tools reported, and no env value', () => {
        const ops = join(root, 'ops');
        const meminfo = join(fake, 'meminfo');
        writeFileSync(meminfo, 'MemTotal:        8000000 kB\nMemFree:          100000 kB\nMemAvailable:    2000000 kB\n');
        fc.assert(fc.property(caseArb, (c) => {
            writeFileSync(join(fake, 'compose-ps.txt'), c.containers.map((r) => r.join(US)).join('\n') + (c.containers.length ? '\n' : ''));
            writeFileSync(join(fake, 'system-df.txt'), c.df.map((r) => r.join(US)).join('\n'));
            const result = join(fake, 'last-backup.json');
            if (c.backup === undefined) rmSync(result, { force: true }); else writeFileSync(result, c.backup + '\n');
            if (c.gh === undefined) rmSync(join(fake, 'gh.json'), { force: true }); else writeFileSync(join(fake, 'gh.json'), c.gh);
            execFileSync(SNAPSHOT, [], { env: env({ NOESIS_DIR: repo, OPS_DIR: ops, BACKUP_RESULT: result, MEMINFO: meminfo, PLANTED_SECRET: c.secret }) });

            const text = readFileSync(join(ops, 'status.json'), 'utf8');
            expect(text).not.toContain(c.secret);
            const a = answerFor(text);
            expect(a.available).toBe(true);
            if (!a.available) return;
            const s = a.snapshot;
            expect(s.containers.map((x) => [x.name, x.service, x.image, x.state, x.status, x.created_at]))
                .toEqual(c.containers.map((r) => r.map(carried)));
            expect(s.docker.map((x) => [x.type, x.total, x.active, x.size, x.reclaimable])).toEqual(c.df.map((r) => r.map(carried)));
            expect(s.git).toMatchObject({ branch: 'main', committed_at_ms: 1_765_000_000_000, subject: 'fix(grid): a "quoted" \\ subject' });
            expect(s.git?.commit).toMatch(/^[0-9a-f]{40}$/);
            expect(s.memory).toEqual({ total_bytes: 8_000_000 * 1024, available_bytes: 2_000_000 * 1024 });
            expect(s.disk?.mount).toBe('/');
            expect(s.disk!.used_pct).toBeGreaterThanOrEqual(0);
            const goodBackup = c.backup !== undefined && /^\{"at_ms"/.test(c.backup);
            expect(s.backup).toEqual(goodBackup ? JSON.parse(c.backup!) : null);
            const goodGh = c.gh !== undefined && c.gh.startsWith('{');
            expect(s.releases).toEqual(goodGh ? JSON.parse(c.gh!) : null);
            expect(Object.prototype.hasOwnProperty.call(JSON.parse(text), 'releases')).toBe(goodGh);
        }), { seed: FC_SEED, numRuns: FC_RUNS });
    }, 600_000);

    it('without docker, git or gh the snapshot is still written, with those sections empty', () => {
        const ops = join(root, 'ops-bare');
        execFileSync('bash', [SNAPSHOT], { env: { PATH: '/usr/bin:/bin', HOME: root, NOESIS_DIR: join(root, 'no-checkout'), OPS_DIR: ops, DOCKER: 'no-such-docker', GH: 'no-such-gh', MEMINFO: join(root, 'none'), BACKUP_RESULT: join(root, 'none') } });
        const a = answerFor(readFileSync(join(ops, 'status.json'), 'utf8'));
        expect(a.available).toBe(true);
        if (!a.available) return;
        expect(a.snapshot).toMatchObject({ git: null, containers: [], docker: [], memory: null, backup: null, releases: null });
        expect(a.snapshot.disk).not.toBeNull();
    });
});

// ── prune-images.sh · only Noēsis images, never in use, never forced ─────────────────────────────

describe('prune-images.sh — removes only old, unused Noēsis tags', () => {
    it('picks exactly the old unused noesiis-* tags; never sooppiy or liithai; never a volume or a forced removal', () => {
        const day = 86_400;
        const now = Math.floor(Date.now() / 1000);
        const iso = (s: number) => new Date(s * 1000).toISOString().replace(/\.\d{3}Z$/, '.123456789Z');
        const imgs: [string, string, string, number][] = [
            ['sha256:a1', 'noesiis-grid', 'rollback-1', now - 30 * day], // old, unused → removed
            ['sha256:a2', 'noesiis-grid', 'latest', now - 30 * day], // old but used by a container → kept
            ['sha256:a3', 'noesiis-guide', 'rollback-9', now - 2 * day], // too new → kept
            ['sha256:a4', 'sooppiy-web', 'latest', now - 90 * day], // another project → kept
            ['sha256:a5', 'noesiis-liithai-bridge', 'x', now - 90 * day], // names another project → kept
            ['sha256:a6', '<none>', '<none>', now - 90 * day], // dangling → only via the project-scoped prune
            ['sha256:a7', 'noesis-wiki', 'old', now - 8 * day], // old, unused → removed
            ['sha256:a8', 'mysql', '8.0', now - 90 * day], // not ours → kept
        ];
        writeFileSync(join(fake, 'images.txt'), imgs.map(([id, r, t]) => `${id}\t${r}\t${t}`).join('\n') + '\n');
        for (const [id, , , at] of imgs) writeFileSync(join(fake, `created-${id}`), iso(at) + '\n');
        writeFileSync(join(fake, 'ps.txt'), 'c1\nc2\n');
        writeFileSync(join(fake, 'uses-c1'), 'sha256:a2\n');
        writeFileSync(join(fake, 'uses-c2'), 'sha256:a8\n');
        rmSync(join(fake, 'argv.log'), { force: true });
        const out = execFileSync(PRUNE, [], { env: env(), encoding: 'utf8' });
        expect(out).toContain('removed 2 tag(s)');
        const calls = readFileSync(join(fake, 'argv.log'), 'utf8').split('\n');
        expect(calls.filter((l) => l.startsWith('image rm')).sort()).toEqual(['image rm -- noesiis-grid:rollback-1', 'image rm -- noesis-wiki:old']);
        expect(calls).toContain('image prune -f --filter label=com.docker.compose.project=noesiis');
        expect(calls.some((l) => /volume|system prune|\s-f\s.*rm|rm -f|--force|^rm|^stop|^kill/.test(l))).toBe(false);

        rmSync(join(fake, 'argv.log'), { force: true });
        const dry = execFileSync(PRUNE, [], { env: env({ DRY_RUN: '1' }), encoding: 'utf8' });
        expect(dry).toContain('noesiis-grid:rollback-1');
        expect(readFileSync(join(fake, 'argv.log'), 'utf8')).not.toMatch(/image (rm|prune)/);
    });
});

