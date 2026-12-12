#!/usr/bin/env node
/**
 * scripts/check-zone-kind-only.mjs
 *
 * Deterministic CI gate for D-V3-40 ("Zones freed", CLAUDE.md & potato-method-audit-2026-11.md):
 *   The zone set belongs to each Grid's Polis; the six zones
 *   (business, manufacture, shopping, residential, infrastructure, government_quarter)
 *   are only the TEMPLATE a Grid starts from. Product code MUST key on a zone's
 *   `kind` ('home' | 'business' | 'civic'), never on template zone-name string literals
 *   outside the frozen template / Genesis-seed / fallback boundary.
 *
 * Checks every non-test product file under grid/src, dashboard/src, protocol/src, and brain/src:
 *   1. Quoted template-only zone-id literals ('government_quarter', 'infrastructure',
 *      'residential', 'shopping', 'manufacture') are forbidden outside ALLOWED_TEMPLATE_FILES.
 *   2. Direct zone-id comparisons against 'business' (e.g. `.zone === 'business'`,
 *      `zone_id == "business"`, `zoneId !== 'business'`) are also forbidden outside
 *      ALLOWED_TEMPLATE_FILES (whereas `zone.kind === 'business'` is the canonical D-V3-40 check).
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, posix, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(import.meta.url), '..', '..');

const SCAN_ROOTS = ['grid/src', 'dashboard/src', 'protocol/src', 'brain/src'];

// Frozen template, Genesis founding seed, fallback display tables, and brain-rs parity-pinned table.
// Adding a new file here is a D-V3-40 violation: new code must read `zone_kind` / `zone.kind`.
const ALLOWED_TEMPLATE_FILES = new Set([
    'grid/src/zoning/zone-types.ts',
    'grid/src/civic/founding-law.ts',
    'grid/src/api/routes/civic-map.ts',
    'grid/src/api/routes/civic-map-zone.ts',
    'dashboard/src/components/worldmap/zone-view.ts',
    'dashboard/src/components/worldmap/nous-places.ts',
    'dashboard/src/components/worldmap/OrbitalGenesisMap.tsx',
    'dashboard/src/components/worldmap/orbital-station-scene.ts',
    'brain/src/noesis_brain/prompts/system.py',
    'brain/src/noesis_brain/property_logic.py', // locked to brain/parity/fixtures/property_logic.json
]);

const CODE_EXT_RE = /\.(?:ts|tsx|js|mjs|cjs|py)$/;
const TEST_FILE_RE = /(?:\.(?:test|spec)\.(?:ts|tsx|js|mjs|cjs)$|\/__tests__\/|\/test_[^/]+\.py$)/;

// 1. Quoted string literals for the 5 unambiguous template zone names
//    ('manufacture' as an activity/function_type in zone-types/orbital-station-scene is inside ALLOWED_TEMPLATE_FILES).
const TEMPLATE_ZONE_LITERAL_RE = /['"](?:government_quarter|infrastructure|residential|shopping|manufacture)['"]/;

// 2. Comparing a zone identifier (`zone`, `zone_id`, `zoneId`) to `'business'` by name instead of `kind`.
const BUSINESS_ZONE_NAME_CMP_RE = /\bzone(?:_id|Id)?\b\s*(?:===?|!==?|in\b)\s*['"]business['"]/;

function walk(dir, acc = []) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.next' || entry.name === '__pycache__') {
            continue;
        }
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
            walk(full, acc);
        } else if (entry.isFile() && CODE_EXT_RE.test(entry.name)) {
            const rel = relative(ROOT, full).split(sep).join(posix.sep);
            if (!TEST_FILE_RE.test(rel)) {
                acc.push({ full, rel });
            }
        }
    }
    return acc;
}

function stripLineComment(line, isPython) {
    if (isPython) {
        const trimmed = line.trimStart();
        if (trimmed.startsWith('#')) return '';
        return line;
    }
    const trimmed = line.trimStart();
    if (trimmed.startsWith('//') || trimmed.startsWith('*')) return '';
    return line;
}

const violations = [];
let scanned = 0;

for (const rootRel of SCAN_ROOTS) {
    const files = walk(join(ROOT, rootRel));
    for (const { full, rel } of files) {
        scanned++;
        if (ALLOWED_TEMPLATE_FILES.has(rel)) continue;
        const isPython = rel.endsWith('.py');
        const lines = readFileSync(full, 'utf8').split('\n');
        let inPyDocstring = false;
        for (let i = 0; i < lines.length; i++) {
            const raw = lines[i];
            if (isPython) {
                const tripleMatches = raw.match(/"""|'''/g);
                if (tripleMatches && tripleMatches.length % 2 === 1) {
                    inPyDocstring = !inPyDocstring;
                    continue;
                }
                if (inPyDocstring) continue;
            }
            const code = stripLineComment(raw, isPython);
            if (!code) continue;
            const m1 = code.match(TEMPLATE_ZONE_LITERAL_RE);
            if (m1) {
                violations.push(`${rel}:${i + 1}: hardcoded template zone literal ${m1[0]} (key on zone.kind / zone_kind per D-V3-40)`);
                continue;
            }
            const m2 = code.match(BUSINESS_ZONE_NAME_CMP_RE);
            if (m2) {
                violations.push(`${rel}:${i + 1}: zone-name comparison ${m2[0]} (compare zone.kind === 'business' per D-V3-40)`);
            }
        }
    }
}

// Also verify every file in ALLOWED_TEMPLATE_FILES still exists (no stale allowlist entries).
for (const allowedRel of ALLOWED_TEMPLATE_FILES) {
    try {
        readFileSync(join(ROOT, allowedRel), 'utf8');
    } catch {
        violations.push(`${allowedRel}: listed in ALLOWED_TEMPLATE_FILES but file no longer exists — remove stale allowlist entry`);
    }
}

if (violations.length > 0) {
    console.error('[check-zone-kind-only] FAIL — D-V3-40 zone-kind violations detected:');
    for (const v of violations) {
        console.error(`  - ${v}`);
    }
    process.exit(1);
}

console.log(
    `[check-zone-kind-only] OK — ${scanned} product file(s) honour D-V3-40 (${ALLOWED_TEMPLATE_FILES.size} frozen template/seed boundary files).`,
);
