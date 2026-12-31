/**
 * P-BOARDSETTLE-01, P-BOARDSETTLE-02, P-BOARDSETTLE-03 — a person settles the claimed board work their own Nous owes for, once, and nothing else.
 * PBT_SEED replays a run; PBT_RUNS sets the number of generated histories.
 */
import cookie from '@fastify/cookie';
import Fastify from 'fastify';
import fc from 'fast-check';
import type { ResultSetHeader } from 'mysql2/promise';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { AuditChain } from '../../src/audit/chain.js';
import { _resetCowork, claimTask, getAgreement, postTask } from '../../src/civic/cowork.js';
import { _resetLedger, allIous } from '../../src/civic/credit-ledger.js';
import { IOU_PAIR_CAP_BIOS } from '../../src/civic/founding-law.js';
import { ParcelRegistry } from '../../src/civic/parcel-registry.js';
import { ParcelStore } from '../../src/civic/parcel-store.js';
import { COOKIE_NAME, startSession } from '../../src/api/portal/auth.js';
import { BOARD_SETTLEMENTS_PATH, registerOwnerBoardSettlementRoutes } from '../../src/api/routes/owner-board-settlement.js';
import type { DIDContext } from '../../src/api/preHandlers/types.js';
import type { GridServices } from '../../src/api/server.js';
import { makeAccountsPool } from '../helpers/accounts-pool.js';

const seed = Number(process.env['PBT_SEED'] ?? '20261231');
const numRuns = Number(process.env['PBT_RUNS'] ?? '10000');
console.log(`[P-BOARDSETTLE-01..03] seed=${seed} runs=${numRuns}`);

const PEOPLE = ['did:noesis:human:ann', 'did:noesis:human:ben'] as const;
const HOSTS = ['did:civic:noesis:host-a', 'did:civic:noesis:host-b'] as const; // host i belongs to person i
const WORKER = 'did:civic:noesis:worker';
const cookies: string[] = [];
beforeAll(async () => {
    for (const did of PEOPLE) cookies.push(await startSession({ sub: did, did, grid_name: 'genesis' } as never, 600));
    cookies.push(await startSession({ sub: PEOPLE[0], did: PEOPLE[0], grid_name: 'other' } as never, 600));
});

type Caller = { person: 0 | 1 } | 'nous' | 'no-cookie' | 'other-grid' | 'anonymous';
type Step = { task: number; caller: Caller; twice: boolean };
const caller: fc.Arbitrary<Caller> = fc.oneof(
    { weight: 6, arbitrary: fc.constantFrom<Caller>({ person: 0 }, { person: 1 }) },
    { weight: 2, arbitrary: fc.constantFrom<Caller>('nous', 'no-cookie', 'other-grid', 'anonymous') });
const task = fc.record({ host: fc.constantFrom(0, 1), pay: fc.integer({ min: 1, max: 1000 }), claimed: fc.boolean() });
const step: fc.Arbitrary<Step> = fc.record({ task: fc.nat({ max: 5 }), caller, twice: fc.boolean() });

function world(funds: readonly number[]) {
    _resetCowork(); _resetLedger();
    const settledRows = new Set<string>();
    let flipped: string | null = null; // the row this transaction flipped; a rollback puts it back
    const accts = makeAccountsPool({
        otherQuery: (sql, params) => {
            if (/UPDATE civic_cowork_agreements/.test(sql)) {
                const id = String(params[2]);
                const first = !settledRows.has(id); settledRows.add(id);
                flipped = first ? id : null;
                return [{ affectedRows: first ? 1 : 0 } as ResultSetHeader, []];
            }
            return [{ affectedRows: 1 } as ResultSetHeader, []];
        },
    });
    const getConnection = accts.pool.getConnection.bind(accts.pool);
    accts.pool.getConnection = async () => {
        const conn = await getConnection();
        return Object.assign(Object.create(conn) as typeof conn, {
            rollback: async () => { if (flipped) settledRows.delete(flipped); flipped = null; await conn.rollback(); },
        });
    };
    const pool = Object.assign(accts.pool as object, {
        execute: async (_sql: string, params: unknown[]) => [HOSTS.filter((_, i) => PEOPLE[i] === params.at(-1)).map((civic_did) => ({ civic_did })), []],
    });
    HOSTS.forEach((h, i) => accts.seedAccount(h, funds[i]!));
    accts.seedAccount(WORKER, 0);
    const audit = new AuditChain();
    let ctx: DIDContext | null = null;
    const app = Fastify();
    void app.register(cookie);
    app.addHook('onRequest', async (req) => { req.didContext = ctx; });
    registerOwnerBoardSettlementRoutes(app, { gridName: 'genesis', audit, currentTick: () => 7, pool, parcels: { registry: new ParcelRegistry('genesis'), store: new ParcelStore(accts.pool, 'genesis') } } as unknown as GridServices);
    const as = (c: Caller) => {
        ctx = c === 'anonymous' ? null : c === 'nous' ? { did: HOSTS[0], tier: 'civic_member', operatorDid: 'did:noesis:nous:a' }
            : { did: PEOPLE[typeof c === 'object' ? c.person : 0], tier: 'human_visitor' };
        const jar = c === 'other-grid' ? cookies[2] : c === 'no-cookie' || c === 'anonymous' ? undefined : cookies[typeof c === 'object' ? c.person : 0];
        return jar ? { [COOKIE_NAME]: jar } : {};
    };
    return { app, accts, audit, as };
}

vi.setConfig({ testTimeout: 180_000 }); // 10,000 cases on a busy machine

describe('owner board settlement', () => {
    it('P-BOARDSETTLE-01/02/03: over any history, only the owner settles, each claimed task once, paid or owed in full', async () => {
        await fc.assert(fc.asyncProperty(fc.array(task, { minLength: 1, maxLength: 5 }), fc.tuple(fc.nat({ max: 1500 }), fc.nat({ max: 1500 })),
            fc.array(step, { minLength: 1, maxLength: 8 }), async (tasks, funds, steps) => {
                const { app, accts, audit, as } = world(funds);
                const ids = tasks.map((t) => {
                    const a = postTask({ parcel_id: 'genesis:business:0001', parties: [HOSTS[t.host]!, ''], scope_ref: 'fix the lamp', settlement_amount_wei: t.pay, term_ticks: 10 });
                    if (t.claimed) claimTask(a.agreement_id, WORKER);
                    return a.agreement_id;
                });
                const done = new Set<number>();
                const total = () => [...HOSTS, WORKER].reduce((n, d) => n + accts.balanceOf(d), 0n);
                const before = total();
                for (const s of steps) {
                    const i = s.task % tasks.length;
                    const t = tasks[i]!;
                    const jar = as(s.caller);
                    const signedIn = typeof s.caller === 'object';
                    const owns = signedIn && (s.caller as { person: number }).person === t.host;
                    const post = () => app.inject({ method: 'POST', url: BOARD_SETTLEMENTS_PATH, cookies: jar, payload: { task_id: ids[i] } });
                    // An underfunded host owes instead, up to the ledger's cap; past it the work stays claimed until it can pay.
                    const owes = allIous().filter((e) => e.debtor_civic_did === HOSTS[t.host]).reduce((n, e) => n + e.amount_wei, 0);
                    const covered = accts.balanceOf(HOSTS[t.host]!) >= BigInt(t.pay) || owes + t.pay <= IOU_PAIR_CAP_BIOS;
                    const first = !signedIn ? 401 : !owns ? 404 : t.claimed && !done.has(i) && covered ? 200 : 409;
                    const codes = (await Promise.all(s.twice ? [post(), post()] : [post()])).map((r) => r.statusCode).sort();
                    const second = first === 200 ? 409 : first;
                    expect(codes).toEqual((s.twice ? [first, second] : [first]).sort());
                    if (first === 200) done.add(i);
                    // What is paid plus what is owed is exactly the settled work; no wei appears or vanishes.
                    const owed = allIous().reduce((n, e) => n + BigInt(e.amount_wei), 0n);
                    const due = [...done].reduce((n, k) => n + BigInt(tasks[k]!.pay), 0n);
                    expect(accts.balanceOf(WORKER) + owed).toBe(due);
                    expect(total()).toBe(before);
                    expect(audit.query({ eventType: 'zoning.cowork_session' })).toHaveLength(done.size);
                    tasks.forEach((x, k) => expect(getAgreement(ids[k]!)!.status).toBe(done.has(k) ? 'settled' : x.claimed ? 'claimed' : 'posted'));
                }
                for (const person of [0, 1] as const) {
                    const res = await app.inject({ method: 'GET', url: BOARD_SETTLEMENTS_PATH, cookies: as({ person }) });
                    expect((res.json() as { tasks: Array<{ task_id: string }> }).tasks.map((x) => x.task_id))
                        .toEqual(ids.filter((_, k) => tasks[k]!.host === person && tasks[k]!.claimed && !done.has(k)));
                }
                await app.close();
            }), { seed, numRuns });
    });
});
