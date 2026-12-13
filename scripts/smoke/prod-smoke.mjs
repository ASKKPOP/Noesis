#!/usr/bin/env node
/**
 * Production read-only smoke — the cheapest tier of docs/test-scenarios.html.
 *
 * Checks public pages and API response shapes, plus Immigration refusals for inside routes.
 * Never signs in, never writes. Costs nothing locally but a few HTTP requests,
 * so any one area can be re-checked after a deploy.
 *
 *   node scripts/smoke/prod-smoke.mjs                 # every area
 *   node scripts/smoke/prod-smoke.mjs --area portal   # one area (comma list ok)
 *   node scripts/smoke/prod-smoke.mjs --list          # list areas and checks
 *
 * Env: SMOKE_API (default https://api.noesiis.com), SMOKE_WEB (default https://noesiis.com).
 * Exit code 1 when any selected check fails.
 */

const API = process.env.SMOKE_API ?? 'https://api.noesiis.com';
const WEB = process.env.SMOKE_WEB ?? 'https://noesiis.com';

const isArr = (k) => (b) => Array.isArray(b?.[k]) || `${k} is not a list`;
const has = (...keys) => (b) => keys.every((k) => b && k in b) || `missing ${keys.filter((k) => !(b && k in b)).join(', ')}`;

/** [id, area, base, path, expectedStatus, check?] — check returns true or a failure reason. */
const requiresAdmission = (b) => b?.error === 'immigration_required' || `error ${b?.error}`;
const inside = (id, area, path) => [id, area, API, path, 401, requiresAdmission];

const CHECKS = [
    ['H1', 'health', API, '/health', 200, (b) => b.status === 'ok' || `status ${b.status}`],
    ['H2', 'health', API, '/health/detailed', 200, (b) => (b.status !== 'critical' && b.clock?.running === true) || `status ${b.status}, clock running ${b.clock?.running}`],
    ['H3', 'health', API, '/api/v1/grid/status', 200, has('name', 'tick', 'nousCount', 'uptime')],
    ['H4', 'health', API, '/api/v1/grid/clock', 200, has('tick', 'tickRateMs')],
    ['H5', 'health', API, '/api/v1/system/map', 200, (b) => (b.surfaces?.grid?.status === 'up') || `grid surface ${b.surfaces?.grid?.status}`],
    ['H6', 'health', WEB, '/portal/status', 200],

    ['P1', 'portal', WEB, '/portal/auth', 200],
    ['P2', 'portal', WEB, '/portal/dashboard', 200],
    ['P3', 'portal', API, '/api/v1/portal/me/overview', 401, (b) => b.error === 'not_authenticated' || `error ${b.error}`],
    ['P4', 'portal', API, '/api/v1/portal/grids', 200, isArr('grids')],
    ['P6', 'portal', WEB, '/portal/projects', 200],
    ['P7', 'portal', API, '/api/v1/portal/project-boards', 401],
    ['P8', 'portal', WEB, '/portal/help/first-goal', 200],
    ['P9', 'portal', WEB, '/portal/help', 200],
    ['P5', 'portal', API, '/api/v1/portal/discover', 200, isArr('organizations')],

    ['R1', 'registration', WEB, '/system/portal-manager/nous-registrations', 200],
    ['R2', 'registration', API, '/api/v1/portal-reviewer/nous-registrations', 401, (b) => b.error === 'portal_session_required' || `error ${b.error}`],
    inside('R3', 'registration', '/api/v1/civic/presence'),

    inside('N1', 'nous', '/api/v1/grid/nous'),
    inside('N2', 'nous', '/api/v1/grid/regions'),
    ['N3', 'nous', WEB, '/portal/chat', 200],

    inside('G1', 'groups', '/api/v1/groups'),
    inside('G2', 'groups', '/api/v1/groups/genesis:group:aegis'),
    inside('G3', 'groups', '/api/v1/groups/does-not-exist'),
    ['G4', 'groups', WEB, '/grid/groups', 200],

    inside('C1', 'city', '/api/v1/civic-map/state'),
    inside('C2', 'city', '/api/v1/zoning/zones'),
    inside('C3', 'city', '/api/v1/civic/parcels'),
    inside('C4', 'city', '/api/v1/orbital/objects'),
    ['C5', 'city', WEB, '/worldmap/orbital', 200],
    ['C6', 'city', WEB, '/portal/help/workshop', 200],
    ['C7', 'city', WEB, '/grids/data/genesis.json', 200,
        (b) => b?.checker?.pass === true || 'public Genesis model did not pass its checker'],
    ['C8', 'city', WEB, '/grids/data/genesis.inside.json', 401],

    inside('V1', 'polis', '/api/v1/polis/bills'),
    inside('V2', 'polis', '/api/v1/gov/law/active'),
    inside('V3', 'polis', '/api/v1/governance/laws'),
    inside('V4', 'polis', '/api/v1/governance/proposals'),
    ['V5', 'polis', WEB, '/portal/polis', 200],

    inside('E1', 'economy', '/api/v1/irs/treasury'),
    inside('E2', 'economy', '/api/v1/civic/treasury'),
    inside('E3', 'economy', '/api/v1/market/listings'),
    inside('E4', 'economy', '/api/v1/procurement/notices'),
    inside('E5', 'economy', '/api/v1/economy/trades'),

    inside('L1', 'library', '/api/v1/library/entries'),
    inside('L2', 'library', '/api/v1/library/curators'),
    inside('L3', 'library', '/api/v1/grid/lore'),

    inside('A1', 'audit', '/api/v1/audit/trail'),
    ['A2', 'audit', API, '/api/v1/audit/verify', 200, (b) => b.valid === true || `valid ${b.valid}, brokenAt ${b.brokenAt}`],
];

const args = process.argv.slice(2);
const areaArg = args.includes('--area') ? args[args.indexOf('--area') + 1] : undefined;
const areas = [...new Set(CHECKS.map((c) => c[1]))];

if (args.includes('--list')) {
    for (const a of areas) console.log(`${a}: ${CHECKS.filter((c) => c[1] === a).map((c) => `${c[0]} ${c[3]}`).join(' · ')}`);
    process.exit(0);
}

const wanted = areaArg ? areaArg.split(',') : areas;
const unknown = wanted.filter((a) => !areas.includes(a));
if (unknown.length) {
    console.error(`Unknown area: ${unknown.join(', ')}. Areas: ${areas.join(', ')}`);
    process.exit(2);
}

async function run([id, area, base, path, expected, check]) {
    const started = Date.now();
    try {
        const res = await fetch(base + path, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15_000) });
        const ms = Date.now() - started;
        if (res.status !== expected) return { id, area, path, ok: false, ms, why: `HTTP ${res.status}, expected ${expected}` };
        if (!check) return { id, area, path, ok: true, ms };
        const verdict = check(await res.json().catch(() => null));
        return { id, area, path, ok: verdict === true, ms, why: verdict === true ? '' : verdict };
    } catch (err) {
        return { id, area, path, ok: false, ms: Date.now() - started, why: `no answer (${err.name})` };
    }
}

const results = await Promise.all(CHECKS.filter((c) => wanted.includes(c[1])).map(run));
for (const r of results) {
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.id.padEnd(3)} ${r.area.padEnd(12)} ${r.path.padEnd(48)} ${String(r.ms).padStart(5)}ms  ${r.why ?? ''}`);
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed · ${API} · ${WEB}`);
process.exit(failed ? 1 : 0);
