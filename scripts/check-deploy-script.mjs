#!/usr/bin/env node
/**
 * scripts/check-deploy-script.mjs
 *
 * Potato Method Correction Log (2026-12-12):
 *   Verifies that deploy.sh parses cleanly (`bash -n deploy.sh`) and carries three
 *   deterministic production safety guards in code rather than prose-only memory:
 *     1. Refuses `nous-*` containers unless `NOESIS_ALLOW_NOUS_DEPLOY=1` AND remote `.env`
 *        has a non-empty `BRAIN_HTTP_SECRET`.
 *     2. Force-recreates `nginx` WITH `--no-deps` after upstream container deploys so
 *        noesis-nginx never caches stale container IPs and never recreates `grid` by dependency.
 *     3. Rejects retired `steward` service arguments.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEPLOY_SH = join(ROOT, 'deploy.sh');

// 1. Shell syntax check (dry-run parse only — never executes SSH or deploy).
execFileSync('bash', ['-n', DEPLOY_SH], { stdio: 'inherit' });

const src = readFileSync(DEPLOY_SH, 'utf8');
const errors = [];

if (!/nous-\*\)/.test(src) || !/BRAIN_HTTP_SECRET/.test(src)) {
    errors.push('deploy.sh must guard `nous-*` services behind BRAIN_HTTP_SECRET.');
}
if (!/up\s+-d\s+--no-deps\s+--force-recreate\s+nginx/.test(src)) {
    errors.push('deploy.sh must run `up -d --no-deps --force-recreate nginx` after upstream deploys.');
}
if (!/steward\)/.test(src)) {
    errors.push('deploy.sh must explicitly refuse the retired `steward` service.');
}

if (errors.length > 0) {
    console.error('[check-deploy-script] FAILED:');
    for (const e of errors) console.error(`  ${e}`);
    process.exit(1);
}

console.log('[check-deploy-script] OK — deploy.sh syntax valid and carries nous-*, steward, and nginx --no-deps guards.');
