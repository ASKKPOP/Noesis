/**
 * Phase 42 P2P-02 — per-recipient encrypted-blob SDP inbox.
 * 60s entry TTL; drain clears bucket atomically.
 * Bounded per-recipient (FIFO eviction above MAX_SDP_INBOX_PER_RECIPIENT) and globally
 * (FIFO eviction above MAX_SDP_INBOX_TOTAL) so authenticated peers cannot exhaust Grid memory
 * (P-P2PSIG-01).
 */
import { SDP_INBOX_ENTRY_TTL_MS, type InboxEntry } from './types.js';

export const MAX_SDP_INBOX_PER_RECIPIENT = 64;
export const MAX_SDP_INBOX_TOTAL = 4_096;

export interface SdpInboxOptions {
    readonly maxPerRecipient?: number;
    readonly maxTotalEntries?: number;
}

export class SdpInboxStore {
    private inbox = new Map<string, InboxEntry[]>();
    private readonly maxPerRecipient: number;
    private readonly maxTotalEntries: number;

    constructor(opts?: SdpInboxOptions) {
        this.maxPerRecipient = opts?.maxPerRecipient ?? MAX_SDP_INBOX_PER_RECIPIENT;
        this.maxTotalEntries = opts?.maxTotalEntries ?? MAX_SDP_INBOX_TOTAL;
    }

    /**
     * Append an encrypted SDP blob to the recipient's inbox bucket with FIFO per-recipient
     * and global capacity enforcement (P-P2PSIG-01).
     */
    push(toDid: string, entry: InboxEntry): void {
        const now = Date.now();
        const entries = (this.inbox.get(toDid) ?? []).filter((e) => e.expiresAt > now);
        while (entries.length >= this.maxPerRecipient && entries.length > 0) {
            entries.shift();
        }
        this.inbox.delete(toDid);

        let otherTotal = this.totalSize;
        if (otherTotal + entries.length >= this.maxTotalEntries) {
            this.cleanup(now);
            otherTotal = this.totalSize;
        }
        while (otherTotal + entries.length >= this.maxTotalEntries) {
            const firstKey = this.inbox.keys().next().value;
            if (firstKey !== undefined) {
                const oldestBucket = this.inbox.get(firstKey)!;
                oldestBucket.shift();
                otherTotal -= 1;
                if (oldestBucket.length === 0) {
                    this.inbox.delete(firstKey);
                }
            } else if (entries.length > 0) {
                entries.shift();
            } else {
                break;
            }
        }

        entries.push(entry);
        this.inbox.set(toDid, entries);
    }

    /**
     * Return all non-expired entries for a recipient AND clear their bucket atomically.
     * Returns [] for unknown DIDs.
     */
    drain(toDid: string): InboxEntry[] {
        const entries = (this.inbox.get(toDid) ?? [])
            .filter(e => e.expiresAt > Date.now());
        this.inbox.delete(toDid);
        return entries;
    }

    /**
     * Remove all expired entries across all DID buckets; delete empty buckets.
     * Called periodically by the launcher cleanup interval (OBS-R-32-02).
     */
    cleanup(now = Date.now()): void {
        for (const [did, entries] of this.inbox) {
            const live = entries.filter(e => e.expiresAt > now);
            if (live.length === 0) {
                this.inbox.delete(did);
            } else {
                this.inbox.set(did, live);
            }
        }
    }

    /** Current total queued entries across all recipient buckets. */
    get totalSize(): number {
        let sum = 0;
        for (const entries of this.inbox.values()) sum += entries.length;
        return sum;
    }

    /** Current number of non-empty recipient buckets. */
    get recipientCount(): number {
        return this.inbox.size;
    }

    /**
     * Helper for Plan 04 routes to compute expiresAt using the standard 60s TTL.
     */
    static computeExpiresAt(): number {
        return Date.now() + SDP_INBOX_ENTRY_TTL_MS;
    }
}
