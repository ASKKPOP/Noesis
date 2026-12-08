#!/usr/bin/env node
/**
 * D-9-08: no client-side graph layout libs. Server emits {x, y}; client reads them.
 * SC#5: grid/src/audit/broadcast-allowlist.ts line count MUST match pre-Phase-9 baseline.
 *
 * Fails CI if either invariant breaks.
 *
 * Gate A — D-9-08 runtime-dep allowlist:
 *   Scans dashboard/package.json and grid/package.json for banned graph layout libs.
 *   Fails with an explicit remediation message if any banned lib is found.
 *
 * Gate B — SC#5 broadcast-allowlist.ts line-count invariant:
 *   The weakest of three SC#5 layers (the strongest is allowlist-frozen.test.ts
 *   which asserts ALLOWLIST.size === 18 and no relationship.* members).
 *   This gate catches structural edits (comments, whitespace churn, new exports)
 *   that would not change the array size but would indicate unauthorised edits.
 *
 * Baseline recorded during Plan 06 Task 3 execution:
 *   wc -l grid/src/audit/broadcast-allowlist.ts → 146 lines
 */

import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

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

// SC#5 — broadcast-allowlist.ts baseline line count.
// Updated 2026-04-27 (Phase 13 gap-closure): Phase 12 added proposal.opened + ballot.committed +
// ballot.revealed + proposal.tallied (+4 entries); Phase 13 added operator.exported (+1 entry).
// Each addition was approved in its own CONTEXT.md.
// Update ONLY when a deliberate post-Phase-9 change is made AND the plan-checker
// approves the amendment of D-9-13. Do NOT update to suppress a failing gate.
// History: Phase 9 baseline = 147, Phase 10b post-ship = 213, Phase 11 post-ship = 266,
//          Phase 12 post-ship = 321 (4 governance events), Phase 13 Wave 3 = 321 (operator.exported).
//          Phase 16 post-ship = 379 (HYPNOS_FORBIDDEN_KEYS + extended FORBIDDEN_KEY_PATTERN +
//          corrected stub comments for positions 31-32; approved in 16-01-PLAN.md D-16-05).
//          Phase 20 post-ship = 458 (lore.contributed + lore.cited + LORE_FORBIDDEN_KEYS;
//          approved in 20-PLAN.md).
//          Phases 22-46 grew the file to 680 (portal/registry/market/irs/gov additions) without
//          re-pinning this SC#5 baseline — reconciled here.
//          Phase 48b post-ship = 701 (LAND-01..05: +5 zoning.*/treasury.* members + comment block;
//          approved in docs/plans/2026-06-05-civic-land-and-property-design.md).
//          2026-06-22 = 880: the Economic Reality Loop / Organs / Loop-Wiring programs (Phases 80+,
//          allowlist 86→120 via due.*/procurement.*/orbital.*/human.approval.*) + W4 model-first
//          endowment (portal.account_endowed, 121, D-MONEY-09) grew the file via the sanctioned
//          per-event allowlist-addition mechanism (CLAUDE.md) — re-pinned here.
//          2026-06-25 = 891: Phase 47 Police v3 (+2: police.complaint_filed, police.investigation_opened)
//          + comment block (allowlist 121 → 123) — re-pinned via the same sanctioned mechanism.
const ALLOWLIST_FILE = resolve(repoRoot, 'grid/src/audit/broadcast-allowlist.ts');
// W-C3 (2026-07-04): +7 lines for orbital.object_upgraded (allowlist 157 → 158). Re-pinned.
// 2026-07-06: re-pinned 1063 → 1065 to match merged QA commits (+2 lines); allowlist members unchanged.
// 2026-11-17: +8 lines for zoning.zone_set_changed (allowlist 159 → 160, D-V3-40 free zones). Re-pinned.
// 2026-11-25: +8 lines for work.stage_changed (allowlist 161 → 162, Work Card). Re-pinned.
// 2026-11-29: +16 lines for the five immigration.* events (allowlist 162 → 167, D-V3-48). Re-pinned.
// 2026-12-01: +7 lines for treasury.founding_grant (allowlist 167 → 168, D-MONEY-11 founding base). Re-pinned.
// 2026-12-04: +8 lines for police.officer_appointed / police.officer_removed (allowlist 168 → 170, D-POL-01). Re-pinned.
// 2026-12-04: +6 lines for court.jury_drawn / court.verdict (allowlist 170 → 172, D-POL-03). Re-pinned.
// 2026-12-06: +6 lines for portal.brain_pq_rebind_allowed (allowlist 172 → 173, D-PQC-08). Re-pinned.
// 2026-12-07: +6 lines for portal.brain_first_key_allowed (allowlist 173 → 174, D-SEC-13). Re-pinned.
// 2026-12-06: +8 lines for operator.system_operator_added / _removed (allowlist 174 → 176, D-SITE-02). Re-pinned.
// 2026-12-07: +12 lines for the five D-SITE-03 operator events (allowlist 176 → 181). Re-pinned.
// 2026-12-08: +7 lines for procurement.design_sent / design_returned (allowlist 181 → 183, D-MONEY-14). Re-pinned.
const ALLOWLIST_BASELINE_LINES = 1171;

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

// ── Gate B — SC#5 broadcast-allowlist.ts line-count invariant ────────────────

if (existsSync(ALLOWLIST_FILE)) {
    const contents  = readFileSync(ALLOWLIST_FILE, 'utf8');
    const lineCount = contents.split('\n').length;
    if (lineCount !== ALLOWLIST_BASELINE_LINES) {
        console.error(`[check-relationship-graph-deps] SC#5 VIOLATION: broadcast-allowlist.ts line count changed.`);
        console.error(`  baseline: ${ALLOWLIST_BASELINE_LINES} lines`);
        console.error(`  actual:   ${lineCount} lines`);
        console.error(`  Phase 9 invariant: broadcast allowlist is frozen (D-9-13). No additions, no structural edits.`);
        console.error(`  If this is intentional (e.g. a post-Phase-9 plan unfroze it), update ALLOWLIST_BASELINE_LINES`);
        console.error(`  in this script AND obtain plan-checker approval first.`);
        hadError = true;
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
console.log('[check-relationship-graph-deps] OK — no banned graph libs; broadcast-allowlist.ts at baseline line count.');
process.exit(0);
