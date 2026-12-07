/**
 * Real-MySQL gate for the admin site's operator services (D-SITE-03; P-NOTIF-02..04,
 * P-SUPPORT-01..03, P-SESS-01, P-SYSSET-01/03/04 on the database side; migrations 102–104).
 *
 * The vitest suite drives the routes on the in-memory stores. This script runs the MySQL stores on a
 * real MySQL 8.0 after the migration chain (run check-migrations-real-mysql.ts first; same env
 * variables) and checks them against the in-memory stores: fast-check generates command
 * sequences, both stores run each one, and every answer must be the same (ids and times are passed
 * in, so they match). Then what only the database can show: racing status changes on one ticket
 * (exactly one wins), a reply racing a close (stored only while open), a dedupe key under racing
 * raises (one row), stored settings read back through the registry (unknown keys dropped), and the
 * session list read out of the stored claims. It removes the rows it wrote when it ends.
 *
 * Usage (CI: .github/workflows/real-mysql-migrations.yml):
 *   cd grid && npx tsx scripts/check-operator-services-real-mysql.ts
 * FC_SEED repeats a run (printed either way); FC_RUNS sets the cases (default 100).
 */
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { DatabaseConnection } from '../src/db/connection.js';
import { createInMemoryNotificationStore, createMysqlNotificationStore, type NotificationStore, type StoredNotification } from '../src/operator-services/notifications.js';
import { createInMemorySupportStore, createMysqlSupportStore, type SupportStore, type TicketStatus } from '../src/operator-services/support.js';
import { createInMemorySettingsStore, createMysqlSettingsStore } from '../src/operator-services/settings.js';
import { NOTIFICATION_KIND_NAMES, type NotificationKind } from '../src/operator-services/notification-kinds.js';
import { memoryBackend, mysqlBackend } from '../src/api/portal/session-store.js';

const TAG = '[check-operator-services-real-mysql]';
const G = 'opsvccheck';
const PERSON = (n: number) => `did:noesis:human:opsvc-p${n}`;
const OP = (n: number) => `op:${String(n).repeat(8)}-0000-4000-8000-000000000000`;
const uuid = (n: number) => `${n.toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`;
const SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.FC_RUNS ? Number(process.env.FC_RUNS) : 100;

type Pool = ReturnType<DatabaseConnection['getPool']>;

async function clean(pool: Pool): Promise<void> {
    await pool.query('DELETE r FROM system_notification_reads r JOIN system_notifications n ON n.id = r.notification_id WHERE n.grid_name = ?', [G]);
    await pool.query('DELETE FROM system_notifications WHERE grid_name = ?', [G]);
    await pool.query("DELETE r FROM support_ticket_replies r JOIN support_tickets t ON t.id = r.ticket_id WHERE t.human_did LIKE 'did:noesis:human:opsvc-%'");
    await pool.query("DELETE FROM support_tickets WHERE human_did LIKE 'did:noesis:human:opsvc-%'");
    await pool.query('DELETE FROM system_settings WHERE grid_name = ?', [G]);
    await pool.query('DELETE FROM operator_preferences WHERE grid_name = ?', [G]);
    await pool.query("DELETE FROM portal_sessions WHERE id_hash LIKE 'opsvc%'");
}

// ── notifications: memory vs MySQL ──────────────────────────────────────────────────────────────
type NCmd =
    | { k: 'add'; kind: NotificationKind; to: number | null; key: string | null }
    | { k: 'list'; op: number; limit: number; unread: boolean; muted: NotificationKind[] }
    | { k: 'read'; op: number; target: number }
    | { k: 'all'; op: number; muted: NotificationKind[] };
const kindArb = fc.constantFrom(...(NOTIFICATION_KIND_NAMES as NotificationKind[]));
const nCmd: fc.Arbitrary<NCmd> = fc.oneof(
    { weight: 4, arbitrary: fc.record({ k: fc.constant('add' as const), kind: kindArb, to: fc.option(fc.constantFrom(1, 2), { nil: null }), key: fc.option(fc.constantFrom('d1', 'd2'), { freq: 3, nil: null }) }) },
    { weight: 3, arbitrary: fc.record({ k: fc.constant('list' as const), op: fc.constantFrom(1, 2), limit: fc.constantFrom(1, 2, 50), unread: fc.boolean(), muted: fc.subarray(NOTIFICATION_KIND_NAMES as NotificationKind[], { maxLength: 2 }) }) },
    { weight: 3, arbitrary: fc.record({ k: fc.constant('read' as const), op: fc.constantFrom(1, 2), target: fc.nat(12) }) },
    { weight: 1, arbitrary: fc.record({ k: fc.constant('all' as const), op: fc.constantFrom(1, 2), muted: fc.subarray(NOTIFICATION_KIND_NAMES as NotificationKind[], { maxLength: 2 }) }) },
);

async function notificationsAgree(pool: Pool): Promise<void> {
    await fc.assert(fc.asyncProperty(fc.array(nCmd, { minLength: 1, maxLength: 20 }), async (cmds) => {
        await clean(pool);
        const stores: NotificationStore[] = [createInMemoryNotificationStore(), createMysqlNotificationStore(pool)];
        let t = 1_800_000_000_000;
        let n = 0;
        for (const c of cmds) {
            t += 1000;
            const answers = [] as unknown[];
            if (c.k === 'add') {
                n++;
                const note: StoredNotification = { id: uuid(n), kind: c.kind, title: `t${n}`, body: `b${n}`, link: n % 2 ? '/system/x' : null, recipient: c.to ? OP(c.to) : null, createdAtMs: t - (n % 3) * 1000 };
                for (const s of stores) answers.push(await s.add(G, note, c.key));
            } else if (c.k === 'list') {
                for (const s of stores) answers.push(await s.list(G, OP(c.op), { limit: c.limit, unreadOnly: c.unread, muted: new Set(c.muted) }));
            } else if (c.k === 'read') {
                for (const s of stores) answers.push(await s.markRead(G, OP(c.op), uuid(c.target), t));
            } else {
                for (const s of stores) answers.push(await s.markAllRead(G, OP(c.op), new Set(c.muted), t));
            }
            assert.deepEqual(answers[1], answers[0], `notifications: MySQL answered ${JSON.stringify(answers[1])}, memory ${JSON.stringify(answers[0])} for ${JSON.stringify(c)}`);
        }
    }), { seed: SEED, numRuns: RUNS });
}

// ── support: memory vs MySQL ────────────────────────────────────────────────────────────────────
type SCmd =
    | { k: 'create'; p: number }
    | { k: 'reply'; target: number }
    | { k: 'status'; target: number; from: TicketStatus; to: TicketStatus }
    | { k: 'get'; target: number }
    | { k: 'mine'; p: number }
    | { k: 'list'; status: TicketStatus | 'all'; limit: number; offset: number };
const sCmd: fc.Arbitrary<SCmd> = fc.oneof(
    { weight: 3, arbitrary: fc.record({ k: fc.constant('create' as const), p: fc.constantFrom(1, 2) }) },
    { weight: 3, arbitrary: fc.record({ k: fc.constant('reply' as const), target: fc.nat(8) }) },
    { weight: 3, arbitrary: fc.record({ k: fc.constant('status' as const), target: fc.nat(8), from: fc.constantFrom<TicketStatus>('open', 'closed'), to: fc.constantFrom<TicketStatus>('open', 'closed') }) },
    { weight: 2, arbitrary: fc.record({ k: fc.constant('get' as const), target: fc.nat(8) }) },
    { weight: 1, arbitrary: fc.record({ k: fc.constant('mine' as const), p: fc.constantFrom(1, 2) }) },
    { weight: 2, arbitrary: fc.record({ k: fc.constant('list' as const), status: fc.constantFrom<TicketStatus | 'all'>('open', 'closed', 'all'), limit: fc.constantFrom(1, 2, 50), offset: fc.constantFrom(0, 1, 3) }) },
);

async function supportAgrees(pool: Pool): Promise<void> {
    await fc.assert(fc.asyncProperty(fc.array(sCmd, { minLength: 1, maxLength: 20 }), async (cmds) => {
        await clean(pool);
        const stores: SupportStore[] = [createInMemorySupportStore(), createMysqlSupportStore(pool)];
        let t = 1_800_000_000_000;
        let tickets = 0;
        let replies = 0;
        for (const c of cmds) {
            t += 1000;
            const answers = [] as unknown[];
            if (c.k === 'create') {
                tickets++;
                for (const s of stores) answers.push(await s.create({ id: uuid(tickets), humanDid: PERSON(c.p), subject: 'Other', message: `m${tickets}`, nowMs: t }));
            } else if (c.k === 'reply') {
                replies++;
                for (const s of stores) answers.push(await s.addReply({ id: uuid(0x10000 + replies), ticket_id: uuid(c.target), author: 'operator', author_id: OP(1), body: `r${replies}`, created_at_ms: t }));
            } else if (c.k === 'status') {
                for (const s of stores) answers.push(await s.setStatus(uuid(c.target), c.from, c.to, t));
            } else if (c.k === 'get') {
                for (const s of stores) answers.push(await s.get(uuid(c.target)));
            } else if (c.k === 'mine') {
                for (const s of stores) answers.push(await s.listForPerson(PERSON(c.p), 20));
            } else {
                for (const s of stores) answers.push(await s.list({ status: c.status, limit: c.limit, offset: c.offset }));
            }
            assert.deepEqual(answers[1], answers[0], `support: MySQL answered ${JSON.stringify(answers[1])}, memory ${JSON.stringify(answers[0])} for ${JSON.stringify(c)}`);
        }
    }), { seed: SEED, numRuns: RUNS });
}

async function main(): Promise<void> {
    const db = new DatabaseConnection({
        host: process.env['MYSQL_HOST'] ?? '127.0.0.1',
        port: parseInt(process.env['MYSQL_PORT'] ?? '3306', 10),
        user: process.env['MYSQL_USER'] ?? 'root',
        password: process.env['MYSQL_PASSWORD'] ?? 'root',
        database: process.env['MYSQL_DATABASE'] ?? 'noesis_grid',
    });
    const pool = db.getPool();
    console.log(`${TAG} seed=${SEED} runs=${RUNS}`);
    try {
        await notificationsAgree(pool);
        console.log(`${TAG} notifications: MySQL store answers as the in-memory store (${RUNS} sequences)`);
        await supportAgrees(pool);
        console.log(`${TAG} support: MySQL store answers as the in-memory store (${RUNS} sequences)`);

        // Races only the database can show.
        await clean(pool);
        const support = createMysqlSupportStore(pool);
        await support.create({ id: uuid(1), humanDid: PERSON(1), subject: 'Other', message: 'm', nowMs: 1_800_000_000_000 });
        const closes = await Promise.all([1, 2, 3, 4].map((i) => support.setStatus(uuid(1), 'open', 'closed', 1_800_000_001_000 + i)));
        assert.equal(closes.filter(Boolean).length, 1, 'of racing closes exactly one wins (P-SUPPORT-02: one event)');
        await support.setStatus(uuid(1), 'closed', 'open', 1_800_000_002_000);
        const [r1, c1] = await Promise.all([
            support.addReply({ id: uuid(0x20001), ticket_id: uuid(1), author: 'operator', author_id: OP(1), body: 'x', created_at_ms: 1_800_000_003_000 }),
            support.setStatus(uuid(1), 'open', 'closed', 1_800_000_003_000),
        ]);
        assert.equal(c1, true, 'the close lands');
        const after = (await support.get(uuid(1)))!;
        assert.equal(after.replies.length, r1 ? 1 : 0, 'a reply racing a close is stored only if it ran while open');
        assert.equal(await support.addReply({ id: uuid(0x20002), ticket_id: uuid(1), author: 'operator', author_id: OP(1), body: 'y', created_at_ms: 1_800_000_004_000 }), false, 'no reply to a closed ticket');
        console.log(`${TAG} support races: one close wins; no reply lands on a closed ticket`);

        const notes = createMysqlNotificationStore(pool);
        const raised = await Promise.all([1, 2, 3, 4, 5].map((i) => notes.add(G, { id: uuid(0x30000 + i), kind: 'grid.started', title: 't', body: 'b', link: null, recipient: null, createdAtMs: 1_800_000_000_000 + i }, 'race-key')));
        assert.equal(raised.filter(Boolean).length, 1, 'racing raises with one dedupe key store one notification (P-NOTIF-04)');
        assert.equal((await notes.list(G, OP(1), { limit: 50, unreadOnly: false, muted: new Set() })).items.length, 1);
        console.log(`${TAG} notifications: racing raises with one dedupe key store one row`);

        // Settings and preferences: round trip, per operator, read back through the registry.
        const mem = createInMemorySettingsStore();
        const my = createMysqlSettingsStore(pool);
        for (const s of [mem, my]) {
            assert.deepEqual(await s.getSystem(G), { settings: { maintenance_notice: '', help_contact: '' }, updated_at_ms: null, updated_by: null }, 'defaults until first set');
            await s.putSystem(G, { maintenance_notice: 'Down at 02:00 UTC — 한국어 ✓', help_contact: '/system/help' }, OP(1), 1_800_000_000_000);
            assert.deepEqual(await s.getSystem(G), { settings: { maintenance_notice: 'Down at 02:00 UTC — 한국어 ✓', help_contact: '/system/help' }, updated_at_ms: 1_800_000_000_000, updated_by: OP(1) });
            await s.putPreferences(G, OP(1), { muted_kinds: ['grid.started'], timezone: 'Asia/Seoul' }, 1);
            assert.deepEqual(await s.getPreferences(G, OP(1)), { muted_kinds: ['grid.started'], timezone: 'Asia/Seoul' });
            assert.deepEqual(await s.getPreferences(G, OP(2)), { muted_kinds: [], timezone: 'UTC' }, 'another operator keeps the defaults (P-SYSSET-04)');
        }
        await pool.query('UPDATE system_settings SET settings = ? WHERE grid_name = ?', [JSON.stringify({ maintenance_notice: 'n'.repeat(281), help_contact: 'ok', theme: 'dark' }), G]);
        assert.deepEqual((await my.getSystem(G)).settings, { maintenance_notice: '', help_contact: 'ok' }, 'stored values are read through the registry: unknown keys dropped, bad values defaulted (P-SYSSET-01)');
        console.log(`${TAG} settings and preferences round-trip; stored rows read through the registry`);

        // Sessions: the list is read out of the stored claims (P-SESS-01).
        const b = [memoryBackend(), mysqlBackend(pool)];
        for (const be of b) {
            await be.put('opsvc-a1', { claims: { did: PERSON(1), iat: 1 }, expiresAtMs: 2_000 });
            await be.put('opsvc-a2', { claims: { did: PERSON(1), iat: 2 }, expiresAtMs: 500 });
            await be.put('opsvc-b1', { claims: { did: PERSON(2), iat: 3 }, expiresAtMs: 2_000 });
        }
        const lists = await Promise.all(b.map(async (be) => (await be.listByDid(PERSON(1), 1_000)).map((s) => s.idHash).sort()));
        assert.deepEqual(lists, [['opsvc-a1'], ['opsvc-a1']], 'only the DID\'s own live sessions, on both backends');
        console.log(`${TAG} sessions: listByDid reads the DID out of the stored claims`);
        console.log(`${TAG} OK`);
    } finally {
        await clean(pool);
        await db.close();
    }
}

main().catch((err) => {
    console.error(`${TAG} FAILED:`, err);
    process.exit(1);
});
