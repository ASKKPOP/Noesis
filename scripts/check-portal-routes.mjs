#!/usr/bin/env node
/**
 * scripts/check-portal-routes.mjs — no orphan Portal pages (redesign 2026-12-09, D-SITE-04).
 *
 * Every page under dashboard/src/app/portal must be reachable: named in the navigation map
 * (dashboard/src/lib/portal-nav.ts), a redirect-only page, a dynamic page reached from a list,
 * the target of a redirect, or one of the listed entry pages below. A built page nobody can reach (the Polis, Marketplace,
 * Library, Notifications and Civic map pages were all orphans before the redesign) fails CI.
 * The navigation map may not carry phase tags ("P26", phase: '…') — no placeholders in the menu.
 *
 * Exit 0: every page is reachable. Exit 1: an orphan page or a phase tag.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, 'dashboard', 'src', 'app');
const PORTAL = join(APP, 'portal');
const NAV = readFileSync(join(ROOT, 'dashboard', 'src', 'lib', 'portal-nav.ts'), 'utf8');

/** Pages reached other than through the menu, each with why. */
const ENTRY_PAGES = new Map([
    ['/portal/auth', 'the sign-in page: top bar "Sign in" / "Join" and every gated redirect'],
    ['/portal/auth/google', 'Google sign-in return address'],
    ['/portal/civic-map', 'the civic map remains available for existing links to Grid and zone views'],
    ['/portal/polis', 'the published Polis index remains available for existing bill links'],
    ['/portal/marketplace', 'the public listings page remains available at its existing address'],
    ['/portal/library', 'the library page remains available at its existing address'],
    ['/portal/projects', 'existing private project links and the human owner controls'],
    ['/portal/chat', 'founding Nous conversations linked from Help, onboarding and public profiles'],
    ['/portal/onboard', 'PortalShell sends a first-time person here before any page'],
]);

function pages(dir) {
    return readdirSync(dir).flatMap((name) => {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) return pages(p);
        return name === 'page.tsx' ? [p] : [];
    });
}

const navHrefs = new Set([...NAV.matchAll(/href:\s*'([^']+)'/g)].map((m) => m[1]));
// A page another page redirects to is reached through that page.
const redirectTargets = new Set(pages(PORTAL).flatMap((f) =>
    [...readFileSync(f, 'utf8').matchAll(/\bredirect\(\s*'([^'?#]+)/g)].map((m) => m[1])));
const problems = [];

for (const file of pages(PORTAL)) {
    const route = '/' + relative(APP, dirname(file)).split('\\').join('/');
    if (navHrefs.has(route) || ENTRY_PAGES.has(route) || redirectTargets.has(route)) continue;
    if (/\[[^\]]+\]/.test(route)) continue; // dynamic: reached from its list page
    const src = readFileSync(file, 'utf8');
    if (/\bredirect\(\s*'\/portal/.test(src)) continue; // redirect-only page
    problems.push(`orphan page ${route} (${relative(ROOT, file)}) — add it to portal-nav.ts or remove it`);
}

if (/phase:\s*'|\bP(2[6-9]|3[01])\b/.test(NAV)) problems.push('phase tag in dashboard/src/lib/portal-nav.ts — the menu carries no placeholders');

if (problems.length === 0) {
    console.log(`[check-portal-routes] OK — every Portal page is reachable (${navHrefs.size} menu links).`);
    process.exit(0);
}
console.error('[check-portal-routes] UNREACHABLE PORTAL PAGES:');
for (const p of problems) console.error(`  ${p}`);
process.exit(1);
