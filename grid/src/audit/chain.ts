/**
 * Audit Chain — append-only, hash-chained event log.
 *
 * Each entry's hash covers the previous hash, creating a tamper-evident chain.
 * If any entry is modified or deleted, the chain breaks.
 */

import { createHash } from 'node:crypto';
import type { AuditEntry, AuditQuery, AppendListener, Unsubscribe } from './types.js';

const GENESIS_HASH = '0'.repeat(64);

/**
 * Hash versions of an audit entry (D-AUDIT-01).
 *
 *   canonical — sorted-key payload, the form since 773b91b3 (2026-07-01) was deployed.
 *   legacy    — JSON.stringify(payload) in the key order the code had when it appended.
 *               MySQL's JSON column reorders keys on storage, so that order is gone from
 *               the row; it is recorded HERE, per event type, and nowhere else.
 *
 * The prod Genesis chain holds 70,126 legacy rows (every `tick` from id 8 to id 70212, and
 * `nous.spawned` ids 1, 3, 5); the last was appended 2026-07-04T08:12:07.136Z, ten seconds
 * before the Grid restarted on the canonical code. No row after that is legacy.
 *
 * A legacy hash is accepted only when ALL of these hold, so it is a closed, exact rule and
 * never a tolerance: the entry was created at or before LEGACY_LAST_CREATED_AT (createdAt is
 * inside the hash), its event type has a recorded order, its payload has exactly those keys
 * and only scalar values, and the hash equals the one computed in that order. Rows with
 * nothing else wrong are never touched, rewritten or re-hashed.
 */
export const LEGACY_LAST_CREATED_AT = 1783152727136;
export const LEGACY_KEY_ORDER: Readonly<Record<string, readonly string[]>> = {
    'tick': ['tick', 'epoch', 'tickRateMs', 'timestamp'],
    'nous.spawned': ['name', 'region', 'ndsAddress'],
};

export type VerifyResult = {
    valid: boolean;
    /** Index (0-based) of the first entry that fails. */
    brokenAt?: number;
    /** Its id, when it has one. */
    brokenId?: number;
    /** What failed: the link to the previous hash, or the entry's own hash. */
    reason?: 'prev_hash' | 'event_hash';
    /** Entries accepted under the legacy hash version. */
    legacyHashed: number;
};

export class AuditChain {
    private readonly entries: AuditEntry[] = [];
    private lastHash: string = GENESIS_HASH;
    private nextId = 1;
    // Private out-of-band metadata. It is never part of AuditEntry, hashes, snapshots or broadcast.
    private readonly h4Correlations = new Map<number,string>();
    private readonly h4Events = new Map<string,AuditEntry>();
    h4CorrelationOf(id: number): string | undefined { return this.h4Correlations.get(id); }
    h4CorrelatedEvent(correlation: string): AuditEntry | undefined { return this.h4Events.get(correlation); }
    private readonly appendListeners: Set<AppendListener> = new Set();

    /** Append a new event to the chain. */
    append(
        eventType: string,
        actorDid: string,
        payload: Record<string, unknown>,
        targetDid?: string,
        h4Correlation?: string,
    ): AuditEntry {
        if(h4Correlation!==undefined&&(eventType!=='operator.telos_forced'||!/^[0-9a-f]{64}$/.test(h4Correlation)||this.h4Events.has(h4Correlation)))throw new TypeError('invalid_h4_audit_correlation');
        const createdAt = Date.now();
        const prevHash = this.lastHash;

        const eventHash = AuditChain.computeHash(
            prevHash, eventType, actorDid, payload, createdAt,
        );

        const entry: AuditEntry = {
            id: this.nextId++,
            eventType,
            actorDid,
            targetDid,
            payload,
            prevHash,
            eventHash,
            createdAt,
        };

        // Commit FIRST — observers see a consistent chain.
        this.entries.push(entry);
        this.lastHash = eventHash;
        if(h4Correlation!==undefined){
            this.h4Correlations.set(entry.id!,h4Correlation);
            this.h4Events.set(h4Correlation,entry);
        }

        // Fan-out AFTER commit. Per-listener try/catch: a broken observer
        // must never corrupt chain state nor throw out of append().
        // (Mirrors WorldClock.onTick — see grid/src/clock/ticker.ts:55-61.)
        for (const listener of this.appendListeners) {
            try {
                listener(entry);
            } catch {
                // Swallow — see PITFALLS.md C1. Observability of listener
                // errors is deferred to Phase 2+ (per 01-CONTEXT.md decisions).
            }
        }

        return entry;
    }

    /**
     * Subscribe to append events. The listener fires synchronously AFTER
     * each append has committed (entry is already in `entries` and `head`
     * already reflects the new hash).
     *
     * Listener exceptions are swallowed — a thrown listener cannot corrupt
     * chain state nor reach the caller of append(). This matches the
     * WorldClock.onTick fire-and-forget contract.
     *
     * Returns an unsubscribe closure.
     *
     * NOTE: loadEntries() (restore path) does NOT fire listeners.
     */
    onAppend(listener: AppendListener): Unsubscribe {
        this.appendListeners.add(listener);
        return () => this.appendListeners.delete(listener);
    }

    /** Verify the integrity of the entire chain. */
    verify(): VerifyResult {
        let expectedPrev = GENESIS_HASH;
        let legacyHashed = 0;

        for (let i = 0; i < this.entries.length; i++) {
            const entry = this.entries[i];

            // Check prev_hash links correctly
            if (entry.prevHash !== expectedPrev) {
                return { valid: false, brokenAt: i, brokenId: entry.id, reason: 'prev_hash', legacyHashed };
            }

            // Recompute and verify event hash
            const recomputed = AuditChain.computeHash(
                entry.prevHash,
                entry.eventType,
                entry.actorDid,
                entry.payload,
                entry.createdAt,
            );

            if (entry.eventHash !== recomputed) {
                if (AuditChain.matchesLegacy(entry)) {
                    legacyHashed++;
                } else {
                    return { valid: false, brokenAt: i, brokenId: entry.id, reason: 'event_hash', legacyHashed };
                }
            }

            expectedPrev = entry.eventHash;
        }

        return { valid: true, legacyHashed };
    }

    /** Query entries with optional filters. */
    query(q: AuditQuery = {}): AuditEntry[] {
        let results = this.entries;

        if (q.eventType) {
            results = results.filter(e => e.eventType === q.eventType);
        }
        if (q.actorDid) {
            results = results.filter(e => e.actorDid === q.actorDid);
        }
        if (q.targetDid) {
            results = results.filter(e => e.targetDid === q.targetDid);
        }

        const offset = q.offset ?? 0;
        const limit = q.limit ?? results.length;

        return results.slice(offset, offset + limit);
    }

    /** Get the last hash in the chain. */
    get head(): string {
        return this.lastHash;
    }

    /** Total entries in the chain. */
    get length(): number {
        return this.entries.length;
    }

    /** Get entry by index. */
    at(index: number): AuditEntry | undefined {
        return this.entries[index];
    }

    /** Return copies of all entries (used by GridStore.snapshot). */
    all(): AuditEntry[] {
        return this.entries.map(e => ({ ...e }));
    }

    /**
     * Load a pre-existing ordered set of entries into a fresh (empty) chain.
     * Restores lastHash and nextId so subsequent appends continue correctly.
     * Throws if the chain already contains entries — use only for restore.
     *
     * Does NOT fire append listeners — restore path is silent by design.
     */
    loadEntries(entries: AuditEntry[]): void {
        if (this.entries.length > 0) {
            throw new Error('Cannot loadEntries into a non-empty AuditChain');
        }
        for (const entry of entries) {
            this.entries.push({ ...entry });
        }
        if (entries.length > 0) {
            const last = entries[entries.length - 1];
            this.lastHash = last.eventHash;
            this.nextId   = (last.id ?? entries.length) + 1;
        }
    }

    /**
     * Order-independent JSON serialization for hashing.
     *
     * Object keys are sorted recursively so the output is byte-identical
     * regardless of key insertion order. This is REQUIRED for R-31-01: the
     * audit `payload` is persisted to a MySQL `JSON` column (see
     * grid/src/db/schema.ts), which normalizes (reorders) object keys on
     * storage. A plain JSON.stringify() over the reordered object read back on
     * restore (grid/src/db/stores/audit-store.ts:loadAll) would recompute a
     * different hash than the one stored at append time, so verify() would
     * report the chain broken after every container restart. Sorting keys makes
     * the hash survive the JSON round-trip.
     *
     * Arrays keep their order (order is semantically meaningful). A value change
     * anywhere still changes the output, so tamper-detection is preserved.
     */
    static stableStringify(value: unknown): string {
        if (value === null || typeof value !== 'object') {
            return JSON.stringify(value) ?? 'null';
        }
        if (Array.isArray(value)) {
            return '[' + value.map(v => AuditChain.stableStringify(v)).join(',') + ']';
        }
        const obj = value as Record<string, unknown>;
        const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
        return '{' + keys.map(k => JSON.stringify(k) + ':' + AuditChain.stableStringify(obj[k])).join(',') + '}';
    }

    /** True when the entry's stored hash is its legacy-version hash (see LEGACY_KEY_ORDER). */
    static matchesLegacy(entry: AuditEntry): boolean {
        if (entry.createdAt > LEGACY_LAST_CREATED_AT) return false;
        const order = Object.hasOwn(LEGACY_KEY_ORDER, entry.eventType) ? LEGACY_KEY_ORDER[entry.eventType] : undefined;
        if (!order) return false;
        const payload = entry.payload;
        if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return false;
        const keys = Object.keys(payload);
        if (keys.length !== order.length || !order.every(k => Object.hasOwn(payload, k))) return false;
        const ordered: Record<string, unknown> = {};
        for (const k of order) {
            const v = (payload as Record<string, unknown>)[k];
            if (v !== null && typeof v === 'object') return false;
            ordered[k] = v;
        }
        const data = `${entry.prevHash}|${entry.eventType}|${entry.actorDid}|${JSON.stringify(ordered)}|${entry.createdAt}`;
        return createHash('sha256').update(data).digest('hex') === entry.eventHash;
    }

    /** Compute SHA-256 hash for an entry. */
    static computeHash(
        prevHash: string,
        eventType: string,
        actorDid: string,
        payload: Record<string, unknown>,
        timestamp: number,
    ): string {
        const data = `${prevHash}|${eventType}|${actorDid}|${AuditChain.stableStringify(payload)}|${timestamp}`;
        return createHash('sha256').update(data).digest('hex');
    }
}
