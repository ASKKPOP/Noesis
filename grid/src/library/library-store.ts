/**
 * Phase 48 Library v3 (CIVLIB-01/02) — the public reading room.
 *
 * Stores READABLE content grid-side (the visitor-accessible commons), and on each
 * contribution ALSO upserts the v2.4 lore_commons (hash metadata) and emits the
 * existing v2.4 lore.contributed / lore.cited events — the lore commons IS the Library
 * backend. The K=3-per-epoch quota (LoreQuotaTracker) is enforced at the route layer.
 */
import { randomUUID, createHash } from 'node:crypto';
import type { Pool, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { AuditChain } from '../audit/chain.js';
import { LoreStorage } from '../lore/LoreStorage.js';
import { appendLoreContributed } from '../lore/appendLoreContributed.js';
import { appendLoreCited } from '../lore/appendLoreCited.js';
import { appendLibraryCuratorElected } from '../audit/append-library-curator-elected.js';
import { appendLibraryEntryCurated } from '../audit/append-library-entry-curated.js';
import type { CurateAction } from './types.js';

const sha256Hex = (s: string): string => createHash('sha256').update(s).digest('hex');
const MAX_LIBRARY_TITLE_LEN = 255;
const MAX_LIBRARY_BODY_LEN = 65_536;
const escapeLikeSearch = (raw: string): string => raw.replace(/[\\%_]/g, '\\$&');

export interface CuratorRow { curator_civic_did: string; term_start_tick: number; term_end_tick: number; status: string; }

/** Visitor list view — no body (deep-link fetches full content). */
export interface LibraryEntrySummary {
    entry_id: string; title: string; category: string;
    contributor_civic_did: string; citation_count: number; contributed_tick: number; content_hash: string;
}
export interface LibraryEntryFull extends LibraryEntrySummary { body: string; status: string; }

export class LibraryStore {
    constructor(private readonly pool: Pool, private readonly audit: AuditChain) {}

    /** CIVLIB-02 — store a readable entry, mirror it into the lore commons, emit
     *  lore.contributed (actorDid = the Civic-DID contributor). Returns the entry. */
    async contribute(p: {
        gridName: string; contributorDid: string; title: string; body: string; category: string; tick: number;
    }): Promise<{ entryId: string; contentHash: string }> {
        if (typeof p.title !== 'string' || p.title.trim().length === 0) {
            throw new Error('empty_title');
        }
        if (p.title.length > MAX_LIBRARY_TITLE_LEN) {
            throw new Error('title_too_long');
        }
        if (typeof p.body !== 'string' || p.body.trim().length === 0) {
            throw new Error('empty_body');
        }
        if (p.body.length > MAX_LIBRARY_BODY_LEN) {
            throw new Error('body_too_long');
        }
        const contentHash = sha256Hex(`${p.title}\n${p.body}`);
        const titleHash = sha256Hex(p.title);
        const entryId = randomUUID();
        await this.pool.query(
            `INSERT INTO library_entries
               (entry_id, grid_name, contributor_civic_did, content_hash, title, body, category, citation_count, status, contributed_tick)
             VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'published', ?)`,
            [entryId, p.gridName, p.contributorDid, contentHash, p.title, p.body, p.category, p.tick],
        );
        // Reuse the v2.4 commons storage (hash metadata) + the sole-producer event.
        await new LoreStorage(this.pool).upsertContribution(p.gridName, contentHash, p.contributorDid, titleHash, p.category, p.tick);
        appendLoreContributed(this.audit, p.contributorDid, {
            category_tag: p.category, content_hash: contentHash, contributor_did: p.contributorDid, tick: p.tick,
        });
        return { entryId, contentHash };
    }

    /** CIVLIB-02 — register a citation of an entry (by its content_hash). Verifies entry
     *  existence and forbids self-citation before bumping counts or emitting lore.cited. */
    async cite(p: { gridName: string; citingDid: string; contentHash: string; tick: number }): Promise<void> {
        const [rows] = await this.pool.query<RowDataPacket[]>(
            `SELECT contributor_civic_did FROM library_entries WHERE grid_name = ? AND content_hash = ? LIMIT 1`,
            [p.gridName, p.contentHash],
        );
        if (rows.length === 0) {
            throw new Error('entry_not_found');
        }
        if (rows[0]?.contributor_civic_did === p.citingDid) {
            throw new Error('self_citation_forbidden');
        }
        await this.pool.query(
            `UPDATE library_entries SET citation_count = citation_count + 1 WHERE grid_name = ? AND content_hash = ? AND contributor_civic_did <> ?`,
            [p.gridName, p.contentHash, p.citingDid],
        );
        await new LoreStorage(this.pool).incrementCitationCount(p.gridName, p.contentHash);
        appendLoreCited(this.audit, p.citingDid, { citing_did: p.citingDid, content_hash: p.contentHash, tick: p.tick });
    }

    /** CIVLIB-01 — visitor reading room: search + category filter + pagination. */
    async listEntries(p: { gridName: string; search?: string; category?: string; limit: number; offset: number }): Promise<LibraryEntrySummary[]> {
        const where = ["grid_name = ?", "status = 'published'"]; const params: unknown[] = [p.gridName];
        if (p.category) { where.push('category = ?'); params.push(p.category); }
        if (p.search) { where.push("title LIKE ? ESCAPE '\\\\'"); params.push(`%${escapeLikeSearch(p.search)}%`); }
        params.push(p.limit, p.offset);
        const [rows] = await this.pool.query<(LibraryEntrySummary & RowDataPacket)[]>(
            `SELECT entry_id, title, category, contributor_civic_did, citation_count, contributed_tick, content_hash
               FROM library_entries WHERE ${where.join(' AND ')} ORDER BY contributed_tick DESC LIMIT ? OFFSET ?`,
            params,
        );
        return rows;
    }

    // ── CIVLIB-03 — curation council ────────────────────────────────────────────

    /** Government-enacted election: seat a curator (term-bounded), emit library.curator_elected. */
    async electCurator(p: { gridName: string; curatorDid: string; termStartTick: number; termEndTick: number; tick: number; lifetimeStart?: number; lifetimeEnd?: number }): Promise<void> {
        await this.pool.query(
            `INSERT INTO library_curators (grid_name, curator_civic_did, term_start_tick, term_end_tick, status, elected_at_tick,term_key,term_start_lifetime_tick,term_end_lifetime_tick)
             VALUES (?, ?, ?, ?, 'active', ?,?,?,?)
             ON DUPLICATE KEY UPDATE term_start_tick = VALUES(term_start_tick), term_end_tick = VALUES(term_end_tick), status = 'active', elected_at_tick = VALUES(elected_at_tick),term_key=VALUES(term_key),term_start_lifetime_tick=VALUES(term_start_lifetime_tick),term_end_lifetime_tick=VALUES(term_end_lifetime_tick)`,
            [p.gridName, p.curatorDid, p.termStartTick, p.termEndTick, p.tick, p.lifetimeStart===undefined?null:randomUUID(),p.lifetimeStart??null,p.lifetimeEnd??null],
        );
        appendLibraryCuratorElected(this.audit, {
            curator_did_hash: sha256Hex(p.curatorDid), term_end_tick: p.termEndTick, term_start_tick: p.termStartTick,
        });
    }

    /** The active curation council whose term covers `currentTick` (visitor-readable).
     *  P-LIB-CURATOR-01: matches isActiveCurator() — status = 'active' AND term_end_tick > currentTick. */
    async listCurators(gridName: string, currentTick: number): Promise<CuratorRow[]> {
        const [rows] = await this.pool.query<(CuratorRow & RowDataPacket)[]>(
            `SELECT curator_civic_did, term_start_tick, term_end_tick, status FROM library_curators
               WHERE grid_name = ? AND status = 'active' AND term_end_tick > ? ORDER BY elected_at_tick DESC LIMIT 100`,
            [gridName, currentTick],
        );
        return rows;
    }

    /** Is this Civic-DID an active curator whose term covers `tick`? */
    async isActiveCurator(gridName: string, civicDid: string, tick: number): Promise<boolean> {
        const [rows] = await this.pool.query<RowDataPacket[]>(
            `SELECT 1 FROM library_curators WHERE grid_name = ? AND curator_civic_did = ? AND status = 'active' AND term_end_tick > ? LIMIT 1`,
            [gridName, civicDid, tick],
        );
        return rows.length > 0;
    }

    /** Apply a curation action (pin/flag/categorize/link) + emit library.entry_curated.
     *  The caller MUST have verified the curator is active. */
    async curate(p: { gridName: string; curatorDid: string; entryId: string; action: CurateAction; category?: string; relatedEntryId?: string; tick: number }): Promise<void> {
        if (p.action === 'link') {
            if (!p.relatedEntryId || p.relatedEntryId === p.entryId) {
                throw new Error('self_link_forbidden');
            }
            const [entryRows] = await this.pool.query<RowDataPacket[]>(
                `SELECT entry_id FROM library_entries WHERE grid_name = ? AND entry_id = ? LIMIT 1`,
                [p.gridName, p.entryId],
            );
            if (entryRows.length === 0) {
                throw new Error('entry_not_found');
            }
            const [relRows] = await this.pool.query<RowDataPacket[]>(
                `SELECT entry_id FROM library_entries WHERE grid_name = ? AND entry_id = ? LIMIT 1`,
                [p.gridName, p.relatedEntryId],
            );
            if (relRows.length === 0) {
                throw new Error('related_entry_not_found');
            }
            await this.pool.query(
                `INSERT INTO library_entry_links (grid_name, entry_id, related_entry_id, linked_by_did, linked_at_tick)
                 VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE linked_at_tick = VALUES(linked_at_tick)`,
                [p.gridName, p.entryId, p.relatedEntryId, p.curatorDid, p.tick],
            );
        } else {
            const [entryRows] = await this.pool.query<RowDataPacket[]>(
                `SELECT entry_id FROM library_entries WHERE grid_name = ? AND entry_id = ? LIMIT 1`,
                [p.gridName, p.entryId],
            );
            if (entryRows.length === 0) {
                throw new Error('entry_not_found');
            }
            let res: ResultSetHeader | RowDataPacket[];
            if (p.action === 'pin') {
                [res] = await this.pool.query<ResultSetHeader>(`UPDATE library_entries SET pinned = 1 WHERE grid_name = ? AND entry_id = ?`, [p.gridName, p.entryId]);
            } else if (p.action === 'flag') {
                [res] = await this.pool.query<ResultSetHeader>(`UPDATE library_entries SET status = 'flagged' WHERE grid_name = ? AND entry_id = ?`, [p.gridName, p.entryId]);
            } else {
                [res] = await this.pool.query<ResultSetHeader>(`UPDATE library_entries SET category = ? WHERE grid_name = ? AND entry_id = ?`, [p.category ?? 'observation', p.gridName, p.entryId]);
            }
            if (!Array.isArray(res) && typeof res.affectedRows === 'number' && res.affectedRows === 0) {
                throw new Error('entry_not_found');
            }
        }
        appendLibraryEntryCurated(this.audit, {
            action: p.action, curator_did_hash: sha256Hex(p.curatorDid), entry_id: p.entryId, tick: p.tick,
        });
    }

    /** CIVLIB-01 — per-entry deep link: full content (visitor-readable when published). */
    async getEntry(gridName: string, entryId: string): Promise<LibraryEntryFull | null> {
        const [rows] = await this.pool.query<(LibraryEntryFull & RowDataPacket)[]>(
            `SELECT entry_id, title, body, category, status, contributor_civic_did, citation_count, contributed_tick, content_hash
               FROM library_entries WHERE grid_name = ? AND entry_id = ? LIMIT 1`,
            [gridName, entryId],
        );
        return rows[0] ?? null;
    }
}
