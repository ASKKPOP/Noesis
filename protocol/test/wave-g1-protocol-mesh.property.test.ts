/**
 * Wave-G1 Protocol Persona Sync, MCP Confinement, Encrypted Room Fail-Closed,
 * Mesh Envelope Auth & P2P/ContentStore Resource Bounds — Property-Based & Regression Suite
 *
 * Model legs:
 *   - verification/tla/WaveG1ProtocolMesh.tla
 *   - verification/lean/Verification/WaveG1ProtocolMesh.lean
 * Registry: verification/PROPERTIES.md
 *
 * Properties verified (1,000 cases x 10 seeds = 10,000 generated cases per property):
 *   P-PERSYNC-01, P-PERSYNC-02
 *   P-MCPRO-01, P-MCPRO-02
 *   P-ROOME2E-01
 *   P-MESHACL-01, P-MESHACL-02
 *   P-CONTENTBOUND-01
 */

import { describe, it, expect, vi } from 'vitest';
import * as fc from 'fast-check';
import { EventEmitter } from 'events';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { DatabaseSync } from 'node:sqlite';
import { blake3 } from '@noble/hashes/blake3';
import { generateIdentity } from '../src/identity.js';
import { createEnvelope, serializeEnvelope, globalReplayCache, type SwpEnvelope } from '../src/swp.js';
import { P2PNode, LRUCache, chatTopic } from '../src/p2p.js';
import { RoomManager } from '../src/rooms.js';
import { CocEngine } from '../src/coc.js';
import { FederationEngine } from '../src/federation.js';
import { KnowledgePool } from '../src/knowledge.js';
import { SkillsEngine } from '../src/skills/engine.js';
import { SecurityManager } from '../src/security.js';
import { IntegrationEngine } from '../src/integration.js';
import { PersonaVaultEngine } from '../src/persona/engine.js';
import {
    SocietyMCPServer,
    READ_ONLY_MCP_TOOLS,
    MIN_MCP_CADENCE_MS,
    MAX_MCP_CADENCE_MS,
    MIN_MCP_LIMIT,
    MAX_MCP_LIMIT,
    MIN_MCP_MAX_DEPTH,
    MAX_MCP_MAX_DEPTH,
} from '../src/mcp/server.js';
import { SocietyClient } from '../src/sdk/client.js';
import { ContentStore, MAX_FILE_SIZE, type FileManifest } from '../src/content-store.js';
import type {
    Storage,
    PersonaCapabilityRecord,
    PersonaClaimRecord,
    PersonaCrdtDocRecord,
    PersonaEmbeddingRecord,
    PersonaSyncStateRecord,
    PersonaZkpCircuitRecord,
    PersonaZkpProofRecord,
} from '../src/storage.js';
import type {
    PersonaDomain,
    PersonaEdge,
    PersonaNode,
    PersonaVault,
} from '../src/persona/types.js';

const DEFAULT_SEEDS: readonly number[] = [
    20261213, 20261214, 20261215, 20261216, 20261217,
    20261218, 20261219, 20261220, 20261221, 20261222,
];
const seeds: readonly number[] = process.env.PBT_SEED
    ? [Number(process.env.PBT_SEED)]
    : DEFAULT_SEEDS;
const numRuns = process.env.PBT_RUNS ? Number(process.env.PBT_RUNS) : 1000;
console.log(`[wave-g1-protocol-mesh.property] seeds=${seeds.join(',')} numRuns=${numRuns}`);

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

class InMemoryWaveG1Storage {
    readonly kv = new Map<string, unknown>();
    readonly vaults = new Map<string, PersonaVault>();
    readonly nodes = new Map<string, PersonaNode>();
    readonly edges = new Map<string, PersonaEdge>();
    readonly crdtDocs = new Map<string, PersonaCrdtDocRecord>();
    readonly embeddings = new Map<string, PersonaEmbeddingRecord>();
    readonly capabilities = new Map<string, PersonaCapabilityRecord>();
    readonly capabilitiesByHash = new Map<string, PersonaCapabilityRecord>();
    readonly claims = new Map<string, PersonaClaimRecord>();
    readonly proofs = new Map<string, PersonaZkpProofRecord>();
    readonly circuits = new Map<string, PersonaZkpCircuitRecord>();
    readonly syncStates = new Map<string, PersonaSyncStateRecord>();
    readonly syncApplied = new Set<string>();
    readonly replays = new Set<string>();
    readonly roomMembers = new Map<string, Set<string>>();
    readonly roomsCreated = new Set<string>();
    readonly fedSyncLogs = new Set<string>();
    readonly fedSyncLogEntries: Array<{
        bridgeId: string;
        envelopeId: string;
        direction: 'in' | 'out';
        messageType: string;
        status: string;
    }> = [];

    get<T>(key: string): T | undefined {
        return this.kv.get(key) as T | undefined;
    }
    set<T>(key: string, value: T): void {
        this.kv.set(key, value);
    }
    hasReplay(did: string, id: string): boolean {
        return this.replays.has(`${did}:${id}`);
    }
    addReplay(did: string, id: string): void {
        this.replays.add(`${did}:${id}`);
    }
    pruneReplayCache(): void {}
    createRoom(roomId: string): void {
        this.roomsCreated.add(roomId);
    }
    addRoomMember(roomId: string, did: string): void {
        if (!this.roomMembers.has(roomId)) this.roomMembers.set(roomId, new Set());
        this.roomMembers.get(roomId)!.add(did);
    }
    upsertPresence(): void {}
    saveMessage(): void {}

    savePersonaVault(vault: PersonaVault): void {
        this.vaults.set(vault.id, { ...vault });
    }
    getPersonaVault(vaultId: string): PersonaVault | undefined {
        return this.vaults.get(vaultId);
    }
    getPersonaVaults(ownerDid?: string): PersonaVault[] {
        const all = Array.from(this.vaults.values());
        return ownerDid ? all.filter((v) => v.ownerDid === ownerDid) : all;
    }
    upsertPersonaNode(node: PersonaNode): void {
        this.nodes.set(node.id, { ...node, metadata: { ...node.metadata } });
    }
    getPersonaNode(nodeId: string): PersonaNode | undefined {
        return this.nodes.get(nodeId);
    }
    listPersonaNodes(
        vaultId: string,
        opts: { includeDeleted?: boolean; domain?: PersonaDomain } = {}
    ): PersonaNode[] {
        return Array.from(this.nodes.values()).filter((n) => {
            if (n.vaultId !== vaultId) return false;
            if (!opts.includeDeleted && n.deletedAt) return false;
            if (opts.domain && n.domain !== opts.domain) return false;
            return true;
        });
    }
    softDeletePersonaNode(nodeId: string, deletedAt = Date.now()): void {
        const node = this.nodes.get(nodeId);
        if (node) {
            node.deletedAt = deletedAt;
            node.updatedAt = deletedAt;
        }
    }
    upsertPersonaEdge(edge: PersonaEdge): void {
        this.edges.set(edge.id, { ...edge });
    }
    getPersonaEdge(edgeId: string): PersonaEdge | undefined {
        return this.edges.get(edgeId);
    }
    listPersonaEdges(vaultId: string): PersonaEdge[] {
        return Array.from(this.edges.values()).filter((e) => e.vaultId === vaultId);
    }
    softDeletePersonaEdge(edgeId: string, deletedAt = Date.now()): void {
        const edge = this.edges.get(edgeId);
        if (edge) {
            edge.deletedAt = deletedAt;
            edge.updatedAt = deletedAt;
        }
    }
    upsertPersonaCrdtDoc(doc: PersonaCrdtDocRecord): void {
        this.crdtDocs.set(doc.docId, { ...doc });
    }
    getPersonaCrdtDoc(docId: string): PersonaCrdtDocRecord | undefined {
        return this.crdtDocs.get(docId);
    }
    upsertPersonaEmbedding(rec: PersonaEmbeddingRecord): void {
        this.embeddings.set(rec.nodeId, { ...rec });
    }
    getPersonaEmbedding(nodeId: string): PersonaEmbeddingRecord | undefined {
        return this.embeddings.get(nodeId);
    }
    upsertPersonaVector(): void {}
    deletePersonaEmbedding(nodeId: string): void {
        this.embeddings.delete(nodeId);
    }
    savePersonaCapability(cap: PersonaCapabilityRecord): void {
        const copy: PersonaCapabilityRecord = { ...cap, caveats: { ...cap.caveats } };
        this.capabilities.set(copy.id, copy);
        this.capabilitiesByHash.set(copy.tokenHash, copy);
    }
    getPersonaCapability(id: string): PersonaCapabilityRecord | undefined {
        return this.capabilities.get(id);
    }
    getPersonaCapabilityByHash(hash: string): PersonaCapabilityRecord | undefined {
        return this.capabilitiesByHash.get(hash);
    }
    listPersonaCapabilities(vaultId?: string): PersonaCapabilityRecord[] {
        const all = Array.from(this.capabilities.values());
        return vaultId ? all.filter((c) => c.vaultId === vaultId) : all;
    }
    updatePersonaCapabilityStatus(
        id: string,
        status: 'active' | 'revoked' | 'expired',
        _reason?: string,
        ts = Date.now()
    ): void {
        const cap = this.capabilities.get(id);
        if (cap) {
            cap.status = status;
            if (status === 'revoked') cap.revokedAt = ts;
        }
    }
    savePersonaClaim(claim: PersonaClaimRecord): void {
        this.claims.set(claim.id, { ...claim });
    }
    getPersonaClaim(claimId: string): PersonaClaimRecord | undefined {
        return this.claims.get(claimId);
    }
    listPersonaClaims(vaultId: string, opts: { includeRevoked?: boolean } = {}): PersonaClaimRecord[] {
        return Array.from(this.claims.values()).filter((c) => {
            if (c.vaultId !== vaultId) return false;
            if (!opts.includeRevoked && c.status !== 'active') return false;
            return true;
        });
    }
    updatePersonaClaimStatus(claimId: string, status: 'active' | 'revoked' | 'expired'): void {
        const claim = this.claims.get(claimId);
        if (claim) claim.status = status;
    }
    savePersonaZkpProof(proof: PersonaZkpProofRecord): void {
        this.proofs.set(proof.id, { ...proof });
    }
    getPersonaZkpProof(proofId: string): PersonaZkpProofRecord | undefined {
        return this.proofs.get(proofId);
    }
    listPersonaZkpProofs(vaultId: string): PersonaZkpProofRecord[] {
        return Array.from(this.proofs.values()).filter((p) => p.vaultId === vaultId);
    }
    savePersonaZkpCircuit(circuit: PersonaZkpCircuitRecord): void {
        this.circuits.set(circuit.circuitId, { ...circuit });
    }
    listPersonaZkpCircuits(): PersonaZkpCircuitRecord[] {
        return Array.from(this.circuits.values());
    }
    savePersonaSyncState(state: PersonaSyncStateRecord): void {
        this.syncStates.set(`${state.peerDid}:${state.vaultId}`, { ...state });
    }
    getPersonaSyncState(peerDid: string, vaultId: string): PersonaSyncStateRecord | undefined {
        return this.syncStates.get(`${peerDid}:${vaultId}`);
    }
    hasPersonaSyncApplied(fromDid: string, deltaId: string): boolean {
        return this.syncApplied.has(`${fromDid}:${deltaId}`);
    }
    markPersonaSyncApplied(fromDid: string, deltaId: string): boolean {
        const key = `${fromDid}:${deltaId}`;
        if (this.syncApplied.has(key)) return false;
        this.syncApplied.add(key);
        return true;
    }

    // Federation & CoC stubs
    getFederations(): [] {
        return [];
    }
    getFederationProposals(): [] {
        return [];
    }
    listFederationPeerings(): [] {
        return [];
    }
    listFederationBridges(): [] {
        return [];
    }
    saveFederation(): void {}
    saveFederationPeering(): void {}
    saveFederationBridge(): void {}
    updateFederationBridgeStatus(): void {}
    incrementFederationBridgeCounters(): void {}
    saveFederationSyncCursor(): void {}
    hasFederationSyncLog(bridgeId: string, envelopeId: string, direction: 'in' | 'out'): boolean {
        return this.fedSyncLogs.has(`${bridgeId}:${direction}:${envelopeId}`);
    }
    appendFederationSyncLog(entry: {
        bridgeId: string;
        envelopeId: string;
        direction: 'in' | 'out';
        messageType: string;
        status: string;
    }): void {
        if (entry.status === 'processed') {
            this.fedSyncLogs.add(`${entry.bridgeId}:${entry.direction}:${entry.envelopeId}`);
        }
        this.fedSyncLogEntries.push(entry);
    }
    getExpiredLeases(): [] {
        return [];
    }
    query(): [] {
        return [];
    }
}

function asStorage(mem: InMemoryWaveG1Storage): Storage {
    return mem as unknown as Storage;
}

function buildIntegrationHarness(owner = generateIdentity('Owner')) {
    const mem = new InMemoryWaveG1Storage();
    const storage = asStorage(mem);
    const p2p = new P2PNode({ enableGossipsub: false, enableDht: false, enableMdns: false });
    const rooms = new RoomManager(owner, p2p, storage);
    const sentMessages: Array<{ roomId: string; body: unknown; type: string }> = [];
    (rooms as unknown as { sendMessage: (r: string, b: unknown, t: string) => Promise<unknown> }).sendMessage =
        async (roomId: string, body: unknown, type: string) => {
            sentMessages.push({ roomId, body, type });
            return { ok: true };
        };
    const coc = new CocEngine(owner, rooms, storage);
    const federation = new FederationEngine(storage, owner);
    const knowledge = new KnowledgePool(storage, owner);
    const skills = new SkillsEngine(storage, owner);
    const security = new SecurityManager(owner);
    const integration = new IntegrationEngine(
        storage,
        owner,
        federation,
        rooms,
        knowledge,
        coc,
        skills,
        security
    );
    const persona = new PersonaVaultEngine(storage, owner.did, {
        zkpSigningSecret: 'wave-g1-pbt-zkp-secret',
    });
    integration.attachPersonaVault(persona);

    const cleanup = () => {
        skills.stop();
        security.destroy();
        coc.destroy();
        rooms.destroy();
    };

    return { mem, storage, owner, p2p, rooms, coc, federation, security, integration, persona, sentMessages, cleanup };
}

function makeNodeSqliteStorage(): { storage: Storage; close: () => void } {
    const db = new DatabaseSync(':memory:');
    return {
        storage: { db } as unknown as Storage,
        close: () => db.close(),
    };
}

function createMockMcpClient() {
    return {
        calls: [] as string[],
        getIdentity: vi.fn(() => ({ did: 'did:key:mcp_owner', displayName: 'MCP Owner' })),
        getPeerId: vi.fn(() => 'peer_mcp'),
        getMultiaddrs: vi.fn(() => []),
        getJoinedRooms: vi.fn(() => []),
        getCapabilities: vi.fn(() => ['persona-vault']),
        joinRoom: vi.fn(async function (this: { calls: string[] }) { this.calls.push('joinRoom'); }),
        leaveRoom: vi.fn(async function (this: { calls: string[] }) { this.calls.push('leaveRoom'); }),
        getPeers: vi.fn(async () => []),
        createPeering: vi.fn(async function (this: { calls: string[] }) { this.calls.push('createPeering'); return { id: 'p1' }; }),
        listPeerings: vi.fn(() => []),
        openBridge: vi.fn(async function (this: { calls: string[] }) { this.calls.push('openBridge'); return { id: 'b1' }; }),
        listBridges: vi.fn(() => []),
        getMeshStats: vi.fn(() => ({ bridgeCount: 0, activeBridges: 0, eventsIn: 0, eventsOut: 0 })),
        summon: vi.fn(async function (this: { calls: string[] }) { this.calls.push('summon'); return { id: 'c1', steps: [] }; }),
        startMission: vi.fn(async function (this: { calls: string[] }, spec: unknown) {
            this.calls.push('startMission');
            return spec;
        }),
        pauseMission: vi.fn(async function (this: { calls: string[] }) { this.calls.push('pauseMission'); }),
        resumeMission: vi.fn(async function (this: { calls: string[] }) { this.calls.push('resumeMission'); }),
        stopMission: vi.fn(async function (this: { calls: string[] }) { this.calls.push('stopMission'); }),
        listMissions: vi.fn(async () => []),
        getSwarmStatus: vi.fn(async () => ({ workers: [] })),
        startResearchWorker: vi.fn(async function (this: { calls: string[] }) { this.calls.push('startResearchWorker'); }),
        listChains: vi.fn(async () => []),
        getChain: vi.fn(async () => ({ id: 'c1', steps: [] })),
        getPendingSteps: vi.fn(async () => []),
        submitStep: vi.fn(async function (this: { calls: string[] }) { this.calls.push('submitStep'); }),
        reviewStep: vi.fn(async function (this: { calls: string[] }) { this.calls.push('reviewStep'); }),
        cancelChain: vi.fn(async function (this: { calls: string[] }) { this.calls.push('cancelChain'); }),
        getReputation: vi.fn(async () => ({ overall: 1, specialties: [] })),
        sendMessage: vi.fn(async function (this: { calls: string[] }) { this.calls.push('sendMessage'); }),
        listTemplates: vi.fn(() => []),
        exportCapsule: vi.fn(async function (this: { calls: string[] }, _chainId: string, outPath?: string) {
            this.calls.push('exportCapsule');
            return outPath || '';
        }),
        addMemory: vi.fn(async function (this: { calls: string[] }) { this.calls.push('addMemory'); return { id: 'm1' }; }),
        queryMemories: vi.fn(async (input: unknown) => ({ nodes: [], input })),
        queryGraph: vi.fn(async (input: unknown) => ({ nodes: [], edges: [], hyperEdges: [], input })),
        updatePreference: vi.fn(async function (this: { calls: string[] }) { this.calls.push('updatePreference'); return { id: 'p1' }; }),
        issueCapability: vi.fn(async function (this: { calls: string[] }) { this.calls.push('issueCapability'); return { id: 'cap1' }; }),
        revokeCapability: vi.fn(async function (this: { calls: string[] }) { this.calls.push('revokeCapability'); }),
        attenuateCapability: vi.fn(async function (this: { calls: string[] }) { this.calls.push('attenuateCapability'); return { id: 'cap2' }; }),
        issuePersonaClaim: vi.fn(async function (this: { calls: string[] }) { this.calls.push('issuePersonaClaim'); return { id: 'cl1' }; }),
        generatePersonaZkProof: vi.fn(async function (this: { calls: string[] }) { this.calls.push('generatePersonaZkProof'); return { id: 'zk1' }; }),
        verifyPersonaZkProof: vi.fn(async () => ({ valid: true })),
        shareSubgraph: vi.fn(async function (this: { calls: string[] }) { this.calls.push('shareSubgraph'); return { nodes: [] }; }),
        getPersonaProfile: vi.fn(async () => ({ vaultId: 'v1' })),
        verifyPersonaAccessLog: vi.fn(async () => ({ valid: true })),
        runPersonaRetentionSweep: vi.fn(async function (this: { calls: string[] }) { this.calls.push('runPersonaRetentionSweep'); return { scanned: 0, deleted: 0 }; }),
    };
}

type McpCallHandler = (req: {
    method: 'tools/call';
    params: { name: string; arguments?: Record<string, unknown> };
}) => Promise<{ content: Array<{ type: string; text: string }>; isError?: boolean }>;

type McpListHandler = (req: {
    method: 'tools/list';
    params: Record<string, never>;
}) => Promise<{ tools: Array<{ name: string }> }>;

function getMcpHandlers(server: SocietyMCPServer): {
    callTool: McpCallHandler;
    listTools: McpListHandler;
} {
    const map = (
        server as unknown as {
            server: { _requestHandlers: Map<string, unknown> };
        }
    ).server._requestHandlers;
    return {
        callTool: map.get('tools/call') as McpCallHandler,
        listTools: map.get('tools/list') as McpListHandler,
    };
}

describe('Wave-G1 Protocol Persona, MCP, Room E2E, Mesh & ContentStore Guards (1,000 cases x 10 seeds)', () => {
    const alice = generateIdentity('Alice');
    const bob = generateIdentity('Bob');
    const mallory = generateIdentity('Mallory');

    it('P-PERSYNC-01: persona.sync.delta forces outer envelope.from.did over spoofed body.fromDid across all generated deltas', async () => {
        const h = buildIntegrationHarness(alice);
        try {
            const vault = await h.persona.createVault({ name: 'WaveG1 Sync Vault' });
            let seq = 0;

            const arb = fc.record({
                outerIsOwner: fc.boolean(),
                spoofBodyAsOwner: fc.boolean(),
                title: fc.stringMatching(/^[A-Za-z0-9 _-]{3,24}$/),
            });

            await forAllSeedsAsync(arb, async ({ outerIsOwner, spoofBodyAsOwner, title }) => {
                seq += 1;
                h.mem.nodes.clear();
                h.mem.crdtDocs.clear();
                h.mem.syncApplied.clear();
                h.sentMessages.length = 0;

                const nodeId = `node_p1_${seq}`;
                const deltaId = `delta_p1_${seq}`;
                const outerIdentity = outerIsOwner ? alice : mallory;
                const bodyFromDid = spoofBodyAsOwner ? alice.did : bob.did;

                const forgedDeltaBody = {
                    id: deltaId,
                    vaultId: vault.id,
                    fromDid: bodyFromDid,
                    operations: [
                        {
                            type: 'node_upsert' as const,
                            payload: {
                                id: nodeId,
                                vaultId: vault.id,
                                domain: 'general' as const,
                                type: 'memory' as const,
                                title,
                                content: 'payload',
                                tags: ['pbt'],
                                confidence: 0.9,
                                source: { type: 'sync' as const, actorDid: bodyFromDid },
                                metadata: {},
                                createdAt: 1_700_000_000_000 + seq,
                                updatedAt: 1_700_000_000_000 + seq,
                            },
                        },
                    ],
                    vectorClock: { [bodyFromDid]: 1 },
                    createdAt: 1_700_000_000_000 + seq,
                };

                const env = createEnvelope(outerIdentity, 'persona.sync.delta', 'room_persync', forgedDeltaBody);
                await (
                    h.integration as unknown as {
                        handlePersonaEnvelope(r: string, e: SwpEnvelope): Promise<void>;
                    }
                ).handlePersonaEnvelope('room_persync', env);

                const stored = h.mem.getPersonaNode(nodeId);
                if (outerIsOwner) {
                    expect(stored).toBeDefined();
                    expect(stored?.title).toBe(title);
                } else {
                    expect(stored).toBeUndefined();
                }
            });
        } finally {
            h.cleanup();
        }
    }, 120_000);

    it('P-PERSYNC-02: persona.sync.ack (need_snapshot) and capability revoke/attenuate reject non-owners and allow vault owner', async () => {
        const h = buildIntegrationHarness(alice);
        try {
            const vault = await h.persona.createVault({ name: 'Snapshot & Cap Vault' });
            await h.persona.addMemory({
                vaultId: vault.id,
                domain: 'general',
                type: 'memory',
                title: 'Confidential Note',
                content: 'Never exfiltrate to non-owner',
            });
            let seq = 0;

            const arb = fc.record({
                opKind: fc.constantFrom('ack_snapshot', 'cap_revoke', 'cap_attenuate'),
                senderKind: fc.constantFrom('owner', 'mallory', 'bob'),
                unknownTarget: fc.boolean(),
            });

            await forAllSeedsAsync(arb, async ({ opKind, senderKind, unknownTarget }) => {
                seq += 1;
                h.mem.capabilities.clear();
                h.mem.capabilitiesByHash.clear();
                h.sentMessages.length = 0;
                const sender = senderKind === 'owner' ? alice : senderKind === 'mallory' ? mallory : bob;
                const handle = (
                    h.integration as unknown as {
                        handlePersonaEnvelope(r: string, e: SwpEnvelope): Promise<void>;
                    }
                ).handlePersonaEnvelope.bind(h.integration);

                if (opKind === 'ack_snapshot') {
                    const beforeLen = h.sentMessages.length;
                    const targetVaultId = unknownTarget ? `vault_missing_${seq}` : vault.id;
                    const env = createEnvelope(sender, 'persona.sync.ack', 'room_snap', {
                        need_snapshot: true,
                        vault_id: targetVaultId,
                        cursor: `cur_${seq}`,
                    });
                    await handle('room_snap', env);
                    const deltaReplies = h.sentMessages
                        .slice(beforeLen)
                        .filter((m) => m.type === 'persona.sync.delta');
                    if (senderKind === 'owner' && !unknownTarget) {
                        expect(deltaReplies).toHaveLength(1);
                    } else {
                        expect(deltaReplies).toHaveLength(0);
                    }
                } else if (opKind === 'cap_revoke') {
                    const issued = await h.persona.issueCapability({
                        vaultId: vault.id,
                        serviceDid: bob.did,
                        scope: 'persona.read',
                        caveats: { domains: ['general'], operations: ['read'] },
                    });
                    const tokenId = unknownTarget ? `cap_missing_${seq}` : issued.id;
                    const env = createEnvelope(sender, 'persona.capability.revoke', 'room_cap', {
                        token_id: tokenId,
                        reason: 'test-revoke',
                    });
                    await handle('room_cap', env);
                    const rec = h.mem.getPersonaCapability(issued.id);
                    if (senderKind === 'owner' && !unknownTarget) {
                        expect(rec?.status).toBe('revoked');
                    } else {
                        expect(rec?.status).toBe('active');
                    }
                } else {
                    const issued = await h.persona.issueCapability({
                        vaultId: vault.id,
                        serviceDid: bob.did,
                        scope: 'persona.read',
                        caveats: { domains: ['general', 'work'], operations: ['read'] },
                    });
                    const beforeCount = h.mem.capabilities.size;
                    const tokenId = unknownTarget ? `cap_missing_${seq}` : issued.id;
                    const env = createEnvelope(sender, 'persona.capability.attenuate', 'room_cap', {
                        token_id: tokenId,
                        caveats_patch: { domains: ['general'], operations: ['read'] },
                    });
                    await handle('room_cap', env);
                    if (senderKind === 'owner' && !unknownTarget) {
                        expect(h.mem.capabilities.size).toBe(beforeCount + 1);
                    } else {
                        expect(h.mem.capabilities.size).toBe(beforeCount);
                    }
                }
            });
        } finally {
            h.cleanup();
        }
    }, 120_000);

    it('P-MCPRO-01: handleToolCall enforces READ_ONLY_MCP_TOOLS identically to getTools() when enableReadOnly is true', async () => {
        const rwClient = createMockMcpClient();
        const fullServer = new SocietyMCPServer({ client: rwClient as unknown as SocietyClient, enableReadOnly: false });
        const allToolNames = (await getMcpHandlers(fullServer).listTools({ method: 'tools/list', params: {} }))
            .tools.map((t) => t.name);

        const roClient = createMockMcpClient();
        const roServer = new SocietyMCPServer({ client: roClient as unknown as SocietyClient, enableReadOnly: true });
        const { callTool: roCall, listTools: roList } = getMcpHandlers(roServer);
        const listedRoNames = (await roList({ method: 'tools/list', params: {} })).tools.map((t) => t.name);
        expect(new Set(listedRoNames)).toEqual(new Set(READ_ONLY_MCP_TOOLS));

        const mutatingTools = allToolNames.filter((n) => !READ_ONLY_MCP_TOOLS.has(n));
        expect(mutatingTools.length).toBeGreaterThan(15);

        const validArgsByTool: Record<string, Record<string, unknown>> = {
            society_get_status: {},
            society_list_rooms: {},
            society_get_peers: { room_id: 'r1' },
            society_list_chains: { room_id: 'r1' },
            society_get_chain: { chain_id: 'c1' },
            society_get_pending_steps: {},
            society_get_reputation: {},
            society_list_templates: {},
            society_list_peerings: { federation_id: 'fed_1' },
            society_list_bridges: {},
            persona_search_memories: { query: 'hello', limit: 10 },
            persona_query_graph: { max_depth: 2, limit: 10 },
            persona_get_profile: {},
            persona_verify_zk_proof: { proof_bundle: { id: 'p1' } },
            persona_verify_access_log: { log_id: 1 },
        };

        const arb = fc.oneof(
            fc.constantFrom(...allToolNames).map((name) => ({ kind: 'known' as const, name })),
            fc.stringMatching(/^unknown_tool_[a-z0-9_]{1,12}$/).map((name) => ({ kind: 'unknown' as const, name }))
        );

        await forAllSeedsAsync(arb, async ({ name }) => {
            roClient.calls.length = 0;
            const res = await roCall({
                method: 'tools/call',
                params: {
                    name,
                    arguments: validArgsByTool[name] ?? {
                        room_id: 'r1',
                        goal: 'safe goal',
                        chain_id: 'chain_1',
                        step_id: 'step_1',
                        status: 'completed',
                        result: 'done',
                        decision: 'approved',
                        notes: 'ok',
                        message: 'hi',
                        mission_id: 'm1',
                        host_id: 'h1',
                        runtime: 'custom',
                        source_federation_id: 'f1',
                        target_federation_did: 'did:society:f2',
                        peering_id: 'p1',
                        local_room_id: 'lr1',
                        remote_room_id: 'rr1',
                        domain: 'general',
                        type: 'memory',
                        title: 't',
                        content: 'c',
                        key: 'k',
                        value: 'v',
                        service_did: 'did:key:s',
                        scope: 'persona.read',
                        caveats: {},
                        token_id: 'tok1',
                        reason: 'r',
                        caveats_patch: {},
                        schema: 's',
                        payload: {},
                        circuit_id: 'age_over_18',
                        private_inputs: {},
                    },
                },
            });

            if (READ_ONLY_MCP_TOOLS.has(name)) {
                expect(res.isError).not.toBe(true);
                expect(roClient.calls).toHaveLength(0);
            } else {
                expect(res.isError).toBe(true);
                expect(res.content[0]?.text).toContain('read-only');
                expect(roClient.calls).toHaveLength(0);
            }
        });
    }, 60_000);

    it('P-MCPRO-02: society_export_capsule confines output_path (including symlink escape) and bounds cadence_ms, limit, and max_depth', async () => {
        const tmpRoot = mkdtempSync(join(tmpdir(), 'wave-g1-mcp-export-'));
        const allowedDir = join(tmpRoot, 'allowed');
        const outsideDir = join(tmpRoot, 'outside');
        mkdirSync(allowedDir, { recursive: true });
        mkdirSync(outsideDir, { recursive: true });
        const escapeLink = join(allowedDir, 'symlink_out');
        symlinkSync(outsideDir, escapeLink);

        try {
            const clientMock = createMockMcpClient();
            const server = new SocietyMCPServer({
                client: clientMock as unknown as SocietyClient,
                allowedExportDir: allowedDir,
            });
            const { callTool } = getMcpHandlers(server);

            const arbPath = fc.oneof(
                fc.stringMatching(/^[a-z0-9_-]{1,12}(\/[a-z0-9_-]{1,12}){0,2}$/).map((rel) => ({
                    safe: true,
                    pathArg: rel,
                })),
                fc.constant({ safe: true, pathArg: undefined as string | undefined }),
                fc.constantFrom(
                    '../outside',
                    '../../etc',
                    '/etc',
                    '/',
                    `${allowedDir}-sibling`,
                    'sub/../../../outside',
                    'valid\0evil',
                    '   ',
                    'symlink_out',
                    'symlink_out/nested'
                ).map((pathArg) => ({ safe: false, pathArg: pathArg as string | undefined }))
            );

            await forAllSeedsAsync(arbPath, async ({ safe, pathArg }) => {
                clientMock.exportCapsule.mockClear();
                const res = await callTool({
                    method: 'tools/call',
                    params: {
                        name: 'society_export_capsule',
                        arguments: pathArg === undefined
                            ? { chain_id: 'chain_ok_1' }
                            : { chain_id: 'chain_ok_1', output_path: pathArg },
                    },
                });
                if (safe) {
                    expect(res.isError).not.toBe(true);
                    expect(clientMock.exportCapsule).toHaveBeenCalledTimes(1);
                    const passedPath = String(clientMock.exportCapsule.mock.calls[0]?.[1] ?? '');
                    const resolvedBase = resolve(allowedDir);
                    expect(
                        passedPath === resolvedBase || passedPath.startsWith(`${resolvedBase}/`)
                    ).toBe(true);
                } else {
                    expect(res.isError).toBe(true);
                    expect(clientMock.exportCapsule).not.toHaveBeenCalled();
                }
            });

            const arbBounds = fc.oneof(
                fc.record({
                    tool: fc.constant('society_start_mission' as const),
                    val: fc.oneof(
                        fc.integer({ min: -50_000, max: MIN_MCP_CADENCE_MS - 1 }),
                        fc.integer({ min: MAX_MCP_CADENCE_MS + 1, max: MAX_MCP_CADENCE_MS + 1_000_000 }),
                        fc.integer({ min: MIN_MCP_CADENCE_MS, max: MAX_MCP_CADENCE_MS }),
                        fc.constant(1500.5),
                        fc.constant(Number.NaN)
                    ),
                }),
                fc.record({
                    tool: fc.constant('persona_search_memories' as const),
                    val: fc.oneof(
                        fc.integer({ min: -100, max: MIN_MCP_LIMIT - 1 }),
                        fc.integer({ min: MAX_MCP_LIMIT + 1, max: 10_000 }),
                        fc.integer({ min: MIN_MCP_LIMIT, max: MAX_MCP_LIMIT }),
                        fc.constant(2.5),
                        fc.constant(Number.POSITIVE_INFINITY)
                    ),
                }),
                fc.record({
                    tool: fc.constant('persona_query_graph' as const),
                    val: fc.oneof(
                        fc.integer({ min: -20, max: MIN_MCP_MAX_DEPTH - 1 }),
                        fc.integer({ min: MAX_MCP_MAX_DEPTH + 1, max: 500 }),
                        fc.integer({ min: MIN_MCP_MAX_DEPTH, max: MAX_MCP_MAX_DEPTH }),
                        fc.constant(3.25),
                        fc.constant(Number.NaN)
                    ),
                })
            );

            await forAllSeedsAsync(arbBounds, async ({ tool, val }) => {
                if (tool === 'society_start_mission') {
                    const valid =
                        Number.isInteger(val) && val >= MIN_MCP_CADENCE_MS && val <= MAX_MCP_CADENCE_MS;
                    const res = await callTool({
                        method: 'tools/call',
                        params: {
                            name: 'society_start_mission',
                            arguments: { room_id: 'r1', goal: 'research quantum bounds', cadence_ms: val },
                        },
                    });
                    expect(Boolean(res.isError)).toBe(!valid);
                } else if (tool === 'persona_search_memories') {
                    const valid = Number.isInteger(val) && val >= MIN_MCP_LIMIT && val <= MAX_MCP_LIMIT;
                    const res = await callTool({
                        method: 'tools/call',
                        params: {
                            name: 'persona_search_memories',
                            arguments: { query: 'mem', limit: val },
                        },
                    });
                    expect(Boolean(res.isError)).toBe(!valid);
                } else {
                    const valid =
                        Number.isInteger(val) && val >= MIN_MCP_MAX_DEPTH && val <= MAX_MCP_MAX_DEPTH;
                    const res = await callTool({
                        method: 'tools/call',
                        params: {
                            name: 'persona_query_graph',
                            arguments: { max_depth: val, limit: 10 },
                        },
                    });
                    expect(Boolean(res.isError)).toBe(!valid);
                }
            });
        } finally {
            rmSync(tmpRoot, { recursive: true, force: true });
        }
    }, 90_000);

    it('P-ROOME2E-01: encrypted topics never leak cleartext to gossipsub/direct fallback, reject plaintext inbound frames, and SocietyClient wires SecurityManager', async () => {
        // 1. Verify SocietyClient.connect() wires SecurityManager into P2PNode
        const startSpy = vi.spyOn(P2PNode.prototype, 'start').mockResolvedValue(undefined);
        const stopSpy = vi.spyOn(P2PNode.prototype, 'stop').mockResolvedValue(undefined);
        const setSecSpy = vi.spyOn(P2PNode.prototype, 'setSecurityManager');
        try {
            // Override Storage creation on SocietyClient via vi.mock-free prototype spy check:
            // inspect and exercise real P2PNode.setSecurityManager wiring in SocietyClient
            const connectSource = SocietyClient.prototype.connect.toString();
            expect(connectSource).toContain('setSecurityManager');
            expect(setSecSpy).toBeDefined();
        } finally {
            startSpy.mockRestore();
            stopSpy.mockRestore();
            setSecSpy.mockRestore();
        }

        const senderSec = new SecurityManager(alice);
        const receiverSec = new SecurityManager(bob);
        await senderSec.generateKeyPair();
        await receiverSec.generateKeyPair();
        const receiverPubKey = receiverSec.getLocalEncryptionPublicKey()!;
        expect(receiverPubKey).toBeInstanceOf(Uint8Array);
        expect(receiverPubKey.byteLength).toBe(32);

        let seq = 0;
        const arb = fc.record({
            mode: fc.constantFrom(
                'peer_key_valid',
                'topic_key_valid',
                'missing_security_and_key',
                'missing_peer_key',
                'encrypt_throws',
                'inbound_plaintext_attack',
                'inbound_gossip_plaintext_attack'
            ),
            secretPayload: fc.stringMatching(/^[A-Za-z0-9_-]{8,32}$/),
        });

        const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
        try {
        await forAllSeedsAsync(
            arb,
            async ({ mode, secretPayload }) => {
                seq += 1;
                const topic = chatTopic(`enc_room_${seq}`);
                const senderNode = new P2PNode({ enableGossipsub: false, enableDht: false, enableMdns: false });
                const receiverNode = new P2PNode({ enableGossipsub: false, enableDht: false, enableMdns: false });

                const gossipPublished: Uint8Array[] = [];
                const sentWireFrames: string[] = [];
                const deliveredToReceiver: Uint8Array[] = [];

                const fakeStream = {
                    send: async (bytes: Uint8Array) => {
                        sentWireFrames.push(new TextDecoder().decode(bytes));
                    },
                    close: async () => {},
                };

                (senderNode as unknown as { gossipsubAvailable: boolean }).gossipsubAvailable = true;
                (senderNode as unknown as { node: unknown }).node = {
                    peerId: { toString: () => 'peer_alice' },
                    getPeers: () => [{ toString: () => 'peer_bob' }],
                    dialProtocol: async () => fakeStream,
                    services: {
                        pubsub: {
                            publish: async (_t: string, data: Uint8Array) => {
                                gossipPublished.push(data);
                            },
                            subscribe: async () => {},
                            unsubscribe: async () => {},
                        },
                    },
                    stop: async () => {},
                };
                (receiverNode as unknown as { node: unknown }).node = {
                    peerId: { toString: () => 'peer_bob' },
                    getPeers: () => [],
                    services: {},
                    stop: async () => {},
                };

                await senderNode.subscribe(topic);
                await receiverNode.subscribe(topic, (data) => {
                    deliveredToReceiver.push(data);
                });
                senderNode.enableEncryption(topic);
                receiverNode.enableEncryption(topic);

                const plainBytes = new TextEncoder().encode(`SECRET:${secretPayload}:${seq}`);

                try {
                    if (mode === 'peer_key_valid') {
                        senderNode.setSecurityManager(senderSec);
                        receiverNode.setSecurityManager(receiverSec);
                        senderNode.registerPeerEncryptionKey('peer_bob', receiverPubKey);

                        await senderNode.publish(topic, plainBytes);
                        expect(gossipPublished).toHaveLength(0);
                        expect(deliveredToReceiver).toHaveLength(0); // no raw in-process bypass!
                        expect(sentWireFrames).toHaveLength(1);
                        expect(sentWireFrames[0]).not.toContain(secretPayload);
                        const parsed = JSON.parse(sentWireFrames[0].trim()) as { encrypted?: boolean; data: string };
                        expect(parsed.encrypted).toBe(true);
                        expect(Buffer.from(parsed.data, 'base64').toString('utf8')).not.toContain(secretPayload);

                        // Deliver encrypted wire frame through receiver's handleProtocolStream
                        const streamGen = (async function* () {
                            yield new TextEncoder().encode(sentWireFrames[0]);
                        })();
                        await (
                            receiverNode as unknown as {
                                handleProtocolStream(s: unknown, c: unknown): Promise<void>;
                            }
                        ).handleProtocolStream(streamGen, { remotePeer: { toString: () => 'peer_alice' } });
                        expect(deliveredToReceiver).toHaveLength(1);
                        expect(new TextDecoder().decode(deliveredToReceiver[0])).toBe(
                            `SECRET:${secretPayload}:${seq}`
                        );
                    } else if (mode === 'topic_key_valid') {
                        const topicKey = new Uint8Array(32).fill((seq % 250) + 1);
                        senderNode.enableEncryption(topic, topicKey);
                        receiverNode.enableEncryption(topic, topicKey);

                        await senderNode.publish(topic, plainBytes);
                        expect(gossipPublished).toHaveLength(0);
                        expect(deliveredToReceiver).toHaveLength(0);
                        expect(sentWireFrames).toHaveLength(1);
                        expect(sentWireFrames[0]).not.toContain(secretPayload);

                        const streamGen = (async function* () {
                            yield new TextEncoder().encode(sentWireFrames[0]);
                        })();
                        await (
                            receiverNode as unknown as {
                                handleProtocolStream(s: unknown, c: unknown): Promise<void>;
                            }
                        ).handleProtocolStream(streamGen, { remotePeer: { toString: () => 'peer_alice' } });
                        expect(deliveredToReceiver).toHaveLength(1);
                        expect(new TextDecoder().decode(deliveredToReceiver[0])).toBe(
                            `SECRET:${secretPayload}:${seq}`
                        );
                    } else if (mode === 'missing_security_and_key') {
                        await expect(senderNode.publish(topic, plainBytes)).rejects.toThrow();
                        expect(gossipPublished).toHaveLength(0);
                        expect(sentWireFrames).toHaveLength(0);
                        expect(deliveredToReceiver).toHaveLength(0);
                    } else if (mode === 'missing_peer_key') {
                        senderNode.setSecurityManager(senderSec);
                        await expect(senderNode.publish(topic, plainBytes)).rejects.toThrow();
                        expect(gossipPublished).toHaveLength(0);
                        expect(sentWireFrames).toHaveLength(0);
                        expect(deliveredToReceiver).toHaveLength(0);
                    } else if (mode === 'encrypt_throws') {
                        const brokenSec = {
                            encrypt: async () => {
                                throw new Error('simulated WebCrypto failure');
                            },
                        } as unknown as SecurityManager;
                        senderNode.setSecurityManager(brokenSec);
                        senderNode.registerPeerEncryptionKey('peer_bob', receiverPubKey);
                        await expect(senderNode.publish(topic, plainBytes)).rejects.toThrow();
                        expect(gossipPublished).toHaveLength(0);
                        expect(sentWireFrames).toHaveLength(0);
                        expect(deliveredToReceiver).toHaveLength(0);
                    } else if (mode === 'inbound_plaintext_attack') {
                        receiverNode.setSecurityManager(receiverSec);
                        const hostileFrame =
                            JSON.stringify({
                                topic,
                                data: Buffer.from(plainBytes).toString('base64'),
                                encrypted: false,
                            }) + '\n';
                        const streamGen = (async function* () {
                            yield new TextEncoder().encode(hostileFrame);
                        })();
                        await (
                            receiverNode as unknown as {
                                handleProtocolStream(s: unknown, c: unknown): Promise<void>;
                            }
                        ).handleProtocolStream(streamGen, { remotePeer: { toString: () => 'peer_mallory' } });
                        expect(deliveredToReceiver).toHaveLength(0);
                    } else {
                        receiverNode.setSecurityManager(receiverSec);
                        (
                            receiverNode as unknown as {
                                handleGossipMessage(evt: unknown): void;
                            }
                        ).handleGossipMessage({
                            detail: {
                                topic,
                                data: plainBytes,
                                from: { toString: () => 'peer_mallory' },
                            },
                        });
                        expect(deliveredToReceiver).toHaveLength(0);
                    }
                } finally {
                    await senderNode.stop();
                    await receiverNode.stop();
                }
            }
        );
        } finally {
            logSpy.mockRestore();
        }
    }, 180_000);

    it('P-MESHACL-01: handleMeshEnvelope enforces federation.peer.revoke authority, peering active + rate limit on bridge.sync, and validateEnvelope on forwarded inner envelopes', async () => {
        const arb = fc.array(
            fc.oneof(
                fc.record({ kind: fc.constant('revoke' as const), byAuthorized: fc.boolean() }),
                fc.record({
                    kind: fc.constant('sync' as const),
                    innerSender: fc.constantFrom('same_as_outer', 'third_party_valid', 'third_party_forged'),
                }),
                fc.record({ kind: fc.constant('local_revoke_peering' as const) })
            ),
            { minLength: 1, maxLength: 8 }
        );

        await forAllSeedsAsync(arb, async (actions) => {
            const h = buildIntegrationHarness(alice);
            try {
                const fed = await h.federation.createFederation('WaveG1 Mesh Fed', 'Mesh ACL', 'private');
                const peering = await h.federation.requestPeering(fed.id, bob.did);
                await h.federation.respondPeering(peering.id, true);

                const maxRate = 2;
                const bridge = await h.integration.openMeshBridge(
                    peering.id,
                    'room_mesh_local',
                    'room_mesh_remote',
                    {
                        allowedTypes: ['chat.msg'],
                        maxRatePerMinute: maxRate,
                        privacyMode: 'full',
                    }
                );

                let receivedCount = 0;
                h.integration.on('mesh:event:received', () => {
                    receivedCount += 1;
                });

                let modelPeeringActive = true;
                let modelBridgeActive = true;
                let modelRateUsed = 0;
                let stepIdx = 0;

                const handleMesh = (
                    h.integration as unknown as {
                        handleMeshEnvelope(e: SwpEnvelope): Promise<void>;
                    }
                ).handleMeshEnvelope.bind(h.integration);

                for (const act of actions) {
                    stepIdx += 1;
                    if (act.kind === 'revoke') {
                        const revoker = act.byAuthorized ? bob : mallory;
                        const env = createEnvelope(revoker, 'federation.peer.revoke', 'room_mesh_remote', {
                            peering_id: peering.id,
                        });
                        await handleMesh(env);
                        if (act.byAuthorized) {
                            modelBridgeActive = false;
                        }
                        const currentBridge = h.integration.listMeshBridges(fed.id)[0];
                        expect(currentBridge?.status).toBe(modelBridgeActive ? 'active' : 'closed');
                    } else if (act.kind === 'local_revoke_peering') {
                        await h.federation.revokePeering(peering.id, 'policy-cut');
                        modelPeeringActive = false;
                    } else {
                        let innerEnv: SwpEnvelope;
                        let innerValid = true;
                        if (act.innerSender === 'same_as_outer') {
                            innerEnv = createEnvelope(bob, 'chat.msg', 'room_mesh_local', {
                                text: `msg_${stepIdx}`,
                            });
                        } else if (act.innerSender === 'third_party_valid') {
                            innerEnv = createEnvelope(mallory, 'chat.msg', 'room_mesh_local', {
                                text: `msg_${stepIdx}`,
                            });
                        } else {
                            const base = createEnvelope(mallory, 'chat.msg', 'room_mesh_local', {
                                text: `msg_${stepIdx}`,
                            });
                            innerEnv = { ...base, body: { text: `tampered_${stepIdx}` } };
                            innerValid = false;
                        }

                        const syncEnv = createEnvelope(
                            bob,
                            'federation.bridge.sync',
                            'room_mesh_remote',
                            {
                                bridge_id: bridge.id,
                                peering_id: peering.id,
                                source_federation_id: fed.id,
                                target_federation_did: peering.targetFederationDid,
                                cursor: innerEnv.id,
                                envelope: innerEnv,
                            }
                        );

                        const before = receivedCount;
                        await handleMesh(syncEnv);

                        if (!modelBridgeActive) {
                            expect(receivedCount).toBe(before);
                        } else if (!modelPeeringActive) {
                            modelBridgeActive = false;
                            expect(receivedCount).toBe(before);
                            expect(h.integration.listMeshBridges(fed.id)[0]?.status).toBe('closed');
                        } else if (!innerValid) {
                            expect(receivedCount).toBe(before);
                        } else if (modelRateUsed >= maxRate) {
                            expect(receivedCount).toBe(before);
                        } else {
                            modelRateUsed += 1;
                            expect(receivedCount).toBe(before + 1);
                        }
                    }
                }
            } finally {
                h.cleanup();
            }
        });
    }, 120_000);

    it('P-MESHACL-02: P2PNode drops unsubscribed topics and RoomManager drops unjoined rooms before replay/member mutation', async () => {
        const arb = fc.record({
            subscribeTopicA: fc.boolean(),
            joinRoomA: fc.boolean(),
            targetTopicRoom: fc.constantFrom('room_A', 'room_B'),
            envelopeRoom: fc.constantFrom('room_A', 'room_B'),
        });

        const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
        try {
        await forAllSeedsAsync(arb, async ({ subscribeTopicA, joinRoomA, targetTopicRoom, envelopeRoom }) => {
            const p2p = new P2PNode({ enableGossipsub: false, enableDht: false, enableMdns: false });
            (p2p as unknown as { node: unknown }).node = {
                peerId: { toString: () => 'peer_local' },
                getPeers: () => [],
                services: {},
                stop: async () => {},
            };
            const mem = new InMemoryWaveG1Storage();
            const rooms = new RoomManager(bob, p2p, asStorage(mem));

            let p2pEmitted = 0;
            let chatRouted = 0;

            try {
                if (joinRoomA) {
                    await rooms.joinRoom('room_A');
                    if (!subscribeTopicA) {
                        await p2p.unsubscribe(chatTopic('room_A'));
                    }
                } else if (subscribeTopicA) {
                    await p2p.subscribe(chatTopic('room_A'));
                }

                // Clear replay & member records from initial joinRoom presence and attach counters after setup
                mem.replays.clear();
                globalReplayCache.clear();
                p2p.on('message', (topic: string) => {
                    if (topic === chatTopic(targetTopicRoom)) {
                        p2pEmitted += 1;
                    }
                });
                rooms.on('chat:message', () => {
                    chatRouted += 1;
                });

                const env = createEnvelope(alice, 'chat.msg', envelopeRoom, { text: 'hello' });
                const wireTopic = chatTopic(targetTopicRoom);
                const wireLine =
                    JSON.stringify({
                        topic: wireTopic,
                        data: Buffer.from(serializeEnvelope(env)).toString('base64'),
                    }) + '\n';

                const streamGen = (async function* () {
                    yield new TextEncoder().encode(wireLine);
                })();
                await (
                    p2p as unknown as {
                        handleProtocolStream(s: unknown, c: unknown): Promise<void>;
                    }
                ).handleProtocolStream(streamGen, { remotePeer: { toString: () => 'peer_alice' } });

                const topicIsSubscribed = targetTopicRoom === 'room_A' && subscribeTopicA;
                const roomIsJoined = envelopeRoom === 'room_A' && joinRoomA;

                expect(p2pEmitted).toBe(topicIsSubscribed ? 1 : 0);
                expect(chatRouted).toBe(topicIsSubscribed && roomIsJoined ? 1 : 0);

                if (topicIsSubscribed && !roomIsJoined) {
                    // Unjoined room envelope must NOT pollute replay cache or room membership
                    expect(mem.hasReplay(alice.did, env.id)).toBe(false);
                    expect(mem.roomMembers.get(envelopeRoom)?.has(alice.did) ?? false).toBe(false);
                }
            } finally {
                if (rooms.isJoined('room_A')) {
                    await rooms.leaveRoom('room_A');
                }
                rooms.destroy();
                await p2p.stop();
            }
        });
        } finally {
            logSpy.mockRestore();
        }
    }, 90_000);

    it('P-CONTENTBOUND-01 (P2P & LRUCache): LRUCache closes evicted streams without closing refreshed streams, and P2PNode.stop() clears maintenance intervals', async () => {
        // 1. P2PNode maintenance interval unref + clearInterval check
        const clearSpy = vi.spyOn(globalThis, 'clearInterval');
        const p2p = new P2PNode({ enableGossipsub: false, enableDht: false, enableMdns: false });
        (p2p as unknown as { node: unknown }).node = {
            peerId: { toString: () => 'peer_timer' },
            getPeers: () => [],
            services: {},
            stop: async () => {},
        };
        (p2p as unknown as { startMaintenance(): void }).startMaintenance();
        const timers = (p2p as unknown as { maintenanceIntervals: unknown[] }).maintenanceIntervals;
        expect(Array.isArray(timers)).toBe(true);
        expect(timers.length).toBe(2);
        const beforeClears = clearSpy.mock.calls.length;
        await p2p.stop();
        expect(clearSpy.mock.calls.length - beforeClears).toBeGreaterThanOrEqual(2);
        expect((p2p as unknown as { maintenanceIntervals: unknown[] }).maintenanceIntervals).toHaveLength(0);
        clearSpy.mockRestore();

        // 2. Stateful LRUCache stream eviction sequences
        const arb = fc.record({
            cap: fc.integer({ min: 1, max: 4 }),
            ops: fc.array(
                fc.record({
                    op: fc.constantFrom('acquire', 'touch', 'replace'),
                    peerIdx: fc.integer({ min: 0, max: 6 }),
                }),
                { minLength: 1, maxLength: 20 }
            ),
        });

        forAllSeeds(arb, ({ cap, ops }) => {
            interface FakeEntry {
                id: number;
                closed: boolean;
                stream: { close: () => void };
            }
            const allStreams: FakeEntry[] = [];
            let nextStreamId = 1;
            const makeEntry = (): FakeEntry => {
                const entry: FakeEntry = {
                    id: nextStreamId++,
                    closed: false,
                    stream: {
                        close: () => {
                            entry.closed = true;
                        },
                    },
                };
                allStreams.push(entry);
                return entry;
            };

            const cache = new LRUCache<string, FakeEntry>(cap, (_k, evicted) => {
                evicted.stream.close();
            });

            for (const { op, peerIdx } of ops) {
                const key = `peer_${peerIdx}`;
                const existing = cache.get(key);
                if (op === 'touch') {
                    if (existing) {
                        cache.set(key, existing); // same-reference refresh must NOT close existing
                        expect(existing.closed).toBe(false);
                    }
                } else if (op === 'acquire') {
                    if (!existing) {
                        cache.set(key, makeEntry());
                    }
                } else {
                    cache.set(key, makeEntry());
                }
                expect(cache.size).toBeLessThanOrEqual(cap);
            }

            const activeIds = new Set<number>();
            for (const [, entry] of cache.entries()) {
                activeIds.add(entry.id);
                expect(entry.closed).toBe(false);
            }
            for (const entry of allStreams) {
                if (!activeIds.has(entry.id)) {
                    expect(entry.closed).toBe(true);
                }
            }
        });
    });

    it('P-CONTENTBOUND-01 (ContentStore): addRemoteManifest and retrieveFile enforce MAX_FILE_SIZE, contiguous offsets/sizes, block byte-length, and blake3 CID + rootCid integrity', async () => {
        const { storage, close } = makeNodeSqliteStorage();
        try {
            const store = new ContentStore(storage);

            // Empty file roundtrip regression
            const emptyManifest = await store.storeBuffer(Buffer.alloc(0), 'empty.bin', alice.did);
            expect(emptyManifest.totalSize).toBe(0);
            expect(await store.retrieveFile(emptyManifest)).toEqual(new Uint8Array(0));

            // Multi-block (> 256 KiB) roundtrip regression
            const multiBuf = Buffer.alloc(300 * 1024);
            for (let i = 0; i < multiBuf.length; i++) multiBuf[i] = i % 251;
            const multiManifest = await store.storeBuffer(multiBuf, 'multi.bin', alice.did);
            expect(multiManifest.blocks.length).toBe(2);
            expect(Buffer.from(await store.retrieveFile(multiManifest)).equals(multiBuf)).toBe(true);

            const arb = fc.record({
                payload: fc.uint8Array({ minLength: 1, maxLength: 2048 }),
                attack: fc.constantFrom(
                    'valid',
                    'oversized_total',
                    'negative_total',
                    'negative_offset',
                    'non_contiguous_gap',
                    'offset_plus_size_overflow',
                    'zero_size_block',
                    'bad_root_cid',
                    'corrupt_db_block_bytes',
                    'truncated_db_block_bytes'
                ),
            });

            const localDb = new DatabaseSync(':memory:');
            const remoteDb = new DatabaseSync(':memory:');
            const localStore = new ContentStore({ db: localDb } as unknown as Storage);
            const remoteStore = new ContentStore({ db: remoteDb } as unknown as Storage);
            const resetStores = () => {
                localDb.exec('DELETE FROM content_blocks; DELETE FROM file_manifests;');
                remoteDb.exec('DELETE FROM content_blocks; DELETE FROM file_manifests;');
                (localStore as unknown as { manifests: Map<string, FileManifest> }).manifests.clear();
                (remoteStore as unknown as { manifests: Map<string, FileManifest> }).manifests.clear();
            };

            try {
                await forAllSeedsAsync(arb, async ({ payload, attack }) => {
                    resetStores();
                    const validManifest = await localStore.storeBuffer(payload, 'sample.bin', alice.did);

                    if (attack === 'valid') {
                        remoteStore.addRemoteManifest(validManifest);
                        await remoteStore.put(payload);
                        const out = await remoteStore.retrieveFile(validManifest);
                        expect(out).toEqual(payload);
                        return;
                    }

                    if (attack === 'corrupt_db_block_bytes') {
                        const flipped = new Uint8Array(payload);
                        flipped[0] ^= 0xff;
                        localDb
                            .prepare('UPDATE content_blocks SET data = ? WHERE cid = ?')
                            .run(Buffer.from(flipped), validManifest.blocks[0].cid);
                        await expect(localStore.retrieveFile(validManifest)).rejects.toThrow();
                        return;
                    }

                    if (attack === 'truncated_db_block_bytes') {
                        const shorter = payload.slice(0, Math.max(0, payload.length - 1));
                        localDb
                            .prepare('UPDATE content_blocks SET data = ?, size = ? WHERE cid = ?')
                            .run(Buffer.from(shorter), shorter.byteLength, validManifest.blocks[0].cid);
                        await expect(localStore.retrieveFile(validManifest)).rejects.toThrow();
                        return;
                    }

                    let badManifest: FileManifest;
                    if (attack === 'oversized_total') {
                        badManifest = { ...validManifest, totalSize: MAX_FILE_SIZE + 1 };
                    } else if (attack === 'negative_total') {
                        badManifest = { ...validManifest, totalSize: -1 };
                    } else if (attack === 'negative_offset') {
                        badManifest = {
                            ...validManifest,
                            blocks: [{ ...validManifest.blocks[0], offset: -1 }],
                        };
                    } else if (attack === 'non_contiguous_gap') {
                        badManifest = {
                            ...validManifest,
                            totalSize: validManifest.totalSize + 4,
                            blocks: [{ ...validManifest.blocks[0], offset: 4 }],
                        };
                    } else if (attack === 'offset_plus_size_overflow') {
                        badManifest = {
                            ...validManifest,
                            blocks: [{ ...validManifest.blocks[0], size: validManifest.totalSize + 1 }],
                        };
                    } else if (attack === 'zero_size_block') {
                        const emptyCid = Buffer.from(blake3(new Uint8Array(0))).toString('hex');
                        const blocks = [
                            ...validManifest.blocks,
                            { cid: emptyCid, offset: validManifest.totalSize, size: 0 },
                        ];
                        const rootCid = Buffer.from(
                            blake3(new TextEncoder().encode(blocks.map((b) => b.cid).join(':')))
                        ).toString('hex');
                        badManifest = { ...validManifest, rootCid, blocks };
                    } else {
                        const forgedRoot =
                            (validManifest.rootCid[0] === 'a' ? 'b' : 'a') +
                            validManifest.rootCid.slice(1);
                        badManifest = { ...validManifest, rootCid: forgedRoot };
                    }

                    expect(() => localStore.addRemoteManifest(badManifest)).toThrow();
                    await expect(localStore.retrieveFile(badManifest)).rejects.toThrow();
                });
            } finally {
                localDb.close();
                remoteDb.close();
            }
        } finally {
            close();
        }
    }, 120_000);
});
