/**
 * P-INBOX-01 (verification/PROPERTIES.md): Portal Inbox aggregates every Nous registration,
 * every build-job inspection verdict for the owner's Nous (audit C7), and every support ticket
 * with exact count, empty iff all three are empty, rejection reasons & inspection notes surfaced,
 * and reply flags accurate. Generated inputs, seed printed.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildInboxItems, type SupportTicketSummary } from './portal-inbox';
import type { OverviewInspection, OverviewRegistration } from './api/portal-overview';

const rawSeed = process.env.PBT_SEED ?? process.env.FC_SEED;
const SEED = rawSeed ? Number(rawSeed) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.PBT_RUNS ? Number(process.env.PBT_RUNS) : 2_000;
console.log(`[portal-inbox] seed=${SEED} runs=${RUNS}`);

const regArb: fc.Arbitrary<OverviewRegistration> = fc.record({
    request_id: fc.stringMatching(/^req-[a-z0-9]{1,8}$/),
    nous_did: fc.stringMatching(/^did:noesis:nous:[a-z0-9]{1,10}$/),
    nous_type: fc.constantFrom('A', 'B'),
    target_grid: fc.constant('genesis'),
    status: fc.constantFrom('requested', 'polis_pending', 'approved', 'rejected'),
    reason_code: fc.option(fc.constantFrom('invalid_key', 'charter_mismatch', 'duplicate_filing'), { nil: null }),
    filed_tick: fc.integer({ min: 0, max: 1_000_000 }),
});

const inspArb: fc.Arbitrary<OverviewInspection> = fc.record({
    contract_id: fc.stringMatching(/^ctr-[a-z0-9]{1,8}$/),
    nous_did: fc.stringMatching(/^did:noesis:nous:[a-z0-9]{1,10}$/),
    title: fc.constantFrom('Agora Hall', 'Commons Studio', 'Relay Vault'),
    structure_name: fc.option(fc.constantFrom('Agora Hall', 'Commons Studio'), { nil: null }),
    parcel_id: fc.option(fc.constantFrom('genesis:civic:C-01', 'genesis:business:B-02'), { nil: null }),
    verdict: fc.constantFrom('pass', 'fail', 'return'),
    note: fc.option(fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9 .,:-]{0,30}[A-Za-z0-9.]$/), { nil: null }),
    returned_count: fc.integer({ min: 0, max: 5 }),
    paid_wei: fc.option(fc.constant('1000000000000000'), { nil: null }),
    tick: fc.integer({ min: 0, max: 1_000_000 }),
});

const ticketArb: fc.Arbitrary<SupportTicketSummary> = fc.record({
    id: fc.stringMatching(/^tkt-[a-z0-9]{1,8}$/),
    subject: fc.constantFrom('Bug Report', 'Account Issue', 'Feature Request', 'Brain key', 'Other'),
    status: fc.constantFrom('open', 'answered', 'closed'),
    created_at: fc.constant('2026-12-10T00:00:00.000Z'),
    created_at_ms: fc.integer({ min: 1_700_000_000_000, max: 1_800_000_000_000 }),
    reply_count: fc.integer({ min: 0, max: 20 }),
    last_activity_ms: fc.integer({ min: 1_700_000_000_000, max: 1_800_000_000_000 }),
});

describe('P-INBOX-01 buildInboxItems properties', () => {
    it('preserves exact counts, empty-iff, rejection reasons, inspection notes, and reply indicators', () => {
        fc.assert(
            fc.property(
                fc.uniqueArray(regArb, { selector: (r) => r.request_id, maxLength: 6 }),
                fc.uniqueArray(ticketArb, { selector: (t) => t.id, maxLength: 6 }),
                fc.uniqueArray(inspArb, { selector: (i) => i.contract_id, maxLength: 6 }),
                (regs, tickets, insps) => {
                    const items = buildInboxItems(regs, tickets, insps);

                    // inbox_count_exact
                    expect(items.length).toBe(regs.length + insps.length + tickets.length);

                    // inbox_empty_iff
                    expect(items.length === 0).toBe(
                        regs.length === 0 && insps.length === 0 && tickets.length === 0,
                    );

                    // inbox_rejected_shows_reason
                    const regById = new Map(items.filter((i) => i.kind === 'registration').map((i) => [i.id, i]));
                    for (const r of regs) {
                        const item = regById.get(`reg:${r.request_id}`);
                        expect(item).toBeDefined();
                        if (r.status === 'rejected' && r.reason_code) {
                            expect(item!.detail).toContain(r.reason_code.replace(/_/g, ' '));
                        }
                    }

                    // inbox_inspection_shows_note (audit C7)
                    const inspById = new Map(items.filter((i) => i.kind === 'inspection').map((i) => [i.id, i]));
                    for (const ins of insps) {
                        const item = inspById.get(`insp:${ins.contract_id}`);
                        expect(item).toBeDefined();
                        expect(item!.status).toBe(ins.verdict);
                        expect(item!.title).toContain(ins.nous_did);
                        if (ins.note && ins.note.trim().length > 0) {
                            expect(item!.detail).toContain(ins.note.trim());
                        }
                    }

                    // inbox_ticket_replies
                    const ticketById = new Map(items.filter((i) => i.kind === 'support').map((i) => [i.ticketId, i]));
                    for (const t of tickets) {
                        const item = ticketById.get(t.id);
                        expect(item).toBeDefined();
                        expect(item!.hasReplies).toBe(t.reply_count > 0);
                    }
                },
            ),
            { seed: SEED, numRuns: RUNS },
        );
    });
});
