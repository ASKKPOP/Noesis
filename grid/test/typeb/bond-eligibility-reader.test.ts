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
function fixture(issueAt = issued) {
    const f = {
        now: issueAt + REFUND_ELIGIBLE_TICKS, issueAt, restartAt: null as number | null, validAudit: true, missingIssueEvent: false, advanceDuringEvidence: false,
        registration: [{ request_id: 'reg1', nous_type: 'B', registrant_did: request, nous_did: existence, target_grid: grid }] as Row[],
        citizen: [{ grid_name: grid, civic_did: civic, existence_did: existence, status: 'active', frozen: 0, issued_at_tick: issueAt, issued_lifetime_tick: issueAt }] as Row[],
        sanctions: [] as Row[], charges: [] as Row[], cases: [] as Row[], appeals: [] as Row[],
        dues: Array.from({ length: Math.floor((issueAt + REFUND_ELIGIBLE_TICKS) / DUE_PERIOD_TICKS) - Math.floor(issueAt / DUE_PERIOD_TICKS) + 1 }, (_, i) => {
            const period = i + Math.floor(issueAt / DUE_PERIOD_TICKS);
            return { due_id: `due-${period}`, period: `p${period}`, status: 'paid', due_tick: (period+1)*DUE_PERIOD_TICKS };
        }) as Row[],
        works: [] as Row[], messages: [] as Row[],
        events: [] as { eventType: string; actorDid?: string; payload: Row }[],
        timedEvents: new Map<number, { eventType: string; actorDid?: string; payload: Row }[]>(),
        ineligible: new Set<string>(), nonNous: new Set<string>(), malformedNous: new Set<string>(), foreignGrid: new Set<string>(),
    };
    for (let i = 0; i < 12; i++) {
        const peer = `did:civic:noesis:peer-${i % 3}`;
        const json = JSON.stringify({ work_id: `work-${i}`, grid, builder: civic, stage: 'deploy', verified: { by: peer },
            plan_approved: true, plan: [{ done: true }], checks: ['criterion'], results: [{ passed: true }] });
        const cardHash = hash(json);
        f.works.push({ work_id: `work-${i}`, card_json: json, card_hash: cardHash });
        f.events.push({ eventType: 'work.stage_changed', payload: { work_id: `work-${i}`, from_stage: 'test', to_stage: 'verify', actor_did_hash: hash(civic), card_hash: 'before' } },
            { eventType: 'work.stage_changed', payload: { work_id: `work-${i}`, from_stage: 'verify', to_stage: 'deploy', actor_did_hash: hash(peer), card_hash: cardHash } });
        f.messages.push({ id: i*2+1, sender_civic_did: civic, recipient_civic_did: peer, peer_sent_lifetime_tick: issueAt+1, peer_ack_lifetime_tick: issueAt+2 },
            { id: i*2+2, sender_civic_did: peer, recipient_civic_did: civic, peer_sent_lifetime_tick: issueAt+3, peer_ack_lifetime_tick: issueAt+4 });
    }
    const tickEvent = { eventType: 'tick', payload: { tick: 0 } };
    // Synthetic chronological audit fixture avoids materializing one million SHA-256 rows per test.
    // The production verifier still calls AuditChain.verify() and consumes the actual chain.
    const audit = {
        verify: () => ({ valid: f.validAudit }),
        *all() {
            for (let i = 1; i <= f.now; i++) {
                tickEvent.payload.tick = f.restartAt !== null && i > f.restartAt ? i - f.restartAt : i;
                yield tickEvent;
                if (i === f.issueAt) {
                    if (!f.missingIssueEvent) yield { eventType: 'registry.civic_did_issued', payload: { grid_name: grid, civic_did: civic, existence_did: existence, issued_at_tick: f.issueAt } };
                    yield* f.events;
                }
                const scheduled = f.timedEvents.get(i);
                if (scheduled) yield* scheduled;
            }
        },
    } as unknown as AuditChain;
    const conn = { query: async (sql: string, params: unknown[]) => {
        expect(params[0]).toBe(grid);
        if (sql.includes('FROM nous_registrations')) return [f.registration, {}];
        if (sql.includes('FROM civic_did_registry WHERE')) return [f.citizen, {}];
        if (sql.includes('FROM civic_did_registry r')) {
            return [f.ineligible.has(String(params[1])) ? [] : [{ grid_name: f.foreignGrid.has(String(params[1])) ? 'other' : grid, civic_did: params[1], existence_did: f.nonNous.has(String(params[1])) ? `did:noesis:system:${params[1]}` : f.malformedNous.has(String(params[1])) ? 'did:noesis:nous:' : `did:noesis:nous:${params[1]}`, status: 'active', frozen: 0 }], {}];
        }
        if (sql.includes('FROM police_sanctions')) return [f.sanctions.filter((r) => r.accused_civic_did === params[1] || r.accused_civic_did === params[2]), {}];
        if (sql.includes('FROM police_charges')) return [f.charges.filter((r) => r.accused_civic_did === params[1] || r.accused_civic_did === params[2]), {}];
        if (sql.includes('FROM court_cases c')) return [f.cases.filter((r) => f.charges.some((c) => c.charge_id === r.charge_id)), {}];
        if (sql.includes('FROM court_cases')) return [f.cases.filter((r) => r.charge_id === params[1]), {}];
        if (sql.includes('FROM police_appeals')) return [f.appeals.filter((r) => r.sanction_id === params[1]), {}];
        if (sql.includes('FROM civic_dues WHERE')) return [f.dues, {}];
        if (sql.includes('FROM works WHERE')) { if (f.advanceDuringEvidence) f.now++; return [f.works, {}]; }
        if (sql.includes('FROM civic_message_queue')) return [f.messages, {}];

        throw new Error(`Unexpected query: ${sql}`);
    } } as unknown as PoolConnection;
    const recordSanction = (accused = civic) => {
        f.restartAt = f.now - 5;
        const filed = f.now - 10, trial = f.now - 5, executed = f.now - 4;
        const bootTick = 1;
        const type = 'warning';
        f.charges.push({ charge_id:'c1', accused_civic_did: accused, filed_at_tick: filed, status:'executed', resolved_at_tick: bootTick,
            gov_session_id:'trial1', recommended_sanction:type });
        f.sanctions.push({ sanction_id:'s1', charge_id:'c1', accused_civic_did: accused, sanction_type:type,
            executed_at_tick: bootTick, duration_ticks: 10 });
        f.cases.push({ case_id:'trial1', kind:'trial', subject_id:'c1', charge_id:'c1', status:'decided', outcome:'convicted', decided_tick:trial });
        f.timedEvents.set(filed, [{ eventType:'police.charges_filed', actorDid:'c1', payload:{ charge_id:'c1', accused_did_hash:hash(accused), recommended_sanction:type, tick:filed } }]);
        f.timedEvents.set(trial, [{ eventType:'court.verdict', actorDid:'trial1', payload:{ case_id:'trial1', kind:'trial', outcome:'convicted', tick:trial } }]);
        f.timedEvents.set(executed, [{ eventType:'police.sanction_executed', actorDid:'s1', payload:{ sanction_id:'s1',charge_id:'c1',accused_did_hash:hash(accused),sanction_type:type,tick:bootTick } }]);
        return { executed, bootTick };
    };
    return { f, recordSanction, check: () => authoritativeCivicMinimums(audit, () => f.now)({ ...subject, tick: f.now }, conn) };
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
        f.charges.push({ charge_id:'c1', accused_civic_did:civic, status:'convicted', resolved_at_tick: issued+10 });
        expect(await check()).toBe('unverified');
        f.charges.pop();
        f.events.push({ eventType: 'police.sanction_executed', actorDid:'missing', payload: { accused_did_hash: hash(civic), sanction_id: 'missing', charge_id:'c1', sanction_type:'warning', tick:issued } });
        expect(await check()).toBe('unverified');
    });
    it('P-GOALBONDCLK-01: post-restart sanction is active at lifetime age, and unknown expired historical category holds', async () => {
        const { f, recordSanction, check } = fixture();
        recordSanction();
        expect(await check()).toBe('unmet');
        f.sanctions[0]!.duration_ticks = 0;
        expect(await check()).toBe('unverified');
        f.sanctions[0]!.duration_ticks = 10;
        f.sanctions[0]!.executed_at_tick = 2; // no exact audit match
        expect(await check()).toBe('unverified');
    });
    it('P-GOALBONDCLK-01: peer with post-restart active sanction or non-Nous identity is excluded', async () => {
        const { f, recordSanction, check } = fixture();
        const peer = 'did:civic:noesis:peer-2';
        recordSanction(peer);
        expect(await check()).toBe('unmet');
        f.sanctions[0]!.duration_ticks = 0;
        expect(await check()).toBe('met');
        f.nonNous.add(peer);
        expect(await check()).toBe('unmet');
        f.nonNous.clear();
        f.malformedNous.add(peer);
        expect(await check()).toBe('unmet');
        f.malformedNous.clear();
        f.foreignGrid.add(peer);
        expect(await check()).toBe('unmet');
    });
    it('P-GOALBONDCLK-01: overturned sanctions require the exact attributable appeal verdict', async () => {
        const { f, recordSanction, check } = fixture();
        recordSanction();
        const decided = f.now-2;
        f.appeals.push({ appeal_id:'a1', sanction_id:'s1', status:'overturned', resolved_at_tick:decided });
        f.cases.push({ case_id:'appeal1', kind:'appeal', subject_id:'a1', charge_id:'c1', status:'decided', outcome:'overturned', decided_tick:decided });
        f.timedEvents.set(decided, [{ eventType:'court.verdict', actorDid:'appeal1', payload:{ case_id:'appeal1',kind:'appeal',outcome:'overturned',tick:decided } }]);
        expect(await check()).toBe('met');
        f.timedEvents.delete(decided);
        expect(await check()).toBe('unverified');
        f.timedEvents.set(decided, [{ eventType:'court.verdict', actorDid:'appeal1', payload:{ case_id:'appeal1',kind:'appeal',outcome:'overturned',tick:decided } }]);
        f.cases.pop();
        expect(await check()).toBe('unverified');
    });
    it('P-GOALBONDCLK-02: first partial period without a driver round is not invented; later missing assessment holds', async () => {
        const { f, check } = fixture(DUE_PERIOD_TICKS - 10);
        // A boot reset at the first period boundary ensures no post-issuance round in p0.
        f.restartAt = DUE_PERIOD_TICKS - 1;
        f.dues.shift();
        expect(await check()).toBe('met');
        f.dues.shift(); // p1 had many scheduled rounds
        expect(await check()).toBe('unverified');
    });
    it('P-GOALBONDCLK-02: current period without a scheduled round may be unassessed', async () => {
        const { f, check } = fixture(DUE_PERIOD_TICKS - (REFUND_ELIGIBLE_TICKS % DUE_PERIOD_TICKS) + 1);
        // Restart just before the period boundary; no positive 60th boot tick has occurred.
        f.restartAt = f.now - 2;
        const partial = f.dues.pop()!;
        expect(await check()).toBe('met');
        f.timedEvents.set(f.now, [{ eventType:'due.assessed', payload:{ civic_did_hash:hash(civic), due_id:partial.due_id, period:partial.period } }]);
        expect(await check()).toBe('unverified');
    });
    it('P-GOALBONDCLK-03: an advancing lifetime during evidence queries requires a fresh request', async () => {
        const { f, check } = fixture();
        f.advanceDuringEvidence = true;
        expect(await check()).toBe('unverified');
        f.advanceDuringEvidence = false;
        expect(await check()).toBe('met');
    });

});
