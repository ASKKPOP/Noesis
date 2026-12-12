/**
 * Phase 9 Plan 06 Task 2 — SC#5 broadcast allowlist frozen at source level.
 * Phase 10a update: baseline grows 18 → 19 with the explicit addition of
 * `ananke.drive_crossed` per D-10a-08.
 * Phase 10b update: baseline grows 19 → 21 with the explicit addition of
 * `bios.birth` and `bios.death` per D-10b-01. No relationship.* kinds are
 * admitted (Phase 9 SC#5 still holds).
 * Phase 12 update: baseline grows 22 → 26 with the explicit addition of
 * `proposal.opened`, `ballot.committed`, `ballot.revealed`, `proposal.tallied`
 * per D-12-01. The four governance events occupy positions 23..26.
 *
 * This test imports BROADCAST_ALLOWLIST (re-exported as ALLOWLIST from
 * grid/src/audit/broadcast-allowlist.ts) DIRECTLY and asserts:
 *   1. Size === 26 (Phase 12 baseline: +4 governance events)
 *   2. No relationship.* kinds are admitted
 *   3. Every kind is a non-empty string literal (structural sanity)
 *
 * Complements no-audit-emit.test.ts (runtime behavior) and the CI grep script
 * (file line-count invariant). Together they gate SC#5 at three layers:
 *   - Runtime: listener never calls append (no-audit-emit chain-length delta)
 *   - Source constant: this test (allowlist-frozen ALLOWLIST.size + no relationship.*)
 *   - File structure: check-relationship-graph-deps.mjs (CI line-count assertion)
 *
 * Reference: D-9-13, SC#5, T-09-35, D-10a-08, D-12-01.
 */

import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { ALLOWLIST, ALLOWLIST_MEMBERS } from '../../src/audit/broadcast-allowlist.js';

const snapshotPath = resolve(dirname(fileURLToPath(import.meta.url)), '../../../scripts/broadcast-allowlist-snapshot.json');
const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8')) as { members: string[] };

describe('SC#5 — broadcast allowlist is frozen across Phase 9 (member-set snapshot)', () => {
    it('ALLOWLIST_MEMBERS matches scripts/broadcast-allowlist-snapshot.json exactly', () => {
        expect([...ALLOWLIST_MEMBERS]).toEqual(snapshot.members);
        expect(ALLOWLIST.size).toBe(snapshot.members.length);
    });

    it('no relationship.* kinds are admitted (Phase 9 SC#5 still holds)', () => {
        const relationshipKinds = Array.from(ALLOWLIST).filter(k => k.startsWith('relationship'));
        expect(relationshipKinds).toEqual([]);
    });

    it('every kind is a non-empty string literal (structural sanity)', () => {
        for (const kind of ALLOWLIST) {
            expect(typeof kind).toBe('string');
            expect(kind.length).toBeGreaterThan(0);
        }
    });

    it('allowlist is frozen — runtime mutation throws (belt-and-suspenders)', () => {
        // Verify the runtime-immutable discipline from broadcast-allowlist.ts buildFrozenAllowlist().
        expect(() => (ALLOWLIST as unknown as Set<string>).add('relationship.warmed')).toThrow(TypeError);
        expect(() => (ALLOWLIST as unknown as Set<string>).delete('nous.spoke')).toThrow(TypeError);
    });
});
