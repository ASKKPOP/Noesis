/**
 * Society Protocol — P2P Networking Module v1.0 (State of the Art)
 *
 * Features:
 * - GossipSub for scalable pub/sub messaging
 * - Kad-DHT for peer discovery and content routing
 * - mDNS for local network discovery
 * - Direct protocol streaming for large data
 * - Connection management and circuit relays
 */

import { createLibp2p, type Libp2p } from 'libp2p';
import { tcp } from '@libp2p/tcp';
import { webSockets } from '@libp2p/websockets';
import { noise } from '@chainsafe/libp2p-noise';
import { yamux } from '@chainsafe/libp2p-yamux';
import { mdns } from '@libp2p/mdns';
import { identify } from '@libp2p/identify';
import { ping } from '@libp2p/ping';
import { kadDHT } from '@libp2p/kad-dht';
import { gossipsub } from '@chainsafe/libp2p-gossipsub';
import { generateKeyPair } from '@libp2p/crypto/keys';
import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';
import { EventEmitter } from 'events';
import { peerIdFromString } from '@libp2p/peer-id';
import { type SecurityManager } from './security.js';

// ─── Constants ──────────────────────────────────────────────────

export const SOCIETY_PROTOCOL = '/society/1.0.0';
export const TOPIC_PREFIX = 'society/v1.0';

// GossipSub configuration for optimal performance
const GOSSIPSUB_CONFIG = {
    D: 6,           // Desired degree
    D_low: 4,       // Minimum degree
    D_high: 12,     // Maximum degree
    D_score: 4,     // Score-based degree
    heartbeatInterval: 1000, // 1 second
    gossipRetransmission: 3,
    gossipFactor: 0.25,
    historyLength: 5,
    historyGossip: 3,
    fanoutTTL: 60 * 1000, // 1 minute
    seenTTL: 30 * 1000, // 30 seconds
};

// ─── Topic Helpers ──────────────────────────────────────────────

export function presenceTopic(roomId: string): string {
    return `${TOPIC_PREFIX}/presence/${roomId}`;
}

export function chatTopic(roomId: string): string {
    return `${TOPIC_PREFIX}/chat/${roomId}`;
}

export function cocTopic(roomId: string): string {
    return `${TOPIC_PREFIX}/coc/${roomId}`;
}

export function adapterTopic(roomId: string): string {
    return `${TOPIC_PREFIX}/adapter/${roomId}`;
}

export function capsuleTopic(roomId: string): string {
    return `${TOPIC_PREFIX}/capsule/${roomId}`;
}

export function knowledgeTopic(spaceId: string): string {
    return `${TOPIC_PREFIX}/knowledge/${spaceId}`;
}

export function reputationTopic(roomId: string): string {
    return `${TOPIC_PREFIX}/reputation/${roomId}`;
}

export function federationTopic(roomId: string): string {
    return `${TOPIC_PREFIX}/federation/${roomId}`;
}

export function personaTopic(roomId: string): string {
    return `${TOPIC_PREFIX}/persona/${roomId}`;
}

export function missionTopic(roomId: string): string {
    return `${TOPIC_PREFIX}/mission/${roomId}`;
}

export function researchTopic(roomId: string): string {
    return `${TOPIC_PREFIX}/research/${roomId}`;
}

export function cotStreamTopic(roomId: string): string {
    return `${TOPIC_PREFIX}/cot-stream/${roomId}`;
}

// ─── Types ──────────────────────────────────────────────────────

export interface P2PConfig {
    port?: number;
    wsPort?: number;
    bootstrapAddrs?: string[];
    enableMdns?: boolean;
    enableDht?: boolean;
    enableGossipsub?: boolean;
    relayListenAddrs?: string[];
}

export interface PeerInfo {
    id: string;
    addresses: string[];
    protocols: string[];
    latency?: number;
    connected: boolean;
}

export interface BandwidthStats {
    bytesSent: number;
    bytesReceived: number;
    messagesSent: number;
    messagesReceived: number;
}

interface WireMessage {
    topic: string;
    data: string; // base64
    priority?: 'high' | 'normal' | 'low';
    encrypted?: boolean;
    nonce?: string;          // base64 (12 bytes for AES-GCM)
    senderPubKey?: string;   // base64 (X25519 public key)
}

// ─── LRU Cache ──────────────────────────────────────────────────

export class LRUCache<K, V> {
    private cache = new Map<K, V>();
    constructor(
        private maxSize: number,
        private onEvict?: (key: K, value: V) => void
    ) {}

    get(key: K): V | undefined {
        const value = this.cache.get(key);
        if (value !== undefined) {
            // Move to end (most recently used)
            this.cache.delete(key);
            this.cache.set(key, value);
        }
        return value;
    }

    set(key: K, value: V): void {
        if (this.cache.has(key)) {
            const existing = this.cache.get(key)!;
            this.cache.delete(key);
            if (existing !== value) {
                this.onEvict?.(key, existing);
            }
        } else if (this.cache.size >= this.maxSize) {
            // Evict oldest entry (first in Map iteration order)
            const oldestEntry = this.cache.entries().next().value;
            if (oldestEntry !== undefined) {
                const [oldestKey, oldestValue] = oldestEntry;
                this.cache.delete(oldestKey);
                this.onEvict?.(oldestKey, oldestValue);
            }
        }
        this.cache.set(key, value);
    }

    has(key: K): boolean {
        return this.cache.get(key) !== undefined;
    }

    delete(key: K): boolean {
        return this.cache.delete(key);
    }

    get size(): number {
        return this.cache.size;
    }

    clear(): void {
        this.cache.clear();
    }

    *entries(): IterableIterator<[K, V]> {
        yield* this.cache.entries();
    }
}

// ─── P2P Node ───────────────────────────────────────────────────

const MAX_SEEN_MESSAGES = 10_000;
const MAX_CONNECTION_POOL = 100;
const CONNECTION_IDLE_MS = 5 * 60 * 1000; // 5 minutes

type ProtocolStream = Awaited<ReturnType<Libp2p['dialProtocol']>>;

interface GossipMessageEvent {
    detail?: {
        topic?: string;
        data?: Uint8Array;
        from?: { toString?: () => string };
        msg?: {
            topic?: string;
            data?: Uint8Array;
            from?: { toString?: () => string };
        };
    };
    topic?: string;
    data?: Uint8Array;
    from?: { toString?: () => string };
    msg?: {
        topic?: string;
        data?: Uint8Array;
        from?: { toString?: () => string };
    };
}

interface SocietyLibp2pServices extends Record<string, unknown> {
    pubsub?: {
        addEventListener(type: 'message', listener: (evt: GossipMessageEvent) => void): void;
        addEventListener(type: 'subscription-change', listener: (evt: unknown) => void): void;
        subscribe(topic: string): Promise<void> | void;
        unsubscribe(topic: string): Promise<void> | void;
        publish(topic: string, data: Uint8Array): Promise<unknown>;
    };
    dht?: {
        provide(key: Uint8Array): Promise<void>;
        findProviders(
            key: Uint8Array,
            options?: { maxNum?: number }
        ): AsyncIterable<{ name: string; peerId: { toString(): string } }>;
        findPeer(
            peer: ReturnType<typeof peerIdFromString>
        ): Promise<{ multiaddrs: Array<{ toString(): string }> }>;
    };
    ping?: {
        ping(peer: ReturnType<typeof peerIdFromString>): Promise<number>;
    };
}

export class P2PNode extends EventEmitter {
    private static inProcessTopicSubscribers = new Map<string, Set<P2PNode>>();

    public node!: Libp2p<SocietyLibp2pServices>;
    private config: P2PConfig;
    private subscribedTopics = new Set<string>();
    private seenMessages = new LRUCache<string, number>(MAX_SEEN_MESSAGES);
    private messageHandlers = new Map<string, ((data: Uint8Array, from: string) => void)>();
    private peerLatencies = new Map<string, number>();
    private connectionPool = new LRUCache<string, { stream: ProtocolStream; lastUsed: number }>(
        MAX_CONNECTION_POOL,
        (_peerId, pooled) => {
            try {
                void Promise.resolve(pooled.stream.close()).catch(() => {});
            } catch {
                // Ignore stream close errors during eviction
            }
        }
    );
    private maintenanceIntervals: Array<ReturnType<typeof setInterval>> = [];
    private gossipsubAvailable = false; // Detected at runtime
    private security?: SecurityManager;
    private encryptedTopics = new Set<string>(); // Topics that require encryption
    private topicKeys = new Map<string, Uint8Array>(); // Per-topic 32-byte AES-256-GCM symmetric keys
    private peerEncryptionKeys = new Map<string, Uint8Array>(); // peerId -> 32-byte X25519 public key
    private stats: BandwidthStats = {
        bytesSent: 0,
        bytesReceived: 0,
        messagesSent: 0,
        messagesReceived: 0
    };

    constructor(config: P2PConfig = {}) {
        super();
        this.config = config;
    }

    async start(config: P2PConfig = {}): Promise<void> {
        this.config = {
            enableMdns: true,
            enableDht: true,
            enableGossipsub: true,
            ...this.config,
            ...config
        };

        const port = config.port ?? 0;
        const wsPort = config.wsPort ?? (port === 0 ? 0 : port + 1);

        // Generate persistent keypair or load from storage
        const privateKey = await generateKeyPair('Ed25519');

        // Build peer discovery
        const peerDiscovery: NonNullable<Parameters<typeof createLibp2p>[0]>['peerDiscovery'] = [];
        if (this.config.enableMdns) {
            peerDiscovery.push(mdns({
                interval: 10000, // 10 second interval
            }));
        }

        // Build services
        const services: Record<string, unknown> = {
            identify: identify(),
            ping: ping(),
        };

        if (this.config.enableDht) {
            services.dht = kadDHT(Object.assign(
                { clientMode: false },
                { protocols: ['/society/kad/1.0.0'] }
            ));
        }

        if (this.config.enableGossipsub) {
            services.pubsub = gossipsub(Object.assign(
                {
                    emitSelf: false,
                    fallbackToFloodsub: true,
                    floodPublish: true,
                    signedMessages: true,
                    allowPublishToZeroTopicPeers: true,
                    ...GOSSIPSUB_CONFIG,
                },
                { gossipIncoming: true }
            ));
        }

        this.node = await createLibp2p<SocietyLibp2pServices>({
            privateKey,
            addresses: {
                listen: [
                    `/ip4/0.0.0.0/tcp/${port}`,
                    `/ip4/0.0.0.0/tcp/${wsPort}/ws`,
                ],
            },
            transports: [
                tcp(),
                webSockets(),
            ],
            connectionEncrypters: [noise()],
            streamMuxers: [yamux()],
            peerDiscovery,
            services: services as NonNullable<Parameters<typeof createLibp2p<SocietyLibp2pServices>>[0]>['services'],
            connectionManager: Object.assign(
                {
                    maxConnections: 50,
                    inboundConnectionThreshold: 10,
                },
                { minConnections: 3 }
            ),
        });

        // Set up protocol handler for direct streams
        await this.node.handle(SOCIETY_PROTOCOL, this.handleProtocolStream.bind(this));

        // Set up GossipSub message handler (detect compatibility at runtime)
        if (this.config.enableGossipsub) {
            try {
                this.node.services.pubsub!.addEventListener('message', (evt: GossipMessageEvent) => {
                    this.handleGossipMessage(evt);
                });

                this.node.services.pubsub!.addEventListener('subscription-change', (evt: unknown) => {
                    this.emit('subscription:change', evt);
                });

                this.gossipsubAvailable = true;
            } catch {
                this.gossipsubAvailable = false;
                console.log(`[p2p] GossipSub unavailable (interface version mismatch), using direct protocol`);
            }
        }

        // Track peer connections
        this.node.addEventListener('peer:connect', (evt) => {
            const peerId = evt.detail.toString();
            this.emit('peer:connected', peerId);
            this.measureLatency(peerId);
        });

        this.node.addEventListener('peer:disconnect', (evt) => {
            const peerId = evt.detail.toString();
            const pooled = this.connectionPool.get(peerId);
            if (pooled) {
                try { pooled.stream.close(); } catch {}
            }
            this.connectionPool.delete(peerId);
            this.emit('peer:disconnected', peerId);
        });

        await this.node.start();

        // Log startup info
        const addrs = this.node.getMultiaddrs().map((a) => a.toString());
        console.log(`[p2p] Node started. PeerId: ${this.node.peerId.toString()}`);
        console.log(`[p2p] Listening on:`);
        addrs.forEach((a) => console.log(`  ${a}`));

        if (this.config.enableDht) {
            console.log(`[p2p] DHT enabled`);
        }

        // Connect to bootstrap peers
        await this.connectToBootstraps();

        // Start periodic maintenance
        this.startMaintenance();
    }

    // ─── Topic Management ─────────────────────────────────────────

    async subscribe(topic: string, handler?: (data: Uint8Array, from: string) => void): Promise<void> {
        if (this.subscribedTopics.has(topic)) return;

        if (this.gossipsubAvailable) {
            try {
                await this.node.services.pubsub!.subscribe(topic);
            } catch {
                // GossipSub subscribe failed — continue with direct protocol
            }
        }

        this.subscribedTopics.add(topic);
        if (!P2PNode.inProcessTopicSubscribers.has(topic)) {
            P2PNode.inProcessTopicSubscribers.set(topic, new Set());
        }
        P2PNode.inProcessTopicSubscribers.get(topic)!.add(this);

        if (handler) {
            this.messageHandlers.set(topic, handler);
        }

        this.emit('subscribed', topic);
    }

    async unsubscribe(topic: string): Promise<void> {
        if (!this.subscribedTopics.has(topic)) return;

        if (this.gossipsubAvailable) {
            try {
                await this.node.services.pubsub!.unsubscribe(topic);
            } catch {
                // GossipSub unsubscribe failed — ignore
            }
        }

        this.subscribedTopics.delete(topic);
        this.messageHandlers.delete(topic);
        P2PNode.inProcessTopicSubscribers.get(topic)?.delete(this);
        if ((P2PNode.inProcessTopicSubscribers.get(topic)?.size || 0) === 0) {
            P2PNode.inProcessTopicSubscribers.delete(topic);
        }

        this.emit('unsubscribed', topic);
    }

    async publish(topic: string, data: Uint8Array, priority: 'high' | 'normal' | 'low' = 'normal'): Promise<void> {
        // Check if we've seen this message before (dedup)
        const msgHash = await this.hashMessage(data);
        if (this.seenMessages.has(msgHash)) {
            return; // Already processed
        }

        if (this.encryptedTopics.has(topic)) {
            // Fail-closed encrypted path: never emit raw plaintext to GossipSub or in-process raw loopback
            await this.publishDirect(topic, data, priority);
            this.seenMessages.set(msgHash, Date.now());
            this.stats.bytesSent += data.byteLength;
            this.stats.messagesSent += 1;
            return;
        }

        this.seenMessages.set(msgHash, Date.now());
        this.stats.bytesSent += data.byteLength;
        this.stats.messagesSent += 1;

        if (this.gossipsubAvailable) {
            try {
                await this.node.services.pubsub!.publish(topic, data);
            } catch {
                // GossipSub may fail if mesh is not formed — fall through to direct
            }
        }

        // Always send via direct protocol as primary delivery mechanism
        await this.publishDirect(topic, data, priority);

        this.publishInProcess(topic, data);
    }

    private encryptWithTopicKey(
        topic: string,
        data: Uint8Array,
        topicKey: Uint8Array,
        priority: 'high' | 'normal' | 'low'
    ): WireMessage {
        const nonce = randomBytes(12);
        const cipher = createCipheriv('aes-256-gcm', topicKey.subarray(0, 32), nonce);
        const encrypted = Buffer.concat([cipher.update(data), cipher.final()]);
        const authTag = cipher.getAuthTag();
        const combined = Buffer.concat([encrypted, authTag]);
        return {
            topic,
            data: combined.toString('base64'),
            priority,
            encrypted: true,
            nonce: nonce.toString('base64'),
        };
    }

    private decryptWithTopicKey(ciphertextWithTag: Uint8Array, nonce: Uint8Array, topicKey: Uint8Array): Buffer {
        if (ciphertextWithTag.byteLength < 16 || nonce.byteLength !== 12) {
            throw new Error('Invalid AES-256-GCM topic frame');
        }
        const decipher = createDecipheriv('aes-256-gcm', topicKey.subarray(0, 32), nonce);
        const authTag = ciphertextWithTag.subarray(ciphertextWithTag.byteLength - 16);
        const encrypted = ciphertextWithTag.subarray(0, ciphertextWithTag.byteLength - 16);
        decipher.setAuthTag(authTag);
        return Buffer.concat([decipher.update(encrypted), decipher.final()]);
    }

    private async buildEncryptedWireMessage(
        topic: string,
        data: Uint8Array,
        priority: 'high' | 'normal' | 'low',
        peerKey?: string
    ): Promise<WireMessage> {
        const peerPubKey = peerKey ? this.peerEncryptionKeys.get(peerKey) : undefined;
        if (peerPubKey && this.security) {
            const encrypted = await this.security.encrypt(data, peerPubKey);
            return {
                topic,
                data: Buffer.from(encrypted.ciphertext).toString('base64'),
                priority,
                encrypted: true,
                nonce: Buffer.from(encrypted.nonce).toString('base64'),
                senderPubKey: Buffer.from(encrypted.senderPublicKey).toString('base64'),
            };
        }

        const topicKey = this.topicKeys.get(topic);
        if (topicKey) {
            return this.encryptWithTopicKey(topic, data, topicKey, priority);
        }

        if (!this.security) {
            throw new Error(
                `Cannot publish to encrypted topic ${topic}: SecurityManager or topic key is required`
            );
        }
        throw new Error(
            `Cannot publish to encrypted topic ${topic}: missing registered encryption key for peer ${peerKey ?? 'broadcast'}`
        );
    }

    private async publishDirect(topic: string, data: Uint8Array, priority: 'high' | 'normal' | 'low'): Promise<void> {
        const peers = this.node?.getPeers?.() ?? [];

        if (this.encryptedTopics.has(topic)) {
            const topicKey = this.topicKeys.get(topic);
            if (!topicKey && !this.security) {
                throw new Error(
                    `Cannot publish to encrypted topic ${topic}: SecurityManager or topic key is required`
                );
            }
            if (!topicKey && peers.length === 0 && this.peerEncryptionKeys.size === 0) {
                throw new Error(
                    `Cannot publish to encrypted topic ${topic}: no topic key or peer encryption key registered`
                );
            }

            // Build all encrypted payloads FIRST so any missing key or crypto error fails closed with 0 bytes sent
            const prepared: Array<{ peerId: (typeof peers)[number]; peerKey: string; payload: Uint8Array }> = [];
            const sharedTopicWire = topicKey
                ? this.encryptWithTopicKey(topic, data, topicKey, priority)
                : undefined;

            for (const peerId of peers) {
                const peerKey = peerId.toString();
                const wireMsg =
                    sharedTopicWire && !this.peerEncryptionKeys.has(peerKey)
                        ? sharedTopicWire
                        : await this.buildEncryptedWireMessage(topic, data, priority, peerKey);
                const payload = new TextEncoder().encode(JSON.stringify(wireMsg) + '\n');
                prepared.push({ peerId, peerKey, payload });
            }

            const promises = prepared.map(async ({ peerId, peerKey, payload }) => {
                try {
                    const pooled = this.connectionPool.get(peerKey);
                    if (!pooled) {
                        const stream = await this.node.dialProtocol(peerId, SOCIETY_PROTOCOL);
                        this.connectionPool.set(peerKey, { stream, lastUsed: Date.now() });
                        await stream.send(payload);
                    } else {
                        pooled.lastUsed = Date.now();
                        this.connectionPool.set(peerKey, pooled);
                        await pooled.stream.send(payload);
                    }
                } catch {
                    this.connectionPool.delete(peerKey);
                }
            });

            await Promise.allSettled(promises);
            return;
        }

        const wireMsg: WireMessage = {
            topic,
            data: Buffer.from(data).toString('base64'),
            priority,
        };
        const payload = new TextEncoder().encode(JSON.stringify(wireMsg) + '\n');

        const promises = peers.map(async (peerId) => {
            try {
                const peerKey = peerId.toString();
                const pooled = this.connectionPool.get(peerKey);
                if (!pooled) {
                    const stream = await this.node.dialProtocol(peerId, SOCIETY_PROTOCOL);
                    this.connectionPool.set(peerKey, { stream, lastUsed: Date.now() });
                    await stream.send(payload);
                } else {
                    pooled.lastUsed = Date.now();
                    this.connectionPool.set(peerKey, pooled);
                    await pooled.stream.send(payload);
                }
            } catch {
                // Remove from pool on error
                this.connectionPool.delete(peerId.toString());
            }
        });

        await Promise.allSettled(promises);
    }

    // ─── Room Management ──────────────────────────────────────────

    subscribeRoom(roomId: string): void {
        this.subscribe(presenceTopic(roomId));
        this.subscribe(chatTopic(roomId));
        this.subscribe(cocTopic(roomId));
        this.subscribe(adapterTopic(roomId));
        this.subscribe(federationTopic(roomId));
    }

    unsubscribeRoom(roomId: string): void {
        this.unsubscribe(presenceTopic(roomId));
        this.unsubscribe(chatTopic(roomId));
        this.unsubscribe(cocTopic(roomId));
        this.unsubscribe(adapterTopic(roomId));
        this.unsubscribe(federationTopic(roomId));
    }

    // ─── DHT Operations ───────────────────────────────────────────

    async provide(key: string): Promise<void> {
        if (!this.config.enableDht) return;
        
        const keyBuf = new TextEncoder().encode(key);
        await this.node.services.dht!.provide(keyBuf);
    }

    async findProviders(key: string, maxNum = 3): Promise<string[]> {
        if (!this.config.enableDht) return [];

        const keyBuf = new TextEncoder().encode(key);
        const providers = [];

        for await (const event of this.node.services.dht!.findProviders(keyBuf, { maxNum })) {
            if (event.name === 'PROVIDER') {
                providers.push(event.peerId.toString());
            }
        }

        return providers;
    }

    async findPeer(peerId: string): Promise<string[]> {
        if (!this.config.enableDht) return [];

        try {
            const peer = peerIdFromString(peerId);
            const result = await this.node.services.dht!.findPeer(peer);
            return result.multiaddrs.map((ma: { toString(): string }) => ma.toString());
        } catch {
            return [];
        }
    }

    // ─── Direct Communication ─────────────────────────────────────

    async sendDirect(peerId: string, data: Uint8Array, topic = `${TOPIC_PREFIX}/direct`): Promise<boolean> {
        try {
            const wireMsg: WireMessage = this.encryptedTopics.has(topic)
                ? await this.buildEncryptedWireMessage(topic, data, 'high', peerId)
                : {
                      topic,
                      data: Buffer.from(data).toString('base64'),
                      priority: 'high',
                  };
            const peer = peerIdFromString(peerId);
            const stream = await this.node.dialProtocol(peer, SOCIETY_PROTOCOL);
            const payload = new TextEncoder().encode(JSON.stringify(wireMsg) + '\n');
            await stream.send(payload);
            await stream.close();
            return true;
        } catch {
            return false;
        }
    }

    // ─── Peer Information ─────────────────────────────────────────

    getPeers(): string[] {
        return this.node.getPeers().map((p) => p.toString());
    }

    getMultiaddrs(): string[] {
        return this.node.getMultiaddrs().map((a) => a.toString());
    }

    getPeerId(): string {
        return this.node.peerId.toString();
    }

    getPeerLatency(peerId: string): number | undefined {
        return this.peerLatencies.get(peerId);
    }

    isSubscribed(topic: string): boolean {
        return this.subscribedTopics.has(topic);
    }

    getBandwidthStats(): BandwidthStats {
        return { ...this.stats };
    }

    getSubscribedTopics(): string[] {
        return [...this.subscribedTopics];
    }

    async connectToPeer(address: string): Promise<boolean> {
        try {
            const { multiaddr } = await import('@multiformats/multiaddr');
            await this.node.dial(multiaddr(address));
            return true;
        } catch {
            return false;
        }
    }

    getConnectedPeers(): PeerInfo[] {
        return this.node.getPeers().map((p) => ({
            id: p.toString(),
            addresses: [], // Would need to lookup in peer store
            protocols: [],
            latency: this.peerLatencies.get(p.toString()),
            connected: true,
        }));
    }

    // ─── Handlers ─────────────────────────────────────────────────

    // libp2p 3.x handler: (stream, connection) as separate args
    private async handleProtocolStream(
        stream: ProtocolStream,
        connection?: { remotePeer?: { toString(): string } }
    ): Promise<void> {
        const remotePeer = connection?.remotePeer?.toString() || 'unknown';
        let buffer = '';

        try {
            for await (const chunk of stream) {
                const bytes = chunk instanceof Uint8Array
                    ? chunk
                    : chunk.subarray();

                buffer += new TextDecoder().decode(bytes);

                // Guard against unbounded buffer growth (DoS protection)
                if (buffer.length > 1_048_576) { // 1MB max
                    buffer = '';
                    continue;
                }

                // Process complete lines as they arrive (newline-delimited JSON)
                let newlineIdx;
                while ((newlineIdx = buffer.indexOf('\n')) !== -1) {
                    const line = buffer.slice(0, newlineIdx).trim();
                    buffer = buffer.slice(newlineIdx + 1);

                    if (!line) continue;
                    try {
                        const msg: WireMessage = JSON.parse(line);
                        if (
                            !msg.topic ||
                            typeof msg.data !== 'string' ||
                            !this.subscribedTopics.has(msg.topic)
                        ) {
                            continue;
                        }

                        if (this.encryptedTopics.has(msg.topic) && !msg.encrypted) {
                            continue;
                        }

                        // Dedup
                        const rawFrameBytes = Buffer.from(msg.data, 'base64');
                        const msgHash = await this.hashMessage(rawFrameBytes);
                        if (this.seenMessages.has(msgHash)) continue;
                        this.seenMessages.set(msgHash, Date.now());

                        // Decrypt if encrypted (fail closed on missing nonce/key/security)
                        let data: Buffer;
                        if (msg.encrypted) {
                            if (typeof msg.nonce !== 'string' || msg.nonce.length === 0) {
                                continue;
                            }
                            try {
                                const nonceBytes = new Uint8Array(Buffer.from(msg.nonce, 'base64'));
                                if (typeof msg.senderPubKey === 'string' && msg.senderPubKey.length > 0) {
                                    if (!this.security) {
                                        continue;
                                    }
                                    const plaintext = await this.security.decrypt({
                                        ciphertext: new Uint8Array(rawFrameBytes),
                                        nonce: nonceBytes,
                                        senderPublicKey: new Uint8Array(
                                            Buffer.from(msg.senderPubKey, 'base64')
                                        ),
                                    });
                                    data = Buffer.from(plaintext);
                                } else {
                                    const topicKey = this.topicKeys.get(msg.topic);
                                    if (!topicKey) {
                                        continue;
                                    }
                                    data = this.decryptWithTopicKey(
                                        new Uint8Array(rawFrameBytes),
                                        nonceBytes,
                                        topicKey
                                    );
                                }
                            } catch {
                                // Decryption failed — skip this message
                                continue;
                            }
                        } else {
                            data = rawFrameBytes;
                        }

                        this.stats.bytesReceived += data.byteLength;
                        this.stats.messagesReceived += 1;
                        const handler = this.messageHandlers.get(msg.topic);
                        if (handler) {
                            handler(new Uint8Array(data), remotePeer);
                        }

                        // Emit general message event
                        this.emit('message', msg.topic, new Uint8Array(data), remotePeer);
                    } catch {
                        // Malformed JSON line — skip
                    }
                }
            }
        } catch {
            // Stream closed or errored — expected for long-lived connections
        }
    }

    private handleGossipMessage(evt: GossipMessageEvent): void {
        const detail = evt?.detail ?? evt;
        const topic = detail?.topic ?? detail?.msg?.topic;
        const data = detail?.data ?? detail?.msg?.data;
        const from = detail?.from?.toString?.() ?? detail?.msg?.from?.toString?.() ?? 'unknown';

        if (
            !topic ||
            !data ||
            !this.subscribedTopics.has(topic) ||
            this.encryptedTopics.has(topic)
        ) {
            return;
        }

        // Route to specific handler
        const handler = this.messageHandlers.get(topic);
        if (handler) {
            this.stats.bytesReceived += data.byteLength;
            this.stats.messagesReceived += 1;
            handler(data, from);
        }

        // Emit general event
        this.emit('message', topic, data, from);
    }

    private publishInProcess(topic: string, data: Uint8Array): void {
        const subscribers = P2PNode.inProcessTopicSubscribers.get(topic);
        if (!subscribers) return;

        for (const subscriber of subscribers) {
            if (subscriber === this) continue;
            subscriber.deliverInProcess(topic, data, this.getPeerId());
        }
    }

    private deliverInProcess(topic: string, data: Uint8Array, from: string): void {
        this.stats.bytesReceived += data.byteLength;
        this.stats.messagesReceived += 1;
        const handler = this.messageHandlers.get(topic);
        if (handler) {
            handler(data, from);
        }
        this.emit('message', topic, data, from);
    }

    // ─── Helpers ──────────────────────────────────────────────────

    private async connectToBootstraps(): Promise<void> {
        if (!this.config.bootstrapAddrs?.length) return;

        for (const addr of this.config.bootstrapAddrs) {
            try {
                const { multiaddr } = await import('@multiformats/multiaddr');
                await this.node.dial(multiaddr(addr));
                console.log(`[p2p] Connected to bootstrap: ${addr}`);
            } catch (err) {
                console.warn(`[p2p] Failed to connect to bootstrap ${addr}:`, (err as Error).message);
            }
        }
    }

    private async measureLatency(peerId: string): Promise<void> {
        try {
            const peer = peerIdFromString(peerId);
            const start = Date.now();
            await this.node.services.ping!.ping(peer);
            const latency = Date.now() - start;
            this.peerLatencies.set(peerId, latency);
        } catch {
            // Failed to measure
        }
    }

    private clearMaintenanceTimers(): void {
        for (const timer of this.maintenanceIntervals) {
            clearInterval(timer);
        }
        this.maintenanceIntervals = [];
    }

    private startMaintenance(): void {
        this.clearMaintenanceTimers();

        // Evict idle connections every 60 seconds
        const idleInterval = setInterval(() => {
            const now = Date.now();
            for (const [peerId, pooled] of this.connectionPool.entries()) {
                if (now - pooled.lastUsed > CONNECTION_IDLE_MS) {
                    try { pooled.stream.close(); } catch {}
                    this.connectionPool.delete(peerId);
                }
            }
        }, 60 * 1000);
        idleInterval.unref?.();

        // Measure latencies periodically
        const latencyInterval = setInterval(() => {
            for (const peerId of this.node.getPeers()) {
                this.measureLatency(peerId.toString());
            }
        }, 30 * 1000);
        latencyInterval.unref?.();

        this.maintenanceIntervals.push(idleInterval, latencyInterval);
    }

    private async hashMessage(data: Uint8Array): Promise<string> {
        const { blake3 } = await import('@noble/hashes/blake3');
        const hash = blake3(data);
        return Buffer.from(hash).toString('base64url');
    }

    // ─── Encryption ─────────────────────────────────────────────────

    /**
     * Attach a SecurityManager for E2E encryption.
     * Call this before publishing encrypted messages.
     */
    setSecurityManager(security: SecurityManager): void {
        this.security = security;
    }

    /**
     * Enable encryption for all messages on a given topic (optionally setting a 32-byte topic key).
     */
    enableEncryption(topic: string, topicKey?: Uint8Array): void {
        this.encryptedTopics.add(topic);
        if (topicKey !== undefined) {
            this.setTopicKey(topic, topicKey);
        }
    }

    /**
     * Configure a 32-byte symmetric AES-256-GCM key for an encrypted topic.
     */
    setTopicKey(topic: string, key: Uint8Array): void {
        if (!(key instanceof Uint8Array) || key.byteLength !== 32) {
            throw new Error('Topic encryption key must be a 32-byte Uint8Array');
        }
        this.encryptedTopics.add(topic);
        this.topicKeys.set(topic, new Uint8Array(key));
    }

    /**
     * Register a peer's 32-byte X25519 encryption public key for E2E encrypted topic/direct delivery.
     */
    registerPeerEncryptionKey(peerId: string, publicKey: Uint8Array): void {
        if (!peerId || !(publicKey instanceof Uint8Array) || publicKey.byteLength !== 32) {
            throw new Error('Peer encryption key must be a 32-byte Uint8Array');
        }
        this.peerEncryptionKeys.set(peerId, new Uint8Array(publicKey));
    }

    /**
     * Disable encryption for a topic.
     */
    disableEncryption(topic: string): void {
        this.encryptedTopics.delete(topic);
        this.topicKeys.delete(topic);
    }

    /**
     * Check if encryption is enabled for a topic.
     */
    isEncrypted(topic: string): boolean {
        return this.encryptedTopics.has(topic);
    }

    /**
     * Get the local encryption public key (for key exchange).
     */
    async getEncryptionPublicKey(): Promise<Uint8Array | undefined> {
        if (!this.security) return undefined;
        await this.security.generateKeyPair();
        return this.security.getLocalEncryptionPublicKey();
    }

    async stop(): Promise<void> {
        this.clearMaintenanceTimers();

        // Close all pooled connections
        for (const [peerId, pooled] of this.connectionPool.entries()) {
            try {
                await pooled.stream.close();
            } catch {
                // Ignore
            }
        }
        this.connectionPool.clear();

        for (const topic of this.subscribedTopics) {
            P2PNode.inProcessTopicSubscribers.get(topic)?.delete(this);
            if ((P2PNode.inProcessTopicSubscribers.get(topic)?.size || 0) === 0) {
                P2PNode.inProcessTopicSubscribers.delete(topic);
            }
        }
        this.subscribedTopics.clear();

        await this.node?.stop();
        console.log('[p2p] Node stopped.');
    }
}
