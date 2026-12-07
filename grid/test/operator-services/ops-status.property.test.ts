/**
 * D-SITE-03 — the server status snapshot (GET /api/v1/operator/ops/status), on the real code (the
 * parser, the full server with the real operator_only gate, a real file on disk):
 *
 *   P-SITEOPS-01  whatever the file holds, the answer carries only the snapshot's own keys, at every
 *                level: a value stored under any other key (an environment value, a token) never
 *                reaches the page; strings and lists in the answer are bounded.
 *   P-SITEOPS-02  a well-formed version-1 snapshot passes whole: the answer is the file's content.
 *   P-SITEOPS-03  no file → { available: false, reason: 'missing' }; a file that is not JSON, not a
 *                version-1 snapshot, or above 256 KiB → { available: false, reason: 'unreadable' };
 *                only a system user reads it (no session 401, a signed-in non-operator 403).
 *
 * FC_SEED repeats a run (printed either way); FC_RUNS sets the cases (default 1000).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeHarness, FC_RUNS, FC_SEED, OPS, type Acc, type Harness } from '../helpers/operator-services-app.js';
import { answerFor, parseOpsSnapshot, type OpsSnapshot } from '../../src/operator-services/ops-status.js';

/** The limits as the spec states them, written here rather than imported, so a changed limit fails. */
const OPS_TEXT_MAX = 300;
const OPS_LIST_MAX = 100;
const OPS_STATUS_MAX_BYTES = 256 * 1024;

console.log(`[ops status properties] seed=${FC_SEED} runs=${FC_RUNS}`);
const opts = { seed: FC_SEED, numRuns: FC_RUNS };

/** The snapshot's key paths, written out here independently of the parser ([] = a list item). */
const ALLOWED = new Set([
    'version', 'generated_at_ms',
    'git', 'git.commit', 'git.branch', 'git.committed_at_ms', 'git.subject',
    'containers', ...['name', 'service', 'image', 'state', 'status', 'created_at'].map((k) => `containers[].${k}`),
    'disk', ...['mount', 'size_bytes', 'used_bytes', 'free_bytes', 'used_pct'].map((k) => `disk.${k}`),
    'memory', 'memory.total_bytes', 'memory.available_bytes',
    'docker', ...['type', 'total', 'active', 'size', 'reclaimable'].map((k) => `docker[].${k}`),
    'backup', ...['at_ms', 'file', 'bytes', 'ok', 'kept', 'retention'].map((k) => `backup.${k}`),
    'releases', 'releases.brain', 'releases.app',
    ...['brain', 'app'].flatMap((r) => [`releases.${r}.tag`, `releases.${r}.published_at`]),
]);

function keyPaths(v: unknown, prefix = '', out: string[] = []): string[] {
    if (Array.isArray(v)) v.forEach((x) => keyPaths(x, `${prefix}[]`, out));
    else if (typeof v === 'object' && v !== null) {
        for (const k of Object.keys(v)) {
            const p = prefix ? `${prefix}.${k}` : k;
            out.push(p);
            keyPaths((v as Record<string, unknown>)[k], p, out);
        }
    }
    return out;
}

function maxText(v: unknown): number {
    if (typeof v === 'string') return v.length;
    if (Array.isArray(v)) return Math.max(0, ...v.map(maxText));
    if (typeof v === 'object' && v !== null) return Math.max(0, ...Object.values(v).map(maxText));
    return 0;
}
function maxList(v: unknown): number {
    if (Array.isArray(v)) return Math.max(v.length, ...v.map(maxList));
    if (typeof v === 'object' && v !== null) return Math.max(0, ...Object.values(v).map(maxList));
    return 0;
}

// ── generators ─────────────────────────────────────────────────────────────────────────────────

const textArb = fc.oneof(
    { arbitrary: fc.string({ maxLength: 40 }), weight: 6 },
    { arbitrary: fc.string({ unit: 'grapheme', maxLength: 20 }), weight: 2 },
    { arbitrary: fc.string({ minLength: OPS_TEXT_MAX - 1, maxLength: OPS_TEXT_MAX }), weight: 1 },
);
const countArb = fc.oneof(fc.nat({ max: 10 }), fc.nat(), fc.constant(Number.MAX_SAFE_INTEGER));
const releaseArb = fc.option(fc.record({ tag: textArb, published_at: textArb }), { nil: null });

/** A well-formed version-1 snapshot (lists within bounds). */
const snapshotArb: fc.Arbitrary<OpsSnapshot> = fc.record({
    version: fc.constant(1 as const),
    generated_at_ms: countArb,
    git: fc.option(fc.record({ commit: textArb, branch: textArb, committed_at_ms: countArb, subject: textArb }), { nil: null }),
    containers: fc.array(fc.record({ name: textArb, service: textArb, image: textArb, state: textArb, status: textArb, created_at: textArb }), { maxLength: 6 }),
    disk: fc.option(fc.record({ mount: textArb, size_bytes: countArb, used_bytes: countArb, free_bytes: countArb, used_pct: fc.double({ min: 0, max: 100, noNaN: true }) }), { nil: null }),
    memory: fc.option(fc.record({ total_bytes: countArb, available_bytes: countArb }), { nil: null }),
    docker: fc.array(fc.record({ type: textArb, total: textArb, active: textArb, size: textArb, reclaimable: textArb }), { maxLength: 4 }),
    backup: fc.option(fc.record({ at_ms: countArb, file: textArb, bytes: countArb, ok: fc.boolean(), kept: countArb, retention: countArb }), { nil: null }),
    releases: fc.option(fc.record({ brain: releaseArb, app: releaseArb }), { nil: null }),
});

const SECRET = 'SECRET-7f3a';
const hostileKey = fc.oneof(
    fc.constantFrom('env', 'Env', 'MYSQL_ROOT_PASSWORD', 'token', 'labels', '__proto__', 'constructor', 'toString', 'Config', 'password'),
    fc.string({ minLength: 1, maxLength: 12 }),
);

/** Plants `SECRET` under keys the snapshot does not have, anywhere in the tree. */
function plant(v: unknown, keys: string[], at: number[]): unknown {
    if (Array.isArray(v)) return v.map((x, i) => plant(x, keys, at.map((n) => n + i + 1)));
    if (typeof v !== 'object' || v === null) return v;
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) o[k] = plant(x, keys, at.map((n) => n + 1));
    keys.forEach((k, i) => {
        if ((at[i] ?? 0) % 3 === 0 && !Object.prototype.hasOwnProperty.call(o, k)) {
            Object.defineProperty(o, k, { value: { value: SECRET, nested: [SECRET] }, enumerable: true, configurable: true, writable: true });
        }
    });
    return o;
}

const hostileArb = fc.oneof(
    { arbitrary: fc.tuple(snapshotArb, fc.array(hostileKey, { minLength: 1, maxLength: 4 }), fc.array(fc.nat(5), { minLength: 4, maxLength: 4 }))
        .map(([s, keys, at]) => plant(s, keys, at)), weight: 6 },
    { arbitrary: fc.jsonValue(), weight: 2 },
    { arbitrary: fc.anything(), weight: 1 },
    // Wrong types and over-long values in the right places.
    { arbitrary: fc.tuple(snapshotArb, fc.constantFrom('git', 'disk', 'memory', 'backup', 'releases', 'containers', 'docker'), fc.anything())
        .map(([s, k, x]) => ({ ...s, [k]: x })), weight: 2 },
    { arbitrary: snapshotArb.map((s) => ({ ...s, containers: Array.from({ length: OPS_LIST_MAX + 3 }, (_, i) => ({ name: `c${i}`, service: 's', image: 'i', state: 'running', status: 'Up', created_at: 't' })) })), weight: 1 },
    { arbitrary: snapshotArb.map((s) => ({ ...s, git: { commit: 'x'.repeat(OPS_TEXT_MAX + 1), branch: 'main', committed_at_ms: 1, subject: '' } })), weight: 1 },
);

const withoutKey = (k: string) => (s: Record<string, unknown>) => {
    const { [k]: _gone, ...rest } = s;
    return rest;
};

// ── P-SITEOPS-01..03 on the parser ──────────────────────────────────────────────────────────────

describe('P-SITEOPS-01 — only the snapshot keys come out', () => {
    it('every key path of the answer is a snapshot path; a planted value never comes out; bounded', () => {
        fc.assert(fc.property(hostileArb, (raw) => {
            const out = parseOpsSnapshot(raw);
            if (out === null) return;
            for (const p of keyPaths(out)) expect(ALLOWED.has(p), p).toBe(true);
            expect(JSON.stringify(out)).not.toContain(SECRET);
            expect(maxText(out)).toBeLessThanOrEqual(OPS_TEXT_MAX);
            expect(maxList(out)).toBeLessThanOrEqual(OPS_LIST_MAX);
            expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
        }), opts);
    });
});

describe('P-SITEOPS-02 — a well-formed snapshot passes whole', () => {
    it('parse(s) equals s', () => {
        fc.assert(fc.property(snapshotArb, (s) => {
            expect(parseOpsSnapshot(JSON.parse(JSON.stringify(s)))).toEqual(s);
        }), opts);
    });
});

describe('P-SITEOPS-03 — what the route answers for the file', () => {
    it('no file, not JSON, not a version-1 snapshot, too big', () => {
        fc.assert(fc.property(
            fc.oneof(
                fc.constant(null),
                fc.string(),
                fc.jsonValue().map((v) => JSON.stringify(v)),
                snapshotArb.map((s) => JSON.stringify(s)),
                snapshotArb.map((s) => JSON.stringify({ ...s, version: 2 })),
                snapshotArb.map((s) => JSON.stringify(withoutKey('generated_at_ms')(s as unknown as Record<string, unknown>))),
                snapshotArb.map((s) => JSON.stringify(s) + ' '.repeat(OPS_STATUS_MAX_BYTES)),
                // the edge: padded to exactly the limit (served) or one byte past it (refused)
                fc.tuple(snapshotArb, fc.constantFrom(0, 1)).map(([s, over]) => {
                    const json = JSON.stringify(s);
                    return json + ' '.repeat(OPS_STATUS_MAX_BYTES + over - Buffer.byteLength(json));
                }),
            ),
            (text) => {
                const a = answerFor(text);
                if (text === null) { expect(a).toEqual({ available: false, reason: 'missing' }); return; }
                let parsed: unknown;
                try { parsed = JSON.parse(text); } catch { parsed = undefined; }
                const snap = parsed === undefined ? null : parseOpsSnapshot(parsed);
                if (Buffer.byteLength(text) > OPS_STATUS_MAX_BYTES || snap === null) expect(a).toEqual({ available: false, reason: 'unreadable' });
                else expect(a).toEqual({ available: true, snapshot: snap });
            },
        ), opts);
    });
});

// ── the route, through the real server and a real file ─────────────────────────────────────────

describe('P-SITEOPS-01..03 — GET /api/v1/operator/ops/status', () => {
    let h: Harness;
    let dir: string;
    const tokens = new Map<Acc, string>();
    beforeAll(async () => {
        h = await makeHarness();
        dir = mkdtempSync(join(tmpdir(), 'ops-status-'));
        for (const a of [...OPS, 'X', 'P1'] as Acc[]) tokens.set(a, await h.signIn(a));
    });
    afterAll(async () => {
        delete process.env.OPS_STATUS_FILE;
        rmSync(dir, { recursive: true, force: true });
        await h.close();
    });

    it('answers the parsed file to every system user, 401 / 403 to everyone else', async () => {
        const file = join(dir, 'status.json');
        process.env.OPS_STATUS_FILE = file;
        await fc.assert(fc.asyncProperty(
            fc.option(hostileArb, { nil: undefined }),
            fc.constantFrom<Acc | 'none'>(...OPS, 'X', 'P1', 'none'),
            async (raw, who) => {
                if (raw === undefined) rmSync(file, { force: true });
                else writeFileSync(file, JSON.stringify(raw) ?? 'undefined');
                const res = await h.call(who === 'none' ? null : tokens.get(who)!, 'GET', '/api/v1/operator/ops/status');
                if (who === 'none') { expect(res.statusCode).toBe(401); return; }
                if (who === 'X' || who === 'P1') { expect(res.statusCode).toBe(403); return; }
                expect(res.statusCode).toBe(200);
                expect(res.body).not.toContain(SECRET);
                const onDisk = raw === undefined ? null : (JSON.stringify(raw) ?? 'undefined');
                expect(res.json()).toEqual(JSON.parse(JSON.stringify(answerFor(onDisk))));
            },
        ), { seed: FC_SEED, numRuns: Math.max(100, Math.floor(FC_RUNS / 5)) });
    });

    it('a folder where the file should be, or an unset path, reads as unreadable / missing', async () => {
        process.env.OPS_STATUS_FILE = dir;
        const res = await h.call(tokens.get('S1')!, 'GET', '/api/v1/operator/ops/status');
        expect(res.json()).toEqual({ available: false, reason: 'unreadable' });
        process.env.OPS_STATUS_FILE = join(dir, 'nope', 'status.json');
        expect((await h.call(tokens.get('U1')!, 'GET', '/api/v1/operator/ops/status')).json()).toEqual({ available: false, reason: 'missing' });
    });
});
