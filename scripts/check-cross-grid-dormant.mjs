#!/usr/bin/env node
/**
 * Phase 55 CI gate (PORTAL-06) — the Cross-Grid framework must stay DORMANT in v3.0.
 *
 * Asserts three invariants:
 *  1. The two cross-Grid producers (append-portal-cross-grid-*) are UNREACHABLE — not imported
 *     by any non-test file under grid/src. They exist for v3.1 but must never fire in v3.0.
 *  2. The marketplace-mediation route returns 503 `not_yet_active`, and federated audit stays
 *     dormant (`dormant: true`).
 *  3. D-V3-48 (Genesis Immigration Center, design §5.3): exactly ONE cross-Grid path is live —
 *     foreign passport confirmation (`GET /api/v1/immigration/citizen/:existenceDid` and the Portal
 *     relay `POST /portal/api/v1/cross-grid/identity/confirm`). portal-cross-grid.ts registers
 *     exactly the routes in ALLOWED_ROUTES; any other route there fails this gate.
 *
 * Activation at v3.1 is a deliberate, reviewable change to this gate + the route.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(root, 'grid', 'src');
const DORMANT_PRODUCERS = ['append-portal-cross-grid-action-mediated', 'append-portal-cross-grid-identity-linked'];

function tsFiles(dir) {
    return readdirSync(dir).flatMap((f) => {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) return tsFiles(p);
        return p.endsWith('.ts') ? [p] : [];
    });
}

const offenders = [];
for (const file of tsFiles(SRC)) {
    // The producer files reference their own module name; skip self-references.
    const base = file.split('/').pop().replace(/\.ts$/, '');
    if (DORMANT_PRODUCERS.includes(base)) continue;
    const code = readFileSync(file, 'utf8');
    for (const prod of DORMANT_PRODUCERS) {
        // Only flag actual imports (non-comment lines).
        code.split('\n').forEach((line, i) => {
            const stripped = line.replace(/\/\/.*$/, '');
            if (/\bimport\b/.test(stripped) && stripped.includes(prod)) offenders.push(`${file.replace(root + '/', '')}:${i + 1} imports dormant ${prod}`);
        });
    }
}

// Invariant 2: the marketplace-mediation route returns 503 not_yet_active; federated audit is dormant.
const routeFile = join(SRC, 'api', 'routes', 'portal-cross-grid.ts');
const routeSrc = readFileSync(routeFile, 'utf8');
/** The body of the handler registered for `path` (from its registration to the next one). */
function handlerOf(path) {
    const at = routeSrc.indexOf(`'${path}'`);
    if (at < 0) return null;
    const next = routeSrc.slice(at + 1).search(/app\.(get|post|put|patch|delete)\b/);
    return next < 0 ? routeSrc.slice(at) : routeSrc.slice(at, at + 1 + next);
}
const market = handlerOf('/portal/api/v1/cross-grid/marketplace/quote');
if (!market || !/code\(503\)/.test(market) || !/not_yet_active|CROSS_GRID_DORMANT_REASON/.test(market)) {
    offenders.push('portal-cross-grid.ts: marketplace-mediation route must return 503 not_yet_active in v3.0');
}
const fedAudit = handlerOf('/portal/api/v1/audit/cross-grid');
if (!fedAudit || !/dormant:\s*true/.test(fedAudit) || !/timeline:\s*\[\]/.test(fedAudit)) {
    offenders.push('portal-cross-grid.ts: federated audit must stay dormant (empty timeline, dormant: true)');
}

// Invariant 3: exactly these routes, so the identity-confirmation path is the only live one.
const ALLOWED_ROUTES = [
    'GET /portal/api/v1/nous/:accountDid/grids',
    'GET /portal/api/v1/identity/:existenceDid',
    'POST /portal/api/v1/cross-grid/marketplace/quote',
    'GET /portal/api/v1/audit/cross-grid',
    'GET /api/v1/immigration/citizen/:existenceDid',        // D-V3-48 live: issuing Grid answers yes/no + kind
    'POST /portal/api/v1/cross-grid/identity/confirm',      // D-V3-48 live: the Portal relay
];
const registered = [...routeSrc.matchAll(/app\.(get|post|put|patch|delete)\s*(?:<[^>]*(?:<[^>]*>[^>]*)*>)?\s*\(\s*'([^']+)'/g)]
    .map((m) => `${m[1].toUpperCase()} ${m[2]}`);
const allowedSet = new Set(ALLOWED_ROUTES);
for (const r of registered) if (!allowedSet.has(r)) offenders.push(`portal-cross-grid.ts: route not allowed while cross-Grid is dormant: ${r}`);
for (const r of ALLOWED_ROUTES) if (!registered.includes(r)) offenders.push(`portal-cross-grid.ts: expected route missing: ${r}`);
const anyRegistration = (routeSrc.match(/app\.(get|post|put|patch|delete|route|all)\b/g) ?? []).length;
if (anyRegistration !== registered.length) offenders.push(`portal-cross-grid.ts: ${anyRegistration} route registrations but only ${registered.length} recognised — register routes as app.<method>('<path>', …)`);

if (offenders.length) {
    console.error('[check-cross-grid-dormant] VIOLATION — cross-Grid framework must stay dormant in v3.0:');
    offenders.forEach((o) => console.error('  - ' + o));
    process.exit(1);
}
console.log('[check-cross-grid-dormant] OK — cross-Grid producers unreachable, marketplace 503 + federated audit dormant; only the D-V3-48 identity-confirmation path is live.');
