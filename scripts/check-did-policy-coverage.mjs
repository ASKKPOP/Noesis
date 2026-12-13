#!/usr/bin/env node
/**
 * scripts/check-did-policy-coverage.mjs
 *
 * Phase 36 OBS-36-01 (VIS-04) + Wave-F2 P-ROUTECVG-01 CI gate.
 *
 * Verifies that every Fastify route discovered via static source scan under
 * grid/src/api/ has a corresponding entry in ROUTE_DID_POLICY (policy.ts).
 *
 * Default-deny rule: a route MISSING from the table is still enforced as
 * 'civic_did_required', but missing a policy entry means developer intent is
 * undocumented — this gate makes that explicit.
 *
 * Route discovery scanner (P-ROUTECVG-01):
 *   Full-buffer comment-stripped multiline + balanced-<...> generic scanning across
 *   (app|fastify|instance|server).(get|post|put|delete|patch)(<...>)?('path', ...).
 *   Skips __tests__, node_modules, dist directories.
 *
 * Exit 0: all statically-discovered routes are covered in ROUTE_DID_POLICY.
 * Exit 1: at least one discovered route is missing from ROUTE_DID_POLICY.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = process.cwd();
const API_DIR = join(ROOT, 'grid', 'src', 'api');
const POLICY_FILE = join(ROOT, 'grid', 'src', 'api', 'policy.ts');

const EXCLUDE_DIRS = new Set(['__tests__', 'node_modules', 'dist', 'build', '.next']);

// ── File walker ───────────────────────────────────────────────────────────────

function* walkDir(dir) {
    let entries;
    try {
        entries = readdirSync(dir, { withFileTypes: true });
    } catch (err) {
        if (err && err.code === 'ENOENT') return;
        throw err;
    }
    for (const e of entries) {
        const p = join(dir, e.name);
        if (e.isDirectory()) {
            if (EXCLUDE_DIRS.has(e.name)) continue;
            yield* walkDir(p);
        } else if (e.isFile() && e.name.endsWith('.ts') && !e.name.endsWith('.d.ts')) {
            yield p;
        }
    }
}

// ── Comment stripper (preserves newlines & string literals) ───────────────────

export function stripCommentsPreservingLines(src) {
    const out = src.split('');
    let i = 0;
    const n = src.length;
    while (i < n) {
        const c = src[i];
        const next = src[i + 1];
        if (c === '/' && next === '/') {
            out[i] = ' ';
            out[i + 1] = ' ';
            i += 2;
            while (i < n && src[i] !== '\n') {
                out[i] = ' ';
                i++;
            }
        } else if (c === '/' && next === '*') {
            out[i] = ' ';
            out[i + 1] = ' ';
            i += 2;
            while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
                if (src[i] !== '\n') out[i] = ' ';
                i++;
            }
            if (i < n) {
                out[i] = ' ';
                out[i + 1] = ' ';
                i += 2;
            }
        } else if (c === "'" || c === '"' || c === '`') {
            const q = c;
            i++;
            while (i < n && src[i] !== q) {
                if (src[i] === '\\') i += 2;
                else i++;
            }
            i++;
        } else {
            i++;
        }
    }
    return out.join('');
}

// ── ROUTE_DID_POLICY parser ───────────────────────────────────────────────────

export function parseDeclaredPolicy(policyText) {
    const clean = stripCommentsPreservingLines(policyText);
    const declared = new Map(); // "METHOD /path" -> policy value
    const entryRe = /['"]((?:GET|POST|PUT|DELETE|PATCH)\s+\/[^'"]+)['"]\s*:\s*['"](\w+)['"]/g;
    let m;
    while ((m = entryRe.exec(clean)) !== null) {
        declared.set(m[1], m[2]);
    }
    return declared;
}

// ── Multiline + balanced-<...> route registration scanner (P-ROUTECVG-01) ────

export function extractRoutesFromSource(text, file) {
    const clean = stripCommentsPreservingLines(text);
    const routes = [];
    const receiverRe = /\b(?:app|fastify|instance|server)\.(get|post|put|delete|patch)\b/gi;

    // Precompute newline offsets for O(log L) line lookup
    const lineStarts = [0];
    for (let idx = 0; idx < clean.length; idx++) {
        if (clean[idx] === '\n') lineStarts.push(idx + 1);
    }
    const lineAt = (offset) => {
        let lo = 0;
        let hi = lineStarts.length - 1;
        while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            if (lineStarts[mid] <= offset) lo = mid + 1;
            else hi = mid - 1;
        }
        return hi + 1;
    };

    let m;
    while ((m = receiverRe.exec(clean)) !== null) {
        const method = m[1].toUpperCase();
        const line = lineAt(m.index);
        let p = m.index + m[0].length;
        const n = clean.length;

        while (p < n && /\s/.test(clean[p])) p++;

        // Balanced-<...> TypeScript generic parameter list (handles nested generics & `=>` arrow types)
        if (clean[p] === '<') {
            let depth = 1;
            p++;
            while (p < n && depth > 0) {
                const ch = clean[p];
                if (ch === "'" || ch === '"' || ch === '`') {
                    const q = ch;
                    p++;
                    while (p < n && clean[p] !== q) {
                        if (clean[p] === '\\') p += 2;
                        else p++;
                    }
                    p++;
                } else if (ch === '=' && clean[p + 1] === '>') {
                    p += 2;
                } else if (ch === '<') {
                    depth++;
                    p++;
                } else if (ch === '>') {
                    depth--;
                    p++;
                } else {
                    p++;
                }
            }
            if (depth !== 0) continue;
        }

        while (p < n && /\s/.test(clean[p])) p++;
        if (clean[p] !== '(') continue;
        p++;
        while (p < n && /\s/.test(clean[p])) p++;

        const quote = clean[p];
        if (quote !== "'" && quote !== '"' && quote !== '`') continue;
        p++;

        let path = '';
        let closed = false;
        while (p < n) {
            if (clean[p] === '\\') {
                if (p + 1 < n) path += clean[p + 1];
                p += 2;
                continue;
            }
            if (clean[p] === quote) {
                closed = true;
                break;
            }
            path += clean[p];
            p++;
        }
        if (!closed) continue;
        if (path.includes('${') || path.startsWith('http') || !path.startsWith('/')) continue;

        routes.push({
            method,
            path,
            file,
            line,
            key: `${method} ${path}`,
        });
    }

    return routes;
}

export function extractRoutesFromFile(filePath) {
    const text = readFileSync(filePath, 'utf8');
    return extractRoutesFromSource(text, relative(ROOT, filePath));
}

export function checkDidPolicyCoverage({ policyText, sources }) {
    const declared = parseDeclaredPolicy(policyText);
    const allRoutes = [];
    for (const { text, file } of sources) {
        allRoutes.push(...extractRoutesFromSource(text, file));
    }
    const seenKeys = new Set();
    const uniqueRoutes = [];
    for (const r of allRoutes) {
        if (!seenKeys.has(r.key)) {
            seenKeys.add(r.key);
            uniqueRoutes.push(r);
        }
    }
    const violations = [];
    for (const route of uniqueRoutes) {
        if (!declared.has(route.key)) {
            violations.push(`${route.file}:${route.line}: route '${route.key}' missing from ROUTE_DID_POLICY`);
        }
    }
    return { violations, uniqueRoutes, declaredCount: declared.size };
}

// ── Main ──────────────────────────────────────────────────────────────────────

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
    let policyText;
    try {
        policyText = readFileSync(POLICY_FILE, 'utf8');
    } catch (err) {
        console.error(`[check-did-policy-coverage] ERROR: cannot read ${POLICY_FILE}:`);
        console.error(`  ${err.message}`);
        process.exit(1);
    }

    const sources = [...walkDir(API_DIR)].map((p) => ({
        text: readFileSync(p, 'utf8'),
        file: relative(ROOT, p),
    }));
    const { violations, uniqueRoutes, declaredCount } = checkDidPolicyCoverage({ policyText, sources });

    if (violations.length === 0) {
        console.log(
            `[check-did-policy-coverage] OK — ${uniqueRoutes.length} inline routes covered by ROUTE_DID_POLICY, ` +
            `${declaredCount} total policy entries, 0 violations.`,
        );
        process.exit(0);
    }

    console.error('[check-did-policy-coverage] VIOLATIONS FOUND:');
    for (const v of violations) {
        console.error('  -', v);
    }
    console.error('');
    console.error('Phase 36 VIS-04: every directly-registered Fastify route must have an explicit');
    console.error('ROUTE_DID_POLICY entry in grid/src/api/policy.ts.');
    console.error('Add the missing entry with the appropriate policy level, or register the route');
    console.error('via a plugin module (which appears in ROUTE_DID_POLICY by its policy entry).');
    process.exit(1);
}
