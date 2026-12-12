#!/usr/bin/env node
/**
 * scripts/check-polis-naming.mjs
 *
 * D-V3-31 (Polis naming convention; Potato Method audit Correction Log):
 *   Each Grid's government MUST be named `<GridName> Polis` (e.g. Genesis Polis,
 *   Commerce Polis, Research Polis) and MUST NOT be replaced by "Government",
 *   "Council", or "Senate" in code or system wiki pages.
 *
 * Lines that explicitly document the ban itself (e.g. "never Genesis Government")
 * are permitted when accompanied by a negation marker on the same line.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCAN_DIRS = ['grid/src', 'dashboard/src', 'protocol/src', 'brain/src', 'brain-rs', 'wiki'];
const EXT = /\.(ts|tsx|py|rs|md)$/;
const SKIP_DIRS = new Set(['node_modules', '.next', '.venv', '__pycache__', 'target', 'dist']);

const BAD_POLIS_RE = /\b(?:Genesis|Commerce|Research)\s+(?:Government|Council|Senate)\b/;
const NEGATION_RE = /\b(?:not|never|forbid\w*|ban\w*|replace\w*|instead of|must not)\b/i;

function walk(dir, out = []) {
    if (!existsSync(dir)) return out;
    for (const entry of readdirSync(dir)) {
        if (SKIP_DIRS.has(entry)) continue;
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) walk(full, out);
        else out.push(full);
    }
    return out;
}

const violations = [];
let scanned = 0;

for (const sub of SCAN_DIRS) {
    for (const full of walk(join(ROOT, sub))) {
        const rel = relative(ROOT, full);
        if (!EXT.test(rel)) continue;
        scanned++;
        const lines = readFileSync(full, 'utf8').split('\n');
        lines.forEach((line, idx) => {
            if (BAD_POLIS_RE.test(line) && !NEGATION_RE.test(line)) {
                violations.push(`${rel}:${idx + 1}: ${line.trim()}`);
            }
        });
    }
}

if (violations.length > 0) {
    console.error('[check-polis-naming] D-V3-31 VIOLATION — per-Grid government must be "<GridName> Polis":');
    for (const v of violations) console.error(`  ${v}`);
    process.exit(1);
}

console.log(`[check-polis-naming] OK — ${scanned} source and wiki file(s) honour D-V3-31 (<GridName> Polis).`);
