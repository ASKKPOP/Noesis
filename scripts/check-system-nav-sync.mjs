#!/usr/bin/env node
/**
 * scripts/check-system-nav-sync.mjs
 *
 * System-nav sync CI gate (D-SITE-01: one administration site, one menu). P-SYSNAV-04.
 *
 * system.<domain> is served by two apps, the dashboard (/system/…) and the steward (/console/…).
 * Both draw the same left menu from src/lib/system-nav.ts, and both run the same property test
 * (P-SYSNAV-01..03). The two packages cannot import from each other, so each keeps a copy:
 *
 *   dashboard/src/lib/system-nav.ts                ↔ steward/src/lib/system-nav.ts
 *   dashboard/src/lib/system-nav.property.test.ts  ↔ steward/src/lib/system-nav.property.test.ts
 *
 * This gate fails unless each pair is byte-identical. The fix for drift is always: edit the
 * dashboard file, then copy it over the steward one.
 *
 * Exit codes:
 *   0 — every pair is identical.
 *   1 — a pair differs, or a file is missing.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const PAIRS = ['system-nav.ts', 'system-nav.property.test.ts'].map((name) => [
    join('dashboard', 'src', 'lib', name),
    join('steward', 'src', 'lib', name),
]);

function load(rel) {
    try {
        return readFileSync(join(ROOT, rel));
    } catch (err) {
        console.error(`[check-system-nav-sync] FAIL — cannot read ${rel} (${err.code ?? err.message})`);
        process.exit(1);
    }
}

for (const [dash, stew] of PAIRS) {
    const a = load(dash);
    const b = load(stew);
    if (a.equals(b)) continue;
    const al = a.toString('utf8').split('\n');
    const bl = b.toString('utf8').split('\n');
    let i = 0;
    while (i < Math.max(al.length, bl.length) && al[i] === bl[i]) i++;
    const show = (s) => (s === undefined ? '<end of file>' : s.length > 120 ? `${s.slice(0, 117)}...` : s);
    console.error('[check-system-nav-sync] DRIFT — the system menu copies differ.');
    console.error(`  ${dash}:${i + 1}`);
    console.error(`    ${show(al[i])}`);
    console.error(`  ${stew}:${i + 1}`);
    console.error(`    ${show(bl[i])}`);
    console.error('');
    console.error(`To fix: edit ${dash}, then copy it over ${stew} (cp, byte for byte).`);
    process.exit(1);
}

console.log(`[check-system-nav-sync] OK — ${PAIRS.length} files identical in dashboard/ and steward/.`);
process.exit(0);
