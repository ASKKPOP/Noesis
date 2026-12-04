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
 *   2. (D-POL-03, 2026-12-04) any route convicts, acquits or resolves an appeal directly —
 *      a verdict comes only from a jury of Nous (the court routes must exist, civic);
 *   3. any route that imposes/executes a sanction is gated by an operator-ish tier;
 *   4. (D-POL-02, 2026-12-04) any route appoints or removes a Police officer — only an enacted
 *      Polis vote does (police-law.ts, wired into the enactment branch);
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

// 2. D-POL-03: no route convicts, acquits or resolves an appeal; a jury of Nous is the court.
for (const e of entries) {
    if (/\/convict\b|\/appeal\/:[A-Za-z]+\/resolve/.test(e.route)) {
        failures.push(`D-POL-03: ${e.route} decides a case directly ('${e.tier}'); only a jury verdict may.`);
    }
}
for (const r of ['POST /api/v1/court/:caseId/vote', 'GET /api/v1/court/:caseId', 'GET /api/v1/court/duties']) {
    const e = entries.find((x) => x.route === r);
    if (!e) failures.push(`D-POL-03: ${r} is missing — the jury court has no door.`);
    else if (e.tier !== 'civic_did_required') failures.push(`D-POL-03: ${r} must be 'civic_did_required', found '${e.tier}'.`);
}

// 3. No route that imposes/executes a sanction may be gated by an operator-ish tier.
const OPERATOR_TIERS = ['operator_only', 'operator', 'h5', 'steward_only', 'sovereign'];
for (const e of entries) {
    if (/sanction|execute-sanction/i.test(e.route) && OPERATOR_TIERS.includes(e.tier)) {
        failures.push(`D-V3-18 VIOLATION: ${e.route} imposes a sanction under operator tier '${e.tier}'.`);
    }
}

// 4. D-POL-02: no route appoints or removes an officer; only an enacted vote (police-law.ts).
for (const e of entries) {
    if (/^POST \/api\/v1\/police\/officers/.test(e.route)) {
        failures.push(`D-POL-02: ${e.route} appoints or removes officers ('${e.tier}'); only an enacted Polis vote may.`);
    }
}
{
    const tallied = readFileSync(resolve(repoRoot, 'grid/src/governance/appendProposalTallied.ts'), 'utf8');
    if (!/onPoliceLawEnacted\(/.test(tallied)) {
        failures.push('D-POL-02: the enactment branch does not call onPoliceLawEnacted — no officer could ever be appointed.');
    }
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
    '(verdicts only from a jury of Nous, D-POL-03; officers only by an enacted Polis vote, D-POL-02; ' +
    'investigate, charge and execute-sanction need an active officer, D-POL-01); no operator-direct sanction path.',
);
process.exit(0);
