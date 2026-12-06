#!/usr/bin/env node
/**
 * scripts/check-civic-did-issuance-path.mjs
 *
 * Phase 37 / REG-06 / D-V3-33 — Portal-gating constitutional CI gate.
 *
 * Enforces that the four Phase 37 audit producers
 *   - append-registry-civic-did-issued
 *   - append-registry-civic-did-revoked
 *   - append-registry-business-did-registered
 *   - append-registry-business-did-dissolved
 * are imported ONLY by approved registry service files. This is the
 * constitutional invariant carried in CLAUDE.md: any Civic-DID issuance,
 * revocation, business-registration, or dissolution code path that
 * routes around the DID Registry breaks D-V3-33 and is a build failure.
 *
 * APPROVED_IMPORTERS:
 *   - grid/src/api/routes/registry.ts          (HTTP route handlers)
 *   - grid/src/civic-registry/civic-did-store.ts (anticipated v3.x — forward-compat)
 *   - grid/src/civic-registry/business-did-store.ts (anticipated v3.x — forward-compat)
 *
 * Self-references in the producer files themselves are ignored
 * (filename matches its module name).
 *
 * Comment-only references (e.g. broadcast-allowlist.ts documenting which
 * sole-producer emits each event) are intentionally excluded: only lines
 * that are not pure // comments are checked. This prevents false-positives
 * from documentation comments that mention the producer file path.
 *
 * D-PQC-11 (re-issuing credentials made before D-PQC-03) adds two rules, so a re-issue can change
 * nothing but a credential's proof and can never be a second issuance path:
 *   - a credential body is built (buildCivicDidVc / buildBusinessDidVc) only by the issuance
 *     routes (ISSUERS); civic-registry/reissue.ts re-signs the bytes the old proof signed instead;
 *   - SQL that writes credential_json appears only in the two registry stores, and there every
 *     UPDATE of it is the proof-only form: `SET credential_json = JSON_SET(credential_json,
 *     '$.proof', CAST(? AS JSON))` and nothing else, WHERE the row is in force (`status = 'active'`,
 *     and `frozen = 0` for a Civic-DID) and still holds the credential read (`credential_json =
 *     CAST(? AS JSON)`). A revoked, frozen or dissolved credential is never written, and REPLACE INTO
 *     is refused outright.
 *
 * Exit codes:
 *   0 — clean: no unauthorized importers, builders or credential writes.
 *   1 — at least one violation; output identifies file → import token (or rule).
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, basename } from 'node:path';

const ROOT = process.cwd();
const SCAN_ROOT = join(ROOT, 'grid', 'src');

const FORBIDDEN_IMPORT_TOKENS = [
    'append-registry-civic-did-issued',
    // NOTE: 'append-registry-civic-did-issued' above prefix-matches the human
    // variant 'append-registry-civic-did-issued-human' too — both are guarded.
    'append-registry-civic-did-revoked',
    'append-registry-business-did-registered',
    'append-registry-business-did-dissolved',
];

const APPROVED_IMPORTERS = new Set([
    'grid/src/api/routes/registry.ts',
    'grid/src/civic-registry/civic-did-store.ts',
    'grid/src/civic-registry/business-did-store.ts',
    // Human Civic-DID application pipeline (2026-06-10) — the D-V3-33
    // Portal → Polis → Registry route for HUMAN citizens. Issues
    // registry.civic_did_issued_human only after charter review approves.
    'grid/src/api/portal/civic.ts',
]);

const PRODUCER_FILES = new Set([
    'grid/src/audit/append-registry-civic-did-issued.ts',
    'grid/src/audit/append-registry-civic-did-issued-human.ts',
    'grid/src/audit/append-registry-civic-did-revoked.ts',
    'grid/src/audit/append-registry-business-did-registered.ts',
    'grid/src/audit/append-registry-business-did-dissolved.ts',
]);

// D-PQC-11: only these build a credential body (the two issuance routes; vc-builder defines them).
const ISSUERS = new Set([
    'grid/src/api/routes/registry.ts',
    'grid/src/api/portal/civic.ts',
    'grid/src/civic-registry/vc-builder.ts',
]);
const BUILDER_CALL = /\bbuild(?:Civic|Business)DidVc\s*\(/;
// D-PQC-11: only these write credential_json, and every UPDATE of it there sets `$.proof` only.
const REGISTRY_STORES = new Set([
    'grid/src/civic-registry/civic-did-store.ts',
    'grid/src/civic-registry/business-did-store.ts',
]);
const CREDENTIAL_WRITE = /\b(?:UPDATE|INSERT\s+INTO|REPLACE\s+INTO)\s+(civic_did_registry|business_did_registry)\b[^`]*/gi;
const PROOF_ONLY = /^UPDATE\s+(civic_did_registry|business_did_registry)\s+SET\s+credential_json\s*=\s*JSON_SET\(\s*credential_json\s*,\s*'\$\.proof'\s*,\s*CAST\(\s*\?\s+AS\s+JSON\s*\)\s*\)\s+WHERE\s([\s\S]*)$/i;

/** The D-PQC-11 violations of one file's code (comment lines already removed). */
function credentialViolations(rel, code) {
    const out = [];
    if (BUILDER_CALL.test(code) && !ISSUERS.has(rel)) out.push('builds a credential outside the issuance routes');
    for (const m of code.matchAll(CREDENTIAL_WRITE)) {
        const stmt = m[0].trim();
        if (!/\bcredential_json\b/i.test(stmt)) continue;
        if (!REGISTRY_STORES.has(rel)) { out.push(`writes credential_json outside the registry stores: ${stmt.split('\n')[0]}`); continue; }
        if (/^INSERT\s+INTO/i.test(stmt)) continue;
        const p = stmt.match(PROOF_ONLY);
        const where = p ? p[2] : '';
        const ok = p !== null
            && /\bstatus\s*=\s*'active'/i.test(where)
            && /\bcredential_json\s*=\s*CAST\(\s*\?\s+AS\s+JSON\s*\)/i.test(where)
            && (p[1].toLowerCase() !== 'civic_did_registry' || /\bfrozen\s*=\s*0\b/i.test(where));
        if (!ok) out.push(`a write of credential_json that is not the proof-only re-issue: ${stmt.split('\n')[0]}`);
    }
    return out;
}

const EXCLUDE_DIR_NAMES = new Set(['node_modules', 'dist', 'build', '.next']);
const EXCLUDE_FILE_PATTERNS = [/\.test\.ts$/, /\.d\.ts$/];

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
        } else if (e.isFile() && /\.ts$/.test(e.name)) {
            if (EXCLUDE_FILE_PATTERNS.some((re) => re.test(p))) continue;
            yield p;
        }
    }
}

/**
 * Returns true if a non-comment line in the file contains the given token.
 * A line is considered a pure comment if its first non-whitespace characters are '//'
 * or if it is inside a block comment (starts after a leading ' *').
 * For simplicity we only strip single-line '//' and ' * ' block-comment lines.
 */
function fileHasNonCommentToken(text, token) {
    const lines = text.split('\n');
    for (const line of lines) {
        const trimmed = line.trimStart();
        // Skip pure single-line comments and block-comment continuation lines.
        if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) {
            continue;
        }
        if (trimmed.includes(token)) return true;
    }
    return false;
}

function scanFile(filePath) {
    const rel = relative(ROOT, filePath);
    const text = readFileSync(filePath, 'utf8');
    const code = text.split('\n').filter((line) => {
        const t = line.trimStart();
        return !(t.startsWith('//') || t.startsWith('*') || t.startsWith('/*'));
    }).join('\n');
    const violations = credentialViolations(rel, code).map((token) => ({ file: rel, token }));
    if (PRODUCER_FILES.has(rel)) return violations;
    if (APPROVED_IMPORTERS.has(rel)) return violations;
    for (const token of FORBIDDEN_IMPORT_TOKENS) {
        if (fileHasNonCommentToken(text, token)) {
            violations.push({ file: rel, token });
        }
    }
    return violations;
}

const allViolations = [];
const filesScanned = [];
for (const file of walkDir(SCAN_ROOT)) {
    filesScanned.push(relative(ROOT, file));
    allViolations.push(...scanFile(file));
}

if (allViolations.length === 0) {
    console.log(
        `[check-civic-did-issuance-path] OK — ${filesScanned.length} files scanned; ` +
        `APPROVED_IMPORTERS (${APPROVED_IMPORTERS.size}) and PRODUCER_FILES (${PRODUCER_FILES.size}) ` +
        `are the only paths permitted to reference append-registry-*; credentials are built only by ` +
        `${ISSUERS.size - 1} issuance routes and re-issue writes only their proof (D-PQC-11).`,
    );
    process.exit(0);
}

console.error('[check-civic-did-issuance-path] VIOLATIONS FOUND:');
console.error('  file → forbidden-import-token');
for (const v of allViolations) {
    console.error(`  ${v.file} → ${v.token}`);
}
console.error('');
console.error('D-V3-33 Portal-gating invariant: only the DID Registry service may emit registry.* audit events.');
console.error('Approved importers:');
for (const a of APPROVED_IMPORTERS) console.error(`  ${a}`);
console.error('');
console.error('To fix: move the import to grid/src/api/routes/registry.ts (or expand APPROVED_IMPORTERS in');
console.error('scripts/check-civic-did-issuance-path.mjs WITH a code-review justification documenting the new');
console.error('constitutional carve-out).');
console.error('');
console.error('D-PQC-11: a credential is built only by the issuance routes, and a re-issue writes only');
console.error("`$.proof`, on a row in force that still holds the credential read (see the header of this script).");
console.error('');
console.error('D-V3-33 Portal-gating invariant is a constitutional requirement. See CLAUDE.md for details.');
process.exit(1);
