#!/usr/bin/env node
/**
 * STATE.md & Broadcast Allowlist doc-sync regression gate.
 *
 * Pure Node stdlib only (no external packages).
 *
 * Enforces:
 *   1. `.planning/STATE.md` exists and never cites phantom `trade.countered` as a
 *      live/allowlisted event (only permitted inside a deferred/phantom qualifier window).
 *   2. Prefix hard-bans on `grid/src/audit/broadcast-allowlist.ts` and
 *      `scripts/broadcast-allowlist-snapshot.json`:
 *        - `replay.*`  (Phase 13 D-13 §deferred — ReplayGrid is isolated)
 *        - `chronos.*` (Phase 14 D-14-08 — chronos.rig_closed is rig-internal)
 *        - `rig.*`     (Phase 14 D-14-08 — rig-internal events are never broadcast)
 *        - `trade.countered` (phantom / never emitted)
 *   3. Exact 1-to-1 sync (count, member set, order, no duplicates) between live
 *      `ALLOWLIST_MEMBERS` in `grid/src/audit/broadcast-allowlist.ts` and
 *      `members` in `scripts/broadcast-allowlist-snapshot.json`.
 *
 * Exits 0 when in sync; exits 1 with exact diagnostics when drift is detected.
 */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoRoot = resolve(__dirname, '..');

const statePath = resolve(repoRoot, '.planning/STATE.md');
const allowlistPath = resolve(repoRoot, 'grid/src/audit/broadcast-allowlist.ts');
const snapshotPath = resolve(repoRoot, 'scripts/broadcast-allowlist-snapshot.json');

const failures = [];

// 1. STATE.md presence & phantom `trade.countered` check
if (!existsSync(statePath)) {
  failures.push(`STATE.md not found at ${statePath}`);
} else {
  const state = readFileSync(statePath, 'utf8');
  if (state.trim().length === 0) {
    failures.push(`STATE.md at ${statePath} is empty.`);
  }

  // Phantom `trade.countered` must NOT appear as a live/shipped event.
  // Allowed only inside a "deferred" / "future" / "phantom" / "never emitted" context window (±200 chars).
  const phantomMatches = [...state.matchAll(/trade\.countered/g)];
  for (const m of phantomMatches) {
    const start = Math.max(0, m.index - 200);
    const end = Math.min(state.length, m.index + 200);
    const ctx = state.slice(start, end).toLowerCase();
    const isMarkedDeferred =
      ctx.includes('deferred') ||
      ctx.includes('future') ||
      ctx.includes('phantom') ||
      ctx.includes('never emitted') ||
      ctx.includes('not emitted') ||
      ctx.includes('not allowlisted');
    if (!isMarkedDeferred) {
      failures.push(
        `STATE.md mentions \`trade.countered\` at index ${m.index} without deferred/phantom qualifier — remove or annotate.`
      );
    }
  }
}

// 2. Parse live ALLOWLIST_MEMBERS from grid/src/audit/broadcast-allowlist.ts
function extractLiveMembers(src) {
  const arrayMatch = src.match(
    /export const ALLOWLIST_MEMBERS:[^=]*=\s*\[([\s\S]*?)\]\s*(?:as\s+const)?\s*;/
  );
  if (!arrayMatch) {
    return null;
  }
  const members = [];
  const tokenRe = /'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;
  for (const m of arrayMatch[1].matchAll(tokenRe)) {
    const tok = m[0];
    if (tok.startsWith("'") || tok.startsWith('"')) {
      members.push(tok.slice(1, -1));
    }
  }
  return members;
}

function findDuplicates(list) {
  const seen = new Set();
  const dups = [];
  for (const item of list) {
    if (seen.has(item)) dups.push(item);
    else seen.add(item);
  }
  return dups;
}

const BANNED_PREFIXES = [
  {
    prefix: 'replay.',
    label: 'REPLAY PREFIX HARD-BAN',
    reason: 'Phase 13 D-13 §deferred bans replay.* allowlist members (ReplayGrid runs an isolated chain).',
  },
  {
    prefix: 'chronos.',
    label: 'CHRONOS PREFIX HARD-BAN',
    reason: 'Phase 14 D-14-08 bans chronos.* allowlist members (chronos.rig_closed is rig-internal, never broadcast).',
  },
  {
    prefix: 'rig.',
    label: 'RIG PREFIX HARD-BAN',
    reason: 'Phase 14 D-14-08 bans rig.* allowlist members (rig-internal events live on isolated AuditChains only).',
  },
];

let liveMembers = null;
if (!existsSync(allowlistPath)) {
  failures.push(`broadcast-allowlist.ts not found at ${allowlistPath}`);
} else {
  const allowlistSrc = readFileSync(allowlistPath, 'utf8');

  // Source-level prefix hard-bans (catches any string-quoted banned token in the file)
  for (const { prefix, label, reason } of BANNED_PREFIXES) {
    const escaped = prefix.replace(/\./g, '\\.');
    const re = new RegExp(`['"]${escaped}`, 'g');
    if (re.test(allowlistSrc)) {
      failures.push(`${label} VIOLATION: ${allowlistPath} contains a '${prefix}*' token. ${reason}`);
    }
  }

  liveMembers = extractLiveMembers(allowlistSrc);
  if (!liveMembers) {
    failures.push(`Could not locate ALLOWLIST_MEMBERS array literal in ${allowlistPath}.`);
  } else {
    if (liveMembers.length === 0) {
      failures.push(`ALLOWLIST_MEMBERS in ${allowlistPath} is empty.`);
    }
    const dups = findDuplicates(liveMembers);
    if (dups.length > 0) {
      failures.push(`ALLOWLIST_MEMBERS in ${allowlistPath} has duplicate entries: ${dups.join(', ')}`);
    }
    if (liveMembers.includes('trade.countered')) {
      failures.push(`ALLOWLIST_MEMBERS in ${allowlistPath} contains phantom event 'trade.countered'.`);
    }
  }
}

// 3. Load and validate scripts/broadcast-allowlist-snapshot.json
let snapshotMembers = null;
if (!existsSync(snapshotPath)) {
  failures.push(`Allowlist snapshot not found at ${snapshotPath}`);
} else {
  try {
    const parsed = JSON.parse(readFileSync(snapshotPath, 'utf8'));
    if (!Array.isArray(parsed?.members) || parsed.members.some((m) => typeof m !== 'string')) {
      failures.push(`${snapshotPath} must contain a string array at "members".`);
    } else {
      snapshotMembers = parsed.members;
      if (snapshotMembers.length === 0) {
        failures.push(`${snapshotPath} "members" array is empty.`);
      }
      const dups = findDuplicates(snapshotMembers);
      if (dups.length > 0) {
        failures.push(`${snapshotPath} has duplicate members: ${dups.join(', ')}`);
      }
      for (const { prefix, label, reason } of BANNED_PREFIXES) {
        const hit = snapshotMembers.find((m) => m.startsWith(prefix));
        if (hit) {
          failures.push(`${label} VIOLATION: ${snapshotPath} contains banned member '${hit}'. ${reason}`);
        }
      }
      if (snapshotMembers.includes('trade.countered')) {
        failures.push(`${snapshotPath} contains phantom event 'trade.countered'.`);
      }
    }
  } catch (err) {
    failures.push(`Failed to parse ${snapshotPath}: ${err.message}`);
  }
}

// 4. Exact sync check between live ALLOWLIST_MEMBERS and broadcast-allowlist-snapshot.json
if (liveMembers && snapshotMembers) {
  const liveSet = new Set(liveMembers);
  const snapSet = new Set(snapshotMembers);
  const added = liveMembers.filter((m) => !snapSet.has(m));
  const removed = snapshotMembers.filter((m) => !liveSet.has(m));

  if (added.length > 0) {
    failures.push(
      `ALLOWLIST_MEMBERS has ${added.length} event(s) missing from broadcast-allowlist-snapshot.json: ${added.join(', ')}`
    );
  }
  if (removed.length > 0) {
    failures.push(
      `broadcast-allowlist-snapshot.json has ${removed.length} event(s) missing from ALLOWLIST_MEMBERS: ${removed.join(', ')}`
    );
  }
  if (added.length === 0 && removed.length === 0) {
    if (liveMembers.length !== snapshotMembers.length) {
      failures.push(
        `ALLOWLIST_MEMBERS length (${liveMembers.length}) !== snapshot length (${snapshotMembers.length}).`
      );
    } else {
      for (let i = 0; i < liveMembers.length; i++) {
        if (liveMembers[i] !== snapshotMembers[i]) {
          failures.push(
            `ALLOWLIST_MEMBERS order drift at index ${i}: live='${liveMembers[i]}' vs snapshot='${snapshotMembers[i]}'.`
          );
          break;
        }
      }
    }
  }
}

if (failures.length > 0) {
  console.error('[state-doc-sync] FAIL — drift detected:');
  for (const f of failures) console.error('  • ' + f);
  console.error(
    '\nFix: keep grid/src/audit/broadcast-allowlist.ts, scripts/broadcast-allowlist-snapshot.json ' +
      '(via `node scripts/check-relationship-graph-deps.mjs --update` after a sanctioned phase addition), ' +
      'and .planning/STATE.md in sync.'
  );
  process.exit(1);
}

console.log(
  `[state-doc-sync] OK — STATE.md clean; broadcast-allowlist.ts matches scripts/broadcast-allowlist-snapshot.json (${liveMembers.length} members, 0 banned prefixes).`
);
process.exit(0);
