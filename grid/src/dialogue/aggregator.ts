/**
 * Phase 7 Plan 01 — DialogueAggregator
 *
 * Listener-driven, pull-query aggregator that detects bidirectional
 * peer dialogue from the grid AuditChain and emits a DialogueContext to
 * each participant on their next tick.
 *
 * Key invariants:
 *   - Pure observer: registering N listeners (including this aggregator)
 *     on AuditChain MUST NOT alter any entries[].eventHash. Verified by
 *     grid/test/dialogue/zero-diff.test.ts.
 *   - No wall-clock: no Date.now / Math.random / performance.now anywhere
 *     in this module. All timing is driven by entry.payload.tick (D-07).
 *   - Deterministic iteration: Array.from(map.keys()).sort() before
 *     iterating (Pitfall 2 in 07-RESEARCH.md).
 *   - Pause-safe: reset() is called from GenesisLauncher when WorldClock
 *     pauses (D-04) so dialogue windows never span pause boundaries.
 *
 * Pattern source:
 *   - AuditChain listener surface: grid/src/audit/chain.ts (lines 50-58)
 *   - Pull-query tick loop: grid/src/integration/grid-coordinator.ts (lines 42-51)
 */

import type { AuditChain } from '../audit/chain.js';
import type { AuditEntry } from '../audit/types.js';
import { computeDialogueId } from './dialogue-id.js';
import type {
    DialogueAggregatorConfig,
    DialogueContext,
    SpokeObservation,
} from './types.js';

const MAX_TEXT_LEN = 200;           // D-09 utterance text truncation cap
const MAX_UTTERANCES = 5;           // D-09 per-context utterance cap
const BUFFER_FACTOR = 4;            // Per-pair buffer cap = windowTicks * BUFFER_FACTOR (T-07-04)
const MIN_WHISPER_BUFFER_CAP = 32;  // P-DIALOGUE-BOUND-01 minimum per-pair whisper buffer cap
const DEFAULT_MAX_TRACKED_PAIRS = 4_096;
const DEFAULT_MAX_DELIVERED_PER_DID = 256;

interface PairBuffer {
    /** Sorted DIDs that define this pair. */
    readonly sortedDids: readonly string[];
    /** Channel (per D-05, channel is part of pair identity). */
    readonly channel: string;
    /** First tick in the current sliding window; advances as old utterances prune. */
    windowStartTick: number;
    /** Ordered utterances within the current window. */
    utterances: SpokeObservation[];
    /** Set of speaker DIDs seen in this window — size 2 ⇒ bidirectional. */
    readonly speakersInWindow: Set<string>;
}

/**
 * Hash-only whisper observation stored in the whisper buffer.
 * PRIVACY: no plaintext, no ciphertext, no envelope_id — only tick + hash.
 * Per D-11-09 hash-only ingestion (Phase 11 Wave 3).
 */
interface WhisperObservation {
    readonly tick: number;
    readonly ciphertext_hash: string;
}

export class DialogueAggregator {
    private readonly audit: AuditChain;
    private readonly config: DialogueAggregatorConfig;
    private readonly maxTrackedPairs: number;
    private readonly maxDeliveredPerDid: number;

    /** Key: sortedDids.join('|') + '|' + channel. */
    private buffers: Map<string, PairBuffer> = new Map();

    /**
     * Whisper-channel hash-only buffers.
     * Key: [from_did, to_did].sort().join('|') + '|whisper'.
     * Value: array of { tick, ciphertext_hash } observations.
     * Per D-11-09: ONLY hash + tick stored — no plaintext, no ciphertext blob.
     * Phase 11 Wave 3.
     */
    private whisperBuffers: Map<string, WhisperObservation[]> = new Map();

    /**
     * dialogue_ids already delivered, keyed by `${pair_key}|${did}`.
     * Each participant receives a given dialogue_id exactly once (D-08, D-11).
     * Cleared on reset() (D-04).
     */
    private delivered: Map<string, Set<string>> = new Map();

    constructor(audit: AuditChain, config: DialogueAggregatorConfig) {
        this.audit = audit;
        this.config = config;
        this.maxTrackedPairs = Math.max(1, config.maxTrackedPairs ?? DEFAULT_MAX_TRACKED_PAIRS);
        this.maxDeliveredPerDid = Math.max(1, config.maxDeliveredPerDid ?? DEFAULT_MAX_DELIVERED_PER_DID);
        this.audit.onAppend((entry) => this.handleEntry(entry));
    }

    /**
     * Drain any dialogue contexts owed to `did` as of `currentTick`.
     *
     * The coordinator calls this per-runner per-tick before invoking
     * `runner.tick(...)`. Each returned DialogueContext should be plumbed
     * through TickParams.dialogue_context on the runner's next sendTick.
     *
     * This method mutates the `delivered` map (records each emitted
     * dialogue_id so the same window does not re-emit) but does not
     * touch AuditChain state — listener is pure.
     */
    drainPending(did: string, currentTick: number): DialogueContext[] {
        const results: DialogueContext[] = [];

        // Deterministic pair iteration (Pitfall 2).
        const keys = Array.from(this.buffers.keys()).sort();

        for (const key of keys) {
            const buf = this.buffers.get(key);
            if (!buf) continue;

            if (buf.utterances.length === 0) {
                this.buffers.delete(key);
                continue;
            }

            const windowStartTick = buf.windowStartTick;
            const windowEndTick = buf.utterances[buf.utterances.length - 1]?.tick ?? windowStartTick;
            const isExpired = windowEndTick < currentTick - this.config.windowTicks + 1;

            // Bidirectional + threshold gate (D-01).
            if (buf.speakersInWindow.size < 2) {
                if (isExpired) {
                    this.buffers.delete(key);
                }
                continue;
            }

            const dialogueId = computeDialogueId(buf.sortedDids, buf.channel, windowStartTick);

            // Only emit for pairs that include this DID.
            if (!buf.sortedDids.includes(did)) {
                if (isExpired && buf.sortedDids.every((d) => this.delivered.get(`${key}|${d}`)?.has(dialogueId))) {
                    this.buffers.delete(key);
                }
                continue;
            }

            // D-11-09 + P-DIALOGUE-BOUND-01: combine unique ticks from 'spoke' and
            // active-window 'whisper' observations so ancient whispers from prior windows
            // never permanently unlock minExchanges on 2-utterance exchanges.
            const windowCeiling = Math.max(windowEndTick, currentTick);
            const windowFloor = windowCeiling - this.config.windowTicks + 1;
            const whisperKey = buf.sortedDids.join('|') + '|whisper';
            const whisperObs = (this.whisperBuffers.get(whisperKey) ?? []).filter(
                (w) => w.tick >= windowFloor && w.tick <= windowCeiling,
            );
            const combinedUniqueTicks = new Set([
                ...buf.utterances.map((u) => u.tick),
                ...whisperObs.map((w) => w.tick),
            ]);
            if (combinedUniqueTicks.size < this.config.minExchanges) {
                if (isExpired) {
                    this.buffers.delete(key);
                }
                continue;
            }

            // D-08 + D-11: each participant receives a given dialogue_id
            // at most once. Key by (pair_key, did) so drainPending(A) then
            // drainPending(B) both succeed for the same window, but a
            // repeat drainPending(A) for the same dialogue_id is a no-op.
            const deliveryKey = `${key}|${did}`;
            let deliveredForDid = this.delivered.get(deliveryKey);
            if (!deliveredForDid) {
                while (this.delivered.size >= this.maxTrackedPairs) {
                    const oldestKey = this.delivered.keys().next().value;
                    if (oldestKey === undefined) break;
                    this.delivered.delete(oldestKey);
                }
                deliveredForDid = new Set();
                this.delivered.set(deliveryKey, deliveredForDid);
            }
            if (deliveredForDid.has(dialogueId)) {
                if (isExpired && buf.sortedDids.every((d) => this.delivered.get(`${key}|${d}`)?.has(dialogueId))) {
                    this.buffers.delete(key);
                }
                continue;
            }

            // Pick the counterparty (the other DID in the sorted pair).
            const counterparty = buf.sortedDids.find((d) => d !== did);
            if (!counterparty) continue;

            // Keep the LAST MAX_UTTERANCES utterances (D-09).
            const uttSlice = buf.utterances.slice(-MAX_UTTERANCES).map((u) => ({
                tick: u.tick,
                speaker_did: u.speaker_did,
                speaker_name: u.speaker_name,
                text: u.text, // already truncated at ingest
            }));

            const ctx: DialogueContext = {
                dialogue_id: dialogueId,
                counterparty_did: counterparty,
                channel: buf.channel,
                exchange_count: buf.utterances.length,
                window_start_tick: windowStartTick,
                window_end_tick: windowEndTick,
                utterances: uttSlice,
            };

            results.push(ctx);
            while (deliveredForDid.size >= this.maxDeliveredPerDid) {
                const oldestId = deliveredForDid.values().next().value;
                if (oldestId === undefined) break;
                deliveredForDid.delete(oldestId);
            }
            deliveredForDid.add(dialogueId);

            if (isExpired && buf.sortedDids.every((d) => this.delivered.get(`${key}|${d}`)?.has(dialogueId))) {
                this.buffers.delete(key);
            }
        }

        return results;
    }

    /**
     * D-04: clear all buffered state. Called from GenesisLauncher when
     * WorldClock pauses so dialogue windows cannot span pause boundaries.
     */
    reset(): void {
        this.buffers = new Map();
        this.delivered = new Map();
        this.whisperBuffers = new Map();
    }

    /**
     * Return all whisper hash-only observations for a given pair key.
     * Key format: [didA, didB].sort().join('|') + '|whisper'.
     * PRIVACY: returned entries contain only { tick, ciphertext_hash }.
     * Phase 11 Wave 3 — D-11-09.
     */
    getWhisperBuffer(pairKey: string): readonly WhisperObservation[] {
        const arr = this.whisperBuffers.get(pairKey);
        return Object.freeze(arr ? [...arr] : []);
    }

    // -------------------- internals --------------------

    private handleEntry(entry: AuditEntry): void {
        if (entry.eventType === 'nous.spoke') {
            const obs = this.extractObservation(entry);
            if (!obs) return;
            this.ingestSpoke(obs);
            return;
        }

        if (entry.eventType === 'nous.whispered') {
            // Hash-only ingestion per D-11-09. NO plaintext, NO ciphertext blob,
            // NO envelope_id stored — only tick + ciphertext_hash (opaque digest).
            const p = entry.payload;
            const fromDid = p['from_did'];
            const toDid = p['to_did'];
            const tick = p['tick'];
            const ciphertextHash = p['ciphertext_hash'];

            if (
                typeof fromDid !== 'string' ||
                typeof toDid !== 'string' ||
                typeof tick !== 'number' ||
                typeof ciphertextHash !== 'string'
            ) return;

            const sortedDids = [fromDid, toDid].sort();
            const key = sortedDids.join('|') + '|whisper';
            const minTick = tick - this.config.windowTicks + 1;
            const whisperCap = Math.max(MIN_WHISPER_BUFFER_CAP, this.config.windowTicks * BUFFER_FACTOR);
            const existing = this.whisperBuffers.get(key);
            if (existing) {
                let writeIdx = 0;
                for (let i = 0; i < existing.length; i++) {
                    const obs = existing[i]!;
                    if (obs.tick >= minTick) {
                        existing[writeIdx++] = obs;
                    }
                }
                existing.length = writeIdx;
                existing.push({ tick, ciphertext_hash: ciphertextHash });
                if (existing.length > whisperCap) {
                    existing.splice(0, existing.length - whisperCap);
                }
            } else {
                while (this.whisperBuffers.size >= this.maxTrackedPairs) {
                    const oldestKey = this.whisperBuffers.keys().next().value;
                    if (oldestKey === undefined) break;
                    this.whisperBuffers.delete(oldestKey);
                }
                this.whisperBuffers.set(key, [{ tick, ciphertext_hash: ciphertextHash }]);
            }
        }
    }

    private extractObservation(entry: AuditEntry): SpokeObservation | null {
        const p = entry.payload;
        const tickRaw = p['tick'];
        const channelRaw = p['channel'];
        const textRaw = p['text'];
        const nameRaw = p['name'];

        if (typeof tickRaw !== 'number') return null;
        if (typeof channelRaw !== 'string') return null;
        if (typeof textRaw !== 'string') return null;

        const speaker_name = typeof nameRaw === 'string'
            ? nameRaw
            : entry.actorDid.split(':').pop() ?? entry.actorDid;

        return {
            tick: tickRaw,
            speaker_did: entry.actorDid,
            speaker_name,
            channel: channelRaw,
            // D-09: truncate to MAX_TEXT_LEN at ingest so downstream never sees longer.
            text: textRaw.length > MAX_TEXT_LEN ? textRaw.slice(0, MAX_TEXT_LEN) : textRaw,
        };
    }

    /**
     * Ingest a single nous.spoke observation into the per-pair buffer for
     * every other DID observed on the same channel within the live window.
     *
     * Simpler model: we key the buffer by `(speaker, otherSpeaker, channel)`
     * using sorted DIDs — but we only create a buffer once a second distinct
     * speaker is observed on that channel. Until then we hold a "pending"
     * entry keyed by `(speaker, channel)`.
     */
    private ingestSpoke(obs: SpokeObservation): void {
        const { tick, channel, speaker_did } = obs;

        // Look at every existing buffer on this channel — if a second
        // speaker shows up, the buffer becomes bidirectional.
        // Also look for ANY other speaker on this channel to pair with.
        //
        // Strategy: scan every existing buffer whose channel matches and
        // whose sortedDids includes this speaker OR which has only one
        // speaker so far and this is a new one.

        let foundExisting = false;

        // Deterministic iteration over buffers.
        const keys = Array.from(this.buffers.keys()).sort();
        for (const key of keys) {
            const buf = this.buffers.get(key);
            if (!buf) continue;
            if (buf.channel !== channel) continue;
            if (!buf.sortedDids.includes(speaker_did)) continue;

            // Prune before adding.
            this.pruneWindow(buf, tick);

            // If prune emptied the buffer, windowStartTick resets to this tick.
            if (buf.utterances.length === 0) {
                buf.windowStartTick = tick;
                buf.speakersInWindow.clear();
            }

            buf.utterances.push(obs);
            buf.speakersInWindow.add(speaker_did);
            this.enforceBufferCap(buf);
            foundExisting = true;
        }

        if (foundExisting) return;

        // No existing buffer includes this speaker on this channel.
        // Look for a "solo" buffer on this channel whose single speaker
        // differs — that's a new bidirectional pair forming.
        for (const key of keys) {
            const buf = this.buffers.get(key);
            if (!buf) continue;
            if (buf.channel !== channel) continue;
            if (buf.sortedDids.length !== 1) continue;
            if (buf.sortedDids[0] === speaker_did) continue;

            // Check window — if other speaker's first utterance is within window, merge.
            if (tick - buf.windowStartTick > this.config.windowTicks - 1) {
                // Outside window — don't merge; let this observation start a new solo buffer.
                continue;
            }

            // Promote solo buffer → pair buffer under a new key.
            const otherDid = buf.sortedDids[0];
            const sortedDids = [otherDid, speaker_did].sort();
            const newKey = sortedDids.join('|') + '|' + channel;

            // It's possible a pair buffer already exists under newKey.
            const existingPair = this.buffers.get(newKey);
            if (existingPair) {
                // Merge the solo buffer's utterances in (they occurred on this channel).
                for (const u of buf.utterances) {
                    existingPair.utterances.push(u);
                    existingPair.speakersInWindow.add(u.speaker_did);
                }
                existingPair.utterances.push(obs);
                existingPair.speakersInWindow.add(speaker_did);
                // Reset windowStartTick to the earliest utterance still in window.
                existingPair.utterances.sort((a, b) => a.tick - b.tick);
                this.enforceBufferCap(existingPair);
                this.buffers.delete(key);
                return;
            }

            // Promote.
            const promoted: PairBuffer = {
                sortedDids,
                channel,
                windowStartTick: buf.windowStartTick,
                utterances: [...buf.utterances, obs],
                speakersInWindow: new Set([...buf.speakersInWindow, speaker_did]),
            };
            this.enforceBufferCap(promoted);
            this.buffers.delete(key);
            if (!this.buffers.has(newKey)) {
                this.ensureBuffersCapacity(tick);
            }
            this.buffers.set(newKey, promoted);
            return;
        }

        // No existing buffer matches — create a new solo buffer for this speaker.
        const soloKey = speaker_did + '|' + channel;
        const existingSolo = this.buffers.get(soloKey);
        if (existingSolo) {
            this.pruneWindow(existingSolo, tick);
            if (existingSolo.utterances.length === 0) {
                existingSolo.windowStartTick = tick;
                existingSolo.speakersInWindow.clear();
            }
            existingSolo.utterances.push(obs);
            existingSolo.speakersInWindow.add(speaker_did);
            this.enforceBufferCap(existingSolo);
            return;
        }

        this.ensureBuffersCapacity(tick);
        const solo: PairBuffer = {
            sortedDids: [speaker_did],
            channel,
            windowStartTick: tick,
            utterances: [obs],
            speakersInWindow: new Set([speaker_did]),
        };
        this.buffers.set(soloKey, solo);
    }

    /** P-DIALOGUE-BOUND-01: cap tracked pair/solo buffers, evicting stale (< tick - windowTicks) first, else FIFO. */
    private ensureBuffersCapacity(currentTick: number): void {
        while (this.buffers.size >= this.maxTrackedPairs) {
            let staleKey: string | undefined;
            for (const [k, b] of this.buffers) {
                const latestTick = b.utterances[b.utterances.length - 1]?.tick ?? b.windowStartTick;
                if (b.utterances.length === 0 || latestTick < currentTick - this.config.windowTicks) {
                    staleKey = k;
                    break;
                }
            }
            if (staleKey !== undefined) {
                this.buffers.delete(staleKey);
                continue;
            }
            const oldestKey = this.buffers.keys().next().value;
            if (oldestKey === undefined) break;
            this.buffers.delete(oldestKey);
        }
    }

    /** Drop utterances older than (currentTick - windowTicks + 1). D-07. */
    private pruneWindow(buf: PairBuffer, currentTick: number): void {
        const minTick = currentTick - this.config.windowTicks + 1;
        if (minTick <= buf.windowStartTick && buf.utterances.length > 0) {
            // Nothing to prune.
            return;
        }

        const kept: SpokeObservation[] = [];
        const speakersAfter = new Set<string>();
        for (const u of buf.utterances) {
            if (u.tick >= minTick) {
                kept.push(u);
                speakersAfter.add(u.speaker_did);
            }
        }
        buf.utterances = kept;
        buf.speakersInWindow.clear();
        for (const s of speakersAfter) buf.speakersInWindow.add(s);
        if (kept.length > 0) {
            buf.windowStartTick = kept[0].tick;
        }
    }

    /** T-07-04: cap per-pair utterance buffer to windowTicks * BUFFER_FACTOR. */
    private enforceBufferCap(buf: PairBuffer): void {
        const cap = this.config.windowTicks * BUFFER_FACTOR;
        if (buf.utterances.length > cap) {
            buf.utterances = buf.utterances.slice(-cap);
            // Rebuild speakersInWindow after slicing.
            buf.speakersInWindow.clear();
            for (const u of buf.utterances) buf.speakersInWindow.add(u.speaker_did);
            buf.windowStartTick = buf.utterances[0]?.tick ?? buf.windowStartTick;
        }
    }
}
