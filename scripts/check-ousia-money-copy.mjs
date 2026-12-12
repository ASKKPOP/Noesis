#!/usr/bin/env node
/**
 * scripts/check-ousia-money-copy.mjs
 *
 * D-MONEY-01 (2026-06-22; Potato Method audit Correction Log):
 *   Money in Noēsis is compute-labor + real ETH (counted in wei inside the Grid).
 *   Ousia is retired as money ("being / substance" of a Nous in the glossary, never a
 *   currency, balance unit, or price label in Portal UI).
 *
 * Scans Portal UI pages and components (dashboard/src/app/portal, dashboard/src/components/portal)
 * and fails if any product file renders Ousia as a currency/balance label (e.g. `>ousia<`,
 * `Ousia: ...`, `ousia balance`, or `priceOusia`).
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORTAL_DIRS = ['dashboard/src/app/portal', 'dashboard/src/components/portal'];
const EXT = /\.(ts|tsx)$/;
const TEST_FILE = /(\.test\.|\.spec\.|__tests__\/)/;

const FORBIDDEN = [
    { re: />\s*ousia\s*</i, reason: 'Ousia rendered as a balance/unit label' },
    { re: /\bOusia\s*:/, reason: 'Ousia rendered as a labelled balance/amount' },
    { re: /\bousia[_\s]+balance\b/i, reason: 'Ousia described as a money balance' },
    { re: /\bpriceOusia\b/, reason: 'Ousia price identifier in Portal UI' },
];

function walk(dir, out = []) {
    for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) walk(full, out);
        else out.push(full);
    }
    return out;
}

const violations = [];
let scanned = 0;

for (const sub of PORTAL_DIRS) {
    for (const full of walk(join(ROOT, sub))) {
        const rel = relative(ROOT, full);
        if (!EXT.test(rel) || TEST_FILE.test(rel)) continue;
        scanned++;
        const lines = readFileSync(full, 'utf8').split('\n');
        lines.forEach((line, idx) => {
            const trimmed = line.trim();
            if (trimmed.startsWith('//') || trimmed.startsWith('*')) return;
            for (const rule of FORBIDDEN) {
                if (rule.re.test(line)) {
                    violations.push(`${rel}:${idx + 1}: ${rule.reason} -> ${trimmed}`);
                }
            }
        });
    }
}

if (violations.length > 0) {
    console.error('[check-ousia-money-copy] D-MONEY-01 VIOLATION — Ousia money copy in Portal UI:');
    for (const v of violations) console.error(`  ${v}`);
    console.error('  Under D-MONEY-01, Portal balances are denominated in ETH / wei (never Ousia).');
    process.exit(1);
}

console.log(`[check-ousia-money-copy] OK — ${scanned} Portal UI file(s) free of Ousia money copy.`);
