/**
 * Wave-D1 Security & Atomicity Property + Regression Tests:
 *   - P-FIREHOSE-AUTH-01: Brain firehose D-SEC-06 iss→sub binding & frozen-DID rejection
 *   - P-ACCTLINK-ROTATE-01: AccountLink recency ordering across Grid restarts
 *   - P-GOV-ATOMIC-01: DB-level atomic proposal tally guard (at-most-once)
 *   - P-GOV-ATOMIC-02: DB-level atomic ballot reveal guard (at-most-once)
 *   - P-NOUSREQ-AUTH-01: Legacy /portal/api/v1/nous/request spoofing/founding/ownership guard
 */

import { describe, it, expect, vi } from 'vitest';
import fc from 'fast-check';
import Fastify from 'fastify';
import { WebSocket as WsClient } from 'ws';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { Wallet, getAddress } from 'ethers';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { buildServerWithHub, type GridServices } from '../../src/api/server.js';
import { registerBrainFirehoseRoute } from '../../src/api/routes/brain-firehose.js';
import { WsFirehoseHub } from '../../src/audit/firehose-hub.js';
import fastifyWebsocket from '@fastify/websocket';
import { tryDid } from '../../src/api/preHandlers/tryDid.js';
import { registerPortalNousApprovalRoutes } from '../../src/api/routes/portal-nous-approval.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { SpatialMap } from '../../src/space/map.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { AuditChain } from '../../src/audit/chain.js';
import { NousRegistry } from '../../src/registry/registry.js';
import { AccountLinkStore, accountLinkMessage } from '../../src/economy/account-link-store.js';
import { GovernanceStore, createInMemoryStore, type GovernanceDb } from '../../src/governance/store.js';
import { appendProposalTallied } from '../../src/governance/appendProposalTallied.js';
import { appendBallotRevealed } from '../../src/governance/appendBallotRevealed.js';
import { computeCommitHash } from '../../src/governance/commit-reveal.js';
import { GovernanceError } from '../../src/governance/errors.js';
import type { BrainTokenRecord, BrainTokenStore } from '../../src/db/stores/brain-token-store.js';
import type { CivicDidStore } from '../../src/civic-registry/civic-did-store.js';
import type { DIDContext } from '../../src/api/preHandlers/types.js';

// ── P-FIREHOSE-AUTH-01 ────────────────────────────────────────────────────────

describe('P-FIREHOSE-AUTH-01: Brain firehose D-SEC-06 binding & frozen-DID guard', () => {
    const GRID = 'genesis';
    const NOUS_A = 'did:noesis:nous:wave-d1-a';
    const CIVIC_A = 'did:civic:noesis:wave-d1-a';
    const CIVIC_B = 'did:civic:noesis:wave-d1-b';

    async function makeBrainKey(brainDid: string) {
        const { privateKey, publicKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
        const jwk = await exportJWK(publicKey);
        const record: BrainTokenRecord = {
            brainDid,
            publicKeyJwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, alg: 'EdDSA' },
            issuedAt: Math.floor(Date.now() / 1000),
            expiresAt: Math.floor(Date.now() / 1000) + 3600,
            revoked: false,
        };
        const mint = (sub: string) =>
            new SignJWT({ sub })
                .setProtectedHeader({ alg: 'EdDSA' })
                .setIssuer(brainDid)
                .setIssuedAt()
                .setExpirationTime('1h')
                .sign(privateKey);
        const tokenStore = {
            getByDid: async (d: string) => (d === brainDid ? record : null),
            isRevoked: async () => false,
        } as unknown as BrainTokenStore;
        return { mint, tokenStore };
    }

    function openWs(url: string, bearer: string): Promise<
        | { kind: 'hello'; frame: unknown }
        | { kind: 'closed'; code: number; reason: string }
        | { kind: 'http_rejected'; message: string }
    > {
        return new Promise((resolve, reject) => {
            const ws = new WsClient(url, { headers: { authorization: `Bearer ${bearer}` } });
            const timer = setTimeout(() => {
                try { ws.terminate(); } catch { /* ignore */ }
                reject(new Error('ws timeout'));
            }, 3000);
            ws.once('message', (buf) => {
                clearTimeout(timer);
                const frame = JSON.parse(buf.toString()) as unknown;
                ws.close();
                resolve({ kind: 'hello', frame });
            });
            ws.once('close', (code, reason) => {
                clearTimeout(timer);
                resolve({ kind: 'closed', code, reason: reason.toString() });
            });
            ws.once('error', (err) => {
                clearTimeout(timer);
                try { ws.terminate(); } catch { /* ignore */ }
                resolve({ kind: 'http_rejected', message: err.message });
            });
        });
    }

    it('rejects cross-DID impersonation (4401), rejects frozen Civic-DID (4403), admits bound unfrozen', async () => {
        const { mint, tokenStore } = await makeBrainKey(NOUS_A);
        let frozenSet = new Set<string>();
        const civicDidStore = {
            getByExistenceDid: async (grid: string, existenceDid: string) =>
                grid === GRID && existenceDid === NOUS_A
                    ? { civicDid: CIVIC_A, existenceDid: NOUS_A, status: 'active' as const }
                    : null,
        } as unknown as CivicDidStore;
        const presenceService = {
            isFrozen: async (did: string) => frozenSet.has(did),
        };

        // Part A: Direct registerBrainFirehoseRoute (verifies route-level tryDid + isFrozen guards directly)
        const directApp = Fastify({ logger: false });
        const directSockets = new Set<import('net').Socket>();
        directApp.server.on('connection', (s) => {
            directSockets.add(s);
            s.once('close', () => directSockets.delete(s));
        });
        const directHub = new WsFirehoseHub(new AuditChain());
        await directApp.register(fastifyWebsocket);
        await directApp.register(async (instance) => {
            registerBrainFirehoseRoute(instance, directHub, {
                brainTokenStore: tokenStore,
                civicDidStore,
                gridName: GRID,
                presenceService,
            });
        });
        await directApp.listen({ port: 0, host: '127.0.0.1' });
        const directAddr = directApp.server.address();
        if (!directAddr || typeof directAddr === 'string') throw new Error('no port');
        const directUrl = `ws://127.0.0.1:${directAddr.port}/api/v1/brain/firehose`;

        try {
            const spoofJwt = await mint(CIVIC_B);
            const validJwt = await mint(CIVIC_A);

            // 1. Cross-DID impersonation → WS close 4401
            expect(await openWs(directUrl, spoofJwt)).toEqual({ kind: 'closed', code: 4401, reason: 'civic_did_required' });

            // 2. Frozen Civic-DID → WS close 4403
            frozenSet = new Set([CIVIC_A]);
            expect(await openWs(directUrl, validJwt)).toEqual({ kind: 'closed', code: 4403, reason: 'civic_did_frozen' });

            // 3. Unfrozen bound Civic-DID → admitted with hello frame
            frozenSet = new Set();
            expect((await openWs(directUrl, validJwt)).kind).toBe('hello');
        } finally {
            for (const s of directSockets) {
                try { s.destroy(); } catch { /* swallow */ }
            }
            directSockets.clear();
            await directApp.close();
        }

        // Part B: Full buildServerWithHub integration
        const { app } = buildServerWithHub({
            clock: new WorldClock({ tickRateMs: 100_000 }),
            space: new SpatialMap(),
            logos: new LogosEngine(),
            audit: new AuditChain(),
            gridName: GRID,
            brainTokenStore: tokenStore,
            civicDidStore,
            presenceService: presenceService as unknown as GridServices['presenceService'],
        });
        const trackedSockets = new Set<import('net').Socket>();
        app.server.on('connection', (socket) => {
            trackedSockets.add(socket);
            socket.once('close', () => trackedSockets.delete(socket));
        });
        await app.listen({ port: 0, host: '127.0.0.1' });
        const addr = app.server.address();
        if (!addr || typeof addr === 'string') throw new Error('no port');
        const url = `ws://127.0.0.1:${addr.port}/api/v1/brain/firehose`;

        try {
            const spoofJwt = await mint(CIVIC_B);
            const validJwt = await mint(CIVIC_A);

            // Spoofed rejected before hub attach
            const spoofRes = await openWs(url, spoofJwt);
            expect(spoofRes.kind).not.toBe('hello');

            // Frozen rejected before hub attach
            frozenSet = new Set([CIVIC_A]);
            const frozenRes = await openWs(url, validJwt);
            expect(frozenRes.kind).not.toBe('hello');

            // Unfrozen bound admitted
            frozenSet = new Set();
            const okRes = await openWs(url, validJwt);
            expect(okRes.kind).toBe('hello');
        } finally {
            for (const s of trackedSockets) {
                try { s.destroy(); } catch { /* swallow */ }
            }
            trackedSockets.clear();
            await app.close();
        }
    });

    it('tryDid fails closed when civicDidStore is wired without gridName', async () => {
        const { mint, tokenStore } = await makeBrainKey(NOUS_A);
        const jwt = await mint(CIVIC_A);
        const civicDidStore = {
            getByExistenceDid: async () => ({ civicDid: CIVIC_A, existenceDid: NOUS_A, status: 'active' as const }),
        } as unknown as CivicDidStore;
        const ctx = await tryDid(
            { headers: { authorization: `Bearer ${jwt}` }, cookies: {} } as never,
            { brainTokenStore: tokenStore, civicDidStore },
        );
        expect(ctx).toBeNull();
    });

    it('property: tryDid admits civic_member iff bound civic matches sub and status is active', async () => {
        const { mint, tokenStore } = await makeBrainKey(NOUS_A);
        const dids = [CIVIC_A, CIVIC_B] as const;
        const jwts = new Map<string, string>();
        for (const d of dids) jwts.set(d, await mint(d));

        await fc.assert(
            fc.asyncProperty(
                fc.constantFrom(...dids),
                fc.option(fc.constantFrom(...dids), { nil: null }),
                fc.constantFrom<'active' | 'revoked' | 'suspended'>('active', 'revoked', 'suspended'),
                async (claimedSub, boundCivic, status) => {
                    const civicDidStore = {
                        getByExistenceDid: async () =>
                            boundCivic ? { civicDid: boundCivic, existenceDid: NOUS_A, status } : null,
                    } as unknown as CivicDidStore;
                    const ctx = await tryDid(
                        { headers: { authorization: `Bearer ${jwts.get(claimedSub)!}` }, cookies: {} } as never,
                        { brainTokenStore: tokenStore, civicDidStore, gridName: GRID },
                    );
                    const shouldAdmit = boundCivic === claimedSub && status === 'active';
                    if (shouldAdmit) {
                        expect(ctx).toEqual({ did: claimedSub, tier: 'civic_member', operatorDid: NOUS_A });
                    } else {
                        expect(ctx).toBeNull();
                    }
                },
            ),
            { numRuns: 100 },
        );
    });
});

// ── P-ACCTLINK-ROTATE-01 ──────────────────────────────────────────────────────

describe('P-ACCTLINK-ROTATE-01: AccountLink recency survives Grid restarts', () => {
    const CIVIC = 'did:civic:noesis:wallet-rotate';

    function makeSqlFaithfulPool() {
        interface StoredRow {
            grid_name: string;
            civic_did: string;
            nous_account: string;
            owner_address: string;
            signature_hash: string;
            verified_at_tick: number;
            created_at: number;
        }
        const rows: StoredRow[] = [];
        let clockMs = 1000;
        const sqls: string[] = [];

        const query = vi.fn(async (sql: string, params: unknown[]) => {
            sqls.push(sql);
            if (/INSERT INTO civic_account_links/i.test(sql)) {
                clockMs += 1;
                const [, gridName, civicDid, nousAccount, ownerAddress, sigHash, tick] = params as [
                    string, string, string, string, string, string, number,
                ];
                const existing = rows.find(
                    (r) => r.grid_name === gridName && r.civic_did === civicDid && r.nous_account === nousAccount,
                );
                if (existing) {
                    existing.owner_address = ownerAddress;
                    existing.signature_hash = sigHash;
                    existing.verified_at_tick = tick;
                    if (/created_at\s*=\s*CURRENT_TIMESTAMP/i.test(sql)) {
                        existing.created_at = clockMs;
                    }
                } else {
                    rows.push({
                        grid_name: gridName,
                        civic_did: civicDid,
                        nous_account: nousAccount,
                        owner_address: ownerAddress,
                        signature_hash: sigHash,
                        verified_at_tick: tick,
                        created_at: clockMs,
                    });
                }
                return [{ affectedRows: 1 }, []];
            }
            if (/SELECT \* FROM civic_account_links/i.test(sql)) {
                const [gridName, civicDid] = params as [string, string];
                const matched = rows
                    .filter((r) => r.grid_name === gridName && r.civic_did === civicDid)
                    .sort((a, b) => {
                        if (/ORDER BY\s+created_at\s+DESC/i.test(sql)) {
                            if (b.created_at !== a.created_at) return b.created_at - a.created_at;
                        }
                        return b.verified_at_tick - a.verified_at_tick;
                    });
                return [matched.slice(0, 1), []];
            }
            throw new Error(`unexpected SQL: ${sql}`);
        });

        return { pool: { query } as unknown as Pool, sqls };
    }

    it('returns newly rotated wallet after Grid restart resets verified_at_tick to 0, and refreshes created_at on re-link', async () => {
        const owner = Wallet.createRandom();
        const walletA = getAddress(Wallet.createRandom().address);
        const walletB = getAddress(Wallet.createRandom().address);
        const sigA = await owner.signMessage(accountLinkMessage(CIVIC, walletA));
        const sigB = await owner.signMessage(accountLinkMessage(CIVIC, walletB));

        const { pool, sqls } = makeSqlFaithfulPool();
        const store = new AccountLinkStore(pool);

        // Pre-restart: link wallet A at high tick 5000
        await store.verifyAndLink({ civicDid: CIVIC, nousAccount: walletA, signature: sigA, tick: 5000 });
        expect((await store.getByCivicDid(CIVIC))?.nousAccount).toBe(walletA);

        // Grid restarts (tick resets to 1): rotate to wallet B
        await store.verifyAndLink({ civicDid: CIVIC, nousAccount: walletB, signature: sigB, tick: 1 });
        expect((await store.getByCivicDid(CIVIC))?.nousAccount).toBe(walletB);

        // Re-link wallet A at tick 2: ON DUPLICATE KEY UPDATE must refresh created_at
        await store.verifyAndLink({ civicDid: CIVIC, nousAccount: walletA, signature: sigA, tick: 2 });
        expect((await store.getByCivicDid(CIVIC))?.nousAccount).toBe(walletA);

        expect(sqls.some((s) => /created_at\s*=\s*CURRENT_TIMESTAMP\(3\)/i.test(s))).toBe(true);
        expect(sqls.some((s) => /ORDER BY\s+created_at\s+DESC,\s*verified_at_tick\s+DESC\s+LIMIT\s+1/i.test(s))).toBe(true);
    });

    it('property: across arbitrary link/restart sequences, getByCivicDid always resolves the most recently linked wallet', async () => {
        const owner = Wallet.createRandom();
        const wallets = [
            getAddress(Wallet.createRandom().address),
            getAddress(Wallet.createRandom().address),
            getAddress(Wallet.createRandom().address),
        ];
        const sigs = await Promise.all(wallets.map((w) => owner.signMessage(accountLinkMessage(CIVIC, w))));

        await fc.assert(
            fc.asyncProperty(
                fc.array(
                    fc.oneof(
                        fc.record({ kind: fc.constant('link' as const), idx: fc.integer({ min: 0, max: 2 }) }),
                        fc.record({ kind: fc.constant('restart' as const) }),
                    ),
                    { minLength: 1, maxLength: 15 },
                ),
                async (ops) => {
                    const { pool } = makeSqlFaithfulPool();
                    const store = new AccountLinkStore(pool);
                    let bootTick = 0;
                    let expected: string | null = null;

                    for (const op of ops) {
                        if (op.kind === 'restart') {
                            bootTick = 0;
                        } else {
                            bootTick += 1;
                            await store.verifyAndLink({
                                civicDid: CIVIC,
                                nousAccount: wallets[op.idx]!,
                                signature: sigs[op.idx]!,
                                tick: bootTick,
                            });
                            expected = wallets[op.idx]!;
                        }
                        const got = await store.getByCivicDid(CIVIC);
                        expect(got?.nousAccount ?? null).toBe(expected);
                    }
                },
            ),
            { numRuns: 100 },
        );
    });
});

// ── P-GOV-ATOMIC-01 & P-GOV-ATOMIC-02 ─────────────────────────────────────────

describe('P-GOV-ATOMIC-01..02: DB-level atomic tally & ballot-reveal guards', () => {
    const PROPOSER = 'did:noesis:proposer';
    const VOTER = 'did:noesis:voter';
    const NONCE = '0123456789abcdef0123456789abcdef';

    it('rejects second tally (early + DB atomic affectedRows === 0) and emits at most one proposal.tallied', async () => {
        const store = createInMemoryStore('genesis');
        const audit = new AuditChain();
        const registry = new NousRegistry();
        const logos = new LogosEngine();

        await store.insertProposal({
            proposal_id: 'prop-1',
            proposer_did: PROPOSER,
            title_hash: 'a'.repeat(64),
            body_text: JSON.stringify({ id: 'law-1', name: 'Test', description: 'desc', rules: [] }),
            quorum_pct: 50,
            supermajority_pct: 50,
            deadline_tick: 10,
            opened_at_tick: 1,
        });

        await appendProposalTallied(audit, { proposal_id: 'prop-1', currentTick: 15, store, registry, logos });
        expect(audit.all().filter((e) => e.eventType === 'proposal.tallied')).toHaveLength(1);

        // Second call hits early guard (proposal.status !== 'open')
        await expect(
            appendProposalTallied(audit, { proposal_id: 'prop-1', currentTick: 16, store, registry, logos }),
        ).rejects.toMatchObject({ name: 'GovernanceError', code: 'proposal_tallied', httpStatus: 422 });
        expect(audit.all().filter((e) => e.eventType === 'proposal.tallied')).toHaveLength(1);

        // Direct store call hits DB-level WHERE status = 'open' (affectedRows === 0)
        await expect(
            store.updateProposalTallied({ proposal_id: 'prop-1', outcome: 'rejected', tallied_at_tick: 17 }),
        ).rejects.toMatchObject({ name: 'GovernanceError', code: 'proposal_tallied', httpStatus: 422 });
    });

    it('rejects second ballot reveal (early + DB atomic affectedRows === 0) and emits at most one ballot.revealed', async () => {
        const store = createInMemoryStore('genesis');
        const audit = new AuditChain();
        const commitHash = computeCommitHash('yes', NONCE, VOTER);

        await store.insertBallotCommit({
            proposal_id: 'prop-2',
            voter_did: VOTER,
            commit_hash: commitHash,
            committed_tick: 2,
        });

        await appendBallotRevealed(audit, {
            proposal_id: 'prop-2',
            voter_did: VOTER,
            choice: 'yes',
            nonce: NONCE,
            currentTick: 5,
            store,
        });
        expect(audit.all().filter((e) => e.eventType === 'ballot.revealed')).toHaveLength(1);

        // Second call hits early guard (ballotRow.revealed)
        await expect(
            appendBallotRevealed(audit, {
                proposal_id: 'prop-2',
                voter_did: VOTER,
                choice: 'yes',
                nonce: NONCE,
                currentTick: 6,
                store,
            }),
        ).rejects.toMatchObject({ name: 'GovernanceError', code: 'already_revealed', httpStatus: 409 });
        expect(audit.all().filter((e) => e.eventType === 'ballot.revealed')).toHaveLength(1);

        // Direct store call hits DB-level WHERE revealed = 0 (affectedRows === 0)
        await expect(
            store.updateBallotReveal({
                proposal_id: 'prop-2',
                voter_did: VOTER,
                choice: 'yes',
                nonce: NONCE,
                revealed_tick: 7,
            }),
        ).rejects.toMatchObject({ name: 'GovernanceError', code: 'already_revealed', httpStatus: 409 });
    });

    it('asserts SQL WHERE guards AND status = \'open\' and AND revealed = 0', async () => {
        const executed: string[] = [];
        const db: GovernanceDb = {
            execute: async (sql) => {
                executed.push(sql);
                return { affectedRows: 0 };
            },
            query: async () => [],
        };
        const store = new GovernanceStore(db, 'genesis');
        await expect(
            store.updateProposalTallied({ proposal_id: 'p', outcome: 'rejected', tallied_at_tick: 1 }),
        ).rejects.toBeInstanceOf(GovernanceError);
        await expect(
            store.updateBallotReveal({ proposal_id: 'p', voter_did: VOTER, choice: 'yes', nonce: NONCE, revealed_tick: 1 }),
        ).rejects.toBeInstanceOf(GovernanceError);

        expect(executed[0]).toMatch(/AND\s+status\s*=\s*'open'/i);
        expect(executed[1]).toMatch(/AND\s+revealed\s*=\s*0/i);
    });

    it('property: arbitrary sequences of tally & reveal attempts emit each audit event at most once', async () => {
        const commitHash = computeCommitHash('yes', NONCE, VOTER);
        await fc.assert(
            fc.asyncProperty(
                fc.array(fc.constantFrom<'tally' | 'reveal'>('tally', 'reveal'), { minLength: 1, maxLength: 12 }),
                async (ops) => {
                    const store = createInMemoryStore('genesis');
                    const audit = new AuditChain();
                    const registry = new NousRegistry();
                    const logos = new LogosEngine();

                    await store.insertProposal({
                        proposal_id: 'prop-fc',
                        proposer_did: PROPOSER,
                        title_hash: 'b'.repeat(64),
                        body_text: '{}',
                        quorum_pct: 100,
                        supermajority_pct: 50,
                        deadline_tick: 10,
                        opened_at_tick: 1,
                    });
                    await store.insertBallotCommit({
                        proposal_id: 'prop-fc',
                        voter_did: VOTER,
                        commit_hash: commitHash,
                        committed_tick: 2,
                    });

                    let tallyOk = 0;
                    let revealOk = 0;
                    for (const op of ops) {
                        if (op === 'tally') {
                            try {
                                await appendProposalTallied(audit, {
                                    proposal_id: 'prop-fc',
                                    currentTick: 20,
                                    store,
                                    registry,
                                    logos,
                                });
                                tallyOk += 1;
                            } catch (e) {
                                expect(e).toMatchObject({ code: 'proposal_tallied', httpStatus: 422 });
                            }
                        } else {
                            try {
                                await appendBallotRevealed(audit, {
                                    proposal_id: 'prop-fc',
                                    voter_did: VOTER,
                                    choice: 'yes',
                                    nonce: NONCE,
                                    currentTick: 5,
                                    store,
                                });
                                revealOk += 1;
                            } catch (e) {
                                expect(e).toMatchObject({ code: 'already_revealed', httpStatus: 409 });
                            }
                        }
                    }
                    expect(tallyOk).toBeLessThanOrEqual(1);
                    expect(revealOk).toBeLessThanOrEqual(1);
                    expect(audit.all().filter((e) => e.eventType === 'proposal.tallied')).toHaveLength(tallyOk);
                    expect(audit.all().filter((e) => e.eventType === 'ballot.revealed')).toHaveLength(revealOk);
                },
            ),
            { numRuns: 100 },
        );
    });
});

// ── P-NOUSREQ-AUTH-01 ─────────────────────────────────────────────────────────

describe('P-NOUSREQ-AUTH-01: Legacy POST /portal/api/v1/nous/request hardening', () => {
    const HUMAN_A = 'did:noesis:human:alice';
    const HUMAN_B = 'did:noesis:human:bob';
    const REGULAR_NOUS = 'did:civic:noesis:nous:regular';
    const FOUNDING_NOUS = ['did:noesis:sophia', 'did:noesis:hermes', 'did:noesis:themis', 'did:noesis:SOPHIA'] as const;

    function makeRouteApp(ctx: DIDContext | null, ownsResult?: boolean) {
        const inserts: unknown[][] = [];
        const query = vi.fn(async (sql: string, params?: unknown[]) => {
            if (/INSERT/i.test(sql) && params) inserts.push(params);
            return [[] as RowDataPacket[], {}];
        });
        const pool = { query } as unknown as Pool;
        const services: Partial<GridServices> = {
            gridName: 'genesis',
            currentTick: () => 5,
            pool,
            audit: new AuditChain(),
            ...(ownsResult !== undefined
                ? { nousSponsorStore: { owns: vi.fn(async () => ownsResult) } }
                : {}),
        };
        const app = Fastify({ logger: false });
        app.addHook('onRequest', async (req) => { req.didContext = ctx ?? undefined; });
        registerPortalNousApprovalRoutes(app, services as GridServices);
        return { app, inserts };
    }

    it('rejects spoofed operator_did (403), founding Nous (403), and non-owner when nousSponsorStore wired (403)', async () => {
        // 1. Spoofed operator_did
        {
            const { app, inserts } = makeRouteApp({ did: HUMAN_A, tier: 'human_visitor', operatorDid: HUMAN_A }, true);
            const res = await app.inject({
                method: 'POST',
                url: '/portal/api/v1/nous/request',
                payload: { type: 'A', nous_did: REGULAR_NOUS, operator_did: HUMAN_B, civic_oath_signature: '0xsig' },
            });
            expect(res.statusCode).toBe(403);
            expect(res.json().error).toBe('operator_did_mismatch');
            expect(inserts).toHaveLength(0);
            await app.close();
        }

        // 2. Founding Nous rejected even by matching owner
        for (const founding of FOUNDING_NOUS) {
            const { app, inserts } = makeRouteApp({ did: HUMAN_A, tier: 'human_visitor', operatorDid: HUMAN_A }, true);
            const res = await app.inject({
                method: 'POST',
                url: '/portal/api/v1/nous/request',
                payload: { type: 'A', nous_did: founding, operator_did: HUMAN_A, civic_oath_signature: '0xsig' },
            });
            expect(res.statusCode).toBe(403);
            expect(res.json().error).toBe('founding_nous_forbidden');
            expect(inserts).toHaveLength(0);
            await app.close();
        }

        // 3. Non-owner rejected when nousSponsorStore is wired
        {
            const { app, inserts } = makeRouteApp({ did: HUMAN_A, tier: 'human_visitor', operatorDid: HUMAN_A }, false);
            const res = await app.inject({
                method: 'POST',
                url: '/portal/api/v1/nous/request',
                payload: { type: 'A', nous_did: REGULAR_NOUS, operator_did: HUMAN_A, civic_oath_signature: '0xsig' },
            });
            expect(res.statusCode).toBe(403);
            expect(res.json().error).toBe('not_owner');
            expect(inserts).toHaveLength(0);
            await app.close();
        }
    });

    it('property: accepts Type A request iff non-founding, operator_did matches verified session, and sponsor owns Nous', async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.constantFrom(HUMAN_A, HUMAN_B),
                fc.constantFrom(HUMAN_A, HUMAN_B),
                fc.boolean(),
                fc.boolean(),
                async (sessionDid, claimedOp, isFounding, isOwner) => {
                    const nousDid = isFounding ? 'did:noesis:sophia' : REGULAR_NOUS;
                    const { app, inserts } = makeRouteApp(
                        { did: sessionDid, tier: 'human_visitor', operatorDid: sessionDid },
                        isOwner,
                    );
                    try {
                        const res = await app.inject({
                            method: 'POST',
                            url: '/portal/api/v1/nous/request',
                            payload: {
                                type: 'A',
                                nous_did: nousDid,
                                operator_did: claimedOp,
                                civic_oath_signature: '0xsig',
                            },
                        });
                        const shouldAccept = !isFounding && claimedOp === sessionDid && isOwner;
                        if (shouldAccept) {
                            expect(res.statusCode).toBe(201);
                            expect(inserts.length).toBeGreaterThan(0);
                        } else {
                            expect(res.statusCode).toBe(403);
                            expect(inserts).toHaveLength(0);
                        }
                    } finally {
                        await app.close();
                    }
                },
            ),
            { numRuns: 60 },
        );
    });
});
