#!/usr/bin/env node
/**
 * scripts/check-no-placeholder-dids.mjs
 *
 * Deterministic CI gate for "No mock/hardcode in product"
 * (potato-method-audit-2026-11.md Correction Log & Recommended Order #2):
 *   Product source files across grid/src, dashboard/src, protocol/src, and brain/src
 *   must NEVER embed placeholder, stub, mock, fake, dummy, example, or all-zero
 *   DID literals (`did:noesis:...`, `did:civic:...`, `did:gov:...`) or 64-zero
 *   placeholder SHA-256 digests (`0000...0000`).
 *
 * Pure Node stdlib so it runs in `rig-invariants.yml` before `npm ci`.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, posix, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(import.meta.url), '..', '..');
const SCAN_ROOTS = ['grid/src', 'dashboard/src', 'protocol/src', 'brain/src'];

const CODE_EXT_RE = /\.(?:ts|tsx|js|mjs|cjs|py)$/;
const TEST_FILE_RE = /(?:\.(?:test|spec)\.(?:ts|tsx|js|mjs|cjs)$|\/__tests__\/|\/test\/|\/tests\/|\/test_[^/]+\.py$)/;

// Quoted DID literal carrying placeholder/stub/mock/fake/dummy/example/todo/changeme/all-zeros markers.
const PLACEHOLDER_DID_RE =
    /['"`]did:(?:noesis|civic|gov):[a-z0-9_:\-]*(?:placeholder|stub|mock|fake|dummy|example|todo|changeme|000000)[a-z0-9_:\-]*['"`]/i;

// Quoted 64-zero SHA-256 hex digest placeholder (with or without 0x prefix), excluding Ethereum's 40-hex zero address.
const ZERO_HEX64_RE = /['"`](?:0x)?0{64}['"`]/;

function walk(dir, acc = []) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (
            entry.name === 'node_modules' ||
            entry.name === 'dist' ||
            entry.name === '.next' ||
            entry.name === '__pycache__'
        ) {
            continue;
        }
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
            walk(full, acc);
        } else if (entry.isFile() && CODE_EXT_RE.test(entry.name)) {
            const rel = relative(ROOT, full).split(sep).join(posix.sep);
            if (!TEST_FILE_RE.test(rel)) {
                acc.push({ full, rel });
            }
        }
    }
    return acc;
}

function stripLineComment(line, isPython) {
    const trimmed = line.trimStart();
    if (isPython) {
        return trimmed.startsWith('#') ? '' : line;
    }
    if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) {
        return '';
    }
    return line;
}

const violations = [];
let scanned = 0;

for (const rootRel of SCAN_ROOTS) {
    for (const { full, rel } of walk(join(ROOT, rootRel))) {
        scanned++;
        const isPython = rel.endsWith('.py');
        const lines = readFileSync(full, 'utf8').split('\n');
        let inPyDocstring = false;
        let inJsBlockComment = false;

        for (let i = 0; i < lines.length; i++) {
            const raw = lines[i];
            if (isPython) {
                const triple = raw.match(/"""|'''/g);
                if (triple && triple.length % 2 === 1) {
                    inPyDocstring = !inPyDocstring;
                    continue;
                }
                if (inPyDocstring) continue;
            } else {
                if (inJsBlockComment) {
                    if (raw.includes('*/')) inJsBlockComment = false;
                    continue;
                }
                if (raw.trimStart().startsWith('/*') && !raw.includes('*/')) {
                    inJsBlockComment = true;
                    continue;
                }
            }

            const code = stripLineComment(raw, isPython);
            if (!code) continue;

            const mDid = code.match(PLACEHOLDER_DID_RE);
            if (mDid) {
                violations.push(`${rel}:${i + 1}: placeholder/stub DID literal ${mDid[0]} forbidden in product source`);
                continue;
            }
            const mHex = code.match(ZERO_HEX64_RE);
            if (mHex) {
                violations.push(`${rel}:${i + 1}: 64-zero placeholder hash ${mHex[0]} forbidden in product source`);
            }
        }
    }
}

if (violations.length > 0) {
    console.error('[check-no-placeholder-dids] FAIL — placeholder DID or zero-hash literals found in product source:');
    for (const v of violations) {
        console.error(`  - ${v}`);
    }
    process.exit(1);
}

console.log(`[check-no-placeholder-dids] OK — ${scanned} product source file(s) free of placeholder DIDs and zero-hashes.`);
