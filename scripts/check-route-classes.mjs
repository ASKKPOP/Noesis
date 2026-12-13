#!/usr/bin/env node
/**
 * scripts/check-route-classes.mjs
 *
 * D-V3-48 (Genesis Immigration Center) CI gate. Every Grid route must be classed at the border:
 * `outside` (open, no DID) or `inside` (a visitor pass or citizenship) in
 * grid/src/api/route-class.ts (ROUTE_CLASS). The runtime default for an unclassed route is
 * `inside`; this gate makes a new route's class a deliberate choice.
 *
 * Fails when:
 *   1. a route in ROUTE_DID_POLICY (grid/src/api/policy.ts) has no ROUTE_CLASS entry;
 *   2. a route registered inline under grid/src/api/ (app|fastify|instance|server.<verb>('…'))
 *      has no ROUTE_CLASS entry;
 *   3. a ROUTE_CLASS value is not 'outside' or 'inside', or a key is listed twice;
 *   4. an `outside` route is not on the allowed outside list below (the plan's Global
 *      Constraints) — widening the open surface needs a change here, in review.
 *
 * Exit 0 clean, 1 on any violation. Run from the repo root.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();
const API_DIR = join(ROOT, 'grid', 'src', 'api');
const POLICY_FILE = join(API_DIR, 'policy.ts');
const CLASS_FILE = join(API_DIR, 'route-class.ts');
const EXCLUDE_DIRS = new Set(['__tests__', 'node_modules', 'dist', 'build', '.next']);

/** The open surface (build plan, Global Constraints). Exact keys only. */
const ALLOWED_OUTSIDE = new Set([
    'GET /health', 'GET /health/detailed',
    'GET /api/v1/grid/status', 'GET /api/v1/grid/profile', 'GET /api/v1/grid/clock',
    'GET /api/v1/scene/events', 'GET /api/v1/system/map',
    'GET /api/v1/research/eia', // fixed public EIA demand feed
    'GET /api/v1/portal/grids', 'GET /api/v1/portal/discover',
    'GET /api/v1/audit/verify',
    'GET /api/v1/portal/auth/nonce', 'POST /api/v1/portal/auth/verify', 'POST /api/v1/portal/auth/logout',
    'GET /api/v1/portal/auth/me', 'POST /api/v1/portal/auth/email/signup', 'POST /api/v1/portal/auth/email/signin',
    'POST /portal/auth/siwe', 'POST /portal/auth/email/signup', 'POST /portal/auth/email/signin',
    'POST /portal/auth/oauth/google', 'POST /portal/auth/oauth/apple',
    // Sign-in hand-off to the Nous app (complete uses the Portal session cookie).
    'POST /api/v1/portal/auth/handoff/start', 'POST /api/v1/portal/auth/handoff/complete',
    'GET /api/v1/portal/auth/handoff/:handoff',
    'POST /api/v1/brain/token/register', 'POST /api/v1/brain/token/register-pq', 'POST /api/v1/registry/civic-did/request',
    // D-PQC-09: a registered Brain binds its ML-KEM-768 key (signed by its bound keys).
    'POST /api/v1/brain/token/register-kem',
    // Lead ruling 2026-11-29: a person's own Portal account and Join desk.
    'PATCH /api/v1/portal/auth/me', 'GET /api/v1/portal/me/overview',
    'GET /api/v1/portal/human/me/progress', 'GET /api/v1/portal/human/me/nous',
    'GET /portal/api/v1/notifications', 'POST /portal/api/v1/notifications/:id/read',
    'GET /api/v1/portal/support/tickets', 'POST /api/v1/portal/support/tickets',
    'GET /api/v1/portal/support/tickets/:id', // D-SITE-03: one's own ticket and its answers (the Portal account)
    'POST /api/v1/portal/civic/apply', 'GET /api/v1/portal/civic/application',
    'GET /api/v1/immigration/info', 'GET /api/v1/immigration/search',
    'POST /api/v1/immigration/challenge', 'POST /api/v1/immigration/admit', 'GET /api/v1/immigration/pass/check',
    'GET /api/v1/immigration/citizen/:existenceDid', 'POST /portal/api/v1/cross-grid/identity/confirm',
    // Operator 2026-11-30: Nous <-> Grid message counts for the live view, signed-in people only (counts only).
    'GET /api/v1/portal/traffic',
    // Operator 2026-12-01: the Grid Builder Crew inspects build jobs from outside (it is not a
    // citizen): the queue carries no DIDs, and a verdict is accepted only with the crew's signature.
    'GET /api/v1/procurement/jobs/built', 'POST /api/v1/procurement/contracts/:contractId/inspect',
    // D-MONEY-12: anyone can read the Portal's public inspector key to check a verdict.
    'GET /api/v1/portal/inspector-key',
    // D-PQC-02: anyone can read the registry's credential keys to check a VC.
    'GET /api/v1/registry/keys',
]);

function* walk(dir) {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) { if (!EXCLUDE_DIRS.has(e.name)) yield* walk(p); }
        else if (e.isFile() && p.endsWith('.ts') && !p.endsWith('.d.ts')) yield p;
    }
}

export function parsePairs(text) {
    const re = /['"]((?:GET|POST|PUT|DELETE|PATCH)\s+\/[^'"]+)['"]\s*:\s*['"](\w+)['"]/g;
    const out = [];
    let m;
    while ((m = re.exec(text)) !== null) out.push([m[1], m[2]]);
    return out;
}

export function inlineRoutes(text, file) {
    const routes = [];
    const re = /\b(?:app|fastify|instance|server)\.(get|post|put|delete|patch)(?:<[^>]*>)?\s*\(\s*['"]([^'"]+)['"]/gi;
    text.split('\n').forEach((line, i) => {
        const t = line.trim();
        if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) return;
        let m;
        re.lastIndex = 0;
        while ((m = re.exec(line)) !== null) {
            if (m[2].includes('${') || m[2].startsWith('http')) continue;
            routes.push({ key: `${m[1].toUpperCase()} ${m[2]}`, where: `${file}:${i + 1}` });
        }
    });
    return routes;
}

export function checkRouteClasses({ policyText, classText, sources }) {
    const errors = [];
    const classes = new Map();
    for (const [key, cls] of parsePairs(classText)) {
        if (classes.has(key)) errors.push(`route-class.ts: '${key}' listed twice`);
        if (cls !== 'outside' && cls !== 'inside') errors.push(`route-class.ts: '${key}' has class '${cls}' (want outside|inside)`);
        if (cls === 'outside' && !ALLOWED_OUTSIDE.has(key)) {
            errors.push(`route-class.ts: '${key}' is 'outside' but not on the allowed outside list (scripts/check-route-classes.mjs)`);
        }
        classes.set(key, cls);
    }
    for (const [key] of parsePairs(policyText)) {
        if (!classes.has(key)) errors.push(`policy.ts: '${key}' has no ROUTE_CLASS entry (grid/src/api/route-class.ts)`);
    }
    const seen = new Set();
    for (const { text, file } of sources) {
        for (const r of inlineRoutes(text, file)) {
            if (seen.has(r.key)) continue;
            seen.add(r.key);
            if (!classes.has(r.key)) errors.push(`${r.where}: route '${r.key}' has no ROUTE_CLASS entry (grid/src/api/route-class.ts)`);
        }
    }
    return { errors, classed: classes.size, outside: [...classes.values()].filter((c) => c === 'outside').length };
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
    const sources = [...walk(API_DIR)].map((p) => ({ text: readFileSync(p, 'utf8'), file: relative(ROOT, p) }));
    const { errors, classed, outside } = checkRouteClasses({
        policyText: readFileSync(POLICY_FILE, 'utf8'),
        classText: readFileSync(CLASS_FILE, 'utf8'),
        sources,
    });
    if (errors.length > 0) {
        console.error('[check-route-classes] VIOLATIONS FOUND:');
        for (const e of errors) console.error('  -', e);
        console.error('\nD-V3-48: class every route outside (open) or inside (pass or citizenship) in grid/src/api/route-class.ts.');
        process.exit(1);
    }
    console.log(`[check-route-classes] OK — ${classed} routes classed (${outside} outside, ${classed - outside} inside), 0 violations.`);
}
