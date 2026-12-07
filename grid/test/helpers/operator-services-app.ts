/**
 * D-SITE-03 test harness: the full Grid server (the real operator_only gate, the real routes) with
 * a fixed allowlist, in-memory operator services that a run can replace, the session store on a
 * clock the test moves, and Portal session cookies for every account.
 *
 * Date.now is the harness's own wall clock: it ticks 1 ms per read, and every call starts 61 s later,
 * so each request opens a fresh window in the per-IP and per-DID rate limiters (they are not under
 * test here). Call close() to restore Date.now.
 */
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { vi } from 'vitest';
import { buildServer, type GridServices } from '../../src/api/server.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { SpatialMap } from '../../src/space/map.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { AuditChain } from '../../src/audit/chain.js';
import { COOKIE_NAME, startSession } from '../../src/api/portal/auth.js';
import { configureSessionStore, memoryBackend } from '../../src/api/portal/session-store.js';
import { createOperatorServices, type OperatorServices } from '../../src/operator-services/index.js';
import type { OperatorGrant } from '../../src/api/preHandlers/operatorAuth.js';

const hex = (c: string) => `did:noesis:human:0x${c.repeat(40)}`;

/** S1 super user (env, tier 5); S3 super user at tier 3; U1 / U5 added system users (db); X signed in, no grant; P1 / P2 people. */
export const ACC = { S1: hex('1'), S3: hex('3'), U1: hex('5'), U5: hex('6'), X: hex('7'), P1: hex('8'), P2: hex('9') } as const;
export type Acc = keyof typeof ACC;
export const OPS: readonly Acc[] = ['S1', 'S3', 'U1', 'U5'];

export const opId = (n: number) => `op:${String(n).repeat(8)}-0000-4000-8000-000000000000`;
export const GRANTS: ReadonlyMap<string, OperatorGrant> = new Map<string, OperatorGrant>([
    [ACC.S1, { operatorId: opId(1), tier: 5, source: 'env' }],
    [ACC.S3, { operatorId: opId(3), tier: 3, source: 'env' }],
    [ACC.U1, { operatorId: opId(5), tier: 1, source: 'db' }],
    [ACC.U5, { operatorId: opId(6), tier: 5, source: 'db' }],
]);
export const grantOf = (a: Acc): OperatorGrant | undefined => GRANTS.get(ACC[a]);
export const EMAIL: Partial<Record<Acc, string>> = { S1: 's1@example.test', U1: 'u1@example.test' };

export interface Harness {
    readonly app: FastifyInstance;
    readonly audit: AuditChain;
    readonly services: GridServices;
    svc(): OperatorServices;
    /** Fresh operator services and an empty session store; the audit chain is kept (compare slices). */
    reset(): void;
    now(): number;
    advance(ms: number): void;
    signIn(a: Acc, ttlS?: number): Promise<string>;
    close(): Promise<void>;
    call(token: string | null, method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown): Promise<LightMyRequestResponse>;
}

export async function makeHarness(): Promise<Harness> {
    const audit = new AuditChain();
    let svc = createOperatorServices();
    let now = 1_800_000_000_000;
    const humanRegistry = {
        findByDid: (_g: string, d: string) => {
            const a = (Object.keys(ACC) as Acc[]).find((k) => ACC[k] === d);
            return a && EMAIL[a] ? { did: d, email: EMAIL[a] } : undefined;
        },
    };
    const services = {
        clock: new WorldClock({ tickRateMs: 100_000 }),
        space: new SpatialMap(),
        logos: new LogosEngine(),
        audit,
        gridName: 'genesis',
        operatorAllowlist: new Map(GRANTS),
        humanRegistry,
        get operatorServices() { return svc; },
    } as unknown as GridServices;
    let wall = 1_900_000_000_000;
    const dateNow = vi.spyOn(Date, 'now').mockImplementation(() => ++wall);
    configureSessionStore(memoryBackend(), () => now);
    const app = buildServer(services);
    await app.ready();
    return {
        app, audit, services,
        svc: () => svc,
        reset() {
            svc = createOperatorServices();
            configureSessionStore(memoryBackend(), () => now);
        },
        now: () => now,
        advance(ms) { now += ms; },
        signIn: (a, ttlS = 3600) => startSession({ did: ACC[a], grid_name: 'genesis' }, ttlS),
        async close() { dateNow.mockRestore(); await app.close(); },
        call: (token, method, url, payload) => (wall += 61_000, app.inject({
            method, url, ...(payload !== undefined ? { payload: payload as Record<string, unknown> } : {}),
            ...(token ? { cookies: { [COOKIE_NAME]: token } } : {}),
        })),
    };
}

export const FC_SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : Math.floor(Math.random() * 2 ** 31);
export const FC_RUNS = process.env.FC_RUNS ? Number(process.env.FC_RUNS) : 1000;
