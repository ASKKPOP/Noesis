/**
 * D-MONEY-14 — procurement.design_sent / procurement.design_returned: the closed payloads, their
 * guards, allowlist membership, and the sole-producer boundary (no other file under grid/src emits
 * either event directly).
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { AuditChain } from '../../src/audit/chain.js';
import { appendProcurementDesignSent } from '../../src/audit/append-procurement-design-sent.js';
import { appendProcurementDesignReturned } from '../../src/audit/append-procurement-design-returned.js';
import { ALLOWLIST_MEMBERS } from '../../src/audit/broadcast-allowlist.js';

const HASH = 'a'.repeat(64);
const SHA = 'b'.repeat(64);
const CONTRACT_ID = '33345678-1234-4234-8234-123456789abc';
const sent = () => ({ actor_did_hash: HASH, contract_id: CONTRACT_ID, design_sha256: SHA, items: 12, tick: 9 });
const returned = () => ({ contract_id: CONTRACT_ID, design_sha256: SHA, returned_count: 1, tick: 9 });

describe('appendProcurementDesignSent', () => {
    it('emits procurement.design_sent with the closed 5-key payload, actor = the hashed DID', () => {
        const e = appendProcurementDesignSent(new AuditChain(), sent());
        expect(e.eventType).toBe('procurement.design_sent');
        expect(e.actorDid).toBe(HASH);
        expect(e.payload).toEqual(sent());
        expect((ALLOWLIST_MEMBERS as readonly string[]).includes('procurement.design_sent')).toBe(true);
    });
    it.each([
        ['actor_did_hash', 'did:civic:noesis:raw'], ['contract_id', 'c'], ['design_sha256', 'x'],
        ['items', 0], ['items', 401], ['items', 1.5], ['tick', -1],
    ])('refuses a bad %s', (k, v) => {
        expect(() => appendProcurementDesignSent(new AuditChain(), { ...sent(), [k]: v })).toThrow(TypeError);
    });
    it('refuses an extra or a missing key', () => {
        // @ts-expect-error — intentional extra key
        expect(() => appendProcurementDesignSent(new AuditChain(), { ...sent(), design: '[]' })).toThrow(TypeError);
        const { items: _omit, ...missing } = sent();
        // @ts-expect-error — intentionally missing key
        expect(() => appendProcurementDesignSent(new AuditChain(), missing)).toThrow(TypeError);
    });
});

describe('appendProcurementDesignReturned', () => {
    it('emits procurement.design_returned with the closed 4-key payload', () => {
        const e = appendProcurementDesignReturned(new AuditChain(), returned());
        expect(e.eventType).toBe('procurement.design_returned');
        expect(e.actorDid).toBe(CONTRACT_ID);
        expect(e.payload).toEqual(returned());
        expect((ALLOWLIST_MEMBERS as readonly string[]).includes('procurement.design_returned')).toBe(true);
    });
    it.each([['contract_id', 'c'], ['design_sha256', 'x'], ['returned_count', 0], ['tick', 1.5]])('refuses a bad %s', (k, v) => {
        expect(() => appendProcurementDesignReturned(new AuditChain(), { ...returned(), [k]: v })).toThrow(TypeError);
    });
    it('refuses an extra key (the crew\'s note never crosses the audit boundary)', () => {
        // @ts-expect-error — intentional extra key
        expect(() => appendProcurementDesignReturned(new AuditChain(), { ...returned(), design_note: 'overlap' })).toThrow(TypeError);
    });
});

const GRID_SRC = join(__dirname, '..', '..', 'src');
function walk(dir: string): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) out.push(...walk(full));
        else if (full.endsWith('.ts')) out.push(full);
    }
    return out;
}

describe.each([
    ['procurement.design_sent', 'audit/append-procurement-design-sent.ts'],
    ['procurement.design_returned', 'audit/append-procurement-design-returned.ts'],
])('%s — sole producer boundary', (event, producer) => {
    it(`no file in grid/src/ except ${producer} emits ${event} directly`, () => {
        const pattern = new RegExp(String.raw`\b(audit|chain|this\.audit|this\.chain)\.append[^;]{0,200}['"]${event.replace('.', '\\.')}['"]`, 's');
        const offenders = walk(GRID_SRC).map((f) => relative(GRID_SRC, f).replace(/\\/g, '/'))
            .filter((rel) => rel !== producer && pattern.test(readFileSync(join(GRID_SRC, rel), 'utf8')));
        expect(offenders).toEqual([]);
        expect(readFileSync(join(GRID_SRC, producer), 'utf8')).toMatch(new RegExp(`audit\\.append\\(['"]${event.replace('.', '\\.')}['"]`));
    });
});
