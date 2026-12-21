#!/usr/bin/env node
/**
 * scripts/pqc-inventory.mjs — D-PQC-10 (post-quantum plan P4, the ecosystem watch).
 *
 * Scans the shipped code and the deploy files for cryptography and prints one row per
 * (file, algorithm family) with its class, the same classes as the post-quantum analysis
 * (noesiis.com/reports/noesis-post-quantum-crypto-analysis-2026-12-05.html, section 3):
 *   own   quantum-vulnerable, our code (we choose the algorithm)
 *   eco   quantum-vulnerable, an ecosystem chooses (Google, Apple, Ethereum, WebPKI, OpenSSH…)
 *   hyb   post-quantum or hybrid post-quantum, live or available
 *   safe  symmetric or hash, stays
 * The output is sorted and has no line numbers, so it only changes when a use is added or removed.
 *
 *   node scripts/pqc-inventory.mjs            print the table and the counts
 *   node scripts/pqc-inventory.mjs --write    rewrite the baseline (.planning/implementation/pqc-inventory.tsv):
 *                                             every row but the 'safe' ones
 *   node scripts/pqc-inventory.mjs --check    CI: fail on an 'own' or 'eco' row missing from the baseline
 *                                             (a quantum-vulnerable use nobody reviewed) or on an
 *                                             unclassified row; new 'hyb' rows and removed rows are notes
 *
 * Re-run it each quarter and compare with the analysis (.planning/implementation/pqc-ecosystem-watch.md).
 * It finds names and library calls, not meaning: a review still reads each new row.
 */
import { readFileSync, readdirSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { join, relative, sep, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(import.meta.url), '..', '..');
const BASELINE = '.planning/implementation/pqc-inventory.tsv';

/** Where shipped code and deploy configuration live. Tests are not scanned. */
const DIRS = [
    { dir: 'grid/src', ext: ['.ts'] },
    { dir: 'dashboard/src', ext: ['.ts', '.tsx'] },
    { dir: 'cli/src', ext: ['.ts'] },
    { dir: 'protocol/src', ext: ['.ts'] },
    { dir: 'brain/src/noesis_brain', ext: ['.py'] },
    { dir: 'brain-rs/src', ext: ['.rs'] },
    { dir: 'brain-rs/server/src', ext: ['.rs'] },
    { dir: 'contracts/src', ext: ['.sol'] },
    { dir: 'apps/nous-mac/Sources', ext: ['.swift'] },
    { dir: 'docker', ext: ['', '.conf', '.template', '.sh'] },
];
const FILES = [
    'deploy.sh', 'docker-compose.yml', 'docker-compose.prod.yml', 'docker-compose.aws.yml', 'docker-compose.brain.yml',
    'scripts/session-msg.sh', 'apps/nous-mac/build.sh',
    'grid/package.json', 'dashboard/package.json', 'protocol/package.json', 'brain/pyproject.toml',
    'brain-rs/Cargo.toml', 'brain-rs/server/Cargo.toml',
];
const SKIP = new Set(['node_modules', '.next', 'dist', 'target', '__pycache__', 'test', 'tests', '__tests__']);
const TEST_FILE = /\.(test|spec|property\.test)\.[cm]?[jt]sx?$|(^|\/)test_[^/]*\.py$/;

/**
 * Pattern → algorithm family and class. Order does not matter; one line may hit several.
 * class '?' means the name alone does not say who chooses the algorithm: such a row must be
 * classified in CLASSIFY below, or --check fails.
 */
const PATTERNS = [
    { re: /['"`](ES256|ES384|ES512|P-256)['"`]|\bP256\.Signing\b|\bSECP256R1\b/, alg: 'P-256 ECDSA', cls: 'own' },
    { re: /['"`](EdDSA|Ed25519|ed25519|Ed448)['"`]|\bCurve25519\.Signing\b|\bnacl\.signing\b|\bSigningKey\b|\bVerifyKey\b|\bed25519_dalek\b|\b@noble\/ed25519\b|\bED25519\b/, alg: 'Ed25519', cls: 'own' },
    { re: /['"`](RS256|RS384|RS512|PS256|PS384|PS512)['"`]|\bRSA-2048\b|\bssh-rsa\b/, alg: 'RSA', cls: 'eco' },
    { re: /\bsecp256k1\b|\bverifyMessage\b|\brecoverAddress\b|\bverifyTypedData\b|\bsignMessage(Async)?\b|\bSiweMessage\b|\becrecover\b|\bECDSALite\b|\bnew Wallet\(|\bWallet\.createRandom\b|\bfrom ['"]siwe['"]|"siwe":|"ethers":|"viem":|\beip191-secp256k1/, alg: 'secp256k1 ECDSA (Ethereum)', cls: 'eco' },
    { re: /['"`]ML-DSA-(44|65|87)['"`]|['"`]ml-dsa-(44|65|87)['"`]|\bML_DSA_(44|65|87)\b|\bMlDsa(44|65|87)\b|\bml_dsa\b/, alg: 'ML-DSA (FIPS 204)', cls: 'hyb' },
    { re: /\bml-kem-?(512|768|1024)\b|\bML-KEM\b|\bMlKem\b|\bml_kem\b|\bX25519MLKEM768\b|\bmlkem768x25519\b/i, alg: 'ML-KEM (FIPS 203)', cls: 'hyb' },
    { re: /\blibsodium\b|\bcrypto_box\b|\bsodium\.|\bnacl\.public\b|\bSealedBox\b|\bPrivateKey\(|\bto_curve25519\b|['"`]x25519['"`]|\bX25519\b|\bcreateECDH\b|\bdiffieHellman\b/, alg: 'X25519 key agreement', cls: 'own' },
    { re: /\bcreateRemoteJWKSet\b|\bnext-auth\/providers\/(google|apple)\b|\bAUTH_APPLE_SECRET\b|\boauth2\/v3\/certs\b/, alg: 'OIDC ID tokens (Google, Apple)', cls: 'eco' },
    { re: /\baiortc\b|\bRTCPeerConnection\b|\bDTLS\b|\bcoturn\b/, alg: 'WebRTC DTLS / TURN', cls: 'eco' },
    { re: /\bKexAlgorithms\b|\bssh\s+-i\b|\bscp\s+-i\b|\.pem\b|\bssh-ed25519\b|\bStrictHostKeyChecking\b/, alg: 'SSH (OpenSSH)', cls: 'eco', ext: ['.sh', '.yml', ''] },
    { re: /\bssl_certificate\b|\bacm\b|\bcertificate_arn\b|\bletsencrypt\b|\bcertbot\b/i, alg: 'WebPKI certificates (TLS)', cls: 'eco' },
    { re: /\bcodesign\b|\bDeveloper ID\b|\bnotarytool\b/, alg: 'Apple code signing', cls: 'eco' },
    { re: /\brustls\b|\baws-lc-rs\b|\baws_lc_rs\b/, alg: 'rustls / aws-lc-rs provider (ML-KEM TLS, ML-DSA)', cls: 'hyb' },
    { re: /\bnode:2[4-9]\b|\btrixie\b/, alg: 'TLS client (OpenSSL 3.5 runtime)', cls: 'hyb', ext: [''] },
    { re: /['"`]sha256['"`]|['"`]SHA-256['"`]|\bsha256\b|\bSha256\b|\bsha2::|\bhashlib\.sha256\b|\bSHA256\b/, alg: 'SHA-256', cls: 'safe' },
    { re: /\bkeccak256\b|\bkeccak\b|\bid\(\s*['"]/, alg: 'Keccak-256', cls: 'safe' },
    { re: /\bblake2b?\b|\bblake3\b|\bBLAKE2b?\b|\bBLAKE3\b|\bgeneric_hash\b|\bcrypto_generichash\b/, alg: 'BLAKE2 / BLAKE3', cls: 'safe' },
    { re: /\bscrypt\b|\bargon2\b|\bpbkdf2\b|\bbcrypt\b/i, alg: 'password hashing (scrypt)', cls: 'safe' },
    { re: /\bcreateHmac\b|\bhmac\b|\bHMAC\b|['"`]HS(256|384|512)['"`]/, alg: 'HMAC', cls: 'safe' },
    { re: /\baes-(128|256)-(gcm|cbc)\b|\bAES-?GCM\b|\bA256GCM\b|\bA256CBC-HS512\b|\bchacha20\b|\bChaCha20\b|\bxsalsa20\b|\bsecretbox\b|\bAUTH_SECRET\b/i, alg: 'symmetric encryption (AES, ChaCha20)', cls: 'safe' },
    { re: /\bcreateSign\b|\bcreateVerify\b|\bcrypto\.subtle\b|\bgenerateKeyPair(Sync)?\b|\bcryptography\.hazmat\b|\bfrom cryptography\b|\bimport jwt\b|\bfrom jwt\b|\bjsonwebtoken\b|\bSecKeyCreateSignature\b/, alg: 'signature primitive (unnamed algorithm)', cls: '?' },
];

/** Files whose algorithm names are about keys someone else chooses (lists the Grid ACCEPTS from an
 *  ecosystem), so their 'own' rows are 'eco'. */
const ECOSYSTEM_FILES = new Set([
    'grid/src/crypto/ecosystem.ts',
    'dashboard/src/lib/ecosystem-algorithms.ts',
]);
/** The class of a '?' row, by file: who chooses the algorithm there. */
const CLASSIFY = new Map([
    ['grid/src/crypto/suite.ts', 'own'],
    ['grid/src/civic/portal-inspector-key.ts', 'own'],
    ['grid/src/civic/crew-inspector.ts', 'own'],
    ['grid/src/whisper/crypto.ts', 'own'],
    // D-PQC-09: hybrid X25519 + ML-KEM-768 (the X25519 half is ours; ML-KEM keeps it safe).
    ['grid/src/whisper/hybrid.ts', 'own'],
    // H4 only converts the registered Brain key for the mandatory hybrid envelope.
    ['grid/src/api/operator/h4-delivery-contract.ts', 'own'],
    ['brain/src/noesis_brain/crypto/hybrid.py', 'own'],
    ['brain/src/noesis_brain/crypto/suite.py', 'own'],
    ['brain/src/noesis_brain/wire/token_manager.py', 'own'],
    ['brain/src/noesis_brain/wire/enrollment.py', 'own'],
    ['brain-rs/src/suite.rs', 'own'],
    ['apps/nous-mac/Sources/NousMac/BrainRelease.swift', 'own'],
    ['protocol/src/identity.ts', 'own'],
    ['protocol/src/identity-proof.ts', 'own'],
    ['protocol/src/security.ts', 'own'],
    ['protocol/src/index.ts', 'own'],
    ['protocol/src/p2p.ts', 'own'],
]);

const COMMENT = {
    '.ts': /^\s*(\/\/|\*|\/\*)/, '.tsx': /^\s*(\/\/|\*|\/\*|\{\/\*)/, '.py': /^\s*#/, '.rs': /^\s*\/\//, '.sol': /^\s*(\/\/|\*|\/\*)/,
    '.swift': /^\s*(\/\/|\*|\/\*)/, '.sh': /^\s*#/, '.yml': /^\s*#/, '.toml': /^\s*#/, '.conf': /^\s*#/, '.template': /^\s*#/, '': /^\s*#/,
    '.json': /^$/,
};
function extOf(name) {
    if (name.startsWith('Dockerfile')) return '';
    const m = /\.[a-z]+$/.exec(name);
    return m ? m[0] : '';
}
function* walk(dir) {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir).sort()) {
        if (SKIP.has(name)) continue;
        const p = join(dir, name);
        if (statSync(p).isDirectory()) yield* walk(p);
        else yield p;
    }
}
const toRel = (abs) => relative(ROOT, abs).split(sep).join('/');

export function scan(root = ROOT) {
    const files = [];
    for (const { dir, ext } of DIRS) {
        for (const abs of walk(join(root, dir))) {
            const rel = relative(root, abs).split(sep).join('/');
            if (TEST_FILE.test(rel)) continue;
            if (ext.includes(extOf(basename(abs)))) files.push(rel);
        }
    }
    for (const f of FILES) if (existsSync(join(root, f))) files.push(f);
    const rows = new Map();
    for (const rel of files) {
        const ext = extOf(basename(rel));
        const comment = COMMENT[ext] ?? /^\s*#/;
        const text = readFileSync(join(root, rel), 'utf8');
        for (const line of text.split('\n')) {
            if (comment.test(line)) continue;
            for (const p of PATTERNS) {
                if (p.ext && !p.ext.includes(ext)) continue;
                if (!p.re.test(line)) continue;
                let cls = p.cls;
                if (cls === 'own' && ECOSYSTEM_FILES.has(rel)) cls = 'eco';
                if (cls === '?') cls = CLASSIFY.get(rel) ?? '?';
                rows.set(`${rel}\t${p.alg}`, cls);
            }
        }
    }
    return [...rows.entries()].map(([k, cls]) => { const [file, alg] = k.split('\t'); return { file, alg, cls }; })
        .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.alg < b.alg ? -1 : a.alg > b.alg ? 1 : 0));
}

export function toTsv(rows) {
    return ['# D-PQC-10 cryptography inventory baseline — written by `node scripts/pqc-inventory.mjs --write`; review every change.',
        '# file\talgorithm\tclass', ...rows.map((r) => `${r.file}\t${r.alg}\t${r.cls}`)].join('\n') + '\n';
}

export function parseTsv(text) {
    return text.split('\n').filter((l) => l && !l.startsWith('#')).map((l) => { const [file, alg, cls] = l.split('\t'); return { file, alg, cls }; });
}

/** The classes the baseline keeps, and the ones whose new rows fail the check (quantum-vulnerable). */
export const KEPT = new Set(['own', 'eco', 'hyb']);
export const GATED = new Set(['own', 'eco']);

/** Against a baseline: quantum-vulnerable rows not in it (or whose class changed), unclassified
 *  rows, new post-quantum rows (a note), and baseline rows no longer found (a note). */
export function diff(rows, baseline) {
    const base = new Map(baseline.map((r) => [`${r.file}\t${r.alg}`, r.cls]));
    const now = new Set(rows.map((r) => `${r.file}\t${r.alg}`));
    const fresh = rows.filter((r) => KEPT.has(r.cls) && base.get(`${r.file}\t${r.alg}`) !== r.cls);
    return {
        added: fresh.filter((r) => GATED.has(r.cls)),
        addedPq: fresh.filter((r) => !GATED.has(r.cls)),
        unclassified: rows.filter((r) => r.cls === '?'),
        removed: baseline.filter((r) => !now.has(`${r.file}\t${r.alg}`)),
    };
}

function main(argv) {
    const rows = scan();
    if (argv.includes('--write')) {
        const bad = rows.filter((r) => r.cls === '?');
        if (bad.length) {
            for (const r of bad) console.error(`  unclassified: ${r.file}  ${r.alg}  (add the file to CLASSIFY in scripts/pqc-inventory.mjs)`);
            process.exit(1);
        }
        const kept = rows.filter((r) => KEPT.has(r.cls));
        writeFileSync(join(ROOT, BASELINE), toTsv(kept));
        console.log(`[pqc-inventory] wrote ${BASELINE}: ${kept.length} rows (own, eco, hyb)`);
        return 0;
    }
    if (argv.includes('--check')) {
        const baseline = existsSync(join(ROOT, BASELINE)) ? parseTsv(readFileSync(join(ROOT, BASELINE), 'utf8')) : [];
        const { added, addedPq, unclassified, removed } = diff(rows, baseline);
        for (const r of removed) console.log(`  note: no longer found: ${r.file}  ${r.alg}  (refresh the baseline with --write)`);
        for (const r of addedPq) console.log(`  note: new post-quantum use: ${r.file}  ${r.alg}  (refresh the baseline with --write)`);
        if (added.length === 0 && unclassified.length === 0) {
            console.log(`[pqc-inventory] OK — ${rows.length} rows; every quantum-vulnerable one is in the reviewed baseline (${BASELINE}).`);
            return 0;
        }
        console.error('[pqc-inventory] CRYPTOGRAPHY USE NOT IN THE REVIEWED BASELINE (D-PQC-10):');
        for (const r of added) console.error(`  new: ${r.file}  ${r.alg}  [${r.cls}]`);
        for (const r of unclassified) console.error(`  unclassified: ${r.file}  ${r.alg}  (add the file to CLASSIFY in scripts/pqc-inventory.mjs)`);
        console.error(`\nIf the use is intended: is it quantum-vulnerable, and is it ours or an ecosystem's? Then run`);
        console.error(`node scripts/pqc-inventory.mjs --write and commit ${BASELINE} with the change.`);
        return 1;
    }
    const counts = { own: 0, eco: 0, hyb: 0, safe: 0, '?': 0 };
    const w = Math.max(...rows.map((r) => r.file.length));
    const a = Math.max(...rows.map((r) => r.alg.length));
    console.log(`${'file'.padEnd(w)}  ${'algorithm'.padEnd(a)}  class`);
    for (const r of rows) { counts[r.cls]++; console.log(`${r.file.padEnd(w)}  ${r.alg.padEnd(a)}  ${r.cls}`); }
    console.log(`\n${rows.length} rows — own ${counts.own} · eco ${counts.eco} · hyb ${counts.hyb} · safe ${counts.safe}${counts['?'] ? ` · unclassified ${counts['?']}` : ''}`);
    return 0;
}

if (process.argv[1] && toRel(process.argv[1]) === 'scripts/pqc-inventory.mjs') process.exit(main(process.argv.slice(2)));
