#!/usr/bin/env node
/**
 * scripts/check-no-silent-catch.mjs
 *
 * CI gate blocking silent `.catch` regressions across all of `grid/src/`:
 *   1. `no-silent-catch-console`: `.catch(err => console.{warn,log,debug,error}(...))`
 *      (single-line or block form). Use structured Pino `logger.warn`/`logger.error`
 *      per Phase 31 OBS-03 (D-31-B3).
 *   2. `no-silent-catch-bound-console`: `.catch(console.{warn,log,debug,error})`.
 *   3. `no-silent-catch-empty`: `.catch(() => {})` or `.catch(() => { /* comment only *\/ })`
 *      that silently swallows rejections without logging or explicit fallback value.
 *
 * Exit codes:
 *   0 — clean: no silent catch patterns found across grid/src/.
 *   1 — at least one violation found; output identifies file:line:rule:text.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();

const SCAN_DIRS = [
    join(ROOT, 'grid', 'src'),
];

const EXCLUDE_FILE_PATTERNS = [/\.test\.ts$/, /\.d\.ts$/];
const EXCLUDE_DIR_NAMES = new Set(['node_modules', 'dist', 'build', '.next']);

// Line-level rules:
//   - `.catch(err => console.warn(...))` / `.catch((err) => { console.error(...); })`
//   - `.catch(console.warn)`
//   - `.catch(() => {})` / `.catch((_err) => {})`
const LINE_RULES = [
    {
        name: 'no-silent-catch-console',
        re: /\.catch\s*\(\s*\(?\s*[a-zA-Z_$][\w$]*(?:\s*:\s*[^)]+)?\s*\)?\s*=>\s*\{?\s*console\.(?:warn|log|debug|error)\b/,
    },
    {
        name: 'no-silent-catch-bound-console',
        re: /\.catch\s*\(\s*console\.(?:warn|log|debug|error)\b/,
    },
    {
        name: 'no-silent-catch-empty',
        re: /\.catch\s*\(\s*\(?\s*(?:[a-zA-Z_$][\w$]*(?:\s*:\s*[^)]+)?)?\s*\)?\s*=>\s*\{\s*\}\s*\)/,
    },
];

// Multi-line rules scanned against comment-stripped file text (preserving line numbers):
//   - `.catch((err) => {\n  console.error(...);\n})`
//   - `.catch(() => {\n  // only comments\n})`
const MULTILINE_RULES = [
    {
        name: 'no-silent-catch-console',
        re: /\.catch\s*\(\s*\(?\s*[a-zA-Z_$][\w$]*(?:\s*:\s*[^)]+)?\s*\)?\s*=>\s*\{?\s*console\.(?:warn|log|debug|error)\b/g,
    },
    {
        name: 'no-silent-catch-empty',
        re: /\.catch\s*\(\s*\(?\s*(?:[a-zA-Z_$][\w$]*(?:\s*:\s*[^)]+)?)?\s*\)?\s*=>\s*\{\s*\}\s*\)/g,
    },
];

function stripCommentsPreserveLines(source) {
    // Strip /* ... */ while preserving newlines, and strip // ... to end-of-line.
    return source
        .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
        .replace(/\/\/[^\n]*/g, '');
}

function lineNumberAt(text, index) {
    let line = 1;
    for (let i = 0; i < index; i++) {
        if (text.charCodeAt(i) === 10) line++;
    }
    return line;
}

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
            if (EXCLUDE_DIR_NAMES.has(e.name)) continue;
            yield* walkDir(p);
        } else if (e.isFile() && /\.(ts|mjs|js)$/.test(e.name)) {
            if (EXCLUDE_FILE_PATTERNS.some((re) => re.test(p))) continue;
            yield p;
        }
    }
}

function scanFile(filePath) {
    const text = readFileSync(filePath, 'utf8');
    const lines = text.split('\n');
    const rel = relative(ROOT, filePath);
    const seen = new Set();
    const violations = [];

    const addViolation = (line, rule, snippet) => {
        const key = `${line}:${rule}`;
        if (seen.has(key)) return;
        seen.add(key);
        violations.push({ file: rel, line, rule, text: snippet });
    };

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const trimmed = line.trim();
        if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) {
            continue;
        }
        for (const { name, re } of LINE_RULES) {
            re.lastIndex = 0;
            if (re.test(line)) {
                addViolation(i + 1, name, trimmed);
            }
        }
    }

    const stripped = stripCommentsPreserveLines(text);
    for (const { name, re } of MULTILINE_RULES) {
        re.lastIndex = 0;
        let match;
        while ((match = re.exec(stripped)) !== null) {
            const lineNum = lineNumberAt(stripped, match.index);
            addViolation(lineNum, name, (lines[lineNum - 1] ?? '').trim());
        }
    }

    return violations;
}

// ── Run scan ─────────────────────────────────────────────────────────────────
const allViolations = [];
for (const dir of SCAN_DIRS) {
    for (const file of walkDir(dir)) {
        allViolations.push(...scanFile(file));
    }
}

if (allViolations.length === 0) {
    console.log('[check-no-silent-catch] OK — no silent .catch(() => {}) or .catch(...console.*) patterns in grid/src/');
    process.exit(0);
}

console.error('[check-no-silent-catch] VIOLATIONS FOUND:');
console.error('  file:line  rule  text');
for (const v of allViolations) {
    console.error(`  ${v.file}:${v.line}:${v.rule}:${v.text}`);
}
console.error('');
console.error('Replace silent empty `.catch(() => {})` or `.catch(...console.*)` handlers with');
console.error('structured Pino logging (`logger.warn`/`logger.error`) per Phase 31 OBS-03 (D-31-B3).');
process.exit(1);
