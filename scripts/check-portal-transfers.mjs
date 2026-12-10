#!/usr/bin/env node
/**
 * D-MONEY-01 gate: the Portal sends money only where the person chooses the recipient.
 *
 * P-TIP-01: no dashboard source outside ALLOWED names a wallet transfer hook or action
 * (useWriteContract, useSendTransaction, writeContract, sendTransaction and their Async forms).
 * P-TIP-02: a source is flagged exactly when one of those words appears in it as a whole
 * identifier (identifier characters: letters, digits, "_" and "$").
 *
 * Why: the chat tip panel sent real mainnet USDT to a placeholder address (0x…0001) when no
 * treasury address was configured, and a tip to a platform address would be custody, which
 * D-MONEY-01 forbids. The panel is gone; this gate keeps any new send path out until one is
 * built and reviewed.
 *
 * Tests are not scanned (they may mock the hooks).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const TRANSFER_WORDS = [
    'useWriteContract',
    'useSendTransaction',
    'writeContract',
    'writeContractAsync',
    'sendTransaction',
    'sendTransactionAsync',
];

/** Paths relative to the repo root, "/"-separated. */
export const ALLOWED = new Map([
    ['dashboard/src/components/portal/WalletPanel.tsx', 'the person types the recipient address and signs in their own wallet'],
    ['dashboard/src/app/portal/nous/spawn/StepPay.tsx', 'spawn fee in mainnet USDT to a configured treasury: known D-MONEY-01 conflict, its own fix'],
]);

const IDENT = /[A-Za-z0-9_$]/;

/** Every transfer word that appears in `src` as a whole identifier, in order of first appearance. */
export function transferWords(src) {
    const found = [];
    const re = /[A-Za-z0-9_$]+/g;
    for (const m of src.matchAll(re)) {
        if (TRANSFER_WORDS.includes(m[0]) && !found.includes(m[0])) found.push(m[0]);
    }
    return found;
}

/** Files (path → source) that name a transfer word and are not allowed. */
export function violations(files, allowed = ALLOWED) {
    const out = [];
    for (const [path, src] of files) {
        const words = transferWords(src);
        if (words.length > 0 && !allowed.has(path)) out.push({ path, words });
    }
    return out;
}

function sources(dir, root) {
    const out = [];
    for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) {
            if (e.name === 'node_modules' || e.name === '__tests__') continue;
            out.push(...sources(p, root));
        } else if (/\.(ts|tsx|js|jsx|mjs)$/.test(e.name) && !/\.(test|spec)\./.test(e.name)) {
            out.push([relative(root, p).split(sep).join('/'), readFileSync(p, 'utf8')]);
        }
    }
    return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
    const files = sources(join(root, 'dashboard', 'src'), root);
    const bad = violations(files);
    if (bad.length > 0) {
        for (const v of bad) console.error(`[check-portal-transfers] ${v.path}: ${v.words.join(', ')}`);
        console.error('[check-portal-transfers] FAIL — the Portal may start a wallet transfer only where the person chooses the recipient (D-MONEY-01). Allowed files are listed in scripts/check-portal-transfers.mjs.');
        process.exit(1);
    }
    console.log(`[check-portal-transfers] OK — ${files.length} files, transfers only in: ${[...ALLOWED.keys()].join(', ')}`);
}
