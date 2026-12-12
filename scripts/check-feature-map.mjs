#!/usr/bin/env node
/**
 * scripts/check-feature-map.mjs
 *
 * Deterministic route-inventory gate for @noesis/dashboard
 * (potato-method-audit-2026-11.md Recommended Order #5):
 *   Every `dashboard/src/app/.../page.tsx` route on disk MUST be declared in
 *   `dashboard/feature-map.yaml`, and every entry in `dashboard/feature-map.yaml`
 *   MUST point to an existing `page.tsx` with a matching App Router `route`,
 *   valid `surface`, valid `auth`, and non-empty `summary`.
 *
 * Pure Node stdlib (zero third-party npm packages) so it runs in `rig-invariants.yml`
 * prior to `npm ci`.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(import.meta.url), '..', '..');
const DASHBOARD_DIR = join(ROOT, 'dashboard');
const APP_DIR = join(DASHBOARD_DIR, 'src', 'app');
const FEATURE_MAP_PATH = join(DASHBOARD_DIR, 'feature-map.yaml');

const VALID_SURFACES = new Set(['public', 'portal', 'grid', 'worldmap', 'system']);
const VALID_AUTH = new Set(['public', 'human_session', 'operator_tier', 'system_role', 'redirect']);

function discoverPages(dir, acc = []) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === '.next') continue;
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
            discoverPages(full, acc);
        } else if (entry.isFile() && entry.name === 'page.tsx') {
            const relFromDashboard = relative(DASHBOARD_DIR, full).split(sep).join(posix.sep);
            const segs = relative(APP_DIR, full)
                .split(sep)
                .slice(0, -1)
                .filter((s) => !(s.startsWith('(') && s.endsWith(')')));
            const expectedRoute = segs.length === 0 ? '/' : `/${segs.join('/')}`;
            acc.push({ file: relFromDashboard, expectedRoute });
        }
    }
    return acc.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
}

function parseFeatureMapYaml(text) {
    const lines = text.split('\n');
    const entries = [];
    let current = null;
    let inRoutes = false;

    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        const trimmed = raw.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        if (trimmed === 'routes:') {
            inRoutes = true;
            continue;
        }
        if (!inRoutes) {
            throw new Error(`dashboard/feature-map.yaml:${i + 1}: unexpected line before 'routes:': ${raw}`);
        }
        const itemStart = raw.match(/^\s*-\s+([a-z_]+):\s*(.*)$/);
        if (itemStart) {
            if (current) entries.push(current);
            current = { _line: i + 1, [itemStart[1]]: itemStart[2].trim() };
            continue;
        }
        const kv = raw.match(/^\s+([a-z_]+):\s*(.*)$/);
        if (kv && current) {
            current[kv[1]] = kv[2].trim();
            continue;
        }
        throw new Error(`dashboard/feature-map.yaml:${i + 1}: unparseable YAML line: ${raw}`);
    }
    if (current) entries.push(current);
    return entries;
}

if (!existsSync(FEATURE_MAP_PATH)) {
    console.error('[check-feature-map] FAIL — missing dashboard/feature-map.yaml');
    process.exit(1);
}

const errors = [];
const discovered = discoverPages(APP_DIR);
const discoveredByFile = new Map(discovered.map((d) => [d.file, d.expectedRoute]));

let entries = [];
try {
    entries = parseFeatureMapYaml(readFileSync(FEATURE_MAP_PATH, 'utf8'));
} catch (err) {
    console.error(`[check-feature-map] FAIL — ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
}

const seenFiles = new Set();
const seenRoutes = new Set();
let prevFile = '';

for (const entry of entries) {
    const loc = `dashboard/feature-map.yaml:${entry._line}`;
    const { file, route, surface, auth, summary } = entry;
    if (!file || !route || !surface || !auth || !summary) {
        errors.push(`${loc}: entry must define file, route, surface, auth, and summary`);
        continue;
    }
    if (seenFiles.has(file)) {
        errors.push(`${loc}: duplicate file '${file}'`);
    }
    seenFiles.add(file);

    if (prevFile && file < prevFile) {
        errors.push(`${loc}: entries must be sorted lexicographically by file ('${file}' after '${prevFile}')`);
    }
    prevFile = file;

    if (seenRoutes.has(route)) {
        errors.push(`${loc}: duplicate route '${route}'`);
    }
    seenRoutes.add(route);

    if (!VALID_SURFACES.has(surface)) {
        errors.push(`${loc}: invalid surface '${surface}' (expected one of ${[...VALID_SURFACES].join(', ')})`);
    }
    if (!VALID_AUTH.has(auth)) {
        errors.push(`${loc}: invalid auth '${auth}' (expected one of ${[...VALID_AUTH].join(', ')})`);
    }
    if (summary.length < 10) {
        errors.push(`${loc}: summary too short for '${file}'`);
    }

    const expectedRoute = discoveredByFile.get(file);
    if (!expectedRoute) {
        errors.push(`${loc}: '${file}' does not exist on disk — remove stale route entry`);
    } else if (route !== expectedRoute) {
        errors.push(`${loc}: route '${route}' does not match App Router path '${expectedRoute}' for '${file}'`);
    }
}

for (const { file, expectedRoute } of discovered) {
    if (!seenFiles.has(file)) {
        errors.push(`dashboard/${file} (${expectedRoute}): missing from dashboard/feature-map.yaml`);
    }
}

if (errors.length > 0) {
    console.error('[check-feature-map] FAIL — dashboard/feature-map.yaml drift detected:');
    for (const e of errors) {
        console.error(`  - ${e}`);
    }
    process.exit(1);
}

console.log(
    `[check-feature-map] OK — all ${discovered.length} dashboard page.tsx route(s) match dashboard/feature-map.yaml.`,
);
