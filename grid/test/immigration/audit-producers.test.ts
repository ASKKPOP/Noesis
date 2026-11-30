/**
 * D-V3-48 — the five immigration.* sole producers: closed tuples, guards, privacy, allowlisted.
 */
import { describe, it, expect } from 'vitest';
import { AuditChain } from '../../src/audit/chain.js';
import { isAllowlisted } from '../../src/audit/broadcast-allowlist.js';
import { appendImmigrationPassIssued } from '../../src/audit/append-immigration-pass-issued.js';
import { appendImmigrationPassRefused } from '../../src/audit/append-immigration-pass-refused.js';
import { appendImmigrationPassRevoked } from '../../src/audit/append-immigration-pass-revoked.js';
import { appendImmigrationForeignConfirmed } from '../../src/audit/append-immigration-foreign-confirmed.js';
import { appendImmigrationForeignRefused } from '../../src/audit/append-immigration-foreign-refused.js';

const H = 'a'.repeat(64);
const PID = '00000000-0000-4000-8000-000000000001';
const cases = [
    ['immigration.pass_issued', appendImmigrationPassIssued, { did_hash: H, expires_at: 1, foreign_exile_grid: 'testgrid', grid: 'genesis', home_citizenship_not_in_force: 'commerce', kind: 'human', pass_id: PID, tick: 0 }],
    ['immigration.pass_refused', appendImmigrationPassRefused, { did_hash: H, grid: 'genesis', reason: 'sanctioned', tick: 0 }],
    ['immigration.pass_revoked', appendImmigrationPassRevoked, { did_hash: H, grid: 'genesis', pass_id: PID, tick: 0 }],
    ['immigration.foreign_confirmed', appendImmigrationForeignConfirmed, { did_hash: H, grid: 'genesis', issuer_grid: 'testgrid', kind: 'nous', tick: 0 }],
    ['immigration.foreign_refused', appendImmigrationForeignRefused, { did_hash: H, grid: 'genesis', issuer_grid: 'testgrid', reason: 'issuer_unreachable', tick: 0 }],
] as const;

describe('immigration.* producers', () => {
    for (const [type, fn, good] of cases) {
        it(`${type}: appends a closed tuple, allowlisted; rejects an extra key, a raw DID, a bad grid, a bad tick`, () => {
            const audit = new AuditChain();
            const append = fn as (a: AuditChain, p: Record<string, unknown>) => unknown;
            append(audit, { ...good });
            expect(audit.all().map((e) => e.eventType)).toEqual([type]);
            expect(isAllowlisted(type)).toBe(true);
            expect(() => append(audit, { ...good, reason_text: 'x' })).toThrow(TypeError);
            expect(() => append(audit, { ...good, did_hash: 'did:noesis:human:alice' })).toThrow(TypeError);
            expect(() => append(audit, { ...good, grid: 'Genesis Grid' })).toThrow(TypeError);
            expect(() => append(audit, { ...good, tick: -1 })).toThrow(TypeError);
            expect(audit.all().length).toBe(1);
        });
    }
    it('pass_refused accepts only the public reason enum (frozen / exiled are not on it)', () => {
        const audit = new AuditChain();
        for (const reason of ['frozen', 'exiled', 'police said so', '']) {
            expect(() => appendImmigrationPassRefused(audit, { did_hash: H, grid: 'genesis', reason: reason as never, tick: 0 })).toThrow(TypeError);
        }
    });
});
