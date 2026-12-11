/**
 * D-SITE-03 — admin-site notifications, on the real code (the full server: the operator_only gate,
 * the routes, the in-memory store, `notify`) against an independent model:
 *
 *   P-NOTIF-01  the kinds are exactly the registry's six; each renders its title, body and link from
 *               the registry; muted kinds accept registry kinds only.
 *   P-NOTIF-02  an operator's list holds exactly the notifications addressed to everyone or to that
 *               operator whose kind they have not muted, newest first, at most `limit`; `unread=1`
 *               keeps the unread ones; a caller with no grant is refused and sees nothing.
 *   P-NOTIF-03  unread_count is the number of listed-kind notifications addressed to the operator with
 *               no read row of theirs; marking one read (idempotent) or all read changes only that
 *               operator's read rows; read-all returns how many it marked and leaves unread_count 0;
 *               a notification not addressed to the caller is 404 and marks nothing.
 *   P-NOTIF-04  each producer raises exactly one notification of its kind; a dedupe key raises at
 *               most one per Grid (see also the producer-site cases at the end).
 *
 * FC_SEED repeats a run (printed either way); FC_RUNS sets the cases (default 1000).
 */
import { describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import * as fc from 'fast-check';
import Fastify from 'fastify';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { makeHarness, ACC, OPS, grantOf, opId, FC_SEED, FC_RUNS, type Acc, type Harness } from '../helpers/operator-services-app.js';
import { notify, viewFor, type StoredNotification } from '../../src/operator-services/notifications.js';
import {
    NOTIFICATION_KINDS, NOTIFICATION_KIND_NAMES, isNotificationKind, renderNotification,
    type NotificationKind, type NotificationParams,
} from '../../src/operator-services/notification-kinds.js';
import { createOperatorServices } from '../../src/operator-services/index.js';
import { AuditChain } from '../../src/audit/chain.js';
import { registerSystemOperatorRoutes } from '../../src/api/portal/system-operators.js';
import { createInMemorySystemOperatorStore } from '../../src/db/stores/system-operator-store.js';
import { registerPortalNousApprovalRoutes } from '../../src/api/routes/portal-nous-approval.js';
import type { GridServices } from '../../src/api/server.js';
import type { DIDContext } from '../../src/api/preHandlers/types.js';
import type { OperatorGrant } from '../../src/api/preHandlers/operatorAuth.js';

console.log(`[operator notifications properties] seed=${FC_SEED} runs=${FC_RUNS}`);
const opts = { seed: FC_SEED, numRuns: FC_RUNS };

const CONTRACT_KINDS = ['nous_registration.filed', 'inspection.requested', 'support.ticket_opened', 'system_user.added', 'brain_key.requested', 'grid.started'];

const kindArb = fc.constantFrom<NotificationKind>(...NOTIFICATION_KIND_NAMES);
const idArb = fc.uuid();
function paramsArb(k: NotificationKind): fc.Arbitrary<NotificationParams<NotificationKind>> {
    switch (k) {
        case 'nous_registration.filed': return fc.record({ request_id: idArb, nous_type: fc.constantFrom<'A' | 'B'>('A', 'B'), nous_did: fc.constantFrom('did:noesis:nous:sophia', 'did:noesis:nous:hermes') });
        case 'inspection.requested': return fc.record({ contract_id: idArb });
        case 'support.ticket_opened': return fc.record({ ticket_id: idArb, subject: fc.constantFrom('Bug Report', 'Other') });
        case 'system_user.added': return fc.record({ operator_id: fc.constantFrom(opId(7), opId(8)), tier: fc.integer({ min: 1, max: 5 }) });
        case 'brain_key.requested': return fc.record({ brain_did: fc.constantFrom('did:noesis:nous:sophia', 'did:noesis:nous:hermes'), reason: fc.constantFrom<'first_key' | 'pq_rebind'>('first_key', 'pq_rebind') });
        case 'grid.started': return fc.record({ grid_name: fc.constantFrom('genesis', 'commerce') });
    }
}
const raiseArb = kindArb.chain((kind) => paramsArb(kind).map((params) => ({ kind, params })));

// ── P-NOTIF-01: the registry ─────────────────────────────────────────────────────────────────────

describe('P-NOTIF-01 — the NotificationKind registry', () => {
    it('is exactly the six kinds of the contract', () => {
        expect([...NOTIFICATION_KIND_NAMES].sort()).toEqual([...CONTRACT_KINDS].sort());
        expect(Object.keys(NOTIFICATION_KINDS).sort()).toEqual([...CONTRACT_KINDS].sort());
    });

    it('isNotificationKind accepts exactly the registry names', () => {
        fc.assert(fc.property(fc.oneof(fc.string(), fc.constantFrom(...CONTRACT_KINDS, 'toString', '__proto__', 'constructor', 'grid.stopped'), fc.anything()), (v) => {
            expect(isNotificationKind(v)).toBe(typeof v === 'string' && CONTRACT_KINDS.includes(v));
        }), opts);
    });

    it('every kind renders a title, a body and an admin link from its parameters', () => {
        fc.assert(fc.property(raiseArb, ({ kind, params }) => {
            const r = renderNotification(kind, params);
            expect(r.title.length).toBeGreaterThan(0);
            expect(r.body.length).toBeGreaterThan(0);
            expect(r.link === null || r.link.startsWith('/system')).toBe(true);
            expect(r).toEqual(renderNotification(kind, params));
            // audit C1: a filed registration opens on that filing in the review queue
            if (kind === 'nous_registration.filed') {
                const id = (params as { request_id: string }).request_id;
                expect(r.link).toBe(`/system/portal-manager/nous-registrations?request=${encodeURIComponent(id)}`);
                expect(new URL(r.link!, 'https://x').searchParams.get('request')).toBe(id);
            }
        }), opts);
    });
});

// ── P-NOTIF-02/03: viewFor, the list itself ──────────────────────────────────────────────────────

describe('P-NOTIF-02/03 — viewFor is exactly the rule', () => {
    it('addressed, unmuted, newest first, limited; unread_count counts the unread ones', () => {
        const noteArb = fc.record({
            id: idArb, kind: kindArb, title: fc.constant('t'), body: fc.constant('b'), link: fc.constant(null),
            recipient: fc.constantFrom<string | null>(null, null, opId(1), opId(3)), createdAtMs: fc.integer({ min: 0, max: 20 }),
        });
        fc.assert(fc.property(
            fc.uniqueArray(noteArb, { selector: (n) => n.id, maxLength: 12 }),
            fc.subarray(NOTIFICATION_KIND_NAMES as NotificationKind[]),
            fc.integer({ min: 1, max: 15 }), fc.boolean(), fc.constantFrom(opId(1), opId(3)),
            (notes, muted, limit, unreadOnly, op) => {
                const readIds = new Set(notes.filter((_, i) => i % 3 === 0).map((n) => n.id));
                const v = viewFor(notes as StoredNotification[], readIds, op, { limit, unreadOnly, muted: new Set(muted) });
                const shown = notes.filter((n) => (n.recipient === null || n.recipient === op) && !muted.includes(n.kind));
                const unread = shown.filter((n) => !readIds.has(n.id));
                expect(v.unread_count).toBe(unread.length);
                const pool = unreadOnly ? unread : shown;
                expect(v.items.length).toBe(Math.min(limit, pool.length));
                for (let i = 1; i < v.items.length; i++) {
                    const a = v.items[i - 1]!, b = v.items[i]!;
                    expect(a.created_at_ms > b.created_at_ms || (a.created_at_ms === b.created_at_ms && a.id > b.id)).toBe(true);
                }
                const kept = new Set(v.items.map((x) => x.id));
                for (const n of pool) {
                    // Nothing newer than the last item is left out.
                    const last = v.items[v.items.length - 1];
                    if (!kept.has(n.id) && last) expect(n.createdAtMs < last.created_at_ms || (n.createdAtMs === last.created_at_ms && n.id < last.id)).toBe(true);
                }
                for (const x of v.items) expect(x.read).toBe(readIds.has(x.id));
            }), opts);
    });
});

// ── P-NOTIF-02..04: stateful, the real routes against the model ─────────────────────────────────

type Caller = Acc | 'none';
type Cmd =
    | { k: 'raise'; kind: NotificationKind; params: NotificationParams<NotificationKind>; to: Acc | null; dedupe: string | null }
    | { k: 'list'; c: Caller; limit: string | undefined; unread: string | undefined }
    | { k: 'read'; c: Caller; target: number; unknown: boolean }
    | { k: 'readAll'; c: Caller }
    | { k: 'mute'; c: Caller; kinds: NotificationKind[] };

const callerArb = fc.constantFrom<Caller>('S1', 'S3', 'U1', 'U5', 'S1', 'U1', 'X', 'none');
const cmdArb: fc.Arbitrary<Cmd> = fc.oneof(
    { weight: 4, arbitrary: fc.record({ k: fc.constant('raise' as const), kind: kindArb, to: fc.constantFrom<Acc | null>(null, null, 'S1', 'U1', 'U5'), dedupe: fc.constantFrom<string | null>(null, null, null, 'd1', 'd2') })
        .chain((r) => paramsArb(r.kind).map((params) => ({ ...r, params }))) },
    { weight: 3, arbitrary: fc.record({ k: fc.constant('list' as const), c: callerArb,
        limit: fc.constantFrom<string | undefined>(undefined, '1', '2', '3', '200', '0', '201', 'x'),
        unread: fc.constantFrom<string | undefined>(undefined, '1', '0', 'true', 'false', 'yes') }) },
    { weight: 3, arbitrary: fc.record({ k: fc.constant('read' as const), c: callerArb, target: fc.nat({ max: 20 }), unknown: fc.boolean() }) },
    { weight: 1, arbitrary: fc.record({ k: fc.constant('readAll' as const), c: callerArb }) },
    { weight: 1, arbitrary: fc.record({ k: fc.constant('mute' as const), c: callerArb, kinds: fc.subarray(NOTIFICATION_KIND_NAMES as NotificationKind[]) }) },
);

interface MNote { id: string; kind: NotificationKind; recipient: string | null; seq: number; title: string; body: string; link: string | null }

let h: Harness;
beforeAll(async () => { h = await makeHarness(); });
afterAll(async () => { await h.close(); });

describe('P-NOTIF-02..04 — stateful: the routes against the model', () => {
    it('every call answers as the model says; read state is per operator', async () => {
        await fc.assert(fc.asyncProperty(fc.array(cmdArb, { minLength: 1, maxLength: 30 }), async (cmds) => {
            h.reset();
            const tokens = new Map<Acc, string>();
            for (const a of [...OPS, 'X'] as Acc[]) tokens.set(a, await h.signIn(a));
            const auditStart = h.audit.length;
            const notes: MNote[] = [];
            const reads = new Map<string, Set<string>>();
            const muted = new Map<string, Set<NotificationKind>>();
            const keys = new Set<string>();
            let seq = 0;
            const readsOf = (op: string) => reads.get(op) ?? reads.set(op, new Set()).get(op)!;
            const mutedOf = (op: string) => muted.get(op) ?? new Set<NotificationKind>();
            const shownTo = (op: string) => notes.filter((n) => (n.recipient === null || n.recipient === op) && !mutedOf(op).has(n.kind));
            const gate = (c: Caller): { status: number; error: string } | string => {
                if (c === 'none') return { status: 401, error: 'portal_session_required' };
                const g = grantOf(c);
                return g ? g.operatorId : { status: 403, error: 'not_operator' };
            };

            for (const cmd of cmds) {
                if (cmd.k === 'raise') {
                    const recipient = cmd.to ? grantOf(cmd.to)!.operatorId : null;
                    const ok = await notify(h.services, cmd.kind, cmd.params, { ...(recipient ? { recipient } : {}), ...(cmd.dedupe ? { dedupeKey: cmd.dedupe } : {}) });
                    const fresh = !(cmd.dedupe && keys.has(cmd.dedupe));
                    expect(ok).toBe(fresh);
                    if (fresh) {
                        if (cmd.dedupe) keys.add(cmd.dedupe);
                        // Learn the new id: it is the newest notification addressed to its recipient.
                        const newest = await h.svc().notifications.list('genesis', recipient ?? opId(9), { limit: 1, unreadOnly: false, muted: new Set() });
                        const r = renderNotification(cmd.kind, cmd.params);
                        notes.push({ id: newest.items[0]!.id, kind: cmd.kind, recipient, seq: ++seq, ...r });
                        expect(newest.items[0]).toMatchObject({ kind: cmd.kind, ...r, read: false });
                    }
                    continue;
                }
                const g = gate(cmd.c);
                const token = cmd.c === 'none' ? null : tokens.get(cmd.c)!;
                if (cmd.k === 'list') {
                    const qs = new URLSearchParams();
                    if (cmd.limit !== undefined) qs.set('limit', cmd.limit);
                    if (cmd.unread !== undefined) qs.set('unread', cmd.unread);
                    const res = await h.call(token, 'GET', `/api/v1/operator/notifications?${qs}`);
                    if (typeof g !== 'string') { expect(res.statusCode).toBe(g.status); expect(res.json().error).toBe(g.error); continue; }
                    const lim = cmd.limit === undefined ? 50 : /^\d+$/.test(cmd.limit) && +cmd.limit >= 1 && +cmd.limit <= 200 ? +cmd.limit : null;
                    if (lim === null) { expect(res.statusCode).toBe(400); expect(res.json().error).toBe('invalid_limit'); continue; }
                    if (cmd.unread !== undefined && !['0', '1', 'true', 'false'].includes(cmd.unread)) { expect(res.statusCode).toBe(400); expect(res.json().error).toBe('invalid_unread'); continue; }
                    const unreadOnly = cmd.unread === '1' || cmd.unread === 'true';
                    const shown = shownTo(g);
                    const unread = shown.filter((n) => !readsOf(g).has(n.id));
                    const want = (unreadOnly ? unread : shown).slice().sort((a, b) => b.seq - a.seq).slice(0, lim);
                    expect(res.statusCode).toBe(200);
                    const body = res.json() as { items: { id: string; kind: string; title: string; body: string; link: string | null; read: boolean }[]; unread_count: number };
                    expect(body.unread_count).toBe(unread.length);
                    expect(body.items.map((i) => i.id)).toEqual(want.map((n) => n.id));
                    for (const [i, n] of want.entries()) expect(body.items[i]).toMatchObject({ kind: n.kind, title: n.title, body: n.body, link: n.link, read: readsOf(g).has(n.id) });
                } else if (cmd.k === 'read') {
                    const id = cmd.unknown || notes.length === 0 ? '00000000-0000-4000-8000-000000000000' : notes[cmd.target % notes.length]!.id;
                    const res = await h.call(token, 'POST', `/api/v1/operator/notifications/${id}/read`);
                    if (typeof g !== 'string') { expect(res.statusCode).toBe(g.status); continue; }
                    const n = notes.find((x) => x.id === id);
                    if (!n || !(n.recipient === null || n.recipient === g)) { expect(res.statusCode).toBe(404); expect(res.json().error).toBe('notification_not_found'); continue; }
                    expect(res.statusCode).toBe(200);
                    readsOf(g).add(id);
                } else if (cmd.k === 'readAll') {
                    const res = await h.call(token, 'POST', '/api/v1/operator/notifications/read-all');
                    if (typeof g !== 'string') { expect(res.statusCode).toBe(g.status); continue; }
                    const fresh = shownTo(g).filter((n) => !readsOf(g).has(n.id));
                    expect(res.json()).toEqual({ ok: true, marked: fresh.length });
                    for (const n of fresh) readsOf(g).add(n.id);
                } else {
                    const res = await h.call(token, 'PUT', '/api/v1/operator/me/preferences', { muted_kinds: cmd.kinds, timezone: 'UTC' });
                    if (typeof g !== 'string') { expect(res.statusCode).toBe(g.status); continue; }
                    expect(res.statusCode).toBe(200);
                    expect(res.json().muted_kinds).toEqual(NOTIFICATION_KIND_NAMES.filter((k) => cmd.kinds.includes(k)));
                    muted.set(g, new Set(cmd.kinds));
                }
                // After every call: each operator's unread count is the model's.
                for (const a of OPS) {
                    const op = grantOf(a)!.operatorId;
                    const v = await h.svc().notifications.list('genesis', op, { limit: 200, unreadOnly: false, muted: mutedOf(op) });
                    expect(v.unread_count).toBe(shownTo(op).filter((n) => !readsOf(op).has(n.id)).length);
                }
            }
            // No notification call writes the audit chain.
            expect(h.audit.length).toBe(auditStart);
        }), opts);
    }, 600_000);
});

// ── P-NOTIF-04: the producer sites (named cases on the real routes) ─────────────────────────────

describe('P-NOTIF-04 — each producer raises exactly one notification of its kind', () => {
    const all = async (services: GridServices) =>
        (await services.operatorServices!.notifications.list('genesis', opId(1), { limit: 200, unreadOnly: false, muted: new Set() })).items;

    it('support.ticket_opened: a person opening a ticket', async () => {
        h.reset();
        const p1 = await h.signIn('P1');
        const res = await h.call(p1, 'POST', '/api/v1/portal/support/tickets', { subject: 'Bug Report', message: 'the map is blank' });
        expect(res.statusCode).toBe(201);
        const items = await all(h.services);
        expect(items).toHaveLength(1);
        expect(items[0]).toMatchObject({ kind: 'support.ticket_opened', link: `/system/support?ticket=${res.json().id}` });
        // A refused ticket raises none.
        expect((await h.call(p1, 'POST', '/api/v1/portal/support/tickets', { subject: 'Nope', message: 'x' })).statusCode).toBe(400);
        expect(await all(h.services)).toHaveLength(1);
    });

    it('system_user.added: a super user adding a system user; a refused add raises none', async () => {
        process.env.GRID_PORTAL_MANAGER_ENABLED = 'true';
        const S = 'did:noesis:human:0x1111111111111111111111111111111111111111';
        const U = 'did:noesis:human:email:11111111-1111-4111-8111-111111111111';
        const services = {
            audit: new AuditChain(), systemOperatorStore: createInMemorySystemOperatorStore(),
            operatorAllowlist: new Map<string, OperatorGrant>([[S, { operatorId: opId(1), tier: 5, source: 'env' }]]),
            humanRegistry: { findByEmail: (_g: string, e: string) => (e === 'u@example.test' ? { did: U, email: e } : undefined), findByDid: () => undefined },
            gridName: 'genesis', operatorServices: createOperatorServices(),
        } as unknown as GridServices;
        const app = Fastify({ logger: false });
        app.addHook('onRequest', async (req) => { req.didContext = { did: S, tier: 'human_visitor', operatorDid: S } as DIDContext; });
        registerSystemOperatorRoutes(app, services);
        const add = (email: string) => app.inject({ method: 'POST', url: '/api/v1/portal-manager/system-operators', payload: { email, tier: 2, note: 'n' } });
        expect((await add('nobody@example.test')).statusCode).toBe(404);
        expect(await all(services)).toHaveLength(0);
        const ok = await add('u@example.test');
        expect(ok.statusCode).toBe(200);
        expect((await all(services)).map((n) => n.kind)).toEqual(['system_user.added']);
        expect((await add('u@example.test')).statusCode).toBe(409);
        expect(await all(services)).toHaveLength(1);
        await app.close();
        delete process.env.GRID_PORTAL_MANAGER_ENABLED;
    });

    it('nous_registration.filed: a filed registration; a refused one raises none', async () => {
        const pool = { query: vi.fn().mockResolvedValue([[] as RowDataPacket[], {}]) } as unknown as Pool;
        const services = { gridName: 'genesis', currentTick: () => 5, pool, audit: new AuditChain(), operatorServices: createOperatorServices() } as unknown as GridServices;
        const app = Fastify({ logger: false });
        app.addHook('onRequest', async (req) => { req.didContext = { did: 'did:noesis:human:op', tier: 'civic_member' } as DIDContext; });
        registerPortalNousApprovalRoutes(app, services);
        const NOUS = 'did:civic:noesis:nous:sophia';
        expect((await app.inject({ method: 'POST', url: '/portal/api/v1/nous/request', payload: { type: 'A', nous_did: NOUS } })).statusCode).toBe(400);
        expect(await all(services)).toHaveLength(0);
        const res = await app.inject({ method: 'POST', url: '/portal/api/v1/nous/request', payload: { type: 'A', nous_did: NOUS, operator_did: 'did:noesis:human:op', civic_oath_signature: '0xsig' } });
        expect(res.statusCode).toBe(201);
        const items = await all(services);
        expect(items.map((n) => n.kind)).toEqual(['nous_registration.filed']);
        expect(items[0]!.body).toContain(NOUS);
        await app.close();
    });

    it('a dedupe key raises at most one notification per Grid', async () => {
        const services = { gridName: 'genesis', operatorServices: createOperatorServices() };
        const p = { brain_did: 'did:noesis:nous:sophia', reason: 'first_key' as const };
        expect(await notify(services, 'brain_key.requested', p, { dedupeKey: 'k' })).toBe(true);
        expect(await notify(services, 'brain_key.requested', p, { dedupeKey: 'k' })).toBe(false);
        expect(await notify({ ...services, gridName: 'commerce' }, 'brain_key.requested', p, { dedupeKey: 'k' })).toBe(true);
        expect(await all(services as unknown as GridServices)).toHaveLength(1);
    });

    it('a store that fails never fails its producer', async () => {
        const broken = { add: () => Promise.reject(new Error('db down')) };
        await expect(notify({ gridName: 'genesis', operatorServices: { notifications: broken as never } }, 'grid.started', { grid_name: 'genesis' })).resolves.toBe(false);
        await expect(notify({ gridName: 'genesis' }, 'grid.started', { grid_name: 'genesis' })).resolves.toBe(false);
    });
});
