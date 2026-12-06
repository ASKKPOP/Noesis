#!/usr/bin/env node
/**
 * scripts/check-algorithm-sets.mjs — D-PQC-10 (post-quantum plan P4, the ecosystem watch).
 *
 * "Verifiers must accept a set of algorithms, never one." A verifier of a token or signature whose
 * algorithm someone else chooses (Google, Apple, Ethereum) takes its algorithms from ONE list:
 *   grid/src/crypto/ecosystem.ts               (Grid: Google ID tokens, Ethereum message signatures)
 *   dashboard/src/lib/ecosystem-algorithms.ts  (dashboard: Google and Apple ID tokens in Auth.js)
 * This gate fails when
 *   1. a set there is pinned (fewer than two algorithms), unbounded (not a list), repeats one, names
 *      `none` / an HMAC algorithm / one this gate does not know, or drops today's algorithm;
 *   2. a JOSE verify function (jwtVerify, compactVerify, flattenedVerify, generalVerify) is named
 *      anywhere outside grid/src/crypto/suite.ts — an import (aliased or not), a call, a reference —
 *      or a call there has no `algorithms` option, or a literal one (one algorithm pinned in the call
 *      instead of taken from a set);
 *   3. an Ethereum signature check (ethers verifyMessage / recoverAddress / verifyTypedData /
 *      recoverPublicKey, viem recoverMessageAddress / verifyMessage) is named anywhere, or a
 *      SiweMessage's `.verify(` is called, outside grid/src/crypto/ethereum.ts;
 *   4. a dashboard Auth.js provider (next-auth/providers/*) has no set, or a Google / Apple provider
 *      is configured without `client: idTokenClient('<provider>')`;
 *   5. the Brain decodes a JWT (PyJWT) without an `algorithms=` argument.
 * Needs Node ≥ 22.18 (it loads the two .ts lists with Node's type stripping; CI runs Node 24).
 *
 * Exit 0: clean. Exit 1: a finding (file:line and what).
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = process.env.CHECK_ALGSETS_ROOT ?? join(fileURLToPath(import.meta.url), '..', '..');
const GRID_LIST = 'grid/src/crypto/ecosystem.ts';
const DASH_LIST = 'dashboard/src/lib/ecosystem-algorithms.ts';
const SUITE = 'grid/src/crypto/suite.ts';
const ETHEREUM = 'grid/src/crypto/ethereum.ts';
const DASH_AUTH = 'dashboard/src/auth.ts';

/** What this gate knows, written apart from the lists it checks. */
const JOSE_KNOWN = new Set(['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512',
    'EdDSA', 'Ed25519', 'ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87']);
const ETH_KNOWN = new Set(['eip191-secp256k1', 'eip191-secp256k1-eip2098']);
const FORBIDDEN = /^(none|HS\d+)$/i;
/** Each role: the algorithms it may hold, and today's, which it must keep (P-ALGSET-03). */
const ROLES = {
    grid: {
        'google-id-token': { known: JOSE_KNOWN, today: ['RS256'] },
        'ethereum-message': { known: ETH_KNOWN, today: ['eip191-secp256k1', 'eip191-secp256k1-eip2098'] },
    },
    dashboard: {
        google: { known: JOSE_KNOWN, today: ['RS256'] },
        apple: { known: JOSE_KNOWN, today: ['RS256'] },
    },
};

const findings = [];

function checkSet(where, role, set, rule) {
    if (!Array.isArray(set)) { findings.push(`${where}: ${role}: the set is not a list (unbounded)`); return; }
    if (set.length < 2) findings.push(`${where}: ${role}: ${set.length} algorithm(s) — a verifier accepts a set, never one`);
    if (new Set(set).size !== set.length) findings.push(`${where}: ${role}: an algorithm named twice`);
    for (const a of set) {
        if (typeof a !== 'string' || FORBIDDEN.test(a)) findings.push(`${where}: ${role}: "${String(a)}" is never accepted (none / HMAC)`);
        else if (!rule.known.has(a)) findings.push(`${where}: ${role}: unknown algorithm "${a}"`);
    }
    for (const t of rule.today) if (!set.includes(t)) findings.push(`${where}: ${role}: today's algorithm "${t}" is missing (tokens that verify today would stop)`);
}

async function load(rel) {
    try {
        return await import(pathToFileURL(join(ROOT, rel)).href);
    } catch (err) {
        findings.push(`${rel}: cannot load (${err.message.split('\n')[0]})`);
        return null;
    }
}

// 1. The lists.
const grid = await load(GRID_LIST);
if (grid) {
    const sets = grid.ECOSYSTEM_ALGS ?? {};
    for (const [role, rule] of Object.entries(ROLES.grid)) checkSet(GRID_LIST, role, sets[role], rule);
    for (const role of Object.keys(sets)) if (!ROLES.grid[role]) findings.push(`${GRID_LIST}: role "${role}" is not known to this gate (add its rule here)`);
}
const dash = await load(DASH_LIST);
if (dash) {
    const sets = dash.ID_TOKEN_ALGS ?? {};
    for (const [role, rule] of Object.entries(ROLES.dashboard)) checkSet(DASH_LIST, role, sets[role], rule);
    for (const role of Object.keys(sets)) if (!ROLES.dashboard[role]) findings.push(`${DASH_LIST}: provider "${role}" is not known to this gate (add its rule here)`);
}

// 2–4. The verifiers.
function* walk(dir) {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name === '.next' || name === 'dist') continue;
        const p = join(dir, name);
        if (statSync(p).isDirectory()) yield* walk(p);
        else yield p;
    }
}
const rel = (abs) => relative(ROOT, abs).split(sep).join('/');
const TEST = /\.(test|spec)\.[cm]?[jt]sx?$/;
const COMMENT = /^\s*(\/\/|\*|\/\*)/;
const JOSE_NAMES = /\b(jwtVerify|compactVerify|flattenedVerify|generalVerify)\b/;
const JOSE_CALL = /\b(jwtVerify|compactVerify|flattenedVerify|generalVerify)\s*\(/;
const ETH_NAMES = /\b(verifyMessage|recoverAddress|verifyTypedData|recoverPublicKey|recoverMessageAddress)\b/;
const SIWE_VERIFY = /\.verify\s*\(/;

/** The text of a call starting at `start` (the '(' of the call), up to its closing ')'. */
function callText(text, start) {
    let depth = 0;
    for (let i = start; i < text.length; i++) {
        if (text[i] === '(') depth++;
        else if (text[i] === ')' && --depth === 0) return text.slice(start, i + 1);
    }
    return text.slice(start);
}

let verifiers = 0;
for (const dir of ['grid/src', 'dashboard/src', 'steward/src', 'cli/src', 'protocol/src']) {
    for (const abs of walk(join(ROOT, dir))) {
        if (!/\.(ts|tsx|mts|js|mjs)$/.test(abs) || TEST.test(abs)) continue;
        const r = rel(abs);
        const text = readFileSync(abs, 'utf8');
        const importsSiwe = /from\s+['"]siwe['"]/.test(text);
        const lines = text.split('\n');
        let offset = 0;
        lines.forEach((line, i) => {
            const at = offset;
            offset += line.length + 1;
            if (COMMENT.test(line)) return;
            // Outside the two allowed files the names may not appear in code at all, so an aliased
            // import (`import { jwtVerify as v }`), a re-export or a reference passed around is caught
            // as surely as a call.
            const j = JOSE_NAMES.exec(line);
            if (j) {
                verifiers++;
                if (r !== SUITE) {
                    findings.push(`${r}:${i + 1}: ${j[1]} outside ${SUITE} (use verifyEcosystemJwt with a set from ${GRID_LIST})`);
                } else {
                    const c = JOSE_CALL.exec(line);
                    if (c && !/^\s*import\b/.test(line) && !/\bfunction\s+\w*\s*$/.test(line.slice(0, c.index))) {
                        const call = callText(text, at + c.index + c[0].length - 1);
                        if (!/\balgorithms\s*:/.test(call)) findings.push(`${r}:${i + 1}: ${c[1]} without an \`algorithms\` option (accepts whatever the token names)`);
                        else if (/\balgorithms\s*:\s*\[\s*['"`]/.test(call)) findings.push(`${r}:${i + 1}: ${c[1]} pins a literal algorithm (take it from a set)`);
                    }
                }
            }
            const e = ETH_NAMES.exec(line);
            const sv = importsSiwe && SIWE_VERIFY.exec(line);
            if (e || sv) {
                verifiers++;
                if (r !== ETHEREUM) findings.push(`${r}:${i + 1}: Ethereum signature check outside ${ETHEREUM} (use recoverEthereumSigner / verifySiwe)`);
            }
        });
    }
}

// 4. Dashboard Auth.js providers.
const providerDirs = ['dashboard/src', 'steward/src'];
for (const dir of providerDirs) {
    for (const abs of walk(join(ROOT, dir))) {
        if (!/\.(ts|tsx)$/.test(abs) || TEST.test(abs)) continue;
        const text = readFileSync(abs, 'utf8');
        for (const m of text.matchAll(/import\s+(\w+)\s+from\s+['"]next-auth\/providers\/([\w-]+)['"]/g)) {
            const [, local, provider] = m;
            verifiers++;
            if (!ROLES.dashboard[provider]) { findings.push(`${rel(abs)}: Auth.js provider "${provider}" has no algorithm set in ${DASH_LIST}`); continue; }
            const calls = [...text.matchAll(new RegExp(`\\b${local}\\s*\\(`, 'g'))];
            if (calls.length === 0) findings.push(`${rel(abs)}: provider ${local} imported but never configured`);
            for (const c of calls) {
                const call = callText(text, c.index + c[0].length - 1);
                if (!call.includes(`idTokenClient('${provider}')`)) findings.push(`${rel(abs)}: ${local}(…) is configured without client: idTokenClient('${provider}')`);
            }
        }
    }
}
if (!existsSync(join(ROOT, DASH_AUTH))) findings.push(`${DASH_AUTH}: missing`);

// 5. Brain: PyJWT decode with an explicit algorithm list.
for (const abs of walk(join(ROOT, 'brain/src/noesis_brain'))) {
    if (!abs.endsWith('.py')) continue;
    const text = readFileSync(abs, 'utf8');
    for (const m of text.matchAll(/\b(jwt|PyJWS\(\)|PyJWT\(\))\.(decode|decode_complete)\s*\(/g)) {
        verifiers++;
        const call = callText(text, m.index + m[0].length - 1);
        if (!/\balgorithms\s*=/.test(call)) findings.push(`${rel(abs)}: ${m[0]}…) without algorithms= (accepts whatever the token names)`);
    }
}

if (findings.length === 0) {
    console.log(`[check-algorithm-sets] OK — ${verifiers} verifier site(s) take their algorithms from a set; every set holds ≥ 2 known algorithms, today's included, never none/HMAC.`);
    process.exit(0);
}
console.error('[check-algorithm-sets] A VERIFIER PINS ONE ALGORITHM OR ACCEPTS ANY (D-PQC-10):');
for (const f of findings) console.error(`  ${f}`);
console.error(`\nSets live in ${GRID_LIST} and ${DASH_LIST}; verifiers use crypto/suite.ts verifyEcosystemJwt, crypto/ethereum.ts, or idTokenClient().`);
process.exit(1);
