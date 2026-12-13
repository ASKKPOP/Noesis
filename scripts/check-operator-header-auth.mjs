#!/usr/bin/env node
/**
 * CI gate (SECURITY 2026-07-09 + Wave-F2 P-SECGATE-01):
 * No non-test TypeScript file anywhere under grid/src/api/ may reference
 * `x-operator-tier` or `x-operator-id` (case-insensitive; single, double, or backtick
 * quotes). Operator tier + identity are server-trusted — resolved from the
 * Portal-session DID against GRID_OPERATOR_DIDS (req.didContext.operatorTier /
 * operatorId), never from a client header.
 *
 * Scans all non-test .ts files under grid/src/api/ after stripping // and /* ... *\/
 * comments (preserving line numbers) so aliasing, destructuring, indirect lookups,
 * backtick literals, uppercase variants, and new subdirectories cannot bypass the gate.
 *
 * Run: node scripts/check-operator-header-auth.mjs
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { stripCommentsPreservingLines } from './check-did-policy-coverage.mjs';

const API_ROOT = 'grid/src/api';
const EXCLUDE_DIRS = new Set(['__tests__', 'node_modules', 'dist', 'build', '.next']);

// Matches any single-, double-, or backtick-quoted reference to x-operator-tier / x-operator-id
// (case-insensitive), as well as template prefixes like `x-operator-${...}`.
const FORBIDDEN_QUOTED_RE = /['"`]\s*x-operator-(?:tier|id)\s*['"`]|`\s*x-operator-(?:tier|id|\$\{)/gi;

function walkNonTestTs(dir) {
    const out = [];
    let entries;
    try {
        entries = readdirSync(dir);
    } catch {
        return out;
    }
    for (const name of entries) {
        if (EXCLUDE_DIRS.has(name)) continue;
        const p = join(dir, name);
        if (statSync(p).isDirectory()) {
            out.push(...walkNonTestTs(p));
        } else if (
            name.endsWith('.ts') &&
            !name.endsWith('.d.ts') &&
            !name.endsWith('.test.ts') &&
            !name.endsWith('.spec.ts')
        ) {
            out.push(p);
        }
    }
    return out;
}

export function scanOperatorHeaderAuth(src, file) {
    const clean = stripCommentsPreservingLines(src);
    const rawLines = src.split(/\r?\n/);
    const cleanLines = clean.split(/\r?\n/);
    const hits = [];
    for (let i = 0; i < cleanLines.length; i++) {
        FORBIDDEN_QUOTED_RE.lastIndex = 0;
        if (FORBIDDEN_QUOTED_RE.test(cleanLines[i])) {
            hits.push(`${file}:${i + 1}: ${(rawLines[i] ?? cleanLines[i]).trim()}`);
        }
    }
    return hits;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
    const files = walkNonTestTs(API_ROOT);
    const offenders = [];
    for (const file of files) {
        const src = readFileSync(file, 'utf8');
        offenders.push(...scanOperatorHeaderAuth(src, file));
    }

    if (offenders.length > 0) {
        console.error('❌ grid/src/api routes must NOT reference x-operator-tier/-id headers:');
        for (const o of offenders) console.error('   ' + o);
        console.error('\nUse the server-trusted operator context (req.didContext.operatorTier / operatorId).');
        process.exit(1);
    }
    console.log(`✅ check-operator-header-auth: no header-trust auth across ${files.length} grid/src/api files`);
}
