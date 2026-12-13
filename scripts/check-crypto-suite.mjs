#!/usr/bin/env node
/**
 * scripts/check-crypto-suite.mjs — D-PQC-02 (post-quantum plan P1, crypto agility) + Wave-F2 P-SECGATE-02.
 *
 * A signature algorithm is named in ONE module per language:
 *   grid/src/crypto/suite.ts · brain/src/noesis_brain/crypto/suite.py · brain-rs/src/suite.rs
 * (and, for the Grid, its sibling grid/src/crypto/ecosystem.ts: the sets of algorithms accepted from
 * keys someone else chooses, D-PQC-10; scripts/check-algorithm-sets.mjs checks those sets)
 * so moving to ML-DSA (P2) is a change there, not a hunt through the code. This gate fails when
 *   1. an algorithm or curve name appears as a string literal anywhere else in that code, or
 *   2. Grid code outside the suite imports a jose sign/verify/key primitive (across ALL static
 *      named imports, double/backtick quotes, subpath imports, namespace `import * as ... from 'jose'`,
 *      default imports, re-exports, dynamic `import('jose')`, or `require('jose')`), or Brain code
 *      outside the suite imports PyJWT,
 * except the ecosystem-bound files below (keys someone else chooses), each with its reason.
 *
 * Exit 0: clean. Exit 1: a finding (file:line and what).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { stripCommentsPreservingLines } from './check-did-policy-coverage.mjs';

const ROOT = join(fileURLToPath(import.meta.url), '..', '..');

const SUITE_FILES = new Set([
    'grid/src/crypto/suite.ts',
    'grid/src/crypto/ecosystem.ts',
    'brain/src/noesis_brain/crypto/suite.py',
    'brain-rs/src/suite.rs',
]);

/** Files that check keys someone else chooses (not ours to migrate in this module). Empty since
 *  D-PQC-10: Google's ID token is verified by suite.ts `verifyEcosystemJwt` under the set in
 *  crypto/ecosystem.ts. */
const ECOSYSTEM = new Map([]);

const NAMES = ['ES256K', 'ES256', 'ES384', 'ES512', 'EdDSA', 'Ed25519', 'ed25519', 'Ed448', 'P-256',
    'RS256', 'PS256', 'ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87'];
const NAME_RE = new RegExp(`["'\`](${NAMES.map((n) => n.replace(/-/g, '\\-')).join('|')})["'\`]`, 'g');

export const JOSE_FORBIDDEN = [
    'SignJWT', 'jwtVerify', 'CompactSign', 'compactVerify', 'generateKeyPair',
    'importJWK', 'importPKCS8', 'importSPKI', 'FlattenedSign', 'flattenedVerify',
    'GeneralSign', 'generalVerify',
];

// Global matchers across comment-stripped TypeScript source (P-SECGATE-02):
const JOSE_NAMED_RE = /(?:import|export)\s+(?:type\s+)?(?:([A-Za-z_$][\w$]*)\s*,\s*)?\{([^}]*)\}\s*from\s*['"`](jose(?:\/[^'"`]*)?)['"`]/gs;
const JOSE_NAMESPACE_RE = /(?:import|export)\s+(?:type\s+)?\*\s*(?:as\s+([A-Za-z_$][\w$]*)\s+)?from\s*['"`](jose(?:\/[^'"`]*)?)['"`]/g;
const JOSE_DEFAULT_RE = /import\s+(?:type\s+)?([A-Za-z_$][\w$]*)\s+from\s*['"`](jose(?:\/[^'"`]*)?)['"`]/g;
const JOSE_DYNAMIC_RE = /\b(?:import|require)\s*\(\s*['"`](jose(?:\/[^'"`]*)?)['"`]\s*\)/g;
const PYJWT_RE = /^\s*(import jwt\b|from jwt\b)/;

const SCAN = [
    { dir: 'grid/src', ext: '.ts', comment: /^\s*(\/\/|\*|\/\*)/ },
    { dir: 'brain/src/noesis_brain', ext: '.py', comment: /^\s*#/ },
    { dir: 'brain-rs/src', ext: '.rs', comment: /^\s*\/\// },
    { dir: 'brain-rs/server/src', ext: '.rs', comment: /^\s*\/\// },
];

function* walk(dir) {
    for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) yield* walk(p);
        else yield p;
    }
}

function lineNumberAt(src, offset) {
    let line = 1;
    for (let i = 0; i < offset && i < src.length; i++) {
        if (src[i] === '\n') line++;
    }
    return line;
}

export function scanCryptoSuiteSource(text, rel, ext) {
    const findings = [];
    const clean = (ext === '.ts' || ext === '.rs') ? stripCommentsPreservingLines(text) : text;

    clean.split('\n').forEach((line, i) => {
        if (ext === '.py' && /^\s*#/.test(line)) return;
        if (ext === '.rs' && /^\s*(\/\/|\*|\/\*)/.test(line)) return;
        NAME_RE.lastIndex = 0;
        let m;
        while ((m = NAME_RE.exec(line)) !== null) {
            findings.push(`${rel}:${i + 1}: algorithm name "${m[1]}" outside the suite module`);
        }
        if (ext === '.py' && PYJWT_RE.test(line)) {
            findings.push(`${rel}:${i + 1}: PyJWT used outside the suite module`);
        }
    });

    if (ext === '.ts') {
        let m;
        JOSE_NAMED_RE.lastIndex = 0;
        while ((m = JOSE_NAMED_RE.exec(clean)) !== null) {
            const line = lineNumberAt(clean, m.index);
            const defaultBinding = m[1];
            const specifiers = m[2];
            const specifierMod = m[3];
            if (defaultBinding) {
                findings.push(`${rel}:${line}: default import "${defaultBinding}" from jose outside the suite module`);
            }
            if (specifierMod !== 'jose') {
                findings.push(`${rel}:${line}: subpath import "${specifierMod}" from jose outside the suite module`);
            }
            const used = specifiers
                .split(',')
                .map((s) => s.replace(/^\s*type\s+/, '').split(/\s+as\s+/)[0].trim())
                .filter(Boolean);
            for (const u of used) {
                if (JOSE_FORBIDDEN.includes(u)) {
                    findings.push(`${rel}:${line}: imports jose ${u} outside the suite module`);
                }
            }
        }

        JOSE_NAMESPACE_RE.lastIndex = 0;
        while ((m = JOSE_NAMESPACE_RE.exec(clean)) !== null) {
            const line = lineNumberAt(clean, m.index);
            findings.push(`${rel}:${line}: namespace import/re-export from "${m[2]}" outside the suite module`);
        }

        JOSE_DEFAULT_RE.lastIndex = 0;
        while ((m = JOSE_DEFAULT_RE.exec(clean)) !== null) {
            const line = lineNumberAt(clean, m.index);
            findings.push(`${rel}:${line}: default import "${m[1]}" from "${m[2]}" outside the suite module`);
        }

        JOSE_DYNAMIC_RE.lastIndex = 0;
        while ((m = JOSE_DYNAMIC_RE.exec(clean)) !== null) {
            const line = lineNumberAt(clean, m.index);
            findings.push(`${rel}:${line}: dynamic import/require of "${m[1]}" outside the suite module`);
        }
    }

    return findings;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
    const findings = [];
    let scanned = 0;
    for (const { dir, ext } of SCAN) {
        for (const abs of walk(join(ROOT, dir))) {
            if (!abs.endsWith(ext)) continue;
            const rel = relative(ROOT, abs).split(sep).join('/');
            if (SUITE_FILES.has(rel) || ECOSYSTEM.has(rel)) continue;
            scanned++;
            const text = readFileSync(abs, 'utf8');
            findings.push(...scanCryptoSuiteSource(text, rel, ext));
        }
    }

    if (findings.length === 0) {
        console.log(`[check-crypto-suite] OK — ${scanned} files; algorithms are named only in the suite modules (${ECOSYSTEM.size} ecosystem files exempt).`);
        process.exit(0);
    }
    console.error('[check-crypto-suite] SIGNATURE ALGORITHMS OUTSIDE THE SUITE MODULE (D-PQC-02):');
    for (const f of findings) console.error(`  ${f}`);
    console.error('\nUse the suite module of that language (grid/src/crypto/suite.ts, brain/src/noesis_brain/crypto/suite.py, brain-rs/src/suite.rs).');
    process.exit(1);
}
