import { createHash } from 'node:crypto';
import type { PoolConnection } from 'mysql2/promise';
import { describe, expect, it } from 'vitest';
import type { AuditChain } from '../../src/audit/chain.js';
import { DUE_PERIOD_TICKS } from '../../src/economy/civic-due-driver.js';
import { authoritativeCivicMinimums } from '../../src/typeb/bond-eligibility.js';
import { REFUND_ELIGIBLE_TICKS } from '../../src/typeb/registry-types.js';

const grid = 'genesis', request = 'ceremony-1', existence = 'did:noesis:nous:typeb:one';
const civic = 'did:civic:noesis:member', sponsor = 'did:civic:noesis:sponsor';
const issued = 100, mature = issued + REFUND_ELIGIBLE_TICKS;
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const subject = { gridName: grid, requestId: request, typeBDid: existence, sponsorDid: sponsor, filedTick: 0, tick: mature };

type Row = Record<string, unknown>;
function fixture() {
    const f = {
        now: mature, validAudit: true, missingIssueEvent: false,
        registration: [{ request_id: 'reg1', nous_type: 'B', registrant_did: request, nous_did: existence, target_grid: grid }] as Row[],
        citizen: [{ civic_did: civic, existence_did: existence, status: 'active', frozen: 0, issued_at_tick: 7, issued_lifetime_tick: issued }] as Row[],
        sanctions: [] as Row[], charges: [] as Row[],
        dues: Array.from({ length: Math.floor(mature / DUE_PERIOD_TICKS) + 1 }, (_, i) => ({ period: `p${i}`, status: 'paid', due_tick: (i+1)*DUE_PERIOD_TICKS })) as Row[],
        works: [] as Row[], messages: [] as Row[],
        events: [] as { eventType: string; payload: Row }[],
        ineligible: new Set<string>(),
    };
    for (let i = 0; i < 12; i++) {
        const peer = `did:civic:noesis:peer-${i % 3}`;
        const json = JSON.stringify({ work_id: `work-${i}`, grid, builder: civic, stage: 'deploy', verified: { by: peer },
            plan_approved: true, plan: [{ done: true }], checks: ['criterion'], results: [{ passed: true }] });
        const cardHash = hash(json);
        f.works.push({ work_id: `work-${i}`, card_json: json, card_hash: cardHash });
        f.events.push({ eventType: 'work.stage_changed', payload: { work_id: `work-${i}`, from_stage: 'test', to_stage: 'verify', actor_did_hash: hash(civic), card_hash: 'before' } },
            { eventType: 'work.stage_changed', payload: { work_id: `work-${i}`, from_stage: 'verify', to_stage: 'deploy', actor_did_hash: hash(peer), card_hash: cardHash } });
        f.messages.push({ id: i*2+1, sender_civic_did: civic, recipient_civic_did: peer, peer_sent_lifetime_tick: issued+1, peer_ack_lifetime_tick: issued+2 },
            { id: i*2+2, sender_civic_did: peer, recipient_civic_did: civic, peer_sent_lifetime_tick: issued+3, peer_ack_lifetime_tick: issued+4 });
    }
    const tickEvent = { eventType: 'tick', payload: {} };
    // Synthetic chronological audit fixture avoids materializing one million SHA-256 rows per test.
    // The production verifier still calls AuditChain.verify() and consumes the actual chain.
    const audit = {
        verify: () => ({ valid: f.validAudit }),
        *all() {
            for (let i = 0; i < issued; i++) yield tickEvent;
            if (!f.missingIssueEvent) yield { eventType: 'registry.civic_did_issued', payload: { grid_name: grid, civic_did: civic, existence_did: existence, issued_at_tick: 7 } };
            yield* f.events;
            for (let i = issued; i < f.now; i++) yield tickEvent;
        },
    } as unknown as AuditChain;
    const conn = { query: async (sql: string, params: unknown[]) => {
        expect(params[0]).toBe(grid);
        if (sql.includes('FROM nous_registrations')) return [f.registration, {}];
        if (sql.includes('FROM civic_did_registry WHERE')) return [f.citizen, {}];
        if (sql.includes('FROM civic_did_registry r')) {
            return [f.ineligible.has(String(params[1])) ? [] : [{ civic_did: params[1], existence_did: `did:noesis:nous:${params[1]}`, status: 'active', frozen: 0 }], {}];
        }
        if (sql.includes('FROM police_sanctions s WHERE')) return [f.sanctions, {}];
        if (sql.includes('FROM police_charges')) return [f.charges, {}];
        if (sql.includes('FROM civic_dues WHERE')) return [f.dues, {}];
        if (sql.includes('FROM works WHERE')) return [f.works, {}];
        if (sql.includes('FROM civic_message_queue')) return [f.messages, {}];

        throw new Error(`Unexpected query: ${sql}`);
    } } as unknown as PoolConnection;
    return { f, check: () => authoritativeCivicMinimums(audit, () => f.now)(subject, conn) };
}

describe('authoritative Type B bond evidence reader', () => {
    it('uses actual issuance lifetime, not boot tick or bond filing time', async () => {
        const { f, check } = fixture();
        f.now = mature - 1;
        expect(await check()).toBe('too_early');
        f.now = mature;
        expect(await check()).toBe('met');
    });
    it('requires exact approved ceremony, a prospective marker, and the tamper-checked issuance event', async () => {
        const { f, check } = fixture();
        f.citizen[0]!.issued_lifetime_tick = null;
        expect(await check()).toBe('unverified');
        f.citizen[0]!.issued_lifetime_tick = issued;
        f.missingIssueEvent = true;
        expect(await check()).toBe('unverified');
        f.missingIssueEvent = false;
        f.registration[0]!.registrant_did = 'other';
        expect(await check()).toBe('unverified');
        f.registration[0]!.registrant_did = request;
        f.registration.push({ ...f.registration[0]!, request_id: 'duplicate' });
        expect(await check()).toBe('unverified');
        f.registration.pop();
        f.validAudit = false;
        expect(await check()).toBe('unverified');
    });
    it('requires 12 independently verified durable distinct outcomes and 12 reciprocal receipts with 3 peers', async () => {
        const { f, check } = fixture();
        const removed = f.works.pop()!;
        expect(await check()).toBe('unmet');
        f.works.push(removed);
        const badHash = f.works[0]!.card_hash;
        f.works[0]!.card_hash = 'wrong';
        expect(await check()).toBe('unverified');
        f.works[0]!.card_hash = badHash;
        const receipt = f.messages.pop()!;
        expect(await check()).toBe('unmet');
        f.messages.push(receipt);
        f.messages.push({ ...receipt }); // replay is deduplicated
        expect(await check()).toBe('met');
        f.ineligible.add('did:civic:noesis:peer-2');
        expect(await check()).toBe('unmet');
        f.ineligible.clear();
        const acknowledged = f.messages[0]!.peer_ack_lifetime_tick;
        f.messages[0]!.peer_ack_lifetime_tick = null;
        expect(await check()).toBe('unverified');
        f.messages[0]!.peer_ack_lifetime_tick = acknowledged;
    });
    it('holds incomplete dues, active sanctions, overdue assessments and ambiguous historical convictions', async () => {
        const { f, check } = fixture();
        const period = f.dues.pop()!;
        expect(await check()).toBe('unverified');
        f.dues.push(period);
        f.dues[0]!.status = 'assessed';
        expect(await check()).toBe('unmet');
        f.dues[0]!.status = 'paid';
        f.sanctions.push({ sanction_id:'s1', charge_id:'c1', executed_at_tick: mature-1, duration_ticks: 10, overturned:0 });
        expect(await check()).toBe('unmet');
        f.sanctions[0]!.duration_ticks = 0;
        expect(await check()).toBe('unverified');
        f.sanctions.pop();
        f.charges.push({ charge_id:'c1', status:'convicted', resolved_at_tick: issued+10 });
        expect(await check()).toBe('unverified');
        f.charges.pop();
        f.events.push({ eventType: 'police.sanction_executed', payload: { accused_did_hash: hash(civic), sanction_id: 'missing' } });
        expect(await check()).toBe('unverified');
    });
});
