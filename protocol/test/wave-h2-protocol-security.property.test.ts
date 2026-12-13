/**
 * Wave-H2 Protocol AdapterHost, FederationEngine, RPCClient & A2ABridge
 * Security and Resource Bounds — Property-Based & Regression Suite
 *
 * Model legs:
 *   - verification/tla/WaveH2ProtocolAdaptersFedBridges.tla
 *   - verification/lean/Verification/WaveH2ProtocolSecurity.lean
 * Registry: verification/PROPERTIES.md
 *
 * Properties verified (1,000 cases x 10 seeds = 10,000 generated cases per property):
 *   P-ADAPTHOST-01, P-ADAPTHOST-02
 *   P-FEDGOV-01, P-FEDACL-01
 *   P-RPCBUF-01
 *   P-A2ABRIDGE-01
 */

import { describe, it, expect, vi } from 'vitest';
import * as fc from 'fast-check';
import { EventEmitter } from 'events';
import { createServer, type Server } from 'net';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { AddressInfo } from 'net';
import {
    AdapterHost,
    DEFAULT_MAX_ADAPTERS,
    VALID_ADAPTER_KINDS,
    VALID_ADAPTER_RUNTIMES,
    WEBHOOK_TIMEOUT_MS,
    isLocalhostOrigin,
    isPrivateHostAddress,
    isPrivateIpv4Octets,
} from '../src/adapters.js';
import {
    FederationEngine,
    isActiveMemberStatus,
    policyMatchesAction,
    type Federation,
    type FederationPolicy,
    type MemberStatus,
} from '../src/federation.js';
import {
    RPCClient,
    DEFAULT_MAX_RPC_BUFFER_BYTES,
    DEFAULT_MAX_RPC_PENDING,
} from '../src/noesis/bridge/rpc-client.js';
import {
    A2ABridge,
    A2ARpcError,
    DEFAULT_MAX_A2A_TASKS,
    DEFAULT_MAX_HISTORY_PER_TASK,
    MAX_A2A_TASK_ID_LENGTH,
    type A2ATaskSendParams,
} from '../src/bridges/a2a-bridge.js';
import { generateIdentity } from '../src/identity.js';
import type { CocEngine } from '../src/coc.js';
import type { KnowledgePool } from '../src/knowledge.js';
import type { RoomManager } from '../src/rooms.js';
import { Storage, type ReputationRow, type CocStepRow } from '../src/storage.js';

const DEFAULT_SEEDS: readonly number[] = [
    20261213, 20261214, 20261215, 20261216, 20261217,
    20261218, 20261219, 20261220, 20261221, 20261222,
];
const seeds: readonly number[] = process.env.PBT_SEED
    ? [Number(process.env.PBT_SEED)]
    : DEFAULT_SEEDS;
const numRuns = process.env.PBT_RUNS ? Number(process.env.PBT_RUNS) : 1000;
console.log(`[wave-h2-protocol-security.property] seeds=${seeds.join(',')} numRuns=${numRuns}`);

function forAllSeeds<T>(arb: fc.Arbitrary<T>, predicate: (value: T) => void, runsOverride?: number): void {
    for (const seed of seeds) {
        fc.assert(fc.property(arb, predicate), {
            seed,
            numRuns: runsOverride ?? numRuns,
        });
    }
}

async function forAllSeedsAsync<T>(
    arb: fc.Arbitrary<T>,
    predicate: (value: T) => Promise<void>,
    runsOverride?: number
): Promise<void> {
    for (const seed of seeds) {
        await fc.assert(fc.asyncProperty(arb, predicate), {
            seed,
            numRuns: runsOverride ?? numRuns,
        });
    }
}

// ─── In-Memory Storage Harnesses ────────────────────────────────

interface PersistedAdapterSnapshot {
    adapterId: string;
    runtime: string;
    displayName: string;
    specialties: string[];
    kinds: string[];
    maxConcurrency: number;
    endpoint: string;
    authType: string;
    ownerDid?: string;
    roomId?: string;
    missionTags?: string[];
    health?: string;
    hostId?: string;
    peerId?: string;
}

class InMemoryAdapterStorage {
    readonly adapters = new Map<string, PersistedAdapterSnapshot>();

    registerAdapter(
        adapterId: string,
        runtime: string,
        displayName: string,
        specialties: string[],
        kinds: string[],
        maxConcurrency: number,
        endpoint: string,
        authType = 'none',
        options: {
            ownerDid?: string;
            roomId?: string;
            missionTags?: string[];
            health?: 'healthy' | 'degraded' | 'unhealthy';
            hostId?: string;
            peerId?: string;
        } = {}
    ): void {
        this.adapters.set(adapterId, {
            adapterId,
            runtime,
            displayName,
            specialties: [...specialties],
            kinds: [...kinds],
            maxConcurrency,
            endpoint,
            authType,
            ownerDid: options.ownerDid,
            roomId: options.roomId,
            missionTags: options.missionTags ? [...options.missionTags] : undefined,
            health: options.health,
            hostId: options.hostId,
            peerId: options.peerId,
        });
    }

    updateAdapterHeartbeat(adapterId: string, health: 'healthy' | 'degraded' | 'unhealthy'): void {
        const rec = this.adapters.get(adapterId);
        if (rec) rec.health = health;
    }
}

class InMemoryFederationStorage {
    readonly reputations = new Map<string, ReputationRow>();
    readonly federations = new Map<string, Federation>();
    readonly proposals = new Map<string, { status: string; policy: FederationPolicy }>();
    readonly votes = new Map<string, Map<string, { vote: string; power: number }>>();
    readonly peerings = new Map<string, Record<string, unknown>>();

    getReputationRecord(did: string): ReputationRow | undefined {
        return this.reputations.get(did);
    }
    getFederations(): Federation[] {
        return [];
    }
    getFederationProposals(): never[] {
        return [];
    }
    listFederationPeerings(): never[] {
        return [];
    }
    saveFederation(fed: Federation): void {
        this.federations.set(fed.id, fed);
    }
    saveFederationProposal(
        proposalId: string,
        _federationId: string,
        _proposerDid: string,
        policy: FederationPolicy,
        status: string
    ): void {
        this.proposals.set(proposalId, { status, policy });
    }
    setFederationProposalStatus(proposalId: string, status: string): void {
        const cur = this.proposals.get(proposalId);
        if (cur) cur.status = status;
    }
    saveFederationVote(proposalId: string, voterDid: string, vote: string, votingPower: number): void {
        if (!this.votes.has(proposalId)) this.votes.set(proposalId, new Map());
        this.votes.get(proposalId)!.set(voterDid, { vote, power: votingPower });
    }
    saveFederationPeering(row: Record<string, unknown> & { peeringId: string }): void {
        this.peerings.set(row.peeringId, row);
    }
}

function invokeExpressHandler(
    host: AdapterHost,
    handlerName: 'handleRegister' | 'handleUpdateCapabilities',
    params: Record<string, string>,
    body: unknown
): { statusCode: number; payload: Record<string, unknown> } {
    let statusCode = 200;
    let payload: Record<string, unknown> = {};
    const req = {
        params,
        body,
        query: {},
        headers: {},
    };
    const res = {
        status(code: number) {
            statusCode = code;
            return this;
        },
        json(data: Record<string, unknown>) {
            payload = data;
            return this;
        },
    };
    const internal = host as unknown as Record<
        string,
        (rq: typeof req, rs: typeof res) => void
    >;
    internal[handlerName](req, res);
    return { statusCode, payload };
}

const PRE_GENERATED_IDENTITIES = [
    generateIdentity('Admin-0'),
    generateIdentity('Member-1'),
    generateIdentity('Member-2'),
    generateIdentity('Member-3'),
    generateIdentity('Stranger-4'),
] as const;

// ─── 1. P-ADAPTHOST-01 & P-ADAPTHOST-02 ─────────────────────────

describe('Wave-H2 AdapterHost Security & Bounded Registry (P-ADAPTHOST-01, P-ADAPTHOST-02)', () => {
    it('P-ADAPTHOST-01: strict localhost CORS parsing, IPv6/IPv4-mapped SSRF blocking, and UTF-8 timingSafeEqual', () => {
        const storage = new InMemoryAdapterStorage();
        const coc = new EventEmitter() as unknown as CocEngine;
        const host = new AdapterHost(storage as unknown as Storage, coc, {
            port: 0,
            security: { apiKey: 'secret-key-αβγ' },
        });
        const internal = host as unknown as {
            sanitizeUrl: (u: string) => string | undefined;
            constantTimeCompare: (a: string, b: string) => boolean;
        };

        const validLocalOriginArb = fc.record({
            proto: fc.constantFrom('http:', 'https:'),
            host: fc.constantFrom('localhost', '127.0.0.1', '[::1]'),
            port: fc.option(fc.integer({ min: 1, max: 65535 }), { nil: undefined }),
        }).map(({ proto, host: h, port }) => `${proto}//${h}${port ? `:${port}` : ''}`);

        const hostileOriginArb = fc.oneof(
            fc.tuple(
                fc.constantFrom('http:', 'https:'),
                fc.constantFrom('localhost', '127.0.0.1'),
                fc.stringMatching(/^[a-z0-9-]{1,12}$/)
            ).map(([p, h, sub]) => `${p}//${h}.${sub}.evil.tld`),
            fc.constantFrom(
                'ftp://localhost:3000',
                'ws://127.0.0.1:8080',
                'javascript://localhost/%0aalert(1)',
                'http://user:pass@localhost:3000',
                'http://evil.com/http://localhost',
                'null',
                ''
            )
        );

        const privateOctetsArb = fc.oneof(
            fc.tuple(fc.constant(0), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 })),
            fc.tuple(fc.constant(10), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 })),
            fc.tuple(fc.constant(127), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 })),
            fc.tuple(fc.constant(169), fc.constant(254), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 })),
            fc.tuple(fc.constant(172), fc.integer({ min: 16, max: 31 }), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 })),
            fc.tuple(fc.constant(192), fc.constant(168), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 })),
            fc.tuple(fc.constant(100), fc.integer({ min: 64, max: 127 }), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }))
        );

        const ssrfUrlArb = fc.oneof(
            privateOctetsArb.map(([a, b, c, d]) => `http://${a}.${b}.${c}.${d}:8080/hook`),
            privateOctetsArb.map(([a, b, c, d]) => `http://[::ffff:${a}.${b}.${c}.${d}]:8080/hook`),
            privateOctetsArb.map(([a, b, c, d]) => {
                const hi = (((a << 8) | b) >>> 0).toString(16);
                const lo = (((c << 8) | d) >>> 0).toString(16);
                return `http://[::ffff:${hi}:${lo}]/hook`;
            }),
            fc.constantFrom(
                'http://[::1]:8080/hook',
                'http://[::]/hook',
                'http://[0:0:0:0:0:0:0:1]/hook',
                'http://[fe80::1]/hook',
                'http://[febf::abcd]/hook',
                'http://[fc00::1]/hook',
                'http://[fd12:3456:789a::1]/hook',
                'http://localhost:9000/hook',
                'http://internal.localhost/hook',
                'http://localhost./hook',
                'file:///etc/passwd',
                'gopher://203.0.113.1:70/'
            )
        );

        const publicUrlArb = fc.oneof(
            fc.tuple(
                fc.constantFrom('http', 'https'),
                fc.constantFrom(8, 93, 198, 203),
                fc.integer({ min: 1, max: 250 }),
                fc.integer({ min: 1, max: 250 })
            ).map(([scheme, a, c, d]) => `${scheme}://${a}.1.${c}.${d}:8443/webhook`),
            fc.constantFrom(
                'https://hooks.example.com/v1/notify',
                'https://[2001:4860:4860::8888]:8443/notify'
            )
        );

        const caseArb = fc.record({
            validOrigin: validLocalOriginArb,
            hostileOrigin: hostileOriginArb,
            ssrfUrl: ssrfUrlArb,
            publicUrl: publicUrlArb,
            keyA: fc.string({ minLength: 0, maxLength: 64 }),
            keyB: fc.string({ minLength: 0, maxLength: 64 }),
        });

        try {
            forAllSeeds(caseArb, ({ validOrigin, hostileOrigin, ssrfUrl, publicUrl, keyA, keyB }) => {
                expect(isLocalhostOrigin(validOrigin)).toBe(true);
                expect(isLocalhostOrigin(hostileOrigin)).toBe(false);
                expect(internal.sanitizeUrl(ssrfUrl)).toBeUndefined();
                expect(internal.sanitizeUrl(publicUrl)).toBeDefined();
                expect(internal.constantTimeCompare(keyA, keyA)).toBe(true);
                expect(internal.constantTimeCompare(keyA, keyB)).toBe(keyA === keyB);
            });
        } finally {
            host.stop();
        }
    });

    it('P-ADAPTHOST-01: enforces CORS, constant-time API key auth, and 5s webhook timeout over live HTTP', async () => {
        const storage = new InMemoryAdapterStorage();
        const coc = new EventEmitter() as unknown as CocEngine;
        const host = new AdapterHost(storage as unknown as Storage, coc, {
            port: 0,
            host: '127.0.0.1',
            security: {
                apiKey: 'wave-h2-live-secret-key-2026',
                rateLimitMaxRequests: 1000,
            },
        });
        host.start();
        const internalServer = (host as unknown as { server: Server }).server;
        await new Promise<void>((resolve) => {
            if (internalServer.listening) resolve();
            else internalServer.once('listening', () => resolve());
        });
        const port = (internalServer.address() as AddressInfo).port;
        const base = `http://127.0.0.1:${port}`;

        const fetchSpy = vi.spyOn(globalThis, 'fetch');

        try {
            // 1. Evil prefix origin blocked from CORS header
            const evilRes = await fetch(`${base}/health`, {
                headers: { Origin: 'http://localhost.evil.tld' },
            });
            expect(evilRes.status).toBe(200);
            expect(evilRes.headers.get('access-control-allow-origin')).toBeNull();

            // 2. Exact loopback origins receive Access-Control-Allow-Origin
            for (const goodOrigin of ['http://localhost:3000', 'https://127.0.0.1:8443', 'http://[::1]:5173']) {
                const goodRes = await fetch(`${base}/health`, {
                    headers: { Origin: goodOrigin },
                });
                expect(goodRes.headers.get('access-control-allow-origin')).toBe(goodOrigin);
            }

            // 3. API key checks (missing -> 401, unequal UTF-8 byte length -> 403 without throw, exact -> 200)
            const noKey = await fetch(`${base}/adapters`);
            expect(noKey.status).toBe(401);

            const wrongLenKey = await fetch(`${base}/adapters`, {
                headers: { 'X-API-Key': 'short' },
            });
            expect(wrongLenKey.status).toBe(403);

            const okKey = await fetch(`${base}/adapters`, {
                headers: { 'X-API-Key': 'wave-h2-live-secret-key-2026' },
            });
            expect(okKey.status).toBe(200);

            // 4. Webhook notification attaches AbortSignal.timeout(5_000)
            let capturedSignal: AbortSignal | null | undefined;
            fetchSpy.mockImplementationOnce(async (_input, init) => {
                capturedSignal = init?.signal;
                return new Response('{}', { status: 200 });
            });
            expect(WEBHOOK_TIMEOUT_MS).toBe(5_000);

            const sendWebhook = (host as unknown as {
                sendWebhookNotification: (a: unknown, s: Partial<CocStepRow>) => Promise<void>;
            }).sendWebhookNotification.bind(host);

            await sendWebhook(
                {
                    adapter_id: 'adapter_test',
                    profile: { endpoint: 'https://hooks.example.com/step' },
                },
                { step_id: 's1', chain_id: 'c1', kind: 'task', title: 'T', description: 'D' }
            );
            expect(capturedSignal).toBeInstanceOf(AbortSignal);
        } finally {
            fetchSpy.mockRestore();
            host.stop();
        }
    });

    it('P-ADAPTHOST-02: stateful registration & PUT /capabilities sequences preserve maxAdapters, sanitized SQLite persistence, and immutable owner_did/endpoint', () => {
        expect(DEFAULT_MAX_ADAPTERS).toBe(256);

        type AdapterCmd =
            | {
                  op: 'register';
                  slotId: string;
                  ownerDid: string;
                  endpoint: string;
                  endpointIsPrivate: boolean;
                  kind: (typeof VALID_ADAPTER_KINDS)[number];
                  runtime: (typeof VALID_ADAPTER_RUNTIMES)[number];
                  maxConcurrency: number;
              }
            | {
                  op: 'updateCapabilities';
                  slotId: string;
                  validKinds: boolean;
                  kinds: string[];
                  maxConcurrency: number;
                  specialties: string[];
                  missionTags: string[];
                  hostileEndpoint: string;
                  hostileOwnerDid: string;
                  hostileAdapterId: string;
              };

        const cmdArb: fc.Arbitrary<AdapterCmd> = fc.oneof(
            fc.record({
                op: fc.constant('register' as const),
                slotId: fc.constantFrom('adapter_slot_1', 'adapter_slot_2', 'adapter_slot_3', 'adapter_slot_4'),
                ownerDid: fc.constantFrom('did:key:ownerA', 'did:key:ownerB'),
                endpointIsPrivate: fc.boolean(),
                kind: fc.constantFrom(...VALID_ADAPTER_KINDS),
                runtime: fc.constantFrom(...VALID_ADAPTER_RUNTIMES),
                maxConcurrency: fc.integer({ min: 1, max: 16 }),
            }).map((r) => ({
                ...r,
                endpoint: r.endpointIsPrivate
                    ? 'http://[::ffff:7f00:1]:8080/internal-ssrf'
                    : 'https://hooks.example.org/adapter',
            })),
            fc.record({
                op: fc.constant('updateCapabilities' as const),
                slotId: fc.constantFrom('adapter_slot_1', 'adapter_slot_2', 'adapter_slot_3', 'adapter_slot_4'),
                validKinds: fc.boolean(),
                goodKind: fc.constantFrom(...VALID_ADAPTER_KINDS),
                maxConcurrency: fc.oneof(
                    fc.integer({ min: 1, max: 32 }),
                    fc.constantFrom(0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY)
                ),
                specialties: fc.array(fc.constantFrom('nlp', 'vision', 'formal-methods'), { maxLength: 3 }),
                missionTags: fc.array(fc.constantFrom('research', 'audit'), { maxLength: 2 }),
                hostileEndpoint: fc.constantFrom(
                    'http://169.254.169.254/latest/meta-data/',
                    'https://attacker.evil.example/steal'
                ),
                hostileOwnerDid: fc.constant('did:key:hijacker'),
                hostileAdapterId: fc.constant('adapter_hijacked'),
            }).map((u) => ({
                op: u.op,
                slotId: u.slotId,
                validKinds: u.validKinds,
                kinds: u.validKinds ? [u.goodKind] : ['arbitrary_exec_kind'],
                maxConcurrency: u.maxConcurrency,
                specialties: u.specialties,
                missionTags: u.missionTags,
                hostileEndpoint: u.hostileEndpoint,
                hostileOwnerDid: u.hostileOwnerDid,
                hostileAdapterId: u.hostileAdapterId,
            }))
        );

        const scenarioArb = fc.record({
            maxAdapters: fc.integer({ min: 1, max: 3 }),
            cmds: fc.array(cmdArb, { minLength: 1, maxLength: 12 }),
        });

        forAllSeeds(scenarioArb, ({ maxAdapters, cmds }) => {
            const storage = new InMemoryAdapterStorage();
            const coc = new EventEmitter() as unknown as CocEngine;
            const host = new AdapterHost(storage as unknown as Storage, coc, {
                port: 0,
                maxAdapters,
                security: { rateLimitEnabled: false },
            });

            const expected = new Map<
                string,
                { ownerDid: string; endpoint: string; kinds: string[]; maxConcurrency: number }
            >();

            try {
                for (const cmd of cmds) {
                    if (cmd.op === 'register') {
                        const prev = expected.get(cmd.slotId);
                        const res = invokeExpressHandler(host, 'handleRegister', {}, {
                            adapter_id: cmd.slotId,
                            display_name: `Worker ${cmd.slotId}`,
                            runtime: cmd.runtime,
                            kinds: [cmd.kind],
                            max_concurrency: cmd.maxConcurrency,
                            owner_did: cmd.ownerDid,
                            endpoint: cmd.endpoint,
                        });

                        if (prev && prev.ownerDid !== cmd.ownerDid) {
                            expect(res.statusCode).toBe(403);
                        } else if (!prev && expected.size >= maxAdapters) {
                            expect(res.statusCode).toBe(429);
                        } else {
                            expect(res.statusCode).toBe(201);
                            const expectedEp = cmd.endpointIsPrivate ? '' : 'https://hooks.example.org/adapter';
                            expected.set(cmd.slotId, {
                                ownerDid: cmd.ownerDid,
                                endpoint: expectedEp,
                                kinds: [cmd.kind],
                                maxConcurrency: cmd.maxConcurrency,
                            });
                        }
                    } else {
                        const prev = expected.get(cmd.slotId);
                        const concValid =
                            Number.isFinite(cmd.maxConcurrency) &&
                            Number.isInteger(cmd.maxConcurrency) &&
                            cmd.maxConcurrency >= 1;
                        const res = invokeExpressHandler(
                            host,
                            'handleUpdateCapabilities',
                            { adapter_id: cmd.slotId },
                            {
                                kinds: cmd.kinds,
                                max_concurrency: cmd.maxConcurrency,
                                specialties: cmd.specialties,
                                mission_tags: cmd.missionTags,
                                // Hostile fields that MUST be ignored
                                endpoint: cmd.hostileEndpoint,
                                owner_did: cmd.hostileOwnerDid,
                                adapter_id: cmd.hostileAdapterId,
                                runtime: 'EvilRuntime',
                            }
                        );

                        if (!prev) {
                            expect(res.statusCode).toBe(404);
                        } else if (!cmd.validKinds || !concValid) {
                            expect(res.statusCode).toBe(400);
                        } else {
                            expect(res.statusCode).toBe(200);
                            expected.set(cmd.slotId, {
                                ...prev,
                                kinds: cmd.kinds,
                                maxConcurrency: cmd.maxConcurrency,
                            });
                        }
                    }

                    // Check invariants after EVERY step (InvAdaptHost02)
                    expect(host.getStats().totalAdapters).toBe(expected.size);
                    expect(host.getStats().totalAdapters).toBeLessThanOrEqual(maxAdapters);
                    expect(storage.adapters.size).toBe(expected.size);

                    for (const [id, exp] of expected) {
                        const mem = host.getAdapter(id);
                        const db = storage.adapters.get(id);
                        expect(mem).toBeDefined();
                        expect(db).toBeDefined();
                        expect(mem!.profile.adapter_id).toBe(id);
                        expect(mem!.profile.owner_did).toBe(exp.ownerDid);
                        expect(mem!.profile.endpoint).toBe(exp.endpoint);
                        expect(mem!.profile.kinds).toEqual(exp.kinds);
                        expect(mem!.profile.max_concurrency).toBe(exp.maxConcurrency);

                        // Memory and persisted SQLite records stay 100% synchronized & sanitized
                        expect(db!.ownerDid).toBe(exp.ownerDid);
                        expect(db!.endpoint).toBe(exp.endpoint);
                        expect(db!.kinds).toEqual(exp.kinds);
                        expect(db!.maxConcurrency).toBe(exp.maxConcurrency);
                        if (db!.endpoint !== '') {
                            const parsed = new URL(db!.endpoint);
                            expect(isPrivateHostAddress(parsed.hostname)).toBe(false);
                        }
                    }
                }
            } finally {
                host.stop();
            }
        });
    }, 60_000);

    it('P-ADAPTHOST-02: persists sanitized endpoint & allowlisted PUT /capabilities updates into real SQLite Storage', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'wave-h2-adapt-db-'));
        const realStorage = new Storage({ dbPath: join(dir, 'adapters.db') });
        const coc = new EventEmitter() as unknown as CocEngine;
        const host = new AdapterHost(realStorage, coc, {
            port: 0,
            host: '127.0.0.1',
            maxAdapters: 2,
            security: { rateLimitEnabled: false },
        });
        host.start();
        const srv = (host as unknown as { server: Server }).server;
        await new Promise<void>((resolve) => (srv.listening ? resolve() : srv.once('listening', () => resolve())));
        const port = (srv.address() as AddressInfo).port;
        const base = `http://127.0.0.1:${port}`;

        try {
            // Register with SSRF IPv4-mapped IPv6 endpoint -> scrubbed to '' in both RAM and SQLite
            const r1 = await fetch(`${base}/adapters/register`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    display_name: 'SQLite Worker <b>1</b>',
                    runtime: 'custom',
                    kinds: ['task'],
                    owner_did: 'did:key:realOwner1',
                    endpoint: 'http://[::ffff:127.0.0.1]:9000/ssrf',
                }),
            });
            expect(r1.status).toBe(201);
            const { adapter_id: id1 } = (await r1.json()) as { adapter_id: string };

            const rowAfterReg = realStorage.getAdapter(id1);
            expect(rowAfterReg).toBeDefined();
            expect(rowAfterReg!.endpoint).toBe('');
            expect(rowAfterReg!.display_name).toBe('SQLite Worker b1/b');
            expect(rowAfterReg!.owner_did).toBe('did:key:realOwner1');

            // Attempt hostile PUT /capabilities trying to overwrite endpoint & owner_did
            const putRes = await fetch(`${base}/adapters/${id1}/capabilities`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    kinds: ['task', 'review'],
                    max_concurrency: 4,
                    specialties: ['security-audit'],
                    mission_tags: ['wave-h2'],
                    endpoint: 'http://169.254.169.254/latest/meta-data/',
                    owner_did: 'did:key:attacker',
                    adapter_id: 'hijacked_id',
                }),
            });
            expect(putRes.status).toBe(200);

            const rowAfterPut = realStorage.getAdapter(id1);
            expect(rowAfterPut!.endpoint).toBe('');
            expect(rowAfterPut!.owner_did).toBe('did:key:realOwner1');
            expect(rowAfterPut!.max_concurrency).toBe(4);
            expect(JSON.parse(rowAfterPut!.kinds)).toEqual(['task', 'review']);
            expect(JSON.parse(rowAfterPut!.specialties)).toEqual(['security-audit']);
        } finally {
            host.stop();
            realStorage.close();
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

// ─── 2. P-FEDGOV-01 & P-FEDACL-01 ───────────────────────────────

describe('Wave-H2 FederationEngine Governance & Fail-Closed ACL (P-FEDGOV-01, P-FEDACL-01)', () => {
    it('P-FEDGOV-01: enforces authorized inviter on join, blocks pending/banned voting, and preserves yesPower <= totalEligiblePower', async () => {
        type GovStep =
            | { op: 'join'; targetIdx: 1 | 2 | 3; inviterIdx: 0 | 1 | 2 | 3 | 4 | null }
            | { op: 'setStatus'; targetIdx: 1 | 2 | 3; status: MemberStatus; role: 'member' | 'moderator' | 'guest' }
            | { op: 'setRep'; targetIdx: 0 | 1 | 2 | 3; score: number }
            | { op: 'vote'; voterIdx: 0 | 1 | 2 | 3 | 4; ballot: 'yes' | 'no' | 'abstain' };

        const stepArb: fc.Arbitrary<GovStep> = fc.oneof(
            fc.record({
                op: fc.constant('join' as const),
                targetIdx: fc.constantFrom(1 as const, 2 as const, 3 as const),
                inviterIdx: fc.constantFrom(0 as const, 1 as const, 2 as const, 3 as const, 4 as const, null),
            }),
            fc.record({
                op: fc.constant('setStatus' as const),
                targetIdx: fc.constantFrom(1 as const, 2 as const, 3 as const),
                status: fc.constantFrom<MemberStatus>('pending', 'member', 'moderator', 'banned'),
                role: fc.constantFrom('member' as const, 'moderator' as const, 'guest' as const),
            }),
            fc.record({
                op: fc.constant('setRep' as const),
                targetIdx: fc.constantFrom(0 as const, 1 as const, 2 as const, 3 as const),
                score: fc.double({ min: 0.2, max: 100, noNaN: true, noDefaultInfinity: true }),
            }),
            fc.record({
                op: fc.constant('vote' as const),
                voterIdx: fc.constantFrom(0 as const, 1 as const, 2 as const, 3 as const, 4 as const),
                ballot: fc.constantFrom('yes' as const, 'no' as const, 'abstain' as const),
            })
        );

        const scenarioArb = fc.record({
            visibility: fc.constantFrom('private' as const, 'invite-only' as const),
            votingMode: fc.constantFrom('equal' as const, 'reputation' as const),
            threshold: fc.integer({ min: 50, max: 100 }),
            steps: fc.array(stepArb, { minLength: 1, maxLength: 12 }),
        });

        await forAllSeedsAsync(scenarioArb, async ({ visibility, votingMode, threshold, steps }) => {
            const storage = new InMemoryFederationStorage();
            const adminId = PRE_GENERATED_IDENTITIES[0];
            const engine = new FederationEngine(storage as unknown as Storage, adminId);
            const fed = await engine.createFederation('GovFed', 'Wave-H2 Governance', visibility);
            fed.governance.votingPower = votingMode;
            fed.governance.policyChangeThreshold = threshold;

            const proposalId = await engine.proposePolicyChange(
                fed.id,
                { name: 'Proposed Rule', type: 'allow', resource: 'room:audit' },
                adminId.did
            );

            const internal = engine as unknown as {
                calculateVotingPower: (f: Federation, did: string) => number;
                proposals: Map<string, { status: string; votes: Map<string, { voterDid: string; vote: string }> }>;
            };

            for (const step of steps) {
                if (step.op === 'join') {
                    const target = PRE_GENERATED_IDENTITIES[step.targetIdx];
                    const inviterDid = step.inviterIdx === null ? undefined : PRE_GENERATED_IDENTITIES[step.inviterIdx].did;
                    const alreadyIn = fed.members.has(target.did);
                    const inviterAuthorized = Boolean(
                        inviterDid && engine.hasPermission(fed, inviterDid, 'member:invite')
                    );

                    if (alreadyIn || !inviterAuthorized) {
                        await expect(
                            engine.joinFederation(fed.id, target.did, target.displayName, inviterDid)
                        ).rejects.toThrow();
                    } else {
                        await expect(
                            engine.joinFederation(fed.id, target.did, target.displayName, inviterDid)
                        ).resolves.toBe(true);
                    }
                } else if (step.op === 'setStatus') {
                    const target = PRE_GENERATED_IDENTITIES[step.targetIdx];
                    const existing = fed.members.get(target.did);
                    if (existing) {
                        existing.status = step.status;
                        existing.role = step.role;
                    }
                } else if (step.op === 'setRep') {
                    const target = PRE_GENERATED_IDENTITIES[step.targetIdx];
                    storage.reputations.set(target.did, {
                        did: target.did,
                        overall_score: step.score,
                        trust_tier: 'gold',
                        metrics_json: null,
                        specialties_json: null,
                        first_seen: 1,
                        last_updated: 1,
                        version: 1,
                    });
                } else {
                    const voter = PRE_GENERATED_IDENTITIES[step.voterIdx];
                    const prop = internal.proposals.get(proposalId)!;
                    const member = fed.members.get(voter.did);
                    const isEligible = Boolean(member && isActiveMemberStatus(member.status));

                    if (prop.status !== 'open' || !isEligible) {
                        await expect(
                            engine.voteOnProposal(fed.id, proposalId, voter.did, step.ballot)
                        ).rejects.toThrow();
                    } else {
                        await engine.voteOnProposal(fed.id, proposalId, voter.did, step.ballot);
                    }
                }

                // Invariant check after every step (InvFedGov01)
                let totalEligiblePower = 0;
                const activePowerByDid = new Map<string, number>();
                for (const [did, member] of fed.members) {
                    const p = internal.calculateVotingPower(fed, did);
                    if (!isActiveMemberStatus(member.status)) {
                        expect(p).toBe(0);
                    } else {
                        expect(p).toBeGreaterThan(0);
                        totalEligiblePower += p;
                        activePowerByDid.set(did, p);
                    }
                }
                expect(internal.calculateVotingPower(fed, PRE_GENERATED_IDENTITIES[4].did)).toBe(0);

                const prop = internal.proposals.get(proposalId)!;
                let activeYesPower = 0;
                for (const v of prop.votes.values()) {
                    const p = activePowerByDid.get(v.voterDid) ?? 0;
                    if (v.vote === 'yes') activeYesPower += p;
                }
                expect(activeYesPower).toBeLessThanOrEqual(totalEligiblePower + 1e-9);
            }
        });
    });

    it('P-FEDACL-01: enforces active-only permissions, exact/prefix resource matching, fail-closed guest/require policies, and inbound peering ACL', async () => {
        const actorKindArb = fc.constantFrom(
            'stranger',
            'pending',
            'banned',
            'member_unverified',
            'member_verified',
            'admin'
        );

        const policyArb = fc.record({
            type: fc.constantFrom('deny' as const, 'require' as const, 'allow' as const),
            resourceKind: fc.constantFrom('star', 'prefix', 'exact_match', 'exact_other_prefix'),
            minReputation: fc.option(fc.constantFrom(10, 50, 90), { nil: undefined }),
            minTrustTier: fc.option(fc.constantFrom('bronze' as const, 'gold' as const), { nil: undefined }),
            requireVerification: fc.option(fc.boolean(), { nil: undefined }),
            allowedRoles: fc.option(
                fc.constantFrom(['admin'], ['member', 'admin'], ['guest', 'member', 'admin']),
                { nil: undefined }
            ),
        });

        const caseArb = fc.record({
            actorKind: actorKindArb,
            allowGuestAccess: fc.boolean(),
            actorRep: fc.constantFrom(0, 25, 80),
            actorTier: fc.constantFrom('unverified' as const, 'silver' as const, 'platinum' as const),
            policiesSpec: fc.array(policyArb, { minLength: 1, maxLength: 5 }),
            inboundEnabled: fc.boolean(),
            peeringActorAuthorized: fc.boolean(),
        });

        await forAllSeedsAsync(caseArb, async (tc) => {
            const storage = new InMemoryFederationStorage();
            const adminId = PRE_GENERATED_IDENTITIES[0];
            const subjectId = PRE_GENERATED_IDENTITIES[1];
            const strangerId = PRE_GENERATED_IDENTITIES[4];
            const engine = new FederationEngine(storage as unknown as Storage, adminId);

            const fed = await engine.createFederation('AclFed', 'Wave-H2 ACL', 'private');
            fed.settings.allowGuestAccess = tc.allowGuestAccess;

            const action = 'room:join:secret';
            fed.policies = tc.policiesSpec.map((spec, idx) => {
                const resource =
                    spec.resourceKind === 'star'
                        ? '*'
                        : spec.resourceKind === 'prefix'
                          ? 'room:join:*'
                          : spec.resourceKind === 'exact_match'
                            ? 'room:join:secret'
                            : 'room:join'; // non-wildcard prefix of room:join:secret MUST NOT match!
                return {
                    id: `pol_${idx}`,
                    name: `pol_${idx}`,
                    description: '',
                    type: spec.type,
                    resource,
                    conditions: {
                        minReputation: spec.minReputation,
                        minTrustTier: spec.minTrustTier,
                        requireVerification: spec.requireVerification,
                        allowedRoles: spec.allowedRoles,
                    },
                    createdAt: 1,
                    createdBy: adminId.did,
                };
            });

            // Non-wildcard 'room:join' never matches 'room:join:secret'
            expect(policyMatchesAction('room:join', 'room:join:secret')).toBe(false);
            expect(policyMatchesAction('room:join:*', 'room:join:secret')).toBe(true);
            expect(policyMatchesAction('*', 'room:join:secret')).toBe(true);

            let actorDid = subjectId.did;
            if (tc.actorKind === 'stranger') {
                actorDid = strangerId.did;
            } else if (tc.actorKind === 'admin') {
                actorDid = adminId.did;
            } else {
                const status: MemberStatus =
                    tc.actorKind === 'pending'
                        ? 'pending'
                        : tc.actorKind === 'banned'
                          ? 'banned'
                          : 'member';
                fed.members.set(subjectId.did, {
                    did: subjectId.did,
                    displayName: 'Subject',
                    status,
                    role: 'member',
                    joinedAt: 1,
                    reputationAtJoin: tc.actorRep,
                    lastActivity: 1,
                });
            }

            if (tc.actorKind !== 'admin') {
                const tier =
                    tc.actorKind === 'member_unverified'
                        ? 'unverified'
                        : tc.actorKind === 'member_verified'
                          ? (tc.actorTier === 'unverified' ? 'silver' : tc.actorTier)
                          : tc.actorTier;
                storage.reputations.set(actorDid, {
                    did: actorDid,
                    overall_score: tc.actorRep,
                    trust_tier: tier,
                    metrics_json: null,
                    specialties_json: null,
                    first_seen: 1,
                    last_updated: 1,
                    version: 1,
                });
            }

            // 1. hasPermission checks
            if (tc.actorKind === 'stranger' || tc.actorKind === 'pending' || tc.actorKind === 'banned') {
                expect(engine.hasPermission(fed, actorDid, 'room:join')).toBe(false);
                expect(engine.hasPermission(fed, actorDid, 'member:invite')).toBe(false);
            }

            // 2. checkPolicy fail-closed checks
            const decision = engine.checkPolicy(fed, action, actorDid);
            if (tc.actorKind === 'pending' || tc.actorKind === 'banned') {
                expect(decision.allowed).toBe(false);
            }
            if (tc.actorKind === 'stranger' && !tc.allowGuestAccess) {
                expect(decision.allowed).toBe(false);
                expect(decision.reason).toBe('Not a federation member');
            }

            // Any matching unconditional deny rule MUST deny everyone (including guests when allowGuestAccess = true)
            const hasUnconditionalDeny = fed.policies.some(
                (p) =>
                    p.type === 'deny' &&
                    policyMatchesAction(p.resource, action) &&
                    p.conditions?.minReputation === undefined &&
                    p.conditions?.minTrustTier === undefined &&
                    p.conditions?.requireVerification === undefined &&
                    p.conditions?.allowedRoles === undefined
            );
            if (hasUnconditionalDeny) {
                expect(decision.allowed).toBe(false);
            }

            // Any matching require rule with requireVerification=true MUST deny stranger & unverified member
            const requiresVerification = fed.policies.some(
                (p) =>
                    p.type === 'require' &&
                    policyMatchesAction(p.resource, action) &&
                    p.conditions?.requireVerification === true
            );
            if (requiresVerification && (tc.actorKind === 'stranger' || tc.actorKind === 'member_unverified')) {
                expect(decision.allowed).toBe(false);
            }

            // 3. Peering inbound & permission enforcement
            const targetFed = await engine.createFederation('TargetFed', 'Target', 'private');
            targetFed.settings.federationInbound = tc.inboundEnabled;
            const peering = await engine.requestPeering(fed.id, targetFed.did);
            const responderDid = tc.peeringActorAuthorized ? adminId.did : strangerId.did;

            if (!tc.inboundEnabled || !tc.peeringActorAuthorized) {
                await expect(
                    engine.respondPeering(peering.id, true, 'test', responderDid)
                ).rejects.toThrow();
                expect(engine.getPeering(peering.id)?.status).toBe('pending');
            } else {
                const accepted = await engine.respondPeering(peering.id, true, 'ok', responderDid);
                expect(accepted.status).toBe('active');
                await expect(
                    engine.revokePeering(peering.id, 'hostile', strangerId.did)
                ).rejects.toThrow();
                const revoked = await engine.revokePeering(peering.id, 'authorized', adminId.did);
                expect(revoked.status).toBe('revoked');
            }
        });
    });
});

// ─── 3. P-RPCBUF-01 ─────────────────────────────────────────────

class MockNetSocket extends EventEmitter {
    destroyed = false;
    ended = false;
    readonly written: string[] = [];

    write(chunk: string): boolean {
        this.written.push(chunk);
        return true;
    }
    end(): this {
        this.ended = true;
        this.destroyed = true;
        return this;
    }
    destroy(): this {
        if (!this.destroyed) {
            this.destroyed = true;
            this.emit('close');
        }
        return this;
    }
}

describe('Wave-H2 RPCClient Stream Buffer & Pending Caps (P-RPCBUF-01)', () => {
    it('P-RPCBUF-01: enforces maxBufferBytes before string growth and maxPending across generated action sequences', async () => {
        expect(DEFAULT_MAX_RPC_BUFFER_BYTES).toBe(4 * 1024 * 1024);
        expect(DEFAULT_MAX_RPC_PENDING).toBe(1_024);

        type RpcCmd =
            | { op: 'call' }
            | { op: 'chunk'; text: string }
            | { op: 'replyFirst' }
            | { op: 'reconnect' };

        const cmdArb: fc.Arbitrary<RpcCmd> = fc.oneof(
            fc.constant({ op: 'call' as const }),
            fc.record({
                op: fc.constant('chunk' as const),
                text: fc.stringMatching(/^[a-z0-9_αβ]{1,48}$/),
            }),
            fc.constant({ op: 'replyFirst' as const }),
            fc.constant({ op: 'reconnect' as const })
        );

        const scenarioArb = fc.record({
            maxBuf: fc.integer({ min: 32, max: 96 }),
            maxPend: fc.integer({ min: 1, max: 4 }),
            cmds: fc.array(cmdArb, { minLength: 1, maxLength: 15 }),
        });

        await forAllSeedsAsync(scenarioArb, async ({ maxBuf, maxPend, cmds }) => {
            const client = new RPCClient({
                socketPath: '/tmp/unused-mock-rpc.sock',
                timeoutMs: 60_000,
                maxBufferBytes: maxBuf,
                maxPending: maxPend,
            });

            let sock = new MockNetSocket();
            const attachMockSocket = (s: MockNetSocket): void => {
                const internal = client as unknown as {
                    socket: MockNetSocket | null;
                    isReady: boolean;
                    buffer: string;
                    handleSocketData: (sk: MockNetSocket, d: Buffer | string) => void;
                };
                if (internal.socket && !internal.socket.destroyed) {
                    internal.socket.destroy();
                }
                internal.socket = s;
                internal.isReady = true;
                internal.buffer = '';

                s.on('data', (data: Buffer | string) => {
                    internal.handleSocketData(s, data);
                });
            };
            attachMockSocket(sock);

            const inFlight: Array<{ id: number; promise: Promise<unknown>; outcome?: string }> = [];

            try {
                for (const cmd of cmds) {
                    if (cmd.op === 'call') {
                        if (!client.connected) {
                            await expect(client.call('brain.ping')).rejects.toThrow('Not connected');
                        } else if (client.pendingCount >= maxPend) {
                            await expect(client.call('brain.ping')).rejects.toThrow('maxPending');
                        } else {
                            const nextId = (client as unknown as { requestId: number }).requestId + 1;
                            const entry: { id: number; promise: Promise<unknown>; outcome?: string } = {
                                id: nextId,
                                promise: Promise.resolve(),
                            };
                            entry.promise = client
                                .call('brain.ping')
                                .then(() => {
                                    entry.outcome = 'ok';
                                })
                                .catch((err: Error) => {
                                    entry.outcome = err.message;
                                });
                            inFlight.push(entry);
                        }
                    } else if (cmd.op === 'chunk') {
                        if (client.connected) {
                            const prevBytes = client.bufferedBytes;
                            const addBytes = Buffer.byteLength(cmd.text, 'utf8');
                            sock.emit('data', Buffer.from(cmd.text, 'utf8'));
                            if (prevBytes + addBytes > maxBuf) {
                                expect(client.connected).toBe(false);
                                expect(client.bufferedBytes).toBe(0);
                                expect(client.pendingCount).toBe(0);
                            }
                        }
                    } else if (cmd.op === 'replyFirst') {
                        if (client.connected && inFlight.length > 0 && client.bufferedBytes === 0) {
                            const target = inFlight.shift()!;
                            const frame = JSON.stringify({ jsonrpc: '2.0', id: target.id, result: 'pong' }) + '\n';
                            if (Buffer.byteLength(frame, 'utf8') <= maxBuf) {
                                sock.emit('data', Buffer.from(frame, 'utf8'));
                                await target.promise;
                            }
                        }
                    } else {
                        if (!client.connected) {
                            sock = new MockNetSocket();
                            attachMockSocket(sock);
                        }
                    }

                    // Invariants (InvRpcBuf01)
                    expect(client.bufferedBytes).toBeLessThanOrEqual(maxBuf);
                    expect(client.pendingCount).toBeLessThanOrEqual(maxPend);
                    if (!client.connected) {
                        expect(client.bufferedBytes).toBe(0);
                        expect(client.pendingCount).toBe(0);
                    }
                }
            } finally {
                client.disconnect();
                await Promise.allSettled(inFlight.map((e) => e.promise));
            }
        });
    });

    it('P-RPCBUF-01: real Unix domain socket destroys oversized frames, rejects pending requests, enforces maxPending, and reuses live connect()', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'wave-h2-rpc-'));
        const socketPath = join(dir, 'rpc.sock');
        const serverSockets = new Set<import('net').Socket>();

        const server = createServer((conn) => {
            serverSockets.add(conn);
            conn.on('close', () => serverSockets.delete(conn));
        });

        await new Promise<void>((resolve) => server.listen(socketPath, () => resolve()));

        const client = new RPCClient({
            socketPath,
            timeoutMs: 5_000,
            maxBufferBytes: 128,
            maxPending: 2,
        });

        try {
            await client.connect();
            // Calling connect() again while live reuses socket without leaking a second connection
            await client.connect();
            await new Promise((r) => setTimeout(r, 20));
            expect(serverSockets.size).toBe(1);

            const p1 = client.call('brain.step', { n: 1 });
            const p2 = client.call('brain.step', { n: 2 });
            await expect(client.call('brain.step', { n: 3 })).rejects.toThrow('RPC maxPending (2) exceeded');

            // Stream 200 bytes with no newline -> exceeds maxBufferBytes (128)
            const [serverConn] = [...serverSockets];
            serverConn.write('x'.repeat(200));

            await expect(p1).rejects.toThrow('RPC frame exceeded maxBufferBytes');
            await expect(p2).rejects.toThrow('RPC frame exceeded maxBufferBytes');
            expect(client.connected).toBe(false);
            expect(client.bufferedBytes).toBe(0);
            expect(client.pendingCount).toBe(0);
        } finally {
            client.disconnect();
            for (const s of serverSockets) s.destroy();
            await new Promise<void>((resolve) => server.close(() => resolve()));
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

// ─── 4. P-A2ABRIDGE-01 ──────────────────────────────────────────

describe('Wave-H2 A2ABridge Task Bounds, Non-Clobbering & Room Confinement (P-A2ABRIDGE-01)', () => {
    it('P-A2ABRIDGE-01: validates params (-32602), blocks active/cross-session duplicate IDs, confines roomId, and bounds taskMappings & history', async () => {
        expect(DEFAULT_MAX_A2A_TASKS).toBe(500);
        expect(DEFAULT_MAX_HISTORY_PER_TASK).toBe(200);
        expect(MAX_A2A_TASK_ID_LENGTH).toBe(256);

        const identity = PRE_GENERATED_IDENTITIES[0];

        type A2AStep =
            | {
                  op: 'send';
                  taskId: string;
                  sessionId: string;
                  requestedRoom: string | undefined;
              }
            | { op: 'complete'; taskId: string }
            | { op: 'cancel'; taskId: string }
            | { op: 'stepOutput'; taskId: string; artifactCount: number }
            | { op: 'malformed'; kind: 'empty_id' | 'oversized_id' | 'null_msg' | 'non_array_parts' };

        const stepArb: fc.Arbitrary<A2AStep> = fc.oneof(
            fc.record({
                op: fc.constant('send' as const),
                taskId: fc.constantFrom('task-1', 'task-2', 'task-3', 'task-4'),
                sessionId: fc.constantFrom('sess-A', 'sess-B'),
                requestedRoom: fc.constantFrom(undefined, 'allowed-room-1', 'internal-secret-room', 'admin-vault'),
            }),
            fc.record({
                op: fc.constant('complete' as const),
                taskId: fc.constantFrom('task-1', 'task-2', 'task-3', 'task-4'),
            }),
            fc.record({
                op: fc.constant('cancel' as const),
                taskId: fc.constantFrom('task-1', 'task-2', 'task-3', 'task-4'),
            }),
            fc.record({
                op: fc.constant('stepOutput' as const),
                taskId: fc.constantFrom('task-1', 'task-2', 'task-3', 'task-4'),
                artifactCount: fc.integer({ min: 1, max: 3 }),
            }),
            fc.record({
                op: fc.constant('malformed' as const),
                kind: fc.constantFrom(
                    'empty_id' as const,
                    'oversized_id' as const,
                    'null_msg' as const,
                    'non_array_parts' as const
                ),
            })
        );

        const scenarioArb = fc.record({
            maxTasks: fc.integer({ min: 1, max: 3 }),
            maxHistory: fc.integer({ min: 1, max: 3 }),
            allowCustomRoom: fc.boolean(),
            steps: fc.array(stepArb, { minLength: 1, maxLength: 14 }),
        });

        await forAllSeedsAsync(scenarioArb, async ({ maxTasks, maxHistory, allowCustomRoom, steps }) => {
            const chains = new Map<string, { status: string; room_id: string }>();
            let chainSeq = 0;
            const cocEmitter = new EventEmitter();
            const coc = Object.assign(cocEmitter, {
                openChain: async (roomId: string) => {
                    const cid = `chain_${++chainSeq}`;
                    chains.set(cid, { status: 'open', room_id: roomId });
                    return cid;
                },
                closeChain: async (_roomId: string, chainId: string) => {
                    const c = chains.get(chainId);
                    if (c) c.status = 'failed';
                },
                getChain: (chainId: string) => {
                    const c = chains.get(chainId);
                    return c ? { chain_id: chainId, status: c.status, room_id: c.room_id, steps: [] } : undefined;
                },
            }) as unknown as CocEngine;

            const allowedRooms = allowCustomRoom ? ['allowed-room-1'] : [];
            const defaultRoom = 'public-lobby';
            const bridge = new A2ABridge({
                identity,
                storage: {} as unknown as Storage,
                rooms: {} as unknown as RoomManager,
                coc,
                knowledge: {} as unknown as KnowledgePool,
                defaultRoom,
                allowedRooms,
                maxTasks,
                maxHistoryPerTask: maxHistory,
            });

            // Reference model of task slots in insertion order
            const modelOrder: Array<{
                id: string;
                sessionId: string;
                chainId: string;
                roomId: string;
                active: boolean;
            }> = [];

            try {
                for (const step of steps) {
                    if (step.op === 'malformed') {
                        const badParams: Record<string, unknown> =
                            step.kind === 'empty_id'
                                ? { id: '   ', message: { role: 'user', parts: [{ type: 'text', text: 'hi' }] } }
                                : step.kind === 'oversized_id'
                                  ? { id: 'x'.repeat(257), message: { role: 'user', parts: [{ type: 'text', text: 'hi' }] } }
                                  : step.kind === 'null_msg'
                                    ? { id: 'ok-id', message: null }
                                    : { id: 'ok-id', message: { role: 'user', parts: 'not-an-array' } };

                        const rpcRes = await bridge.handleJsonRpc({
                            jsonrpc: '2.0',
                            id: 99,
                            method: 'tasks/send',
                            params: badParams,
                        });
                        expect(rpcRes.error).toBeDefined();
                        expect(rpcRes.error!.code).toBe(-32602);
                        await expect(
                            bridge.handleTaskSend(badParams as unknown as A2ATaskSendParams)
                        ).rejects.toBeInstanceOf(A2ARpcError);
                    } else if (step.op === 'send') {
                        const existingIdx = modelOrder.findIndex((m) => m.id === step.taskId);
                        const existing = existingIdx >= 0 ? modelOrder[existingIdx] : undefined;
                        const prevChainsCount = chainSeq;

                        const params: A2ATaskSendParams = {
                            id: step.taskId,
                            sessionId: step.sessionId,
                            message: { role: 'user', parts: [{ type: 'text', text: `Work ${step.taskId}` }] },
                            metadata: step.requestedRoom ? { room_id: step.requestedRoom } : undefined,
                        };

                        if (existing && (existing.active || existing.sessionId !== step.sessionId)) {
                            const rpcRes = await bridge.handleJsonRpc({
                                jsonrpc: '2.0',
                                id: 1,
                                method: 'tasks/send',
                                params: params as unknown as Record<string, unknown>,
                            });
                            expect(rpcRes.error?.code).toBe(-32602);
                            expect(chainSeq).toBe(prevChainsCount);
                        } else if (!existing && modelOrder.length >= maxTasks && modelOrder.every((m) => m.active)) {
                            const rpcRes = await bridge.handleJsonRpc({
                                jsonrpc: '2.0',
                                id: 1,
                                method: 'tasks/send',
                                params: params as unknown as Record<string, unknown>,
                            });
                            expect(rpcRes.error).toBeDefined();
                            expect(chainSeq).toBe(prevChainsCount);
                        } else {
                            if (existing) {
                                modelOrder.splice(existingIdx, 1);
                            } else if (modelOrder.length >= maxTasks) {
                                const evictIdx = modelOrder.findIndex((m) => !m.active);
                                expect(evictIdx).toBeGreaterThanOrEqual(0);
                                modelOrder.splice(evictIdx, 1);
                            }

                            const task = await bridge.handleTaskSend(params);
                            const expectedRoom =
                                step.requestedRoom && allowedRooms.includes(step.requestedRoom)
                                    ? step.requestedRoom
                                    : defaultRoom;
                            expect(task.metadata?.roomId).toBe(expectedRoom);

                            modelOrder.push({
                                id: step.taskId,
                                sessionId: step.sessionId,
                                chainId: task.metadata?.chainId as string,
                                roomId: expectedRoom,
                                active: true,
                            });
                        }
                    } else if (step.op === 'complete') {
                        const slot = modelOrder.find((m) => m.id === step.taskId && m.active);
                        if (slot) {
                            const c = chains.get(slot.chainId);
                            if (c) c.status = 'completed';
                            cocEmitter.emit('chain:completed', slot.chainId);
                            slot.active = false;
                        }
                    } else if (step.op === 'cancel') {
                        const slot = modelOrder.find((m) => m.id === step.taskId);
                        if (slot) {
                            await bridge.cancelTask(step.taskId);
                            slot.active = false;
                        }
                    } else {
                        const slot = modelOrder.find((m) => m.id === step.taskId);
                        if (slot) {
                            cocEmitter.emit('step:submitted', slot.chainId, 'step_x', {
                                memo: 'progress',
                                artifacts: Array.from({ length: step.artifactCount }, (_, i) => ({
                                    artifact_type: `art_${i}`,
                                    content: 'payload',
                                })),
                            });
                        }
                    }

                    // Invariants after EVERY step (InvA2ABridge01)
                    expect(bridge.mappingCount).toBe(modelOrder.length);
                    expect(bridge.mappingCount).toBeLessThanOrEqual(maxTasks);

                    for (const slot of modelOrder) {
                        const live = bridge.getTask(slot.id);
                        expect(live).toBeDefined();
                        expect(live!.sessionId).toBe(slot.sessionId);
                        expect(live!.metadata?.roomId).toBe(slot.roomId);
                        expect(
                            slot.roomId === defaultRoom || allowedRooms.includes(slot.roomId)
                        ).toBe(true);
                        expect(live!.history?.length ?? 0).toBeLessThanOrEqual(maxHistory);
                        expect(live!.artifacts?.length ?? 0).toBeLessThanOrEqual(maxHistory);
                    }
                }
            } finally {
                bridge.destroy();
            }
        });
    });
});
