/**
 * D-SITE-03 — support tickets, both sides, on the real code (the full server: the Portal session,
 * the operator_only gate, the routes, the in-memory support store) against an independent model:
 *
 *   P-SUPPORT-01  a ticket is open or closed; close moves open → closed, reopen closed → open; a reply
 *                 is taken only while open (409 ticket_closed otherwise); closing a closed ticket or
 *                 reopening an open one answers the ticket as it is and changes nothing.
 *   P-SUPPORT-02  every applied step appends exactly one audit event of its kind (replied, closed,
 *                 reopened) naming the operator, the ticket and the tier; a refused, no-op or invalid
 *                 step, or a caller with no grant, appends none and changes nothing.
 *   P-SUPPORT-03  a person sees only their own tickets (another's is 404) with the answers oldest
 *                 first and never which system user wrote them; the operator list keeps the status
 *                 asked for, newest activity first, with total and reply_count exact, paged by
 *                 limit / offset.
 *
 * FC_SEED repeats a run (printed either way); FC_RUNS sets the cases (default 1000).
 */
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import * as fc from 'fast-check';
import { makeHarness, ACC, OPS, grantOf, FC_SEED, FC_RUNS, type Acc, type Harness } from '../helpers/operator-services-app.js';
import { TICKET_TRANSITIONS, type TicketAction, type TicketStatus } from '../../src/operator-services/support.js';

console.log(`[operator support properties] seed=${FC_SEED} runs=${FC_RUNS}`);
const opts = { seed: FC_SEED, numRuns: FC_RUNS };

type Person = 'P1' | 'P2';
type Caller = Acc | 'none';
interface MReply { id: string; author_id: string; body: string }
interface MTicket { id: string; owner: Person; subject: string; message: string; status: TicketStatus; created: number; activity: number; replies: MReply[] }

const SUBJECTS = ['Bug Report', 'Feature Request', 'Account Issue', 'Payment Issue', 'Brain key', 'Other'];
// Mostly system users on real tickets with valid bodies, so the lifecycle is walked deep; the rest
// probes the gate and the refusals.
const callerArb: fc.Arbitrary<Caller> = fc.oneof(
    { arbitrary: fc.constantFrom<Caller>(...OPS), weight: 8 },
    { arbitrary: fc.constantFrom<Caller>('X', 'P1', 'none'), weight: 1 },
);
const personArb: fc.Arbitrary<Person | 'none'> = fc.oneof(
    { arbitrary: fc.constantFrom<Person | 'none'>('P1', 'P2'), weight: 6 },
    { arbitrary: fc.constant<Person | 'none'>('none'), weight: 1 },
);
const targetArb = fc.record({ i: fc.nat(20), unknown: fc.oneof({ arbitrary: fc.constant(false), weight: 9 }, { arbitrary: fc.constant(true), weight: 1 }) });
const bodyArb = fc.oneof(
    { arbitrary: fc.string({ minLength: 1, maxLength: 40 }).filter((s) => s.trim().length > 0), weight: 6 },
    { arbitrary: fc.constantFrom('', '   ', 'thanks — fixed', 'x'.repeat(4000), 'y'.repeat(4001), ' padded '), weight: 1 },
);

type Cmd =
    | { k: 'open'; p: Person | 'none'; subject: string; message: string }
    | { k: 'mine'; p: Person | 'none' }
    | { k: 'personGet'; p: Person | 'none'; t: { i: number; unknown: boolean } }
    | { k: 'list'; c: Caller; status?: string; limit?: string; offset?: string }
    | { k: 'get'; c: Caller; t: { i: number; unknown: boolean } }
    | { k: 'step'; c: Caller; action: TicketAction; t: { i: number; unknown: boolean }; body: string };

const cmdArb: fc.Arbitrary<Cmd> = fc.oneof(
    { arbitrary: fc.record({ k: fc.constant('open' as const), p: personArb, subject: fc.oneof({ arbitrary: fc.constantFrom(...SUBJECTS), weight: 6 }, { arbitrary: fc.constantFrom('Nope', ''), weight: 1 }), message: fc.oneof({ arbitrary: fc.string({ minLength: 1, maxLength: 30 }), weight: 6 }, { arbitrary: fc.constantFrom('', 'z'.repeat(1001)), weight: 1 }) }), weight: 3 },
    { arbitrary: fc.record({ k: fc.constant('mine' as const), p: personArb }), weight: 1 },
    { arbitrary: fc.record({ k: fc.constant('personGet' as const), p: personArb, t: targetArb }), weight: 1 },
    { arbitrary: fc.record({ k: fc.constant('list' as const), c: callerArb, status: fc.option(fc.constantFrom('open', 'closed', 'all', 'pending', ''), { nil: undefined }), limit: fc.option(fc.constantFrom('1', '2', '3', '50', '200', '0', '201', 'x'), { nil: undefined }), offset: fc.option(fc.constantFrom('0', '1', '2', '5', '-1', 'x'), { nil: undefined }) }, { requiredKeys: ['k', 'c'] }), weight: 2 },
    { arbitrary: fc.record({ k: fc.constant('get' as const), c: callerArb, t: targetArb }), weight: 1 },
    { arbitrary: fc.record({ k: fc.constant('step' as const), c: callerArb, action: fc.constantFrom<TicketAction>('reply', 'close', 'reopen'), t: targetArb, body: bodyArb }), weight: 5 },
);

const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';
const EVENT_ACTION: Record<TicketAction, string> = { reply: 'replied', close: 'closed', reopen: 'reopened' };

let h: Harness;
beforeAll(async () => { h = await makeHarness(); });
afterAll(async () => { await h.close(); });

describe('P-SUPPORT-01 — the lifecycle table', () => {
    it('open ⇄ closed; reply only while open; the other two steps are no-ops', () => {
        expect(TICKET_TRANSITIONS).toEqual({
            open: {
                reply: { kind: 'apply', next: 'open', event: 'operator.support_replied' },
                close: { kind: 'apply', next: 'closed', event: 'operator.support_closed' },
                reopen: { kind: 'same' },
            },
            closed: {
                reply: { kind: 'refuse', status: 409, error: 'ticket_closed' },
                close: { kind: 'same' },
                reopen: { kind: 'apply', next: 'open', event: 'operator.support_reopened' },
            },
        });
    });
});

describe('P-SUPPORT-01..03 — stateful: both sides against the model', () => {
    it('every call answers as the model says; every applied step is audited once', async () => {
        await fc.assert(fc.asyncProperty(fc.array(cmdArb, { minLength: 1, maxLength: 30 }), async (cmds) => {
            h.reset();
            const tokens = new Map<Acc, string>();
            for (const a of [...OPS, 'X', 'P1', 'P2'] as Acc[]) tokens.set(a, await h.signIn(a));
            const tok = (c: Caller) => (c === 'none' ? null : tokens.get(c)!);
            const tickets: MTicket[] = [];
            let seq = 0;
            const pick = (t: { i: number; unknown: boolean }) => (t.unknown || tickets.length === 0 ? null : tickets[t.i % tickets.length]!);
            const gate = (c: Caller): { status: number } | string => {
                if (c === 'none') return { status: 401 };
                const g = grantOf(c);
                return g ? g.operatorId : { status: 403 };
            };
            const sameTicket = (got: Record<string, unknown>, m: MTicket) => {
                expect(got).toMatchObject({ id: m.id, human_did: ACC[m.owner], subject: m.subject, message: m.message, status: m.status, reply_count: m.replies.length });
            };

            for (const cmd of cmds) {
                const auditBefore = h.audit.length;
                if (cmd.k === 'open') {
                    const res = await h.call(tok(cmd.p), 'POST', '/api/v1/portal/support/tickets', { subject: cmd.subject, message: cmd.message });
                    if (cmd.p === 'none') { expect(res.statusCode).toBe(401); continue; }
                    const msg = cmd.message.trim();
                    if (!SUBJECTS.includes(cmd.subject.trim()) || msg.length < 1 || msg.length > 1000) { expect(res.statusCode).toBe(400); continue; }
                    expect(res.statusCode).toBe(201);
                    expect(res.json().status).toBe('open');
                    seq++;
                    tickets.push({ id: res.json().id, owner: cmd.p, subject: cmd.subject.trim(), message: msg, status: 'open', created: seq, activity: seq, replies: [] });
                } else if (cmd.k === 'mine') {
                    const res = await h.call(tok(cmd.p), 'GET', '/api/v1/portal/support/tickets');
                    if (cmd.p === 'none') { expect(res.statusCode).toBe(401); continue; }
                    const want = tickets.filter((t) => t.owner === cmd.p).sort((a, b) => b.created - a.created).slice(0, 20);
                    const got = res.json().tickets as { id: string; status: string; reply_count: number }[];
                    expect(got.map((t) => t.id)).toEqual(want.map((t) => t.id));
                    for (const [i, t] of want.entries()) expect(got[i]).toMatchObject({ status: t.status, reply_count: t.replies.length });
                } else if (cmd.k === 'personGet') {
                    const m = pick(cmd.t);
                    const res = await h.call(tok(cmd.p), 'GET', `/api/v1/portal/support/tickets/${m?.id ?? UNKNOWN_ID}`);
                    if (cmd.p === 'none') { expect(res.statusCode).toBe(401); continue; }
                    if (!m || m.owner !== cmd.p) { expect(res.statusCode).toBe(404); expect(res.json().error).toBe('ticket_not_found'); continue; }
                    expect(res.statusCode).toBe(200);
                    const body = res.json() as { ticket: Record<string, unknown>; replies: Record<string, unknown>[] };
                    expect(body.ticket).toMatchObject({ id: m.id, subject: m.subject, message: m.message, status: m.status });
                    expect(body.ticket).not.toHaveProperty('human_did');
                    expect(body.replies.map((r) => r.id)).toEqual(m.replies.map((r) => r.id));
                    for (const [i, r] of body.replies.entries()) {
                        expect(r).toMatchObject({ author: 'operator', body: m.replies[i]!.body });
                        expect(r).not.toHaveProperty('author_id');
                    }
                } else if (cmd.k === 'list') {
                    const qs = new URLSearchParams();
                    if (cmd.status !== undefined) qs.set('status', cmd.status);
                    if (cmd.limit !== undefined) qs.set('limit', cmd.limit);
                    if (cmd.offset !== undefined) qs.set('offset', cmd.offset);
                    const res = await h.call(tok(cmd.c), 'GET', `/api/v1/operator/support/tickets?${qs}`);
                    const g = gate(cmd.c);
                    if (typeof g !== 'string') { expect(res.statusCode).toBe(g.status); continue; }
                    const status = cmd.status === undefined || cmd.status === '' ? 'all' : cmd.status;
                    if (!['open', 'closed', 'all'].includes(status)) { expect(res.statusCode).toBe(400); expect(res.json().error).toBe('invalid_status'); continue; }
                    const limit = cmd.limit === undefined ? 50 : /^\d+$/.test(cmd.limit) && +cmd.limit >= 1 && +cmd.limit <= 200 ? +cmd.limit : null;
                    if (limit === null) { expect(res.statusCode).toBe(400); expect(res.json().error).toBe('invalid_limit'); continue; }
                    const offset = cmd.offset === undefined ? 0 : /^\d+$/.test(cmd.offset) ? +cmd.offset : null;
                    if (offset === null) { expect(res.statusCode).toBe(400); expect(res.json().error).toBe('invalid_offset'); continue; }
                    const all = tickets.filter((t) => status === 'all' || t.status === status).sort((a, b) => b.activity - a.activity);
                    const want = all.slice(offset, offset + limit);
                    expect(res.statusCode).toBe(200);
                    const body = res.json() as { items: Record<string, unknown>[]; total: number };
                    expect(body.total).toBe(all.length);
                    expect(body.items.map((t) => t.id)).toEqual(want.map((t) => t.id));
                    for (const [i, t] of want.entries()) sameTicket(body.items[i]!, t);
                } else if (cmd.k === 'get') {
                    const m = pick(cmd.t);
                    const res = await h.call(tok(cmd.c), 'GET', `/api/v1/operator/support/tickets/${m?.id ?? UNKNOWN_ID}`);
                    const g = gate(cmd.c);
                    if (typeof g !== 'string') { expect(res.statusCode).toBe(g.status); continue; }
                    if (!m) { expect(res.statusCode).toBe(404); expect(res.json().error).toBe('ticket_not_found'); continue; }
                    expect(res.statusCode).toBe(200);
                    const body = res.json() as { ticket: Record<string, unknown>; replies: Record<string, unknown>[] };
                    sameTicket(body.ticket, m);
                    expect(body.replies.map((r) => [r.id, r.author, r.author_id, r.body])).toEqual(m.replies.map((r) => [r.id, 'operator', r.author_id, r.body]));
                } else {
                    const m = pick(cmd.t);
                    const url = `/api/v1/operator/support/tickets/${m?.id ?? UNKNOWN_ID}/${cmd.action === 'reply' ? 'replies' : cmd.action}`;
                    const res = await h.call(tok(cmd.c), 'POST', url, cmd.action === 'reply' ? { body: cmd.body } : {});
                    const g = gate(cmd.c);
                    const fresh = h.audit.all().slice(auditBefore);
                    if (typeof g !== 'string') { expect(res.statusCode).toBe(g.status); expect(fresh).toEqual([]); continue; }
                    const body = cmd.body.trim();
                    if (cmd.action === 'reply' && (body.length < 1 || body.length > 4000)) {
                        expect(res.statusCode).toBe(400); expect(res.json().error).toBe('invalid_body'); expect(fresh).toEqual([]); continue;
                    }
                    if (!m) { expect(res.statusCode).toBe(404); expect(res.json().error).toBe('ticket_not_found'); expect(fresh).toEqual([]); continue; }
                    // The model's own lifecycle (not the table under test).
                    const applies = cmd.action === 'reply' ? m.status === 'open' : cmd.action === 'close' ? m.status === 'open' : m.status === 'closed';
                    if (!applies && cmd.action === 'reply') {
                        expect(res.statusCode).toBe(409); expect(res.json().error).toBe('ticket_closed'); expect(fresh).toEqual([]); continue;
                    }
                    expect(res.statusCode).toBe(200);
                    if (!applies) { sameTicket(res.json().ticket, m); expect(fresh).toEqual([]); continue; }
                    seq++;
                    m.activity = seq;
                    if (cmd.action === 'reply') {
                        const r = res.json().reply as { id: string; author: string; author_id: string; body: string };
                        expect(r).toMatchObject({ author: 'operator', author_id: g, body });
                        m.replies.push({ id: r.id, author_id: g, body });
                    } else {
                        m.status = cmd.action === 'close' ? 'closed' : 'open';
                        sameTicket(res.json().ticket, m);
                    }
                    expect(fresh).toHaveLength(1);
                    expect(fresh[0]!.eventType).toBe(`operator.support_${EVENT_ACTION[cmd.action]}`);
                    expect(fresh[0]!.payload).toMatchObject({ tier: `H${grantOf(cmd.c as Acc)!.tier}`, operator_id: g, ticket_id: m.id, action: EVENT_ACTION[cmd.action] });
                    continue;
                }
                // Reads and the person's side never write the audit chain.
                expect(h.audit.length).toBe(auditBefore);
            }
        }), opts);
    }, 600_000);
});
