/**
 * PendingStore — in-memory per-recipient envelope queue.
 *
 * Phase 11 WHISPER-06 / D-11-05 / D-11-17 / CONTEXT-11.
 *
 * Holds pre-encrypted envelopes in a Map<recipient_did, Envelope[]>.
 * Persists nothing to disk — no fs, mysql, redis, or sqlite imports.
 * Per D-11-05: "No MySQL persistence of ciphertext."
 *
 * Lifecycle:
 *   - enqueue(env): appends to recipient's queue (creates array if missing)
 *   - drainFor(did): returns a frozen snapshot of the recipient's queue (no mutation)
 *   - ackDelete(did, envelopeIds): removes envelopes with matching envelope_id; returns count
 *   - evictDid(did): GC on bios.death — clears the recipient's entire queue AND
 *     scrubs any envelope where env.from_did === did from ALL recipient queues
 *   - size(): total envelope count across all recipients (Wave 3 metrics)
 *   - countFor(did): envelope count for a specific recipient (Wave 3 metrics)
 *   - dispose(): unsubscribes from audit.onAppend (test teardown)
 *
 * Constructor subscribes to the injected audit's onAppend hook. On receipt of
 * a 'bios.death' event, calls evictDid(payload.did) to GC tombstoned DIDs.
 * Pattern cloned from grid/src/relationships/storage.ts per-DID Map shape and
 * the audit.onAppend subscription pattern from grid/src/audit/chain.ts.
 *
 * NO fs, NO mysql, NO redis, NO sqlite imports — ephemeral by design.
 * NO Date.now, NO Math.random — wall-clock ban per D-11-13.
 *
 * See: 11-CONTEXT.md D-11-05, D-11-06, D-11-17. WHISPER-06.
 */

import type { AuditEntry } from '../audit/types.js';
import type { Envelope } from './types.js';

/**
 * Minimal interface for the injected audit hook.
 * Matches AuditChain.onAppend signature from grid/src/audit/chain.ts.
 */
export interface AuditOnAppend {
    onAppend(cb: (entry: AuditEntry) => void): () => void;
}

export const DEFAULT_MAX_PENDING_PER_RECIPIENT = 64;
export const DEFAULT_MAX_PENDING_GLOBAL = 4_096;

export interface PendingStoreOptions {
    /** Maximum queued envelopes per recipient DID before oldest is FIFO-evicted (default 64). */
    readonly maxPerRecipient?: number;
    /** Maximum total queued envelopes across all recipients before oldest is FIFO-evicted (default 4,096). */
    readonly maxGlobal?: number;
}

interface QueuedEnvelope {
    readonly seq: number;
    readonly env: Envelope;
}

function normalizePositiveCap(val: number | undefined, fallback: number): number {
    if (typeof val === 'number' && Number.isInteger(val) && val >= 1) {
        return val;
    }
    return fallback;
}

export class PendingStore {
    private readonly store = new Map<string, QueuedEnvelope[]>();
    private readonly globalOrder = new Map<number, string>();
    private nextSeq = 0;
    private readonly maxPerRecipient: number;
    private readonly maxGlobal: number;
    private readonly unsubscribe: () => void;

    /**
     * @param audit - injected audit chain; used to subscribe to bios.death events
     *   for GC of tombstoned DIDs. Pass the shared AuditChain instance.
     * @param opts - optional per-recipient and global FIFO capacity caps (P-WHISPER-04).
     */
    constructor(audit: AuditOnAppend, opts: PendingStoreOptions = {}) {
        this.maxPerRecipient = normalizePositiveCap(opts.maxPerRecipient, DEFAULT_MAX_PENDING_PER_RECIPIENT);
        this.maxGlobal = normalizePositiveCap(opts.maxGlobal, DEFAULT_MAX_PENDING_GLOBAL);
        this.unsubscribe = audit.onAppend((entry: AuditEntry) => {
            if (
                entry.eventType === 'bios.death' &&
                typeof (entry.payload as Record<string, unknown>)?.['did'] === 'string'
            ) {
                const did = (entry.payload as Record<string, unknown>)['did'] as string;
                this.evictDid(did);
            }
        });
    }

    /**
     * Append envelope to the recipient's queue with per-recipient and global FIFO bounds (P-WHISPER-04).
     * Creates a new array if the recipient has no queued envelopes.
     */
    enqueue(env: Envelope): void {
        const existing = this.store.get(env.to_did);
        while (existing && existing.length >= this.maxPerRecipient) {
            const oldestForRecipient = existing.shift();
            if (oldestForRecipient) {
                this.globalOrder.delete(oldestForRecipient.seq);
            }
        }
        if (existing && existing.length === 0) {
            this.store.delete(env.to_did);
        }

        while (this.globalOrder.size >= this.maxGlobal) {
            const oldestGlobal = this.globalOrder.entries().next();
            if (oldestGlobal.done) break;
            const [oldSeq, oldRecipient] = oldestGlobal.value;
            this.globalOrder.delete(oldSeq);
            const oldQueue = this.store.get(oldRecipient);
            if (oldQueue) {
                if (oldQueue[0]?.seq === oldSeq) {
                    oldQueue.shift();
                } else {
                    const idx = oldQueue.findIndex((item) => item.seq === oldSeq);
                    if (idx !== -1) oldQueue.splice(idx, 1);
                }
                if (oldQueue.length === 0) {
                    this.store.delete(oldRecipient);
                }
            }
        }

        const seq = ++this.nextSeq;
        const target = this.store.get(env.to_did);
        if (target) {
            target.push({ seq, env });
        } else {
            this.store.set(env.to_did, [{ seq, env }]);
        }
        this.globalOrder.set(seq, env.to_did);
    }

    /**
     * Returns a frozen snapshot of the recipient's queue.
     * Does NOT delete any envelopes — caller must ackDelete to confirm delivery.
     */
    drainFor(recipientDid: string): readonly Envelope[] {
        const envs = this.store.get(recipientDid);
        if (!envs || envs.length === 0) return Object.freeze([]);
        return Object.freeze(envs.map((item) => item.env));
    }

    /**
     * Remove envelopes whose envelope_id is in envelopeIds.
     * @returns number of envelopes deleted
     */
    ackDelete(recipientDid: string, envelopeIds: ReadonlySet<string>): number {
        const envs = this.store.get(recipientDid);
        if (!envs) return 0;
        const kept: QueuedEnvelope[] = [];
        let deleted = 0;
        for (const item of envs) {
            if (envelopeIds.has(item.env.envelope_id)) {
                this.globalOrder.delete(item.seq);
                deleted += 1;
            } else {
                kept.push(item);
            }
        }
        if (kept.length === 0) {
            this.store.delete(recipientDid);
        } else if (deleted > 0) {
            this.store.set(recipientDid, kept);
        }
        return deleted;
    }

    /**
     * GC on bios.death — clears the recipient's entire queue AND scrubs
     * any envelope where env.from_did === did across ALL recipient queues.
     *
     * Called automatically by the bios.death audit listener (D-11-17).
     * Also callable directly for tests.
     */
    evictDid(did: string): void {
        // Clear the recipient queue for the tombstoned DID.
        const direct = this.store.get(did);
        if (direct) {
            for (const item of direct) {
                this.globalOrder.delete(item.seq);
            }
            this.store.delete(did);
        }

        // Scrub sender-side: remove envelopes from_did === did from all queues.
        // WR-01: collect mutations in a first pass, apply after iteration to avoid
        // mutating the Map while it is being iterated (fragile / spec edge case).
        const toDelete: string[] = [];
        const toSet: [string, QueuedEnvelope[]][] = [];
        for (const [recipient, envs] of this.store) {
            const kept: QueuedEnvelope[] = [];
            let changed = false;
            for (const item of envs) {
                if (item.env.from_did === did) {
                    this.globalOrder.delete(item.seq);
                    changed = true;
                } else {
                    kept.push(item);
                }
            }
            if (changed) {
                if (kept.length === 0) toDelete.push(recipient);
                else toSet.push([recipient, kept]);
            }
        }
        for (const k of toDelete) this.store.delete(k);
        for (const [k, v] of toSet) this.store.set(k, v);
    }

    /**
     * Total envelope count across all recipient queues.
     * For the Wave 3 metrics endpoint GET /api/v1/operator/whisper/queues.
     */
    size(): number {
        return this.globalOrder.size;
    }

    /**
     * Envelope count for a specific recipient.
     * For the Wave 3 metrics endpoint.
     */
    countFor(did: string): number {
        return this.store.get(did)?.length ?? 0;
    }

    /**
     * Return a record of all DIDs with pending envelopes and their counts.
     * For the Wave 3 metrics endpoint GET /api/v1/whispers/metrics.
     * Returns only DIDs that have ≥1 envelope queued.
     */
    allDidsWithCounts(): Record<string, number> {
        const out: Record<string, number> = {};
        for (const [did, envs] of this.store) {
            if (envs.length > 0) {
                out[did] = envs.length;
            }
        }
        return out;
    }

    /**
     * Unsubscribe from audit.onAppend. Call in test teardown.
     */
    dispose(): void {
        this.unsubscribe();
    }
}
