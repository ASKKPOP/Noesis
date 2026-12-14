import assert from 'node:assert/strict';
import fc from 'fast-check';
import { it } from 'vitest';
import type { GridServices } from '../../src/api/server.js';
import { GenesisDuty } from '../../src/api/routes/genesis-duty.js';

const seed = Number(process.env.PBT_SEED ?? 26121311);
const numRuns = Number(process.env.PBT_RUNS ?? 10_000);
const names = ['Sophia', 'Hermes', 'Themis'];
const queues = ['registrations', 'inspections', 'support', 'clock'];
const actor = (name: string) => ({
    tier: 'civic_member' as const, operatorDid: 'did:noesis:' + name.toLowerCase(), did: 'did:civic:noesis:' + name.toLowerCase(), expiresMs: 1e12,
});
const delay = fc.oneof(fc.constantFrom(-1, 0, 1, 60_000, 179_999, 180_000, 180_001), fc.integer({ min: 0, max: 200_000 }));
const demand = fc.subarray(queues);
const step = fc.record({
    action: fc.constantFrom('ReadWork', 'Complete', 'Complete', 'Minute', 'Render'),
    delta: delay,
    request: demand,
    sender: fc.constantFrom('owner', 'owner', 'other', 'nous:sophia', 'session'),
    focus: fc.oneof(fc.constantFrom(...queues, 'idle', 'hold', 'approve', 'present'), fc.string({ unit: 'grapheme' })),
    check: fc.constantFrom('latest', 'latest', 'previous', 'bogus'),
    revoked: fc.boolean(),
});

// P-GOPS-01 and P-GOPS-02. One founder slot as in GenesisDuty.tla, with competing senders.
it('consumes only current, bound checks once and shows only fresh, non-hold coverage', async () => {
    console.log('P-GOPS-01 P-GOPS-02', { seed, numRuns });
    const property = fc.asyncProperty(fc.integer({ min: 0, max: 2 }), demand, delay, fc.array(step, { minLength: 1, maxLength: 16 }),
        async (index, initial, elapsed, actions) => {
            const owner = actor(names[index]);
            let open = initial;
            let revoked = false;
            let now = 1_000_000;
            let serial = 0;
            const pool = { query: async (sql: string) => {
                const queue = sql.includes('nous_registrations') ? 'registrations' : sql.includes('procurement_contracts') ? 'inspections' : 'support';
                return [[{ n: open.includes(queue) ? 1 : 0 }], []];
            } };
            const services = {
                gridName: 'Genesis', pool, humanPool: pool, clock: { get isPaused() { return open.includes('clock'); } },
                civicDidStore: { getByExistenceDid: async (_grid: string, did: string) => ({
                    existenceDid: did, civicDid: did.replace('did:', 'did:civic:'), gridName: 'Genesis', status: 'active', frozen: false,
                }) },
                brainTokenStore: { getByDid: async (brainDid: string) => ({ brainDid, revoked, expiresAt: 1e9 }) },
            } as unknown as GridServices;
            const duty = new GenesisDuty(services, () => now, () => 'id' + ++serial);
            type Pending = { at: number; open: string[] } | null;
            let latest = 0;
            const fresh = (at: number) => now >= at && now < at + 180_000;
            const read = async (pending: Pending): Promise<Pending> => {
                const check = await duty.read(owner);
                if (revoked) { assert.equal(check, 403); return pending; }
                if (!pending || !fresh(pending.at)) {
                    latest++;
                    pending = { at: now, open };
                }
                assert.deepEqual(check, {
                    check_id: 'id' + latest, open_registrations: Number(pending.open.includes('registrations')),
                    open_inspections: Number(pending.open.includes('inspections')), open_tickets: Number(pending.open.includes('support')),
                    paused: pending.open.includes('clock'),
                });
                return pending;
            };
            await read(null);
            assert.equal((await duty.overview())[index].active, false);
            const focus = initial[0] ?? 'idle';
            const first = { check_id: 'id1', focus };
            assert.equal(await duty.complete(owner, first), 200);
            let completed = { at: now, focus };
            now += elapsed;
            assert.equal((await duty.overview())[index].active, elapsed >= 0 && elapsed < 180_000);
            assert.equal(await duty.complete(owner, first), 409);
            let pending = await read(null);
            for (const a of actions) {
                if (a.action === 'ReadWork') {
                    open = a.request;
                    pending = await read(pending);
                } else if (a.action === 'Minute') {
                    now += a.delta;
                } else if (a.action === 'Render') {
                    revoked = a.revoked;
                } else {
                    const ctx = a.sender === 'owner' ? owner : a.sender === 'session' ? { ...owner, operatorDid: undefined }
                        : actor(a.sender === 'other' ? names[(index + 1) % 3] : a.sender);
                    const focus: string = a.focus === 'present' ? pending?.open[0] ?? 'idle' : a.focus;
                    const check_id = a.check === 'latest' ? 'id' + latest : a.check === 'previous' ? 'id' + (latest - 1) : '';
                    const valid: boolean = !revoked && a.sender === 'owner' && a.check === 'latest' && !!pending && fresh(pending.at)
                        && (focus === 'hold' || (pending.open.length ? pending.open.includes(focus) : focus === 'idle'));
                    assert.equal(await duty.complete(ctx, { check_id, focus }) === 200, valid);
                    if (valid) {
                        assert.equal(await duty.complete(ctx, { check_id, focus }), 409);
                        completed = { at: now, focus };
                        pending = null;
                    }
                }
                const rows = await duty.overview();
                assert.deepEqual(rows[index], {
                    name: names[index], checked_at_ms: completed.at, focus: completed.focus,
                    active: !revoked && completed.focus !== 'hold' && fresh(completed.at),
                });
                assert.equal(rows.some((row, i) => i !== index && row.active), false);
            }
        });
    // Seed 26121311. Replay and inclusive-expiry mutants shrank to an empty check by Sophia.
    for (const elapsed of [0, 180_000]) {
        await fc.assert(property, { seed, numRuns: 1, examples: [[0, [], elapsed, [
            { action: 'ReadWork', delta: 0, request: [], sender: 'owner', focus: 'registrations', check: 'latest', revoked: false },
        ]]] });
    }
    await fc.assert(property, { seed, numRuns });
}, 60_000);
