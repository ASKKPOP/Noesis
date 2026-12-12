/**
 * Drift guard: `dashboard/src/lib/id-patterns.ts` stays byte-identical (source + flags) to
 * `grid/src/util/id-patterns.ts` and `grid/src/audit/append-telos-refined.ts`.
 */
import { describe, expect, it } from 'vitest';
import { DIALOGUE_ID_RE, HEX64_RE, NOESIS_DID_RE } from './id-patterns';
import { HEX64_RE as GRID_HEX64_RE, NOESIS_DID_RE as GRID_NOESIS_DID_RE } from '../../../grid/src/util/id-patterns';
import { DIALOGUE_ID_RE as GRID_DIALOGUE_ID_RE } from '../../../grid/src/audit/append-telos-refined';

describe('id-patterns cross-package parity', () => {
    it('matches grid HEX64_RE source and case-insensitive flags', () => {
        expect(HEX64_RE.source).toBe(GRID_HEX64_RE.source);
        expect(HEX64_RE.flags).toBe(GRID_HEX64_RE.flags);
        expect(HEX64_RE.test('A'.repeat(64))).toBe(true);
        expect(HEX64_RE.test('a'.repeat(64))).toBe(true);
    });

    it('matches grid NOESIS_DID_RE source and flags', () => {
        expect(NOESIS_DID_RE.source).toBe(GRID_NOESIS_DID_RE.source);
        expect(NOESIS_DID_RE.flags).toBe(GRID_NOESIS_DID_RE.flags);
    });

    it('matches grid appendTelosRefined DIALOGUE_ID_RE source and flags', () => {
        expect(DIALOGUE_ID_RE.source).toBe(GRID_DIALOGUE_ID_RE.source);
        expect(DIALOGUE_ID_RE.flags).toBe(GRID_DIALOGUE_ID_RE.flags);
    });
});
