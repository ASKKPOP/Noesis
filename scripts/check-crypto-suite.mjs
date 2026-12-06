#!/usr/bin/env node
/**
 * scripts/check-crypto-suite.mjs — D-PQC-02 (post-quantum plan P1, crypto agility).
 *
 * A signature algorithm is named in ONE module per language:
 *   grid/src/crypto/suite.ts · brain/src/noesis_brain/crypto/suite.py · brain-rs/src/suite.rs
 * (and, for the Grid, its sibling grid/src/crypto/ecosystem.ts: the sets of algorithms accepted from
 * keys someone else chooses, D-PQC-10; scripts/check-algorithm-sets.mjs checks those sets)
 * so moving to ML-DSA (P2) is a change there, not a hunt through the code. This gate fails when
 *   1. an algorithm or curve name appears as a string literal anywhere else in that code, or
 *   2. Grid code outside the suite imports a jose sign/verify/key primitive, or Brain code outside
 *      the suite imports PyJWT,
 * except the ecosystem-bound files below (keys someone else chooses), each with its reason.
 *
 * Exit 0: clean. Exit 1: a finding (file:line and what).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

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
const NAME_RE = new RegExp(`["'\`](${NAMES.map((n) => n.replace('-', '\\-')).join('|')})["'\`]`);
const JOSE_RE = /import\s*\{([^}]*)\}\s*from\s*'jose'/s;
const JOSE_FORBIDDEN = ['SignJWT', 'jwtVerify', 'CompactSign', 'compactVerify', 'generateKeyPair',
    'importJWK', 'importPKCS8', 'importSPKI', 'FlattenedSign', 'flattenedVerify', 'GeneralSign', 'generalVerify'];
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

const findings = [];
let scanned = 0;
for (const { dir, ext, comment } of SCAN) {
    for (const abs of walk(join(ROOT, dir))) {
        if (!abs.endsWith(ext)) continue;
        const rel = relative(ROOT, abs).split(sep).join('/');
        if (SUITE_FILES.has(rel) || ECOSYSTEM.has(rel)) continue;
        scanned++;
        const text = readFileSync(abs, 'utf8');
        text.split('\n').forEach((line, i) => {
            if (comment.test(line)) return;
            const m = NAME_RE.exec(line);
            if (m) findings.push(`${rel}:${i + 1}: algorithm name "${m[1]}" outside the suite module`);
            if (ext === '.py' && PYJWT_RE.test(line)) findings.push(`${rel}:${i + 1}: PyJWT used outside the suite module`);
        });
        if (ext === '.ts') {
            const imp = JOSE_RE.exec(text);
            if (imp) {
                const used = imp[1].split(',').map((s) => s.replace(/^\s*type\s+/, '').split(/\s+as\s+/)[0].trim());
                for (const u of used) {
                    if (JOSE_FORBIDDEN.includes(u)) findings.push(`${rel}: imports jose ${u} outside the suite module`);
                }
            }
        }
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
