/**
 * D-V3-48 Area B — stateful property test of the border over time (the TLA+ actions of
 * verification/tla/Immigration.tla, replayed against the real code).
 *
 * P-IMM-05  no Civic-DID is ever created, changed or removed by admit: only Join (the Polis path,
 *           CivicDidStore.insert) makes one.
 * P-IMM-08  in enforce mode an inside route is served only to a live, unrevoked pass of this Grid
 *           not frozen or exiled here, or to an in-force citizen not exiled here; report serves all.
 * P-IMM-03 / P-IMM-04 are re-checked at every Admit.
 *
 * Actions: Arrive, Admit, Expire, Revoke, Join(grid), Sanction(grid, freeze|exile), Restart,
 * SwitchMode, SetIssuer, SetVisibility, Enter. Real code: createImmigration (pass service, challenge
 * store, the standing with its timeout and gate cache), admit, tryDid, runInsideGate, citizenStateOf,
 * the Area A standing service, CivicDidStore and PoliceStore.recordSanction — over Area A's in-memory
 * database (it runs only their exact statements). The foreign Grid answers from the model's state.
 *
 * 10,000 sequences per run, seed printed (PBT_SEED / FC_SEED; PBT_RUNS).
 */
import fc from 'fast-check';
import { randomUUID } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import type { FastifyRequest } from 'fastify';
import { createImmigration, GATE_STANDING_TTL_MS, type Immigration, type ImmigrationMode } from '../../src/immigration/service.js';
import { InMemoryPassStore } from '../../src/immigration/pass-store.js';
import { generateImmigrationKey, DEFAULT_PASS_TTL_MS, PASS_COOKIE } from '../../src/immigration/pass.js';
import { admit } from '../../src/immigration/border.js';
import type { ForeignConfirmer } from '../../src/immigration/border-deps.js';
import { createPortalIdentityService } from '../../src/portal-identity/standing.js';
import { CivicDidStore } from '../../src/civic-registry/civic-did-store.js';
import { PoliceStore } from '../../src/police/police-store.js';
import { AuditChain } from '../../src/audit/chain.js';
import { tryDid, gateContext } from '../../src/api/preHandlers/tryDid.js';
import { runInsideGate, citizenStateOf } from '../../src/api/preHandlers/insideGate.js';
import { makeIdentityDb, type IdentityDb } from '../portal-identity/identity-db.js';
import { sessionCookie, COOKIE_NAME } from './helpers.js';

const SEED_ENV = process.env.FC_SEED ?? process.env.PBT_SEED;
const SEED = SEED_ENV ? Number(SEED_ENV) : Math.floor(Math.random() * 2 ** 31);
const RUNS = process.env.PBT_RUNS ? Number(process.env.PBT_RUNS) : 10_000;
console.log(`[border stateful] seed=${SEED} runs=${RUNS}`);

const HOME = 'genesis';
const OTHER = 'testgrid';
const GRIDS = [HOME, OTHER] as const;
const DIDS = ['did:noesis:human:a', 'did:noesis:human:b', 'did:noesis:human:c'] as const;
const civicOf = (d: number, g: number) => `did:civic:noesis:human:${GRIDS[g]}-${'abc'[d]}`;

type Action =
    | { op: 'Arrive' | 'Admit' | 'Revoke' | 'Enter'; d: number }
    | { op: 'Join'; d: number; g: number }
    | { op: 'Sanction'; d: number; g: number; kind: 'freeze' | 'exile' }
    | { op: 'Expire' | 'Restart' | 'SwitchMode' }
    | { op: 'SetIssuer' | 'SetVisibility'; v: boolean };

const d = fc.nat({ max: DIDS.length - 1 });
const g = fc.nat({ max: GRIDS.length - 1 });
const action: fc.Arbitrary<Action> = fc.oneof(
    { weight: 2, arbitrary: d.map((x) => ({ op: 'Arrive' as const, d: x })) },
    { weight: 4, arbitrary: d.map((x) => ({ op: 'Admit' as const, d: x })) },
    { weight: 1, arbitrary: d.map((x) => ({ op: 'Revoke' as const, d: x })) },
    { weight: 5, arbitrary: d.map((x) => ({ op: 'Enter' as const, d: x })) },
    { weight: 4, arbitrary: fc.record({ d, g }).map((x) => ({ op: 'Join' as const, ...x })) },
    { weight: 2, arbitrary: fc.record({ d, g, kind: fc.constantFrom('freeze' as const, 'exile' as const) }).map((x) => ({ op: 'Sanction' as const, ...x })) },
    { weight: 1, arbitrary: fc.constantFrom({ op: 'Expire' as const }, { op: 'Restart' as const }, { op: 'SwitchMode' as const }) },
    { weight: 1, arbitrary: fc.record({ op: fc.constantFrom('SetIssuer' as const, 'SetVisibility' as const), v: fc.boolean() }) },
);

interface Model {
    known: boolean[];
    civic: Set<string>[];     // grids with an active Civic-DID
    frozen: Set<string>[];
    exiled: Set<string>[];
    passes: { pid: string; token: string; expiresAt: number; revoked: boolean }[][];
    issuerUp: boolean;
    private: boolean;
    mode: ImmigrationMode;
}

const SESSIONS: string[] = [];

describe('P-IMM-05 / P-IMM-08 — stateful border over time', () => {
    it('after every step: no Civic-DID but by Join; inside served only to a live pass or an in-force citizen', async () => {
        for (const did of DIDS) SESSIONS.push(await sessionCookie(did));
        const key = await generateImmigrationKey();
        const counts = { admits: 0, passes: 0, citizens: 0, refused: 0, entersServed: 0, entersRefused: 0, foreignConfirmed: 0 };

        await fc.assert(fc.asyncProperty(fc.array(action, { minLength: 1, maxLength: 30 }), fc.boolean(), fc.array(fc.boolean(), { minLength: 3, maxLength: 3 }), async (actions, issuerUp0, known0) => {
            const db: IdentityDb = makeIdentityDb();
            const civicStore = new CivicDidStore(db.pool);
            const police = new PoliceStore(db.pool, new AuditChain());
            const audit = new AuditChain();
            const passStore = new InMemoryPassStore();
            let now = 1_800_000_000_000;
            let tick = 0;
            const m: Model = {
                known: DIDS.map(() => false), civic: DIDS.map(() => new Set()), frozen: DIDS.map(() => new Set()),
                exiled: DIDS.map(() => new Set()), passes: DIDS.map(() => []), issuerUp: issuerUp0, private: false, mode: 'enforce',
            };
            const inForce = (i: number, grid: string) => m.civic[i].has(grid) && !m.frozen[i].has(grid);
            const barred = (i: number) => m.frozen[i].has(HOME) || m.exiled[i].has(HOME);
            // The foreign Grid answers from its own (the model's) state, through the Portal.
            const foreign: ForeignConfirmer = {
                async confirm(did, grid, kind) {
                    if (!m.issuerUp) return { ok: false, reason: 'issuer_unreachable' };
                    const i = DIDS.indexOf(did as typeof DIDS[number]);
                    return inForce(i, grid) ? { ok: true, grid, kind } : { ok: false, reason: 'not_citizen' };
                },
            };
            const build = (): Immigration => createImmigration({
                gridName: HOME, audit, tick: () => tick, now: () => now, mode: m.mode,
                standing: createPortalIdentityService({ db: db.pool, gridName: HOME }), foreign, passStore, key, lookupTimeoutMs: 1_000,
            });
            let imm = build();
            known0.forEach((k, i) => { if (k) { db.humanUsers.push({ grid_name: HOME, did: DIDS[i] }); m.known[i] = true; } });

            for (const a of actions) {
                tick++;
                const civicBefore = JSON.stringify(db.civic);
                switch (a.op) {
                    case 'Arrive':
                        if (!m.known[a.d]) { db.humanUsers.push({ grid_name: HOME, did: DIDS[a.d] }); m.known[a.d] = true; }
                        break;
                    case 'Admit': {
                        counts.admits++;
                        const stmtStart = db.statements.length;
                        const r = await admit({ existenceDid: DIDS[a.d], proof: { kind: 'portal_session', did: DIDS[a.d] } }, imm.borderDeps(() => m.private));
                        // P-IMM-05: admit only reads the identity tables
                        expect(db.statements.slice(stmtStart).every((s) => s.startsWith('SELECT '))).toBe(true);
                        expect(JSON.stringify(db.civic)).toBe(civicBefore);
                        const i = a.d;
                        const known = m.known[i] || m.civic[i].size > 0 || m.exiled[i].size > 0;
                        const others = [...m.civic[i]].filter((x) => x !== HOME && !m.frozen[i].has(x));
                        const want = !known ? 'refused'
                            : m.frozen[i].has(HOME) || m.exiled[i].has(HOME) ? 'refused'
                            : inForce(i, HOME) ? 'citizen'
                            : m.private ? 'refused'
                            : others.length > 0 && !m.issuerUp ? 'refused' : 'visitor';
                        expect(r.status).toBe(want);
                        if (r.status === 'visitor') {
                            // P-IMM-03 / P-IMM-04 at the moment of issue
                            expect(barred(i)).toBe(false);
                            expect(inForce(i, HOME)).toBe(false);
                            expect(m.private).toBe(false);
                            if (others.length > 0) { expect(m.issuerUp).toBe(true); counts.foreignConfirmed++; }
                            const v = await imm.passes.verifyPass(r.token);
                            m.passes[i].push({ pid: v!.pid, token: r.token, expiresAt: r.expiresAt, revoked: false });
                            counts.passes++;
                        } else if (r.status === 'citizen') counts.citizens++; else counts.refused++;
                        break;
                    }
                    case 'Revoke': {
                        const live = m.passes[a.d].find((p) => !p.revoked);
                        if (live) { await imm.passes.revokePass(live.pid); live.revoked = true; }
                        break;
                    }
                    case 'Expire':
                        now += DEFAULT_PASS_TTL_MS;
                        break;
                    case 'Join': {
                        const grid = GRIDS[a.g];
                        // The Polis approves only a Portal-known passport not exiled by that Grid; one per (Grid, DID).
                        if ((m.known[a.d] || m.civic[a.d].size > 0) && !m.civic[a.d].has(grid) && !m.exiled[a.d].has(grid)) {
                            await civicStore.insert({ gridName: grid, civicDid: civicOf(a.d, a.g), existenceDid: DIDS[a.d], credentialJson: {}, status: 'active', issuedAtTick: tick });
                            m.civic[a.d].add(grid);
                            now += GATE_STANDING_TTL_MS + 1; // the gate sees new standing after its cache window
                        }
                        break;
                    }
                    case 'Sanction': {
                        const grid = GRIDS[a.g];
                        if (!m.civic[a.d].has(grid)) break; // Police sanction a citizen of their own Grid
                        if (a.kind === 'freeze') { await civicStore.markFrozen(grid, civicOf(a.d, a.g), tick); m.frozen[a.d].add(grid); }
                        // Each sanction is on its own convicted charge: a charge executes once (D-POL-01).
                        await police.recordSanction({ gridName: grid, chargeId: randomUUID(), accusedDid: civicOf(a.d, a.g), sanctionType: a.kind, tick });
                        if (a.kind === 'exile') m.exiled[a.d].add(grid);
                        now += GATE_STANDING_TTL_MS + 1;
                        break;
                    }
                    case 'Restart':
                        imm = build(); // passes (database) and the key (file) survive; caches and nonces do not
                        break;
                    case 'SwitchMode':
                        m.mode = m.mode === 'report' ? 'enforce' : 'report';
                        imm = build();
                        break;
                    case 'SetIssuer':
                        m.issuerUp = a.v;
                        break;
                    case 'SetVisibility':
                        m.private = a.v;
                        break;
                    case 'Enter': {
                        const i = a.d;
                        const latest = m.passes[i][m.passes[i].length - 1];
                        const cookies: Record<string, string> = { [COOKIE_NAME]: SESSIONS[i] };
                        if (latest) cookies[PASS_COOKIE] = latest.token;
                        const req = { headers: {}, cookies } as unknown as FastifyRequest;
                        const ctx = await gateContext(req, await tryDid(req, { passes: imm.verifier }), imm.verifier);
                        const out = await runInsideGate({ method: 'GET', routePath: '/api/v1/grid/regions', policy: 'public', cls: 'inside', ctx }, {
                            mode: m.mode, log: () => undefined,
                            citizenState: (c) => citizenStateOf(c, { standing: imm.gateStanding, gridName: HOME }),
                        });
                        const served = !(out.enforced && !out.verdict.allow);
                        const livePass = !!latest && !latest.revoked && latest.expiresAt > now;
                        const want = m.mode === 'report' || (livePass && !barred(i)) || (inForce(i, HOME) && !m.exiled[i].has(HOME));
                        expect(served).toBe(want);
                        // P-IMM-08 in its own words
                        if (m.mode === 'enforce' && served) {
                            expect((livePass && !barred(i)) || (inForce(i, HOME) && !barred(i))).toBe(true);
                        }
                        if (served) counts.entersServed++; else counts.entersRefused++;
                        break;
                    }
                }
                // P-IMM-05 after every step: Civic-DIDs change only on Join (and freeze, a Police act), and
                // every Civic-DID row is one the model's Join made.
                if (a.op !== 'Join' && a.op !== 'Sanction') expect(JSON.stringify(db.civic)).toBe(civicBefore);
                expect(db.civic.length).toBe(m.civic.reduce((n, s) => n + s.size, 0));
                for (const r of db.civic) expect(m.civic[DIDS.indexOf(r.existence_did as typeof DIDS[number])].has(r.grid_name)).toBe(true);
            }
        }), { seed: SEED, numRuns: RUNS });
        console.log(`[border stateful] outcomes ${JSON.stringify(counts)}`);
        // the generators reach every outcome
        expect(Math.min(counts.passes, counts.citizens, counts.refused, counts.entersServed, counts.entersRefused, counts.foreignConfirmed)).toBeGreaterThan(0);
    }, 600_000);
});
