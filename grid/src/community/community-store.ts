/**
 * Phase 49 Communities v3 (Plan 1) — found + join. The sybil cost is charged by the
 * route (nous_accounts debit → civic_treasury credit) BEFORE found(); this store persists + emits.
 * Raw DIDs/charter live in the tables; the audit chain carries only hashes.
 */
import { randomUUID, createHash } from 'node:crypto';
import type { Pool, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { AuditChain } from '../audit/chain.js';
import { appendCommunityFounded } from '../audit/append-community-founded.js';
import { appendCommunityJoined } from '../audit/append-community-joined.js';
import { appendCommunityPosted } from '../audit/append-community-posted.js';
import { appendCommunityDissolved } from '../audit/append-community-dissolved.js';
import type { Charter } from './types.js';

const sha256Hex = (s: string): string => createHash('sha256').update(s).digest('hex');

export interface CommunityRow {
    community_id: string; founder_civic_did: string; name: string; charter_json: string; charter_hash: string; status: string; founded_tick: number;
}

export class CommunityStore {
    constructor(private readonly pool: Pool, private readonly audit: AuditChain) {}

    /** COMM-01 — found a community + seat the founder + emit community.founded.
     *  The community row and the founder-member row commit together or not at all
     *  (one MySQL transaction, matching the IRS disburse idiom) so a mid-way failure
     *  never leaves an orphan community without its founder. community.founded is
     *  emitted only after commit — a rolled-back found() emits nothing. */
    async found(p: { gridName: string; founderDid: string; name: string; purpose: string; charter: Charter; weiPaid: number; tick: number }): Promise<string> {
        const communityId = randomUUID();
        const charterJson = JSON.stringify(p.charter);
        const charterHash = sha256Hex(charterJson);
        const conn = await this.pool.getConnection();
        try {
            await conn.beginTransaction();
            await conn.query(
                `INSERT INTO communities
                   (community_id, grid_name, founder_civic_did, name, purpose, charter_json, charter_hash, wei_paid, status, founded_tick)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
                [communityId, p.gridName, p.founderDid, p.name.slice(0, 255), p.purpose, charterJson, charterHash, p.weiPaid, p.tick],
            );
            await conn.query(
                `INSERT INTO community_members (grid_name, community_id, member_civic_did, role, status, joined_tick)
                 VALUES (?, ?, ?, 'founder', 'active', ?)`,
                [p.gridName, communityId, p.founderDid, p.tick],
            );
            await conn.commit();
        } catch (err) {
            await conn.rollback();
            throw err;
        } finally {
            conn.release();
        }
        appendCommunityFounded(this.audit, {
            wei_paid: p.weiPaid, charter_hash: charterHash, community_id: communityId,
            founder_did_hash: sha256Hex(p.founderDid), name_hash: sha256Hex(p.name), tick: p.tick,
        });
        return communityId;
    }

    async getCommunity(gridName: string, communityId: string): Promise<CommunityRow | null> {
        const [rows] = await this.pool.query<(CommunityRow & RowDataPacket)[]>(
            `SELECT community_id, founder_civic_did, name, charter_json, charter_hash, status, founded_tick
               FROM communities WHERE grid_name = ? AND community_id = ? LIMIT 1`,
            [gridName, communityId],
        );
        return rows[0] ?? null;
    }

    /** COMM-03 — add a member. `active` emits community.joined; `pending` (approval flow)
     *  is queued silently (the event fires only on actual membership).
     *  P-COMM-01: an already-active member is NEVER downgraded to `pending` on duplicate key. */
    async addMember(p: { gridName: string; communityId: string; memberDid: string; status: 'active' | 'pending'; tick: number }): Promise<void> {
        await this.pool.query(
            `INSERT INTO community_members (grid_name, community_id, member_civic_did, role, status, joined_tick)
             VALUES (?, ?, ?, 'member', ?, ?)
             ON DUPLICATE KEY UPDATE status = CASE WHEN status = 'active' THEN 'active' ELSE VALUES(status) END`,
            [p.gridName, p.communityId, p.memberDid, p.status, p.tick],
        );
        if (p.status === 'active') {
            appendCommunityJoined(this.audit, { community_id: p.communityId, member_did_hash: sha256Hex(p.memberDid), tick: p.tick });
        }
    }

    /** Is this Civic-DID an active member of the community? */
    async isMember(gridName: string, communityId: string, memberDid: string): Promise<boolean> {
        const [rows] = await this.pool.query<RowDataPacket[]>(
            `SELECT 1 FROM community_members WHERE grid_name = ? AND community_id = ? AND member_civic_did = ? AND status = 'active' LIMIT 1`,
            [gridName, communityId, memberDid],
        );
        return rows.length > 0;
    }

    /** COMM-04 — a member posts (body off-chain) + emit community.posted. */
    async post(p: { gridName: string; communityId: string; posterDid: string; body: string; tick: number }): Promise<string> {
        const postId = randomUUID();
        await this.pool.query(
            `INSERT INTO community_posts (post_id, grid_name, community_id, poster_civic_did, body, posted_tick)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [postId, p.gridName, p.communityId, p.posterDid, p.body.slice(0, 8000), p.tick],
        );
        appendCommunityPosted(this.audit, { community_id: p.communityId, post_id: postId, poster_did_hash: sha256Hex(p.posterDid), tick: p.tick });
        return postId;
    }

    /** COMM-05 — dissolve a community (founding Bios stays in the treasury, D-V3-09).
     *  P-COMM-03: returns true and emits community.dissolved ONLY when affectedRows === 1
     *  (atomic active → dissolved transition), preventing concurrent double-dissolve audit emission. */
    async dissolve(p: { gridName: string; communityId: string; byDid: string; tick: number }): Promise<boolean> {
        const [res] = await this.pool.query<ResultSetHeader>(
            `UPDATE communities SET status = 'dissolved' WHERE grid_name = ? AND community_id = ? AND status = 'active'`,
            [p.gridName, p.communityId],
        );
        if (res.affectedRows !== 1) return false;
        appendCommunityDissolved(this.audit, { community_id: p.communityId, dissolved_by_did_hash: sha256Hex(p.byDid), tick: p.tick });
        return true;
    }

    async memberCount(gridName: string, communityId: string): Promise<number> {
        const [rows] = await this.pool.query<({ n: number } & RowDataPacket)[]>(
            `SELECT COUNT(*) AS n FROM community_members WHERE grid_name = ? AND community_id = ? AND status = 'active'`,
            [gridName, communityId],
        );
        return Number(rows[0]?.n ?? 0);
    }
}
