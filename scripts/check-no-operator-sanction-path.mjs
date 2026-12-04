#!/usr/bin/env node
/**
 * D-V3-18 (Phase 47 Police v3) — NO operator-direct path to execute a Police sanction.
 *
 * Makes the constitutional invariant EXECUTABLE. Punitive power runs ONLY through the
 * court: Police file charges → GOVERNMENT convicts → Police execute against a *convicted*
 * charge → the sanctioned party may appeal to the Government. There must be no route by
 * which the operator (Henry), even at H5, imposes a sanction directly.
 *
 * Fails CI if:
 *   1. the sanction-execution route is missing or not `civic_did_required` at the hook (a
 *      Civic-DID bearer, not frozen); the officer check is in the handler (rule 5);
 *   2. the conviction gate is missing or not `government_only`;
 *   3. any route that imposes/executes a sanction is gated by an operator-ish tier;
 *   4. (D-POL-01, 2026-12-04) appointing or removing a Police officer is not `government_only`
 *      — only the Polis, by law, gives or takes police power;
 *   5. (D-POL-01) a Police act — opening an investigation, filing a charge, executing a
 *      sanction — has a handler that does not call `requireOfficer` (an ACTIVE officer only).
 *      D-SEC-07 community policing (any citizen) is overturned by D-POL-01.
 *
 * This gate reads grid/src/api/policy.ts (the single source of route→tier truth) and the
 * police handlers in grid/src/api/routes/police.ts and market.ts.
 */
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');
const policyPath = resolve(repoRoot, 'grid/src/api/policy.ts');

const text = readFileSync(policyPath, 'utf8');
const entries = [...text.matchAll(/'((?:GET|POST|PUT|PATCH|DELETE)\s+[^']+)':\s*'([a-z_]+)'/g)]
    .map((m) => ({ route: m[1], tier: m[2] }));

const failures = [];
const find = (substr) => entries.filter((e) => e.route.includes(substr));

// 1. The sanction-execution route exists and is a CIVIC tier, never operator.
//    The hook tier is 'civic_did_required' (a Civic-DID bearer, not frozen); the handler
//    then requires an ACTIVE Police officer (rule 5, D-POL-01). The executed sanction is
//    bound to charge.recommended_sanction (body ignored, D-SEC-07), and conviction (rule 2)
//    remains the government_only gate to punitive power.
const EXEC_TIER = 'civic_did_required';
const exec = find('execute-sanction');
if (exec.length === 0) {
    failures.push('POL-04: no execute-sanction route found in policy.ts.');
}
for (const e of exec) {
    if (e.tier !== EXEC_TIER) {
        failures.push(`execute-sanction must be '${EXEC_TIER}' at the hook (D-POL-01), found '${e.tier}' for ${e.route}.`);
    }
}

// 2. The conviction gate is government_only — the only path to punitive power.
const convict = find('/convict');
if (convict.length === 0) {
    failures.push('The conviction gate is missing (no /convict route) — punitive power has no court.');
}
for (const e of convict) {
    if (e.tier !== 'government_only') {
        failures.push(`convict must be 'government_only', found '${e.tier}' for ${e.route}.`);
    }
}

// 3. No route that imposes/executes a sanction may be gated by an operator-ish tier.
const OPERATOR_TIERS = ['operator_only', 'operator', 'h5', 'steward_only', 'sovereign'];
for (const e of entries) {
    if (/sanction|execute-sanction/i.test(e.route) && OPERATOR_TIERS.includes(e.tier)) {
        failures.push(`D-V3-18 VIOLATION: ${e.route} imposes a sanction under operator tier '${e.tier}'.`);
    }
}

// 4. D-POL-01: only the Polis (a Government session, by law) appoints or removes officers.
const officerWrites = entries.filter((e) => /^POST \/api\/v1\/police\/officers/.test(e.route));
for (const r of ['POST /api/v1/police/officers', 'POST /api/v1/police/officers/:did/remove']) {
    if (!officerWrites.some((e) => e.route === r)) failures.push(`D-POL-01: ${r} is missing from policy.ts.`);
}
for (const e of officerWrites) {
    if (e.tier !== 'government_only') failures.push(`D-POL-01: ${e.route} must be 'government_only', found '${e.tier}'.`);
}

// 5. D-POL-01: every Police act's handler calls requireOfficer before it acts.
const handlerFiles = {
    police: readFileSync(resolve(repoRoot, 'grid/src/api/routes/police.ts'), 'utf8'),
    market: readFileSync(resolve(repoRoot, 'grid/src/api/routes/market.ts'), 'utf8'),
};
const POLICE_ACTS = [
    ['police', '/api/v1/police/complaint/:complaintId/investigate'],
    ['police', '/api/v1/police/charge'],
    ['police', '/api/v1/police/charge/:chargeId/execute-sanction'],
    ['market', '/api/v1/police/investigate'],
];
for (const [file, path] of POLICE_ACTS) {
    const src = handlerFiles[file];
    const at = src.indexOf(`'${path}'`);
    if (at < 0) { failures.push(`D-POL-01: handler for ${path} not found in ${file}.ts.`); continue; }
    // The handler body runs from its path to the next app.<method>( registration (or the end).
    const next = src.slice(at + path.length).search(/\n\s*app\.(get|post|put|patch|delete)\b/);
    const body = next < 0 ? src.slice(at) : src.slice(at, at + path.length + next);
    if (!/await requireOfficer\(/.test(body)) {
        failures.push(`D-POL-01: the handler for ${path} does not call requireOfficer — any citizen could act as Police.`);
    }
}

if (failures.length > 0) {
    console.error('[check-no-operator-sanction-path] D-V3-18 VIOLATIONS:');
    for (const f of failures) console.error('  - ' + f);
    process.exit(1);
}
console.log(
    '[check-no-operator-sanction-path] OK — punitive power runs only through the court ' +
    '(convict=government_only; officers appointed/removed government_only; investigate, ' +
    'charge and execute-sanction need an active officer, D-POL-01); no operator-direct sanction path.',
);
process.exit(0);
