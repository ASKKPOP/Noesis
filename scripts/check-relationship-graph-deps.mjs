#!/usr/bin/env node
/**
 * D-9-08: no client-side graph layout libs. Server emits {x, y}; client reads them.
 * SC#5: grid/src/audit/broadcast-allowlist.ts member set, runtime export surface, and
 *       FORBIDDEN_KEY_PATTERN MUST match scripts/broadcast-allowlist-snapshot.json.
 *
 * Replaced the brittle line-count stand-in (ALLOWLIST_BASELINE_LINES) on 2026-12-12
 * (Potato Method audit Recommended Order #4): editing comments or formatting in
 * broadcast-allowlist.ts no longer trips CI, while adding, removing, or reordering any
 * allowlisted event, changing the exported surface, or altering FORBIDDEN_KEY_PATTERN
 * fails with an exact diff.
 *
 * Run:     node scripts/check-relationship-graph-deps.mjs
 * Re-pin:  node scripts/check-relationship-graph-deps.mjs --update  (after sanctioned phase addition)
 */

import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot  = resolve(__dirname, '..');

const BANNED = [
    'd3-force', 'd3-hierarchy', 'd3-force-3d',
    'cytoscape', 'cytoscape-cola',
    'graphology', 'graphology-layout',
    'ngraph.forcelayout', 'sigma',
    'vis-network', 'react-force-graph',
    'react-force-graph-2d', 'react-force-graph-3d',
];

const TARGETS = [
    resolve(repoRoot, 'dashboard/package.json'),
    resolve(repoRoot, 'grid/package.json'),
];

const ALLOWLIST_FILE = resolve(repoRoot, 'grid/src/audit/broadcast-allowlist.ts');
const SNAPSHOT_FILE  = resolve(repoRoot, 'scripts/broadcast-allowlist-snapshot.json');
const updateSnapshot = process.argv.includes('--update');

let hadError = false;

// ── Gate A — banned runtime deps ─────────────────────────────────────────────

for (const target of TARGETS) {
    if (!existsSync(target)) continue;
    let pkg;
    try {
        pkg = JSON.parse(readFileSync(target, 'utf8'));
    } catch (err) {
        console.error(`[check-relationship-graph-deps] ERROR: could not parse ${target}: ${err.message}`);
        hadError = true;
        continue;
    }
    const allDeps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    for (const banned of BANNED) {
        if (allDeps[banned] !== undefined) {
            console.error(`[check-relationship-graph-deps] D-9-08 VIOLATION: "${banned}" found in ${target}`);
            console.error(`  Phase 9 forbids client-side graph layout libs. Layout runs server-side.`);
            console.error(`  If you need this lib, amend D-9-08 via /gsd-discuss-phase first.`);
            hadError = true;
        }
    }
}

// ── Gate B — SC#5 broadcast-allowlist.ts member-set & pattern snapshot ───────

function extractAllowlistFromSource(src) {
    const startIdx = src.indexOf('export const ALLOWLIST_MEMBERS');
    if (startIdx === -1) throw new Error('ALLOWLIST_MEMBERS export not found');
    const openBracket = src.indexOf('[', startIdx);
    const closeBracket = src.indexOf('\n];', openBracket);
    if (openBracket === -1 || closeBracket === -1) throw new Error('ALLOWLIST_MEMBERS array bounds not found');
    const arrayBody = src
        .slice(openBracket + 1, closeBracket)
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
    const members = [...arrayBody.matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]);

    const exports = [...src.matchAll(/^export\s+(?:const|function)\s+([A-Za-z0-9_]+)/gm)]
        .map((m) => m[1])
        .sort();

    const patLine = src.split('\n').find((l) => l.startsWith('export const FORBIDDEN_KEY_PATTERN = /'));
    const patMatch = patLine?.match(/^export const FORBIDDEN_KEY_PATTERN = \/(.+)\/([a-z]*);$/);
    if (!patMatch) throw new Error('FORBIDDEN_KEY_PATTERN declaration not found');

    return {
        members,
        exports,
        forbiddenKeyPattern: { source: patMatch[1], flags: patMatch[2] },
    };
}

async function loadCurrentAllowlist() {
    try {
        const mod = await import(pathToFileURL(ALLOWLIST_FILE).href);
        return {
            members: [...mod.ALLOWLIST_MEMBERS],
            exports: Object.keys(mod).sort(),
            forbiddenKeyPattern: {
                source: mod.FORBIDDEN_KEY_PATTERN.source,
                flags: mod.FORBIDDEN_KEY_PATTERN.flags,
            },
        };
    } catch {
        return extractAllowlistFromSource(readFileSync(ALLOWLIST_FILE, 'utf8'));
    }
}

if (existsSync(ALLOWLIST_FILE)) {
    const actual = await loadCurrentAllowlist();
    if (updateSnapshot) {
        writeFileSync(SNAPSHOT_FILE, JSON.stringify(actual, null, 4) + '\n');
        console.log(`[check-relationship-graph-deps] Updated ${SNAPSHOT_FILE} (${actual.members.length} members).`);
    } else if (!existsSync(SNAPSHOT_FILE)) {
        console.error(`[check-relationship-graph-deps] SC#5 ERROR: snapshot missing at ${SNAPSHOT_FILE}`);
        hadError = true;
    } else {
        const expected = JSON.parse(readFileSync(SNAPSHOT_FILE, 'utf8'));
        const expSet = new Set(expected.members);
        const actSet = new Set(actual.members);
        const added = actual.members.filter((m) => !expSet.has(m));
        const removed = expected.members.filter((m) => !actSet.has(m));
        const orderChanged =
            added.length === 0 &&
            removed.length === 0 &&
            JSON.stringify(actual.members) !== JSON.stringify(expected.members);
        const exportsChanged = JSON.stringify(actual.exports) !== JSON.stringify(expected.exports);
        const patternChanged =
            actual.forbiddenKeyPattern.source !== expected.forbiddenKeyPattern.source ||
            actual.forbiddenKeyPattern.flags !== expected.forbiddenKeyPattern.flags;

        if (added.length > 0 || removed.length > 0 || orderChanged || exportsChanged || patternChanged) {
            console.error('[check-relationship-graph-deps] SC#5 VIOLATION: broadcast-allowlist.ts drifted from snapshot.');
            if (added.length > 0) console.error(`  added members (${added.length}): ${added.join(', ')}`);
            if (removed.length > 0) console.error(`  removed members (${removed.length}): ${removed.join(', ')}`);
            if (orderChanged) console.error('  member order changed without membership delta.');
            if (exportsChanged) {
                console.error(`  expected exports: ${expected.exports.join(', ')}`);
                console.error(`  actual exports:   ${actual.exports.join(', ')}`);
            }
            if (patternChanged) console.error('  FORBIDDEN_KEY_PATTERN changed.');
            console.error('  If a sanctioned phase amended the allowlist, re-pin with:');
            console.error('    node scripts/check-relationship-graph-deps.mjs --update');
            hadError = true;
        }
    }
} else {
    console.warn(`[check-relationship-graph-deps] SC#5 WARNING: ${ALLOWLIST_FILE} not found; SC#5 gate skipped.`);
}

// ── Gate C — D-9-08 source-level scan: culture/ component directory ───────────

const CULTURE_DIR = resolve(repoRoot, 'dashboard/src/components/culture');

function collectTsxFiles(dir) {
    const results = [];
    for (const entry of readdirSync(dir)) {
        const full = resolve(dir, entry);
        if (statSync(full).isDirectory()) {
            results.push(...collectTsxFiles(full));
        } else if (entry.endsWith('.tsx')) {
            results.push(full);
        }
    }
    return results;
}

if (!existsSync(CULTURE_DIR)) {
    console.warn('[check-relationship-graph-deps] Gate C: culture/ directory not found, skipping');
} else {
    const tsxFiles = collectTsxFiles(CULTURE_DIR);
    let gateCFailed = false;
    for (const filepath of tsxFiles) {
        const contents = readFileSync(filepath, 'utf8');
        for (const banned of BANNED) {
            if (contents.includes(banned)) {
                console.error(`[check-relationship-graph-deps] Gate C FAIL: banned graph lib import "${banned}" in ${filepath}`);
                gateCFailed = true;
                hadError = true;
            }
        }
    }
    if (!gateCFailed) {
        console.log('[check-relationship-graph-deps] Gate C PASS: no banned graph libs in dashboard/src/components/culture/');
    }
}

// ── Result ────────────────────────────────────────────────────────────────────

if (hadError) {
    process.exit(1);
}
console.log('[check-relationship-graph-deps] OK — no banned graph libs; broadcast-allowlist.ts matches member-set snapshot.');
process.exit(0);
